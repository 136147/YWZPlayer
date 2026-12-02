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
    static final String EXTRA_PLAYING = "playing";
    static final String EXTRA_POSITION = "positionMs";
    static final String EXTRA_DURATION = "durationMs";

    private static WeakReference<MediaNotificationService> live = new WeakReference<>(null);

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaSessionCompat session;
    private Bundle lastState = new Bundle();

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
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
        } catch (Exception ignored) {
            // Android 12+ 后台不允许启动前台服务时安静忽略，下次回到前台再更新
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        live = new WeakReference<>(this);
        ensureChannel();
        ensureSession();
    }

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
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        live = new WeakReference<>(null);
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
        });
    }

    private void applyState(Bundle state) {
        lastState = state;
        ensureSession();
        String title = state.getString(EXTRA_TITLE, "");
        String artist = state.getString(EXTRA_ARTIST, "");
        String album = state.getString(EXTRA_ALBUM, "");
        String artwork = state.getString(EXTRA_ARTWORK, "");
        boolean playing = state.getBoolean(EXTRA_PLAYING, false);
        long position = Math.max(0L, state.getLong(EXTRA_POSITION, 0L));
        long duration = Math.max(0L, state.getLong(EXTRA_DURATION, 0L));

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

        long actions = PlaybackStateCompat.ACTION_PLAY
                | PlaybackStateCompat.ACTION_PAUSE
                | PlaybackStateCompat.ACTION_PLAY_PAUSE
                | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                | PlaybackStateCompat.ACTION_STOP;
        PlaybackStateCompat playbackState = new PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                        position, playing ? 1f : 0f)
                .build();
        session.setPlaybackState(playbackState);

        NotificationManager manager =
                (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.notify(NOTIFICATION_ID, buildNotification());
        }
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

        return builder.build();
    }

    private Bitmap artworkBitmap(String artworkUri) {
        return loadArtwork(artworkUri);
    }

    private Bitmap loadArtwork(String artworkUri) {
        if (artworkUri != null && !artworkUri.isEmpty()) {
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
        }
        try {
            return BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
        } catch (Exception ignored) {
            return null;
        }
    }
}
