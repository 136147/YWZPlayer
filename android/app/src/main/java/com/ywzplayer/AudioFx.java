package com.ywzplayer;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioManager;
import android.media.audiofx.Equalizer;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.lang.ref.WeakReference;

import androidx.annotation.Nullable;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;

/**
 * 播放音效（音色）控制器。
 *
 * <p>实现方式：ExoPlayer 走 AudioTrack 出声，AudioTrack 的 audio session 就是我们自己能控制的
 * 会话 ID。这里先生成一个会话 ID 交给 ExoPlayer（setAudioSessionId），再把系统自带的
 * {@link Equalizer} 挂到同一个会话上，于是「音色 = 一组固定 EQ 增益曲线」。
 *
 * <p>为什么不用 DspAudioProcessor/自定义 Processor：那需要替换 ExoPlayer 的 audio sink，改动面和
 * 风险都大；系统 EQ 只对「我们自己的播放」生效，不影响其他 App，也不会改动播放状态机。
 *
 * <p>失败降级：个别机型/系统不支持 AudioEffect（或者 EQ 挂不上会话），此时所有方法静默失败，
 * JS 侧拿到 false 后只提示「当前设备不支持音效」，播放不受影响。
 */
final class AudioFx {

    private static final String TAG = "YWZAudioFx";
    private static final String PREFS_NAME = "ywz_audio_fx";
    private static final String KEY_PRESET = "preset";

    /** 原声：不做任何处理（EQ 关闭）。 */
    static final String PRESET_OFF = "off";

    /** 可选音色 id，顺序与 JS 侧 TonePreset 一致。 */
    static final String[] PRESET_IDS = {
        PRESET_OFF, "pop", "classical", "metal", "vocal", "bass", "treble"
    };

    private static final String[] PRESET_LABELS = {
        "原声", "流行", "古典", "金属", "人声", "重低音", "清亮"
    };

    /** 五个锚点频率（Hz），每套音色给这五段各一个增益（dB）。 */
    private static final float[] ANCHOR_FREQS = {60f, 250f, 1000f, 4000f, 15000f};

    /** 与 PRESET_IDS 一一对应的 5 段增益（dB）。 */
    private static final float[][] PRESET_GAINS = {
        // 原声（理论上不会用到，保留占位）
        {0f, 0f, 0f, 0f, 0f},
        // 流行：低频略抬、中频干净、高频加亮
        {1.5f, 0.5f, 0f, 1.5f, 1.5f},
        // 古典：整体温润，高频延展
        {2f, 1f, 0.5f, 1.5f, 2f},
        // 金属：低频猛、中频挖空、高频炸
        {4f, 1f, -2f, 2f, 3.5f},
        // 人声：削低频、提中频（2~5kHz 附近靠 4k 锚点）
        {-2f, 0f, 3f, 2.5f, 0.5f},
        // 重低音：低频大幅提升
        {6f, 3f, 0.5f, 0f, -1f},
        // 清亮：高频提升
        {-1f, 0f, 1f, 3f, 4f},
    };

    private static final Object LOCK = new Object();

    /**
     * 挂 EQ 的补挂重试：AudioTrack 可能晚于 ExoPlayer 实例创建，早挂失败后要再试几次。
     *
     * <p>要抢在「起播淡入」的 240ms 窗口内补挂成功（见 {@link #FADE_IN_MS}）：以前是 400ms 才补，
     * 那时已经出声，AudioEffect 在播放中途被启用会有台阶——真机反馈「启动后播第一声破音」。
     */
    private static final long[] RETRY_DELAYS_MS = {60L, 140L, 260L, 600L, 1500L};
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /**
     * 起播淡入时长：ExoPlayer 起播是「第一帧直接全音量」的硬切，真机听感就是开头一声爆音；
     * 顺带把中途补挂 EQ 的那点台阶也掩在这个窗口里。
     */
    private static final long FADE_IN_MS = 240L;
    private static final long FADE_STEP_MS = 20L;
    /** 只有从头开始（起播/切歌后）才淡入；从中段继续播放不淡入，避免听起来像掉音量。 */
    private static final long FADE_IN_TRIGGER_MS = 1200L;

