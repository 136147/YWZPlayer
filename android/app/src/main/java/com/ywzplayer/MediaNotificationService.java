package com.ywzplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.SystemClock;

// MediaSession 兼容层仍以 android.support.v4.media 包名发布在 androidx.media:media
// 的 aar 里（未被搬进 androidx.media.session），因此直接引用这些类即可，
// 不需要 jetifier；后续迁移 Media3 的 MediaSession 需要真正的 Player 实例，另行立项。
import androidx.core.app.NotificationCompat;
import androidx.core.graphics.drawable.IconCompat;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import java.io.InputStream;
import java.lang.ref.WeakReference;

/**
 * 通知栏 / 锁屏 媒体控制卡片（MediaSessionCompat + MediaStyle）。
 *
 * 设计：RN 的音频播放器仍在 JS 侧（react-native-video），本服务只负责两件事：
 * 1) 以前台服务的方式常驻一张媒体通知（保证后台播放不被杀、通知栏常显）；
 * 2) 把通知栏 / 锁屏上的 播放、暂停、上一首、下一首 动作通过 DeviceEventEmitter 抛给 JS 执行。
 */
public class MediaNotificationService extends Service {

    static final String CHANNEL_ID = "ywz_playback";
    static final int NOTIFICATION_ID = 4201;

    static final String EXTRA_TITLE = "title";
    static final String EXTRA_ARTIST = "artist";
    static final String EXTRA_ALBUM = "album";
    static final String EXTRA_ARTWORK = "artworkUri";
    static final String EXTRA_URI = "uri";
    static final String EXTRA_PLAYING = "playing";
    static final String EXTRA_POSITION = "positionMs";
    static final String EXTRA_DURATION = "durationMs";
    static final String EXTRA_APP_STATE = "appState";

    private static WeakReference<MediaNotificationService> live = new WeakReference<>(null);

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaSessionCompat session;
    private Bundle lastState = new Bundle();
    // 封面解码是这里最贵的操作：位置每 ~800ms 同步一次，必须按 uri 缓存，否则会不停解码
    private String cachedArtworkUri = "";
    private Bitmap cachedArtworkBitmap;
    private Bitmap cachedIconBitmap;
    // 只在 播放/暂停 真正切换时才重建通知，位置更新交给 MediaSession 外推
    private Boolean notifiedPlaying = null;

    // 音频焦点改由本服务管理。RNV 在后台 requestAudioFocus 被系统拒绝时会把 playWhenReady
    // 保持为 false，表现为「通知栏在走进度却没声音」；这里拿到焦点只是礼貌声明，拿不到也绝不阻止播放。
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean hasAudioFocus = false;
    private boolean pausedForFocus = false;
    private long lastFocusAttemptAt = 0L;

    /** 当前曲目 uri：后台 React 提交被挂起时，用它直接让播放器换源。 */
    private String currentUri = null;
    /**
     * 最近一次真正「打过原生桥」的 uri。
     *
     * currentUri 是通知栏记账值（JS 一上报就更新），nativeUri 是播放器实际被要求换去的源。
     * 后台连点/回到前台 flush 时，同一首可能被记账和桥各换一次；靠它去重，避免对同一首
     * 再 setSrc 一次（rnv 会因此重新 prepare：表现为「切歌后顿一下 / 进 App 后没声音」）。
     */
    private String nativeUri = null;
    /** 最近一次打桥的时刻（elapsedRealtime）：nativeUri 去重只在最近这段时间内生效。 */
    private long nativeUriAt = 0L;
    /** 最近一次 JS 上报的 App 状态；只有非 active 才做「延迟换源」兜底。 */
    private String lastAppState = null;
    /** 最近一次确认“系统层真的在出声”的时刻（elapsedRealtime）。 */
    private long lastMusicActiveAt = 0L;
    private long lastForceReloadAt = 0L;
    /** 已经排进主线程队列、还没执行的「延迟换源」任务，回前台要能撤销。 */
    private Runnable pendingReload = null;
    /**
     * JS 已切到新曲、播放器还没真正出声（初始化/缓冲中）。
     * 这段时间 MediaSession 必须保持 PAUSED：否则系统按 speed=1 把进度条提前往外推，
     * 等真正开始播放时进度又被拉回 0，看起来就是「歌还没播，进度条先动了一下」。
     */
    private boolean awaitingStart = false;
    /** 最近一次「通知栏切歌」的时刻；切歌后短时间内到达的旧曲进度直接丢掉。 */
    private long lastSwitchAt = 0L;
    private final AudioManager.OnAudioFocusChangeListener focusListener =
            change -> mainHandler.post(() -> handleFocusChange(change));

