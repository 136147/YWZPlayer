package com.ywzplayer;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.lang.ref.WeakReference;

/**
 * JS 侧入口：显示/刷新/隐藏 通知栏媒体控制卡片，并把按钮动作回传给 JS。
 * 实际的前台服务与通知构建在 MediaNotificationService 中完成。
 */
public class MediaNotificationModule extends ReactContextBaseJavaModule {

    public static final String NAME = "MediaNotification";

    private static WeakReference<ReactApplicationContext> reactContextRef = new WeakReference<>(null);

    public MediaNotificationModule(ReactApplicationContext reactContext) {
        super(reactContext);
        reactContextRef = new WeakReference<>(reactContext);
    }

    @Override
    public String getName() {
        return NAME;
    }

    @ReactMethod
    public void show(ReadableMap info) {
        MediaNotificationService.post(getReactApplicationContext(), toState(info));
    }

    @ReactMethod
    public void update(ReadableMap info) {
        MediaNotificationService.post(getReactApplicationContext(), toState(info));
    }

    @ReactMethod
    public void hide() {
        ReactApplicationContext context = getReactApplicationContext();
        try {
            context.stopService(new Intent(context, MediaNotificationService.class));
        } catch (Exception ignored) {
            // 服务未启动时忽略
        }
        try {
            NotificationManager manager =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.cancel(MediaNotificationService.NOTIFICATION_ID);
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    static void dispatch(String action) {
        ReactApplicationContext context = reactContextRef.get();
        if (context == null) {
            return;
        }
        try {
            context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                    .emit("YWZMediaAction", action);
        } catch (Exception ignored) {
            // RN 上下文还没准备好时安静忽略
        }
    }

    private Bundle toState(ReadableMap info) {
        Bundle state = new Bundle();
        if (info == null) {
            return state;
        }
        state.putString(MediaNotificationService.EXTRA_TITLE, optString(info, "title", ""));
        state.putString(MediaNotificationService.EXTRA_ARTIST, optString(info, "artist", ""));
        state.putString(MediaNotificationService.EXTRA_ALBUM, optString(info, "album", ""));
        state.putString(MediaNotificationService.EXTRA_ARTWORK, optString(info, "artworkUri", ""));
        state.putBoolean(MediaNotificationService.EXTRA_PLAYING, optBoolean(info, "isPlaying", false));
        state.putLong(MediaNotificationService.EXTRA_POSITION, optLong(info, "positionMs", 0L));
        state.putLong(MediaNotificationService.EXTRA_DURATION, optLong(info, "durationMs", 0L));
        return state;
    }

    private static String optString(ReadableMap map, String key, String fallback) {
        try {
            if (map.hasKey(key) && !map.isNull(key)) {
                String value = map.getString(key);
                return value == null ? fallback : value;
            }
        } catch (Exception ignored) {
            // ignore
        }
        return fallback;
    }

    private static boolean optBoolean(ReadableMap map, String key, boolean fallback) {
        try {
            if (map.hasKey(key) && !map.isNull(key)) {
                return map.getBoolean(key);
            }
        } catch (Exception ignored) {
            // ignore
        }
        return fallback;
    }

    private static long optLong(ReadableMap map, String key, long fallback) {
        try {
            if (map.hasKey(key) && !map.isNull(key)) {
                return (long) map.getDouble(key);
            }
        } catch (Exception ignored) {
            // ignore
        }
        return fallback;
    }
}