    /**
     * 切换音色时把各频段从当前增益平滑过渡到目标增益的时长。
     * 直接一步跳变会让 EQ 在音频采样上产生台阶（真机反馈「从其他音色切回原声会破音」，
     * 一部分是突变造成的爆音，另一部分是提升频段后信号超 0dBFS 的削波）。
     */
    private static final long SWITCH_RAMP_MS = 180L;
    private static final long SWITCH_RAMP_STEP_MS = 20L;

    /** 每次切换音色 +1，旧的渐变任务发现 token 变了就自行停止，避免几次快速点击互相打架。 */
    private static int rampToken = 0;

    /** 起播淡入的 token：暂停/销毁/重新起播时 +1，旧任务自行停止，避免把音量卡在 0。 */
    private static int fadeToken = 0;

    /** 当前 ExoPlayer 实例（起播淡入要改它的 volume；视频视图销毁后置空）。 */
    @Nullable
    private static WeakReference<ExoPlayer> playerRef;

    @Nullable
    private static Context appContext;
    private static int sessionId = 0;
    private static int attachedSession = 0;
    @Nullable
    private static Equalizer equalizer;
    private static String cachedPreset = PRESET_OFF;
    private static boolean loadedFromPrefs = false;

    private AudioFx() {}

    // ---------------------------------------------------------------- 生命周期