    /** JS 入口：服务已跑就只刷新状态，没跑才启动。 */
    public static void post(Context context, Bundle state) {
        MediaNotificationService service = live.get();
        if (service != null) {
            service.mainHandler.post(() -> service.applyState(state));
            return;
        }
        Intent intent = new Intent(context, MediaNotificationService.class);
        intent.putExtras(state);
        try {
            DiagModule.write(context, "svc:start", "startForegroundService sdk=" + Build.VERSION.SDK_INT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Exception e) {
            DiagModule.write(context, "svc:start-fail", String.valueOf(e));
            // Android 12+ 后台不允许启动前台服务时安静忽略，下次回到前台再更新
        }
    }

    /** JS 高频调用：只同步播放位置，保证通知栏/锁屏进度与播放界面一致。 */
    public static void postProgress(long positionMs, long durationMs, boolean isPlaying) {
        MediaNotificationService service = live.get();
        if (service == null) {
            return;
        }
        service.mainHandler.post(() -> service.applyProgress(positionMs, durationMs, isPlaying));
    }

    /**
     * JS 入口：后台换源，并登记「当前曲目」到服务持有的状态副本。
     *
     * 后台时 React 的 {@code <Video source>} 提交会被挂起，换源只有这一个入口真正生效。
     * 服务换完源后把自己的副本广播出去（YWZPlaybackState），JS 回读/订阅同一份数据，
     * 通知栏、播放页与实际音频不再各存一份。
     */
    static void switchSource(String uri) {
        MediaNotificationService service = live.get();
        if (service == null) {
            NativeVideoBridge.forceReload(MediaNotificationModule.getStaticContext(), uri);
            return;
        }
        service.mainHandler.post(() -> service.applySwitchSource(uri));
    }

    /** 服务持有的播放状态副本（JS 回读用；没起来时返回 null）。 */
    static Bundle currentState() {
        MediaNotificationService service = live.get();
        return service == null ? null : new Bundle(service.lastState);
    }

    /**
     * 桌面歌词开关/锁定状态变化后重建通知，让「词」按钮的文案跟着变。
     * 服务没起来自然没有通知可刷，直接忽略。
     */
    static void refreshNotification() {
        MediaNotificationService service = live.get();
        if (service == null) {
            return;
        }
        service.mainHandler.post(() -> {
            NotificationManager manager =
                    (NotificationManager) service.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.notify(NOTIFICATION_ID, service.buildNotification());
            }
        });
    }

    private void applySwitchSource(String uri) {
        if (uri == null || uri.isEmpty()) {
            return;
        }
        // 已经换过这首歌（服务自己的 1.5s 兜底先换的、或连点重试又发一次）：
        // 直接跳过。再 setSrc 一次会让播放器重新 prepare，声音会断一下。
        long now = SystemClock.elapsedRealtime();
        if (isBackground() && uri.equals(nativeUri) && now - nativeUriAt < 8000L) {
            lastState.putString(EXTRA_URI, uri);
            currentUri = uri;
            DiagModule.write(this, "svc:switch-skip", "same-native-uri");
            return;
        }
        boolean playing = lastState.getBoolean(EXTRA_PLAYING, false);
        currentUri = uri;
        nativeUri = uri;
        nativeUriAt = now;
        lastState.putString(EXTRA_URI, uri);
        lastSwitchAt = SystemClock.elapsedRealtime();
        if (playing) {
            // 新歌还没出声：先锁住会话进度，等真实进度到达再放出
            awaitingStart = true;
        }
        NativeVideoBridge.forceReload(MediaNotificationModule.getStaticContext(), uri);
        DiagModule.write(this, "svc:switch-src", "uri=" + uri + " playing=" + playing);
        emitPlaybackState();
    }

