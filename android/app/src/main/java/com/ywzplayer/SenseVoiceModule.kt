package com.ywzplayer

import android.app.ActivityManager
import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.WritableArray
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineSenseVoiceModelConfig
import com.k2fsa.sherpa.onnx.SileroVadModelConfig
import com.k2fsa.sherpa.onnx.SpeechSegment
import com.k2fsa.sherpa.onnx.Vad
import com.k2fsa.sherpa.onnx.VadModelConfig
import com.k2fsa.sherpa.onnx.WaveReader
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * SenseVoiceSmall（sherpa-onnx）识别桥。
 *
 * 链路：歌曲 -> 原生 decodeAudioToWav(16kHz 单声道 WAV) -> Silero VAD 切句
 *      -> SenseVoiceSmall 逐句识别 -> [{text,startMs,endMs}]。
 * VAD 的每个语音段就是一句歌词，天然带时间戳；模型本身不输出 word-level 时间戳。
 *
 * 只用于「制作歌词 -> AI 识别初稿」；粤语效果明显好于 whisper.cpp。
 * 模型（model.int8.onnx）在设置页按需下载；tokens.txt / silero_vad.onnx 随 APK 内置。
 *
 * ⚠ 踩坑（2026-12 的「AI 识别闪退」根因）：sherpa-onnx 的 Kotlin 封装用「AssetManager 是否
 * 为 null」区分「模型在 APK assets 里」和「模型在文件系统上」。模型是绝对路径时必须传 null
 * （内部走 newFromFile）；如果传 context.assets，原生层会打印
 * "You are using an absolute path '%s', but assetManager is NOT set to null." 然后 exit(-1)，
 * 进程瞬间消失，JS 侧连 Promise 的 reject 都收不到，诊断日志就停在崩溃前的最后一行。
 */
class SenseVoiceModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

    private class SenseVoiceCancelled : RuntimeException("识别已取消")

    companion object {
        private const val SAMPLE_RATE = 16_000
        private const val FRAME = 512
        private const val MIN_SILENCE = 0.35f
        private const val MIN_SPEECH = 0.25f
        private const val MAX_SPEECH = 20.0f

        private val HALLUCINATION = listOf(
            "字幕由",
            "字幕提供",
            "请不吝点赞",
            "订阅",
            "打赏",
            "amara.org",
        )

        @Volatile
        private var recognizer: OfflineRecognizer? = null

        @Volatile
        private var recognizerKey: String? = null

        /** 帧级取消：识别线程和 JS 线程共享 */
        private val cancelled = AtomicBoolean(false)

        @Synchronized
        private fun ensureRecognizer(
            modelPath: String,
            tokensPath: String,
            language: String,
        ): OfflineRecognizer {
            val key = "$modelPath|$language"
            val cached = recognizer
            if (cached != null && recognizerKey == key) {
                return cached
            }
            cached?.release()
            val config = OfflineRecognizerConfig(
                featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80),
                modelConfig = OfflineModelConfig(
                    senseVoice = OfflineSenseVoiceModelConfig(
                        model = modelPath,
                        language = language,
                        useInverseTextNormalization = true,
                    ),
                    tokens = tokensPath,
                    numThreads = 2,
                    debug = false,
                    provider = "cpu",
                ),
            )
            val created = OfflineRecognizer(null, config)
            recognizer = created
            recognizerKey = key
            return created
        }
    }

    override fun getName(): String = "SenseVoice"

    private fun log(message: String) {
        DiagModule.write(context, "asr", message)
    }

    /**
     * 记录 sherpa-onnx 的内存 / 进程信息，崩溃后能判断是「内存不够」还是「参数错」。
     */
    private fun logMemory(tag: String) {
        try {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            val info = ActivityManager.MemoryInfo()
            am?.getMemoryInfo(info)
            log(
                "$tag mem avail=${info.availMem / (1024 * 1024)}MB " +
                    "total=${info.totalMem / (1024 * 1024)}MB low=${info.lowMemory} " +
                    "javaMax=${Runtime.getRuntime().maxMemory() / (1024 * 1024)}MB",
            )
        } catch (t: Throwable) {
            // 诊断失败不影响识别
        }
    }

    /** 模型文件基本校验：不存在 / 空 / 下载成了错误页面时给出明确提示，而不是让原生层崩掉 */
    private fun validateModel(modelPath: String) {
        val file = File(modelPath)
        if (!file.isFile) {
            throw IllegalStateException("SenseVoice 模型文件不存在：$modelPath")
        }
        val size = file.length()
        if (size < 1L * 1024 * 1024) {
            throw IllegalStateException("SenseVoice 模型文件不完整（$size 字节），请删除后重新下载")
        }
        val head = ByteArray(4)
        val read = FileInputStream(file).use { it.read(head) }
        if (read <= 0) {
            throw IllegalStateException("SenseVoice 模型文件读取失败，请重新下载")
        }
        // ONNX 的 ModelProto 以 0x08（field 1 = ir_version）开头；
        // 若拿到的是 HTML/JSON 错误页（'<' 或 '{'），说明下载源返回了错误内容。
        if (head[0] == '<'.code.toByte() || head[0] == '{'.code.toByte()) {
            throw IllegalStateException("SenseVoice 模型文件不是有效的 ONNX 模型，请删除后重新下载")
        }
    }

    private fun assetFile(assetName: String): File {
        val dir = File(context.filesDir, "sense_voice")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        val target = File(dir, File(assetName).name)
        if (!target.exists() || target.length() == 0L) {
            context.assets.open(assetName).use { input ->
                target.outputStream().use { output -> input.copyTo(output) }
            }
        }
        return target
    }

    /** 复制内置 tokens.txt / silero_vad.onnx，返回给 JS 以便传给识别 */
    @ReactMethod
    fun prepare(promise: Promise) {
        try {
            val tokens = assetFile("sense_voice/tokens.txt")
            val vad = assetFile("sense_voice/silero_vad.onnx")
            val result = Arguments.createMap()
            result.putString("tokensPath", tokens.absolutePath)
            result.putString("vadPath", vad.absolutePath)
            promise.resolve(result)
        } catch (t: Throwable) {
            promise.reject("SENSEVOICE_PREPARE_FAILED", t.message, t)
        }
    }

    @ReactMethod
    fun cancel() {
        cancelled.set(true)
    }

    /**
     * 只做 VAD（不识别），返回整首歌的人声段 [{startMs,endMs}]。
     * whisper 识别用它把句子起点从“前奏静音”校正到真正的人声起点。
     */
    @ReactMethod
    fun detectSpeech(wavPath: String, promise: Promise) {
        Thread {
            try {
                val vadPath = assetFile("sense_voice/silero_vad.onnx")
                val wave = WaveReader.readWave(wavPath)
                val samples = wave.samples
                if (wave.sampleRate != SAMPLE_RATE) {
                    throw IllegalStateException("WAV 采样率 ${wave.sampleRate} != $SAMPLE_RATE")
                }
                log("vad 开始：samples=${samples.size} rate=${wave.sampleRate}")
                // 注意：Vad 的第一个参数必须是 null（模型是文件路径，不是 APK asset），
                // 否则原生层会 exit(-1) 把整个进程带走。详见类注释。
                val vad = Vad(
                    null,
                    VadModelConfig(
                        sileroVadModelConfig = SileroVadModelConfig(
                            model = vadPath.absolutePath,
                            threshold = 0.5f,
                            minSilenceDuration = 0.35f,
                            minSpeechDuration = 0.15f,
                            windowSize = FRAME,
                            maxSpeechDuration = 60.0f,
                        ),
                        sampleRate = SAMPLE_RATE,
                        numThreads = 1,
                        provider = "cpu",
                        debug = false,
                    ),
                )
                val out = Arguments.createArray()
                fun drain() {
                    while (!vad.empty()) {
                        val segment = vad.front()
                        vad.pop()
                        val map = Arguments.createMap()
                        map.putDouble("startMs", segment.start.toDouble() * 1000.0 / SAMPLE_RATE)
                        map.putDouble(
                            "endMs",
                            (segment.start + segment.samples.size).toDouble() * 1000.0 / SAMPLE_RATE,
                        )
                        out.pushMap(map)
                    }
                }
                try {
                    var index = 0
                    while (index < samples.size) {
                        val count = minOf(FRAME, samples.size - index)
                        val frame = FloatArray(FRAME)
                        System.arraycopy(samples, index, frame, 0, count)
                        vad.acceptWaveform(frame)
                        index += count
                        drain()
                    }
                    vad.flush()
                    drain()
                    promise.resolve(out)
                } finally {
                    vad.release()
                }
            } catch (t: Throwable) {
                promise.reject("SENSEVOICE_VAD_FAILED", t.message ?: "人声段检测失败", t)
            }
        }.start()
    }

    /** 注意：这是阻塞调用，JS 侧应 await；取消走 cancel()。 */
    @ReactMethod
    fun recognize(
        wavPath: String,
        modelPath: String,
        language: String,
        promise: Promise,
    ) {
        cancelled.set(false)
        Thread {
            try {
                log("recognize 开始：model=$modelPath language=$language wav=$wavPath")
                validateModel(modelPath)
                logMemory("recognize")
                val tokens = assetFile("sense_voice/tokens.txt")
                val vad = assetFile("sense_voice/silero_vad.onnx")
                val startedAt = System.currentTimeMillis()
                val lines = doRecognize(
                    wavPath = wavPath,
                    modelPath = modelPath,
                    tokensPath = tokens.absolutePath,
                    vadPath = vad.absolutePath,
                    language = language,
                    isCancelled = { cancelled.get() },
                )
                log(
                    "recognize 完成：lines=${lines.size()} 用时=${System.currentTimeMillis() - startedAt}ms",
                )
                promise.resolve(lines)
            } catch (t: SenseVoiceCancelled) {
                log("recognize 已取消")
                promise.reject("SENSEVOICE_CANCELLED", "识别已取消")
            } catch (t: Throwable) {
                log("recognize 失败：${t.javaClass.simpleName}: ${t.message}")
                promise.reject("SENSEVOICE_FAILED", t.message ?: "SenseVoice 识别失败", t)
            }
        }.start()
    }

    private fun doRecognize(
        wavPath: String,
        modelPath: String,
        tokensPath: String,
        vadPath: String,
        language: String,
        isCancelled: () -> Boolean,
    ): WritableArray {
        val wave = WaveReader.readWave(wavPath)
        val samples = wave.samples
        if (wave.sampleRate != SAMPLE_RATE) {
            throw IllegalStateException(
                "WAV 采样率 ${wave.sampleRate} != $SAMPLE_RATE，请先重新解码",
            )
        }
        val vadConfig = VadModelConfig(
            sileroVadModelConfig = SileroVadModelConfig(
                model = vadPath,
                threshold = 0.5f,
                minSilenceDuration = MIN_SILENCE,
                minSpeechDuration = MIN_SPEECH,
                windowSize = FRAME,
                maxSpeechDuration = MAX_SPEECH,
            ),
            sampleRate = SAMPLE_RATE,
            numThreads = 1,
            provider = "cpu",
            debug = false,
        )
        val vad = Vad(null, vadConfig)
        log("vad 就绪")
        val rec = ensureRecognizer(modelPath, tokensPath, language)
        log("识别模型就绪")
        val out = Arguments.createArray()
        var index = 0
        var lineCount = 0
        try {
            while (index < samples.size) {
                if (isCancelled()) {
                    throw SenseVoiceCancelled()
                }
                val count = minOf(FRAME, samples.size - index)
                val frame = FloatArray(FRAME)
                System.arraycopy(samples, index, frame, 0, count)
                vad.acceptWaveform(frame)
                index += count
                while (!vad.empty()) {
                    val segment = vad.front()
                    vad.pop()
                    val line = recognizeSegment(rec, segment)
                    if (line != null) {
                        out.pushMap(line)
                        lineCount += 1
                    }
                }
            }
            vad.flush()
            while (!vad.empty()) {
                if (isCancelled()) {
                    throw SenseVoiceCancelled()
                }
                val segment = vad.front()
                vad.pop()
                val line = recognizeSegment(rec, segment)
                if (line != null) {
                    out.pushMap(line)
                    lineCount += 1
                }
            }
            return out
        } finally {
            vad.release()
        }
    }

    private fun recognizeSegment(
        recognizer: OfflineRecognizer,
        segment: SpeechSegment,
    ): com.facebook.react.bridge.WritableMap? {
        if (segment.samples.isEmpty()) {
            return null
        }
        val stream = recognizer.createStream()
        try {
            stream.acceptWaveform(segment.samples, SAMPLE_RATE)
            recognizer.decode(stream)
            val text = recognizer.getResult(stream).text.trim()
            if (text.isEmpty() || text.length < 2) {
                return null
            }
            if (HALLUCINATION.any { text.contains(it) }) {
                return null
            }
            val map = Arguments.createMap()
            map.putString("text", text)
            map.putDouble(
                "startMs",
                segment.start.toDouble() * 1000.0 / SAMPLE_RATE,
            )
            map.putDouble(
                "endMs",
                (segment.start + segment.samples.size).toDouble() * 1000.0 / SAMPLE_RATE,
            )
            return map
        } finally {
            stream.release()
        }
    }
}