    /** 在 Application.onCreate 里尽早调用，后面挂 EQ / 读偏好都要 App Context。 */
    static void init(@Nullable Context context) {
        synchronized (LOCK) {
            if (appContext == null && context != null) {
                appContext = context.getApplicationContext();
            }
            if (!loadedFromPrefs && appContext != null) {
                cachedPreset = readPresetLocked(appContext);
                loadedFromPrefs = true;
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
     * @return true 表示当前这台设备上 EQ 确实可用（音色已生效）；false 表示设备/系统不支持。
     */
    static boolean setPreset(@Nullable Context context, @Nullable String preset) {
        synchronized (LOCK) {
            init(context);
            String normalized = normalizePreset(preset);
            cachedPreset = normalized;
            loadedFromPrefs = true;
            if (appContext != null) {
                try {
                    SharedPreferences prefs = appContext.getSharedPreferences(
                            PREFS_NAME, Context.MODE_PRIVATE);
                    prefs.edit().putString(KEY_PRESET, normalized).apply();
                } catch (Throwable error) {
                    Log.w(TAG, "save preset failed", error);
                }
            }
            if (equalizer == null) {
                // 用户先点了音色、播放器还没出声：这里当场补挂一次，挂不上再交给补挂重试
                attachLocked(ensureSessionIdLocked());
            } else {
                applyPresetLocked(true);
            }
            return equalizer != null;
        }
    }

    // ---------------------------------------------------------------- ExoPlayer 接入

    /**
     * ExoPlayer 实例创建时调用：把 App 的会话 ID 交给播放器，并把 EQ 挂上去。
     * 之后每次会话 ID 变化（重建 audio sink）都会重新挂载。
     */
    static void bindPlayer(@Nullable ExoPlayer player) {
        if (player == null) {
            return;
        }
        synchronized (LOCK) {
            playerRef = new WeakReference<>(player);
            int session = ensureSessionIdLocked();
            if (session > 0) {
                try {
                    player.setAudioSessionId(session);
                } catch (Throwable error) {
                    Log.w(TAG, "setAudioSessionId failed", error);
                }
                attachLocked(session);
            }
        }
        try {
            player.addListener(new Player.Listener() {
                @Override
                public void onAudioSessionIdChanged(int audioSessionId) {
                    synchronized (LOCK) {
                        attachLocked(audioSessionId);
                    }
                }

                /**
                 * 起播 → 淡入（消掉 ExoPlayer 第一帧硬切的爆音）；暂停 → 立即撤掉淡入并复位音量，
                 * 免得任务被中断后音量停在 0。
                 */
                @Override
                public void onIsPlayingChanged(boolean isPlaying) {
                    if (isPlaying) {
                        startFadeIn(player);
                    } else {
                        cancelFadeIn(player, true);
                    }
                }
            });
        } catch (Throwable error) {
            Log.w(TAG, "add player listener failed", error);
        }
        // AudioTrack 可能还没建好，早挂 EQ 会失败；补挂几次（尽量落在淡入窗口内），直到挂上为止
        for (long delay : RETRY_DELAYS_MS) {
            MAIN.postDelayed(new Runnable() {
                @Override
                public void run() {
                    synchronized (LOCK) {
                        if (equalizer == null) {
                            attachLocked(ensureSessionIdLocked());
                        }
                    }
                }
            }, delay);
        }
    }

    /**
     * ExoPlayer 实例销毁时调用：AudioTrack 跟着销毁，老的 Equalizer 句柄不能再复用，
     * 先释放，等下一个实例创建时用同一个会话 ID 重新挂。
     */
    static void unbindPlayer() {
        synchronized (LOCK) {
            ExoPlayer current = playerRef != null ? playerRef.get() : null;
            cancelFadeIn(current, true);
            playerRef = null;
            releaseLocked();
        }
    }

    // ---------------------------------------------------------------- 起播淡入

    /** 从头起播时把音量从 0 线性推到 1；中段继续播放/拖动后播放不淡入。 */
    private static void startFadeIn(ExoPlayer player) {
        if (player == null) {
            return;
        }
        long positionMs;
        try {
            positionMs = Math.max(0L, player.getCurrentPosition());
        } catch (Throwable error) {
            return;
        }
        if (positionMs > FADE_IN_TRIGGER_MS) {
            return;
        }
        final int token;
        synchronized (LOCK) {
            token = ++fadeToken;
        }
        try {
            player.setVolume(0f);
        } catch (Throwable ignored) {
            return;
        }
        writeDiag("fade-in pos=" + positionMs);
        final int steps = Math.max(1, (int) (FADE_IN_MS / FADE_STEP_MS));
        for (int step = 1; step <= steps; step++) {
            final float volume = (float) step / steps;
            MAIN.postDelayed(new Runnable() {
                @Override
                public void run() {
                    synchronized (LOCK) {
                        if (token != fadeToken) {
                            return;
                        }
                    }
                    try {
                        player.setVolume(volume);
                    } catch (Throwable ignored) {
                        // 播放器已释放
                    }
                }
            }, FADE_STEP_MS * step);
        }
    }

    /** 作废未跑的淡入任务；restoreVolume=true 时把音量复位到 1，避免停在 0 变哑。 */
    private static void cancelFadeIn(@Nullable ExoPlayer player, boolean restoreVolume) {
        fadeToken++;
        if (!restoreVolume || player == null) {
            return;
        }
        try {
            player.setVolume(1f);
        } catch (Throwable ignored) {
            // 播放器已释放
        }
    }

    private static void writeDiag(String message) {
        Context context;
        synchronized (LOCK) {
            context = appContext;
        }
        if (context != null) {
            DiagModule.write(context, "audiofx", message);
        }
    }

    // ---------------------------------------------------------------- 内部实现

    private static String normalizePreset(@Nullable String preset) {
        if (preset == null) {
            return PRESET_OFF;
        }
        String value = preset.trim();
        for (String id : PRESET_IDS) {
            if (id.equals(value)) {
                return id;
            }
        }
        return PRESET_OFF;
    }

    private static String readPresetLocked(Context context) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            return normalizePreset(prefs.getString(KEY_PRESET, PRESET_OFF));
        } catch (Throwable error) {
            Log.w(TAG, "read preset failed", error);
            return PRESET_OFF;
        }
    }

    private static int ensureSessionIdLocked() {
        if (sessionId > 0) {
            return sessionId;
        }
        if (appContext == null) {
            return 0;
        }
        try {
            AudioManager manager =
                    (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
            if (manager != null) {
                sessionId = manager.generateAudioSessionId();
            }
        } catch (Throwable error) {
            Log.w(TAG, "generateAudioSessionId failed", error);
        }
        if (sessionId <= 0) {
            sessionId = 0;
            Log.w(TAG, "no usable audio session id");
        } else {
            Log.i(TAG, "audio session id=" + sessionId);
        }
        return sessionId;
    }

    private static void attachLocked(int session) {
        if (session <= 0 || appContext == null) {
            return;
        }
        if (equalizer != null && attachedSession == session) {
            return;
        }
        releaseLocked();
        attachedSession = session;
        try {
            Equalizer next = new Equalizer(0, session);
            equalizer = next;
            applyPresetLocked(false);
            Log.i(TAG, "equalizer attached session=" + session
                    + " bands=" + next.getNumberOfBands()
                    + " preset=" + cachedPreset);
            writeDiag("eq-attach ok session=" + session + " preset=" + cachedPreset);
        } catch (Throwable error) {
            equalizer = null;
            attachedSession = 0;
            Log.w(TAG, "equalizer unavailable on session " + session, error);
            writeDiag("eq-attach fail session=" + session + " error=" + error);
        }
    }

    /**
     * 把当前 cachedPreset 落到 EQ 上。
     *
     * <p>两个防破音处理：
     * <ul>
     *   <li>「原声」不再把 EQ 关掉（setEnabled(false)），而是把各频段放平到 0dB 并保持启用。
     *       真机上开关 AudioEffect 本身就有台阶/爆音，部分机型关掉后旧增益仍残留；放平曲线等价于原声。</li>
     *   <li>每套音色统一减去「最大提升量」当预增益（preamp），避免提升段叠加原曲峰值超过 0dBFS 造成削波破音。</li>
     * </ul>
     */
    private static void applyPresetLocked(boolean smooth) {
        Equalizer fx = equalizer;
        if (fx == null) {
            return;
        }
        try {
            short[] range = fx.getBandLevelRange();
            int bands = fx.getNumberOfBands();
            if (bands <= 0) {
                return;
            }
            float[] gains = PRESET_OFF.equals(cachedPreset) ? null : gainsForLocked(cachedPreset);
            float maxBoost = 0f;
            if (gains != null) {
                for (float gain : gains) {
                    maxBoost = Math.max(maxBoost, gain);
                }
            }
            short[] target = new short[bands];
            for (short band = 0; band < bands; band++) {
                int millibels = 0;
                try {
                    if (gains != null) {
                        float freqHz = fx.getCenterFreq(band) / 1000f;
                        millibels = Math.round((interpolateGain(gains, freqHz) - maxBoost) * 100f);
                    }
                } catch (Throwable bandError) {
                    Log.w(TAG, "getCenterFreq failed band=" + band, bandError);
                }
                if (range != null && range.length >= 2) {
                    millibels = Math.max(range[0], Math.min(range[1], millibels));
                }
                target[band] = (short) millibels;
            }
            // 先启用再改增益：禁用态下直接改频段再启用，部分机型会先按旧增益出一次声
            fx.setEnabled(true);
            rampToken++;
            if (!smooth) {
                for (short band = 0; band < bands; band++) {
                    try {
                        fx.setBandLevel(band, target[band]);
                    } catch (Throwable bandError) {
                        Log.w(TAG, "setBandLevel failed band=" + band, bandError);
                    }
                }
                logPresetLocked(fx, maxBoost, bands);
                return;
            }
            short[] from = new short[bands];
            for (short band = 0; band < bands; band++) {
                try {
                    from[band] = fx.getBandLevel(band);
                } catch (Throwable bandError) {
                    from[band] = 0;
                }
            }
            startRampLocked(fx, from, target, rampToken);
            logPresetLocked(fx, maxBoost, bands);
        } catch (Throwable error) {
            Log.w(TAG, "apply preset failed preset=" + cachedPreset, error);
            try {
                fx.setEnabled(false);
            } catch (Throwable ignored) {
                // 设备彻底不支持时到此为止
            }
        }
    }

    /** 各频段从 from 线性过渡到 to；token 不一致（又切了音色 / 已释放）就停。 */
    private static void startRampLocked(Equalizer fx, short[] from, short[] to, int token) {
        final int steps = Math.max(1, (int) (SWITCH_RAMP_MS / SWITCH_RAMP_STEP_MS));
        MAIN.postDelayed(new Runnable() {
            private int step = 0;

            @Override
            public void run() {
                synchronized (LOCK) {
                    if (token != rampToken || equalizer != fx) {
                        return;
                    }
                    step++;
                    float ratio = Math.min(1f, step / (float) steps);
                    int bands = Math.min(from.length, to.length);
                    for (short band = 0; band < bands; band++) {
                        short value = (short) Math.round(from[band] + (to[band] - from[band]) * ratio);
                        try {
                            fx.setBandLevel(band, value);
                        } catch (Throwable bandError) {
                            Log.w(TAG, "ramp setBandLevel failed band=" + band, bandError);
                        }
                    }
                    if (step < steps) {
                        MAIN.postDelayed(this, SWITCH_RAMP_STEP_MS);
                    }
                }
            }
        }, SWITCH_RAMP_STEP_MS);
    }

    /** 每次切换音色写一条诊断日志（预增益/频段毫贝），真机复现「破音」时可对照排查。 */
    private static void logPresetLocked(Equalizer fx, float maxBoost, int bands) {
        if (appContext == null) {
            return;
        }
        StringBuilder curve = new StringBuilder();
        for (short band = 0; band < bands; band++) {
            try {
                if (band > 0) {
                    curve.append('/');
                }
                curve.append(fx.getBandLevel(band));
            } catch (Throwable ignored) {
                // 读不到就不写
            }
        }
        DiagModule.write(appContext, "fx", "preset=" + cachedPreset
                + " preamp=-" + maxBoost + "dB"
                + " bands=" + bands
                + " mB=" + curve);
        Log.i(TAG, "preset=" + cachedPreset + " preamp=-" + maxBoost + "dB bands=" + bands);
    }

    @Nullable
    private static float[] gainsForLocked(String preset) {
        for (int i = 0; i < PRESET_IDS.length; i++) {
            if (PRESET_IDS[i].equals(preset)) {
                return PRESET_GAINS[i];
            }
        }
        return null;
    }

    /**
     * 把 5 段锚点增益按频率线性插值到设备实际的 EQ 频段上。
     * 低于 60Hz / 高于 15kHz 的频段直接取端点值。
     */
    private static float interpolateGain(float[] gains, float freqHz) {
        if (freqHz <= ANCHOR_FREQS[0]) {
            return gains[0];
        }
        int last = ANCHOR_FREQS.length - 1;
        if (freqHz >= ANCHOR_FREQS[last]) {
            return gains[last];
        }
        for (int i = 1; i <= last; i++) {
            if (freqHz <= ANCHOR_FREQS[i]) {
                float low = ANCHOR_FREQS[i - 1];
                float high = ANCHOR_FREQS[i];
                float ratio = (freqHz - low) / (high - low);
                return gains[i - 1] + (gains[i] - gains[i - 1]) * ratio;
            }
        }
        return gains[last];
    }

    private static void releaseLocked() {
        rampToken++;
        Equalizer fx = equalizer;
        equalizer = null;
        attachedSession = 0;
        if (fx != null) {
            try {
                fx.setEnabled(false);
            } catch (Throwable ignored) {
                // 忽略
            }
            try {
                fx.release();
            } catch (Throwable ignored) {
                // 忽略
            }
        }
    }

    // ---------------------------------------------------------------- 调试辅助

    static String describePresets() {
        StringBuilder builder = new StringBuilder();
        for (int i = 0; i < PRESET_IDS.length; i++) {
            if (i > 0) {
                builder.append(',');
            }
            builder.append(PRESET_IDS[i]).append(':').append(PRESET_LABELS[i]);
        }
        return builder.toString();
    }
}
