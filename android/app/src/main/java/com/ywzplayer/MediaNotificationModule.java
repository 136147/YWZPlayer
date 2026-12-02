package com.ywzplayer;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableMap;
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
    public void setProgress(double positionMs, double durationMs, boolean isPlaying) {
        MediaNotificationService.postProgress(
                (long) positionMs, (long) durationMs, isPlaying);
    }

    /**
     * 后台切歌时由 JS 主动调用：直接把播放器换到新曲（不先暂停）。
     *
     * 后台 Fabric 挂载提交会被系统挂起，JS 改了 source 原生播放器要一两秒才跟上；
     * 这段时间旧曲会一直唱。服务活着时交给服务换源——它会把「当前曲目」记进自己的状态副本，
     * 再广播给 JS；服务没起来时退回直连原生桥。
     */
    @ReactMethod
    public void switchSource(String uri) {
        ReactApplicationContext context = reactContextRef.get();
        if (context == null || uri == null || uri.isEmpty()) {
            return;
        }
        DiagModule.write(context, "nvr", "switch-source uri=" + uri);
        MediaNotificationService.switchSource(uri);
    }

    /**
     * 回读「后台服务 + 原生播放器」这一侧持有的播放状态副本。
     *
     * JS 用它和本地状态对表：回前台时若两边不是同一首/同一播放态，以实际出声的一侧为准，
     * 避免「通知栏是新歌、播放页还停在上一首」。
     */
    @ReactMethod
    public void getPlaybackState(Promise promise) {
        try {
            Bundle state = MediaNotificationService.currentState();
            if (state == null) {
                promise.resolve(null);
                return;
            }
            WritableMap map = Arguments.createMap();
            String uri = state.getString(MediaNotificationService.EXTRA_URI, "");
            map.putString("uri", uri == null ? "" : uri);
            map.putBoolean(
                    "isPlaying", state.getBoolean(MediaNotificationService.EXTRA_PLAYING, false));
            map.putDouble(
                    "positionMs",
                    Math.max(0L, state.getLong(MediaNotificationService.EXTRA_POSITION, 0L)));
            map.putDouble(
                    "durationMs",
                    Math.max(0L, state.getLong(MediaNotificationService.EXTRA_DURATION, 0L)));
            promise.resolve(map);
        } catch (Throwable t) {
            promise.reject("getPlaybackState", t);
        }
    }

    /** 服务侧状态变化后广播给 JS（前台/后台都发，JS 只在非 active 时立刻对表）。 */
    static void emitPlaybackState(String uri, boolean playing, long positionMs, long durationMs) {
        ReactApplicationContext context = reactContextRef.get();
        if (context == null) {
            return;
        }
        WritableMap map = Arguments.createMap();
        map.putString("uri", uri == null ? "" : uri);
        map.putBoolean("isPlaying", playing);
        map.putDouble("positionMs", Math.max(0L, positionMs));
        map.putDouble("durationMs", Math.max(0L, durationMs));
        try {
            context.emitDeviceEvent("YWZPlaybackState", map);
        } catch (Throwable ignored) {
            // RN 上下文还没准备好时安静忽略
        }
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

    /** 供前台服务在后台兜底时拿到 ReactContext（取 Activity 用）。 */
    static ReactApplicationContext getStaticContext() {
        return reactContextRef.get();
    }

    /** 前台服务内部换源用：服务不持有 ReactContext，统一从这里拿。 */
    static void forceReloadNative(String uri) {
        ReactApplicationContext context = reactContextRef.get();
        if (context == null || uri == null || uri.isEmpty()) {
            return;
        }
        NativeVideoBridge.forceReload(context, uri);
    }

    static void dispatch(String action) {
        ReactApplicationContext context = reactContextRef.get();
        if (context == null) {
            return;
        }
        // 记一笔：确认通知栏/锁屏按钮动作确实到了原生层
        DiagModule.write(context, "evt", action);
        // App 退后台后 Fabric 停止挂载提交，JS 的 <Video paused> 改不到原生播放器
        // （日志复现：通知栏暂停后声音仍在播）。这里把 play/pause/seek 直接打到播放器，
        // 保证按钮「立刻生效」；JS 仍会把状态更新成权威值，回前台时再对齐。
        try {
            if ("pause".equals(action)) {
                NativeVideoBridge.setPaused(context, true);
            } else if ("play".equals(action)) {
                NativeVideoBridge.setPaused(context, false);
            } else if ("next".equals(action) || "prev".equals(action)) {
                // 直接切歌，不再先暂停旧曲（JS 换 source 会释放旧播放器停止发声）。
                // 只把通知栏/锁屏的媒体状态标成暂停：真实出声前不要让系统按 speed=1
                // 外推进度条；新歌真正开始播放后 applyProgress 会把状态恢复成 playing。
                MediaNotificationService.markSwitchingPaused();
            } else if (action != null && action.startsWith("seek:")) {
                NativeVideoBridge.seekTo(context, Long.parseLong(action.substring(5)));
            }
        } catch (Throwable t) {
            DiagModule.write(context, "nvr", "dispatch-fallback " + t);
        }
        // 新架构（bridgeless）下 getJSModule(RCTEventEmitter) 只走 interop 兼容层，可能拿到 null
        // 或静默丢事件；emitDeviceEvent 是 ReactContext 提供的官方快捷方式，直连 RCTDeviceEventEmitter。
        try {
            context.emitDeviceEvent("YWZMediaAction", action);
            return;
        } catch (Throwable ignored) {
            // 继续用旧通道兜底
        }
        try {
            DeviceEventManagerModule.RCTDeviceEventEmitter emitter =
                    context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class);
            if (emitter != null) {
                emitter.emit("YWZMediaAction", action);
            }
        } catch (Throwable ignored) {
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
        state.putString(MediaNotificationService.EXTRA_URI, optString(info, "uri", ""));
        state.putBoolean(MediaNotificationService.EXTRA_PLAYING, optBoolean(info, "isPlaying", false));
        state.putLong(MediaNotificationService.EXTRA_POSITION, optLong(info, "positionMs", 0L));
        state.putLong(MediaNotificationService.EXTRA_DURATION, optLong(info, "durationMs", 0L));
        // JS 的 AppState：服务端据此判断能不能做「后台延迟换源」兜底。
        // 不传的话 lastAppState 永远是 null → 前台也会被当成后台二次初始化播放器。
        state.putString(
                MediaNotificationService.EXTRA_APP_STATE, optString(info, "appState", ""));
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
