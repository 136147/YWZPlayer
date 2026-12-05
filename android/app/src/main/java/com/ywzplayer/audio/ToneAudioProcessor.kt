package com.ywzplayer.audio

import android.content.Context
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import com.ywzplayer.DiagModule
import java.nio.ByteBuffer
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

/**
 * In-process tone (EQ) processor.
 *
 * Why not android.media.audiofx.Equalizer: that is an AudioFlinger AudioEffect and can only be
 * attached to an already playing AudioTrack. On real devices attaching/removing it always adds a
 * click (we tried six different mount timings across 2.10.40~2.10.48, including generating our own
 * audio session id and letting AudioTrack be created inside the effect chain). With preset "off"
 * (no effect at all) there is never a pop, so the pop lives on the AudioEffect path.
 *
 * Replaced by a media3 AudioProcessor: it runs inside ExoPlayer, on the samples before they reach
 * AudioTrack. The processor exists for the whole player lifetime (switching presets only changes
 * gains), so nothing is ever plugged in or out -> no pop. The cost is replacing the ExoPlayer audio
 * sink in ToneRenderersFactory (installed through scripts/patch-react-native-video.mjs).
 *
 * Implementation notes (all aimed at "no pops"):
 * 1. one peaking biquad per band (RBJ), five bands in series;
 * 2. preamp = -(max boost + 1dB) so boosted bands still do not exceed 0dBFS;
 * 3. output goes through a soft clipper (tanh-ish) as a second guard against digital clipping;
 * 4. every flush (startup / seek / track change) starts with a ~4ms de-click fade-in;
 * 5. preset switches ramp gains over 200ms instead of jumping.
 */
object ToneAudioProcessor : BaseAudioProcessor() {

    private const val BAND_COUNT = 5
    private const val ENC_PCM_16BIT = 2
    private const val ENC_PCM_FLOAT = 4

    /** Gain ramp length: long enough to hide a step, short enough to feel instant. */
    private const val RAMP_MS = 200.0

    /** De-click fade-in after flush, in frames (~3.6ms at 44.1kHz). */
    private const val DECLICK_FRAMES = 160

    /** Extra headroom kept below the largest boost, in dB. */
    private const val PREAMP_MARGIN_DB = 1.0

    /** Five band centres in Hz, matching AudioFx PRESET_IDS order. */
    private val CENTER_HZ = floatArrayOf(60f, 250f, 1000f, 4000f, 12000f)

    /** Per-band Q: about 1.0 keeps neighbouring bands smooth without ringing. */
    private const val Q = 1.0f

    /** Preset id -> five band gains in dB. Order matches the JS TonePreset list. */
    private val GAIN_DB: Map<String, FloatArray> = linkedMapOf(
        "off" to floatArrayOf(0f, 0f, 0f, 0f, 0f),
        "pop" to floatArrayOf(1.5f, 0.5f, 0f, 1.5f, 1.5f),
        "classical" to floatArrayOf(2f, 1f, 0.5f, 1.5f, 2f),
        "metal" to floatArrayOf(4f, 1f, -2f, 2f, 3f),
        "vocal" to floatArrayOf(-2f, 0f, 3f, 2.5f, 0.5f),
        "bass" to floatArrayOf(6f, 3f, 0.5f, 0f, -1f),
        "treble" to floatArrayOf(-1f, 0f, 1f, 3f, 3.5f),
    )

    @Volatile
    private var presetId = "off"

    @Volatile
    private var diagContext: Context? = null

    private var sampleRate = 44100
    private var channels = 2
    private var encoding = ENC_PCM_16BIT
    private var frameBytes = 4

    private val targetDb = FloatArray(BAND_COUNT)
    private val currentDb = FloatArray(BAND_COUNT)
    private val coefficients = Array(BAND_COUNT) { Biquad() }

    /** Filter state per channel and band: x1, x2, y1, y2. */
    private val states = Array(2) { Array(BAND_COUNT) { FloatArray(4) } }