    private void emitPlaybackState() {
        String uri = currentUri;
        if (uri == null || uri.isEmpty()) {
            return;
        }
        MediaNotificationModule.emitPlaybackState(
                uri,
                lastState.getBoolean(EXTRA_PLAYING, false),
                Math.max(0L, lastState.getLong(EXTRA_POSITION, 0L)),
                Math.max(0L, lastState.getLong(EXTRA_DURATION, 0L)));
    }

    /**
     * 通知栏点上一首/下一首的瞬间调用：把媒体状态标成“暂停”。
     *
     * 切歌时原生播放器已经被暂停（见 NativeVideoBridge.setPaused），但 MediaSession 仍停在
     * STATE_PLAYING + speed 1f，系统会照常外推进度条 → 看起来“歌曲暂停了，进度条还在走”。
     * 这里同步把 PlaybackState 改成 PAUSED、刷新通知；新歌曲真正开始播放时，
     * JS 的下一次 applyState/applyProgress 会再把状态改回 playing。
     */
    static void markSwitchingPaused() {
        MediaNotificationService service = live.get();
        if (service == null) {
            return;
        }
        service.mainHandler.post(service::applySwitchingPaused);
    }

    private void applySwitchingPaused() {
        long position = Math.max(0L, lastState.getLong(EXTRA_POSITION, 0L));
        // 不要写 EXTRA_PLAYING=false：那是 JS 的播放意图，只用来记账通知栏状态。
        // 以前在这里写 false，JS 对表时会把「在播」采纳成暂停 → paused=true → 声音被掐掉
        // （用户反馈的「通知栏切下一首后回到 App 没声音」）。会话状态由下面 applyPlaybackState 管。
        // 新歌还没开始出声：锁住会话状态，等真实进度（>0）到达再放出
        awaitingStart = true;
        lastSwitchAt = SystemClock.elapsedRealtime();
        notifiedPlaying = false;
        applyPlaybackState(position, false);
        NotificationManager manager =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.notify(NOTIFICATION_ID, buildNotification());
        }
        DiagModule.write(this, "svc:switch-paused", "pos=" + position);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        live = new WeakReference<>(this);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        ensureChannel();
        ensureSession();
        // 桌面歌词悬浮窗寄宿在本服务里：服务一起就按持久化开关恢复
        DesktopLyricsController.attach(this);
        mainHandler.postDelayed(heartbeat, 3000);
    }

    /** 诊断心跳：isMusicActive=false 说明系统层根本没在出声（冻结/静音/未播）。 */
    private final Runnable heartbeat = new Runnable() {
        @Override
        public void run() {
            try {
                boolean musicActive = audioManager != null && audioManager.isMusicActive();
                boolean playing = lastState.getBoolean(EXTRA_PLAYING, false);
                long now = SystemClock.elapsedRealtime();
                if (musicActive) {
                    lastMusicActiveAt = now;
                }
                DiagModule.write(MediaNotificationService.this, "svc:tick",
                        "musicActive=" + musicActive
                                + " playing=" + playing
                                + " focus=" + hasAudioFocus
                                + " pausedForFocus=" + pausedForFocus
                                + " uri=" + currentUri);
                // 副本自检：JS 侧那个「连点合并 300ms 尾部换源」的定时器在后台会被系统冻结
                // （或被下一次点击覆盖掉），结果就是通知栏/JS 已经切到新曲、原生还在放上一首
                // ——用户复现的「通知栏显示的歌和实际在播的不是同一首」。
                // 这里以服务侧记录的「应该播哪首」为准，发现和原生最后换到的不是同一首就补一次。
                if (isBackground()
                        && currentUri != null
                        && !currentUri.isEmpty()
                        && nativeUri != null
                        && !currentUri.equals(nativeUri)
                        && !awaitingStart
                        && now - lastSwitchAt > 1500L
                        && now - nativeUriAt > 1500L) {
                    DiagModule.write(MediaNotificationService.this, "svc:uri-heal",
                            "want=" + currentUri + " native=" + nativeUri);
                    switchSource(currentUri);
                }
                // App 在后台时 RN 的挂载提交会被挂起：JS 已经切到下一首，原生播放器却还停在
                // 上一首（或什么都没放）。这里发现「应该在播、却持续没有声音」就直接调用原生桥换源。
                if (playing
                        && currentUri != null
                        && !currentUri.isEmpty()
                        && !musicActive
                        && !pausedForFocus
                        && !awaitingStart
                        && isBackground()
                        && lastMusicActiveAt > 0
                        && now - lastMusicActiveAt > 4000L
                        && now - lastForceReloadAt > 8000L) {
                    lastForceReloadAt = now;
                    nativeUri = currentUri;
                    nativeUriAt = now;
                    DiagModule.write(MediaNotificationService.this, "svc:reload",
                            "silent " + (now - lastMusicActiveAt) + "ms uri=" + currentUri);
                    NativeVideoBridge.forceReload(
                            MediaNotificationModule.getStaticContext(), currentUri);
                }
            } catch (Exception ignored) {
                // ignore
            }
            mainHandler.postDelayed(this, 3000);
        }
    };

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Bundle state = intent != null && intent.getExtras() != null ? intent.getExtras() : null;
        if (state == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        applyState(state);
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
        DiagModule.write(this, "svc:fg",
                "startForeground ok playing=" + lastState.getBoolean(EXTRA_PLAYING, false));
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(heartbeat);
        cancelPendingReload();
        DesktopLyricsController.detach();
        live = new WeakReference<>(null);
        pausedForFocus = false;
        abandonAudioFocus();
        if (session != null) {
            session.setActive(false);
            session.release();
            session = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "播放控制", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("在通知栏与锁屏上控制 YWZPlayer 播放");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.setLockscreenVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(channel);
    }

    private void ensureSession() {
        if (session != null) {
            return;
        }
        session = new MediaSessionCompat(this, "YWZPlayer");
        session.setFlags(MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS
                | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS);
        session.setActive(true);
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        session.setSessionActivity(PendingIntent.getActivity(this, 0, openIntent, piFlags));
        session.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                MediaNotificationModule.dispatch("play");
            }

            @Override
            public void onPause() {
                MediaNotificationModule.dispatch("pause");
            }

            @Override
            public void onSkipToNext() {
                MediaNotificationModule.dispatch("next");
            }

            @Override
            public void onSkipToPrevious() {
                MediaNotificationModule.dispatch("prev");
            }

            @Override
            public void onStop() {
                MediaNotificationModule.dispatch("stop");
            }

            @Override
            public void onSeekTo(long pos) {
                // SystemUI 媒体卡拖动进度条：同样回传给 JS，由 JS 统一 seek
                MediaNotificationModule.dispatch("seek:" + pos);
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                // Android 13+ 的媒体卡不再渲染通知里的第 4 个按钮，只认会话自定义动作
                if (MediaNotificationReceiver.ACTION_DESKTOP_LYRICS.equals(action)) {
                    DesktopLyricsController.onNotificationAction(MediaNotificationService.this);
                }
            }
        });
    }

    /** 曲目切换后的一次性换源兜底（后台 React 挂载提交被挂起时生效）。 */
    private void scheduleReload(final String uri) {
        cancelPendingReload();
        pendingReload =
                new Runnable() {
                    @Override
                    public void run() {
                        pendingReload = null;
                        if (uri == null || !uri.equals(currentUri)) {
                            return;
                        }
                        // 排队这 1.5 秒里 App 可能已经回到前台：前台提交是即时的，
                        // 再换一次源就是二次初始化（切歌/冷启动后「又从头播」）
                        if (!isBackground()) {
                            DiagModule.write(
                                    MediaNotificationService.this, "svc:reload-skip",
                                    "foreground uri=" + uri);
                            return;
                        }
                        long now = SystemClock.elapsedRealtime();
                        if (now - lastForceReloadAt < 2000L) {
                            return;
                        }
                        if (uri.equals(nativeUri) && now - nativeUriAt < 8000L) {
                            DiagModule.write(
                                    MediaNotificationService.this, "svc:reload-skip",
                                    "same-native-uri uri=" + uri);
                            return;
                        }
                        lastForceReloadAt = now;
                        nativeUri = uri;
                        nativeUriAt = now;
                        DiagModule.write(
                                MediaNotificationService.this, "svc:reload", "uri-change uri=" + uri);
                        NativeVideoBridge.forceReload(
                                MediaNotificationModule.getStaticContext(), uri);
                    }
                };
        mainHandler.postDelayed(pendingReload, 1500);
    }

    private void cancelPendingReload() {
        if (pendingReload != null) {
            mainHandler.removeCallbacks(pendingReload);
            pendingReload = null;
        }
    }

    /** 只有明确的 background/inactive 才算后台；未知状态一律当作前台，宁可不兜底也别二次初始化。 */
    private boolean isBackground() {
        return "background".equals(lastAppState) || "inactive".equals(lastAppState);
    }

    private void applyState(Bundle state) {
        boolean wasPlaying = lastState.getBoolean(EXTRA_PLAYING, false);
        lastState = state;
        ensureSession();
        String title = state.getString(EXTRA_TITLE, "");
        String artist = state.getString(EXTRA_ARTIST, "");
        String album = state.getString(EXTRA_ALBUM, "");
        String artwork = state.getString(EXTRA_ARTWORK, "");
        boolean playing = state.getBoolean(EXTRA_PLAYING, false);
        long position = Math.max(0L, state.getLong(EXTRA_POSITION, 0L));
        long duration = Math.max(0L, state.getLong(EXTRA_DURATION, 0L));
        String uri = state.getString(EXTRA_URI, "");
        String appState = state.getString(EXTRA_APP_STATE, "");
        if (appState != null && !appState.isEmpty()) {
            lastAppState = appState;
        }
        String previousUri = currentUri;
        currentUri = uri == null || uri.isEmpty() ? null : uri;
        boolean uriChanged = currentUri != null && !currentUri.equals(previousUri);
        if (uriChanged) {
            // 换曲：播放器还在初始化/缓冲，先冻结会话进度，等 applyProgress 收到真实进度再放出
            if (playing) {
                awaitingStart = true;
            }
        } else if (!playing) {
            awaitingStart = false;
        }
        boolean inBackground = isBackground();
        if (!inBackground) {
            // 回到前台：撤掉还没执行的换源兜底。前台提交是即时的，
            // 再换一次源会让播放器二次初始化 → 切歌/进入播放页时「又从头播一遍」
            cancelPendingReload();
            // 前台由 React 的 <Video source> 提交换源：记一份，后台兜底时据此去重
            nativeUri = currentUri;
            nativeUriAt = SystemClock.elapsedRealtime();
        }
        if (currentUri != null && uriChanged && inBackground) {
            // 曲目变了：RN 在后台会挂起挂载提交，JS 换了 source 原生却还停在上一首，
            // 这里延迟一点点直接让原生播放器换源。前台不能做——前台提交是即时的，
            // 再换一次源会让播放器二次初始化，表现为切歌后又一次闪动/重头播。
            // 重复调用由 nativeUri 去重（JS 的 bridge 若已换过同一首，这里会 skip）。
            scheduleReload(currentUri);
        }
        if (playing && !wasPlaying) {
            // 刚开始播放：给系统 4 秒出声时间，避免心跳把「刚起播」误判成「没声音」
            lastMusicActiveAt = SystemClock.elapsedRealtime();
        }

        MediaMetadataCompat.Builder metadata = new MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
                .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration);
        Bitmap artworkBitmap = loadArtwork(artwork);
        if (artworkBitmap != null) {
            metadata.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artworkBitmap);
            metadata.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, artworkBitmap);
        }
        session.setMetadata(metadata.build());

        applyPlaybackState(position, playing && !awaitingStart);
        syncAudioFocus(playing);
        // 换曲/暂停时校准桌面歌词的基准位置，避免新歌词配旧进度
        DesktopLyricsController.onProgress(position, duration, playing);

        NotificationManager manager =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            notifiedPlaying = playing;
            manager.notify(NOTIFICATION_ID, buildNotification());
        }
        // 曲目/播放态变了才广播：让 JS 手里的那份与服务副本对表
        if (uriChanged || playing != wasPlaying) {
            emitPlaybackState();
        }
    }

    /** 只更新 MediaSession 的播放位置：系统据此平滑外推进度，不必重建通知。 */
    private void applyProgress(long positionMs, long durationMs, boolean isPlaying) {
        if (session == null) {
            return;
        }
        if (SystemClock.elapsedRealtime() - lastSwitchAt < 700L) {
            // 切歌的瞬间 JS 可能还在推旧曲的进度：丢弃，否则刚冻结的进度条又会被放出去
            return;
        }
        long safePosition = Math.max(0L, positionMs);
        if (!isPlaying) {
            awaitingStart = false;
        } else if (awaitingStart) {
            if (safePosition > 0L) {
                awaitingStart = false;
                DiagModule.write(this, "svc:started", "pos=" + safePosition);
            } else {
                // 播放器还没真正出声：会话保持暂停、进度停 0，别让系统提前外推
                applyPlaybackState(0L, false);
                return;
            }
        }
        lastState.putBoolean(EXTRA_PLAYING, isPlaying);
        lastState.putLong(EXTRA_POSITION, safePosition);
        if (durationMs > 0) {
            lastState.putLong(EXTRA_DURATION, durationMs);
        }
        // 桌面歌词跟着播放进度取当前句（自身 150ms 定时外推，这里只校准基准）
        DesktopLyricsController.onProgress(
                safePosition,
                durationMs > 0 ? durationMs : lastState.getLong(EXTRA_DURATION, 0L),
                isPlaying);
        applyPlaybackState(safePosition, isPlaying);
        syncAudioFocus(isPlaying);
        // 播放/暂停切换时按需重建通知（进度条位置由系统按 PlaybackState 自己走）
        if (notifiedPlaying == null || notifiedPlaying != isPlaying) {
            notifiedPlaying = isPlaying;
            NotificationManager manager =
                    (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.notify(NOTIFICATION_ID, buildNotification());
            }
        }
    }

    private void applyPlaybackState(long position, boolean playing) {
        if (session == null) {
            return;
        }
        long actions = PlaybackStateCompat.ACTION_PLAY
                | PlaybackStateCompat.ACTION_PAUSE
                | PlaybackStateCompat.ACTION_PLAY_PAUSE
                | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                | PlaybackStateCompat.ACTION_STOP;
        PlaybackStateCompat.Builder builder = new PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                        position, playing ? 1f : 0f);
        // 自定义动作：通知栏/锁屏/快捷设置里的媒体卡只有走会话才会渲染出「桌面歌词」按钮
        builder.addCustomAction(buildLyricsAction());
        session.setPlaybackState(builder.build());
    }

    /** 桌面歌词开关按钮（MediaSession 自定义动作）。文案随状态变化。 */
    private PlaybackStateCompat.CustomAction buildLyricsAction() {
        boolean on = DesktopLyricsController.isEnabled();
        boolean locked = DesktopLyricsController.isLocked();
        String label = !on ? "桌面歌词" : (locked ? "解锁歌词" : "关闭歌词");
        // 注意：这版 androidx.media 的 CustomAction.Builder 只收 int 图标资源，
        // 不能传 IconCompat 位图，所以「词」字用的是 res/drawable-*/ic_notif_lyrics_word.png。
        return new PlaybackStateCompat.CustomAction.Builder(
                MediaNotificationReceiver.ACTION_DESKTOP_LYRICS,
                label,
                R.drawable.ic_notif_lyrics_word).build();
    }

    /** 桌面歌词开关/锁定状态变了：刷新通知里的第 4 个按钮与媒体卡的自定义按钮。 */
    static void notifyLyricsStateChanged() {
        MediaNotificationService service = live.get();
        if (service == null) {
            return;
        }
        service.mainHandler.post(() -> {
            NotificationManager manager =
                    (NotificationManager) service.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.notify(NOTIFICATION_ID, service.buildNotification());
            }
            service.applyPlaybackState(
                    service.lastState.getLong(EXTRA_POSITION, 0L),
                    service.lastState.getBoolean(EXTRA_PLAYING, false));
        });
    }

    private void syncAudioFocus(boolean playing) {
        if (playing) {
            requestAudioFocus();
        } else {
            abandonAudioFocus();
        }
    }

    private void requestAudioFocus() {
        if (audioManager == null || hasAudioFocus) {
            return;
        }
        long now = SystemClock.elapsedRealtime();
        if (now - lastFocusAttemptAt < 5000L) {
            return;
        }
        lastFocusAttemptAt = now;
        int result;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest == null) {
                AudioAttributes attributes = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(attributes)
                        .setOnAudioFocusChangeListener(focusListener)
                        .build();
            }
            result = audioManager.requestAudioFocus(focusRequest);
        } else {
            result = audioManager.requestAudioFocus(
                    focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        }
        hasAudioFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        DiagModule.write(this, "svc:focus",
                "requestAudioFocus result=" + result + " granted=" + hasAudioFocus);
    }

    private void abandonAudioFocus() {
        if (pausedForFocus) {
            // 因失焦而暂停：保留焦点等 GAIN 回来，别把恢复信号也丢掉
            return;
        }
        if (audioManager == null || !hasAudioFocus) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
        } else {
            audioManager.abandonAudioFocus(focusListener);
        }
        hasAudioFocus = false;
    }

    private void handleFocusChange(int change) {
        DiagModule.write(this, "svc:focus-change", "change=" + change);
        switch (change) {
            case AudioManager.AUDIOFOCUS_LOSS:
                hasAudioFocus = false;
                pauseForFocus();
                // 永久失去焦点：不再自动恢复，等用户/通知栏重新播放
                pausedForFocus = false;
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                pauseForFocus();
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                if (pausedForFocus) {
                    pausedForFocus = false;
                    MediaNotificationModule.dispatch("play");
                }
                break;
            default:
                // AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK：不暂停，让系统压低音量
                break;
        }
    }

    private void pauseForFocus() {
        if (!lastState.getBoolean(EXTRA_PLAYING, false)) {
            return;
        }
        pausedForFocus = true;
        MediaNotificationModule.dispatch("pause");
    }

    private Notification buildNotification() {
        boolean playing = lastState.getBoolean(EXTRA_PLAYING, false);
        String title = lastState.getString(EXTRA_TITLE, "");
        String artist = lastState.getString(EXTRA_ARTIST, "");
        String album = lastState.getString(EXTRA_ALBUM, "");
        String artwork = lastState.getString(EXTRA_ARTWORK, "");

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 1, openIntent, piFlags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_music)
                .setContentTitle(title == null || title.isEmpty() ? "YWZPlayer" : title)
                .setContentText(artist == null || artist.isEmpty() ? "未知艺术家" : artist)
                .setSubText(album)
                .setContentIntent(contentIntent)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setStyle(new androidx.media.app.NotificationCompat.MediaStyle()
                        .setMediaSession(session.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2));
        if (artworkBitmap(artwork) != null) {
            builder.setLargeIcon(artworkBitmap(artwork));
        }

        // 用自带的矢量图标，而不是 android.R.drawable 里的位图：
        // 部分厂商（VIVO 等）会放大通知栏按钮，位图会糊成一片；矢量图标任意密度都清晰。
        builder.addAction(new NotificationCompat.Action.Builder(
                IconCompat.createWithResource(this, R.drawable.ic_notif_prev),
                "上一首",
                MediaNotificationReceiver.pending(this, MediaNotificationReceiver.ACTION_PREV, 10))
                .build());
        if (playing) {
            builder.addAction(new NotificationCompat.Action.Builder(
                    IconCompat.createWithResource(this, R.drawable.ic_notif_pause),
                    "暂停",
                    MediaNotificationReceiver.pending(this, MediaNotificationReceiver.ACTION_PAUSE, 11))
                    .build());
        } else {
            builder.addAction(new NotificationCompat.Action.Builder(
                    IconCompat.createWithResource(this, R.drawable.ic_notif_play),
                    "播放",
                    MediaNotificationReceiver.pending(this, MediaNotificationReceiver.ACTION_PLAY, 12))
                    .build());
        }
        builder.addAction(new NotificationCompat.Action.Builder(
                IconCompat.createWithResource(this, R.drawable.ic_notif_next),
                "下一首",
                MediaNotificationReceiver.pending(this, MediaNotificationReceiver.ACTION_NEXT, 13))
                .build());
        // 桌面歌词开关：默认关闭；开启后长按歌词可锁定，锁定态这里变成「解锁」
        boolean lyricsEnabled = DesktopLyricsController.isEnabled();
        String lyricsLabel = !lyricsEnabled
                ? "桌面歌词"
                : (DesktopLyricsController.isLocked() ? "解锁桌面歌词" : "关闭桌面歌词");
        builder.addAction(new NotificationCompat.Action.Builder(
                IconCompat.createWithResource(this, R.drawable.ic_notif_lyrics_word),
                lyricsLabel,
                MediaNotificationReceiver.pending(
                        this, MediaNotificationReceiver.ACTION_DESKTOP_LYRICS, 14))
                .build());

        return builder.build();
    }

    private Bitmap artworkBitmap(String artworkUri) {
        return loadArtwork(artworkUri);
    }

    private Bitmap loadArtwork(String artworkUri) {
        if (artworkUri != null && !artworkUri.isEmpty()) {
            if (!artworkUri.equals(cachedArtworkUri)) {
                cachedArtworkUri = artworkUri;
                cachedArtworkBitmap = decodeArtwork(artworkUri);
            }
            if (cachedArtworkBitmap != null) {
                return cachedArtworkBitmap;
            }
        }
        return appIcon();
    }

    private Bitmap decodeArtwork(String artworkUri) {
        try {
            Uri uri = Uri.parse(artworkUri);
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input != null) {
                    return BitmapFactory.decodeStream(input);
                }
            }
        } catch (Exception ignored) {
            // 没封面就回退到应用图标
        }
        return null;
    }

    private Bitmap appIcon() {
        if (cachedIconBitmap == null) {
            try {
                cachedIconBitmap = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
            } catch (Exception ignored) {
                cachedIconBitmap = null;
            }
        }
        return cachedIconBitmap;
    }
}
