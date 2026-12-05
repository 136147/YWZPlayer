package com.ywzplayer;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.media3.exoplayer.ExoPlayer;

import com.ywzplayer.audio.ToneAudioProcessor;

/**
 * 播放音色（音效）控制器。
 *
 * <p>真正的 DSP 在 {@link ToneAudioProcessor}（media3 AudioProcessor，挂在 ExoPlayer 的
 * audio sink 上，见 {@code com.ywzplayer.audio.ToneRenderersFactory}）。本类只负责：
 * 记住用户选的音色（SharedPreferences）、把它同步给处理器、往诊断日志里记一行。
 *
 * <p>为什么不再用 {@code android.media.audiofx.Equalizer}：它是 AudioFlinger 层的
 * AudioEffect，只能挂到已经在播放的 AudioTrack 会话上，真机挂载/摘除必然有爆音
 * （2.10.40~2.10.48 换过六种挂载时机都不行，而原声不建 effect 就完全正常）。
 * 进程内处理没有「插拔 effect」这个动作，所以从根上消除了那声爆音。
 */
final class AudioFx {

    private static final String TAG = "YWZAudioFx";
    private static final String PREFS_NAME = "ywz_audio_fx";
    private static final String KEY_PRESET = "preset";

    /** 原声：不改变曲线。 */
    static final String PRESET_OFF = "off";

    /** 可选音色 id，顺序与 JS 侧 TonePreset 一致。 */
    static final String[] PRESET_IDS = {
        PRESET_OFF, "pop", "classical", "metal", "vocal", "bass", "treble"
    };

    private static final String[] PRESET_LABELS = {
        "原声", "流行", "古典", "金属", "人声", "重低音", "清亮"
    };

    private static final Object LOCK = new Object();

    @Nullable
    private static Context appContext;
    private static String cachedPreset = PRESET_OFF;
    private static boolean loadedFromPrefs = false;

    private AudioFx() {}

    // ---------------------------------------------------------------- 生命周期

    /** 在 Application.onCreate 里尽早调用：初始化日志上下文 + 把上次选的音色交给处理器。 */
    static void init(@Nullable Context context) {
        synchronized (LOCK) {
            if (appContext == null && context != null) {
                appContext = context.getApplicationContext();
            }
            if (appContext != null) {
                ToneAudioProcessor.attachContext(appContext);
            }
            if (!loadedFromPrefs && appContext != null) {
                cachedPreset = readPresetLocked(appContext);
                loadedFromPrefs = true;
                ToneAudioProcessor.setPreset(cachedPreset);
                writeDiag("init preset=" + cachedPreset);
            }
        }
    }

    // ---------------------------------------------------------------- JS API

    static String getPreset() {
        synchronized (LOCK) {
            return cachedPreset;
        }
    }

    /**
     * 切换音色并立即生效。
     *
     * @return 恒为 true：音色在进程内处理器里实现，不依赖设备是否支持 AudioEffect。
     */
    static boolean setPreset(@Nullable Context context, @Nullable String preset) {
        synchronized (LOCK) {
            init(context);
            String normalized = normalizePreset(preset);
            cachedPreset = normalized;
            loadedFromPrefs = true;
            ToneAudioProcessor.setPreset(normalized);
            if (appContext != null) {
                try {
                    SharedPreferences prefs = appContext.getSharedPreferences(
                            PREFS_NAME, Context.MODE_PRIVATE);
                    prefs.edit().putString(KEY_PRESET, normalized).apply();
                } catch (Throwable error) {
                    Log.w(TAG, "save preset failed", error);
                }
            }
            writeDiag("preset=" + normalized);
            return true;
        }
    }

    /** 音色不再依赖 AudioEffect，这里只留日志，方便对照播放时间线。 */
    static void bindPlayer(ExoPlayer player) {
        writeDiag("bind in-process-tone preset=" + getPreset());
    }

    static void unbindPlayer() {
        writeDiag("unbind in-process-tone");
    }

    static String describePresets() {
        StringBuilder builder = new StringBuilder();
        for (int i = 0; i < PRESET_IDS.length; i++) {
            if (i > 0) {
                builder.append(", ");
            }
            builder.append(PRESET_IDS[i]).append(':').append(PRESET_LABELS[i]);
        }
        builder.append(" | ").append(ToneAudioProcessor.INSTANCE.describe());
        return builder.toString();
    }

    // ---------------------------------------------------------------- 内部

    private static void writeDiag(String message) {
        Context context = appContext;
        if (context == null) {
            return;
        }
        try {
            DiagModule.write(context, "audiofx", message);
        } catch (Throwable ignored) {
            // 诊断日志绝不能影响播放
        }
    }

    private static String normalizePreset(@Nullable String preset) {
        if (preset == null) {
            return PRESET_OFF;
        }
        for (String id : PRESET_IDS) {
            if (id.equals(preset)) {
                return id;
            }
        }
        return PRESET_OFF;
    }

    private static String readPresetLocked(Context context) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(
                    PREFS_NAME, Context.MODE_PRIVATE);
            return normalizePreset(prefs.getString(KEY_PRESET, PRESET_OFF));
        } catch (Throwable error) {
            Log.w(TAG, "load preset failed", error);
            return PRESET_OFF;
        }
    }
}