    private var currentPreamp = 1f
    private var declickLeft = 0

    // ------------------------------------------------------------ public API

    /** Switch preset. Only the gain target changes; nothing is attached or detached. */
    @JvmStatic
    fun setPreset(id: String?) {
        val clean = if (id != null && GAIN_DB.containsKey(id)) id else "off"
        presetId = clean
        readTargetLocked()
    }

    @JvmStatic
    fun getPreset(): String = presetId

    /** Thread-safe diagnostic sink (application context). */
    @JvmStatic
    fun attachContext(context: Context?) {
        diagContext = context?.applicationContext
    }

    @JvmStatic
    fun describe(): String = GAIN_DB.entries.joinToString("; ") { (id, gains) ->
        "$id=[${gains.joinToString(",")}]"
    }

    // ------------------------------------------------------------ AudioProcessor

    override fun onConfigure(inputFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        val enc = inputFormat.encoding
        if (enc != ENC_PCM_16BIT && enc != ENC_PCM_FLOAT) {
            throw AudioProcessor.UnhandledAudioFormatException(inputFormat)
        }
        if (inputFormat.channelCount <= 0 || inputFormat.sampleRate <= 0) {
            throw AudioProcessor.UnhandledAudioFormatException(inputFormat)
        }
        sampleRate = inputFormat.sampleRate
        channels = inputFormat.channelCount
        encoding = enc
        frameBytes = inputFormat.bytesPerFrame
        resetStates()
        readTargetLocked()
        System.arraycopy(targetDb, 0, currentDb, 0, BAND_COUNT)
        recalcPreamp()
        declickLeft = DECLICK_FRAMES
        logConfigured()
        return inputFormat
    }

    override fun onFlush() {
        // Startup, seek and track change all land here; reset filter state and fade the first
        // samples in so a discontinuity cannot become a click.
        resetStates()
        declickLeft = DECLICK_FRAMES
    }

    override fun onReset() {
        resetStates()
        declickLeft = DECLICK_FRAMES
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        if (!inputBuffer.hasRemaining()) {
            return
        }
        val bytes = inputBuffer.remaining()
        val frames = bytes / frameBytes
        if (frames <= 0) {
            inputBuffer.position(inputBuffer.limit())
            return
        }

        advanceGains(frames)

        val out = replaceOutputBuffer(bytes)
        val activeChannels = min(channels, 2)
        val floatSamples = encoding == ENC_PCM_FLOAT

        for (frame in 0 until frames) {
            for (ch in 0 until activeChannels) {
                val x = if (floatSamples) inputBuffer.getFloat() else inputBuffer.getShort() / 32768f
                var y = x * currentPreamp

                for (band in 0 until BAND_COUNT) {
                    val state = states[ch][band]
                    val c = coefficients[band]
                    val filtered = c.b0 * y + c.b1 * state[0] + c.b2 * state[1] -
                        c.a1 * state[2] - c.a2 * state[3]
                    state[1] = state[0]
                    state[0] = y
                    state[3] = state[2]
                    state[2] = filtered
                    y = filtered
                }

                if (declickLeft > 0) {
                    y *= (DECLICK_FRAMES - declickLeft).toFloat() / DECLICK_FRAMES
                }

                // Soft clip: compress smoothly instead of wrapping, so a boosted signal never
                // turns into the harshness of hard digital clipping.
                if (y > 1f || y < -1f) {
                    y = softClip(y)
                }

                if (floatSamples) {
                    out.putFloat(y)
                } else {
                    out.putShort((y * 32767f).toInt().coerceIn(-32768, 32767).toShort())
                }
            }

            // More than two channels (multichannel files): pass through untouched.
            for (extra in activeChannels until channels) {
                if (floatSamples) {
                    out.putFloat(inputBuffer.getFloat())
                } else {
                    out.putShort(inputBuffer.getShort())
                }
            }

            if (declickLeft > 0) {
                declickLeft--
            }
        }

        inputBuffer.position(inputBuffer.limit())
        out.flip()
    }

    // ------------------------------------------------------------ internals

    private class Biquad {
        var b0 = 1f
        var b1 = 0f
        var b2 = 0f
        var a1 = 0f
        var a2 = 0f
    }

    private fun resetStates() {
        for (ch in 0 until 2) {
            for (band in 0 until BAND_COUNT) {
                states[ch][band].fill(0f)
            }
        }
    }

    private fun readTargetLocked() {
        val gains = GAIN_DB[presetId] ?: GAIN_DB.getValue("off")
        System.arraycopy(gains, 0, targetDb, 0, BAND_COUNT)
    }

    private fun advanceGains(frames: Int) {
        val rampFrames = max(1.0, sampleRate * RAMP_MS / 1000.0)
        val ratio = min(1.0, frames / rampFrames).toFloat()
        for (band in 0 until BAND_COUNT) {
            val target = targetDb[band]
            val current = currentDb[band]
            currentDb[band] = when {
                target == current -> target
                abs(target - current) < 0.01f -> target
                else -> current + (target - current) * ratio
            }
        }
        recalcPreamp()
        for (band in 0 until BAND_COUNT) {
            updateBiquad(band, currentDb[band])
        }
    }

    private fun recalcPreamp() {
        var maxBoost = 0f
        for (band in 0 until BAND_COUNT) {
            if (targetDb[band] > 0f && targetDb[band] > maxBoost) {
                maxBoost = targetDb[band]
            }
        }
        // Preset "off" (all zeros) must be bit-transparent apart from rounding: no attenuation.
        currentPreamp = if (maxBoost <= 0f) {
            1f
        } else {
            10.0.pow(-(maxBoost + PREAMP_MARGIN_DB) / 20.0).toFloat()
        }
    }

    private fun updateBiquad(band: Int, gainDb: Float) {
        val c = coefficients[band]
        if (gainDb == 0f) {
            c.b0 = 1f
            c.b1 = 0f
            c.b2 = 0f
            c.a1 = 0f
            c.a2 = 0f
            return
        }
        val freq = CENTER_HZ[band].coerceAtMost(sampleRate * 0.45f).coerceAtLeast(20f).toDouble()
        val a = 10.0.pow(gainDb / 40.0)
        val w0 = 2.0 * PI * freq / sampleRate
        val alpha = sin(w0) / (2.0 * Q)
        val a0 = 1.0 + alpha / a
        c.b0 = ((1.0 + alpha * a) / a0).toFloat()
        c.b1 = ((-2.0 * cos(w0)) / a0).toFloat()
        c.b2 = ((1.0 - alpha * a) / a0).toFloat()
        c.a1 = ((-2.0 * cos(w0)) / a0).toFloat()
        c.a2 = ((1.0 - alpha / a) / a0).toFloat()
    }

    private fun softClip(v: Float): Float {
        val sign = if (v < 0f) -1f else 1f
        val magnitude = abs(v)
        val compressed = 1f - 0.35f / (magnitude + 0.35f)
        return sign * compressed.coerceIn(0f, 1f)
    }

    private fun logConfigured() {
        val context = diagContext ?: return
        try {
            val gains = GAIN_DB[presetId]?.joinToString(",") ?: "0,0,0,0,0"
            DiagModule.write(
                context,
                "tone",
                "configure sr=$sampleRate ch=$channels enc=$encoding preset=$presetId " +
                    "preamp=${db(currentPreamp)}dB gains=[$gains]"
            )
        } catch (ignored: Throwable) {
            // Diag logging must never affect playback.
        }
    }

    private fun db(linear: Float): String {
        if (linear <= 0f) {
            return "-inf"
        }
        return String.format(java.util.Locale.US, "%.1f", 20.0 * log10(linear.toDouble()))
    }
}
