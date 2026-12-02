package com.ywzplayer;

import android.content.Context;
import android.content.SharedPreferences;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

/**
 * 播放记录的原生镜像。
 *
 * <p>AsyncStorage 的写入是异步的：双击返回退出走的是原生 {@code finish()}，
 * 进程紧接着被杀，JS 侧发起的写盘经常来不及落盘，于是「退出后记录丢了」。
 * 这里用 SharedPreferences.commit() 同步写一份紧凑镜像，JS 在每次落盘/每秒
 * 心跳时顺手写一次；冷启动时取 AsyncStorage 与镜像中 updatedAt 较新的那份。</p>
 */
public class PlaybackStoreModule extends ReactContextBaseJavaModule {

    public static final String NAME = "PlaybackStore";

    private static final String PREFS = "ywzplayer_playback";
    private static final String KEY_JSON = "last_playback_json";

    /**
     * 模块创建时缓存的 JS 上下文。
     *
     * <p>退出时 Activity 可能已经进入销毁流程，按需再取可能拿到 null；
     * 这里在模块实例化（JS 启动早期）时缓存一份，作为最后兜底的派发通道。</p>
     */
    private static ReactApplicationContext sContext;

    public static ReactApplicationContext getStaticContext() {
        return sContext;
    }

    public PlaybackStoreModule(ReactApplicationContext reactContext) {
        super(reactContext);
        sContext = reactContext;
    }

    @Override
    public String getName() {
        return NAME;
    }

    private SharedPreferences prefs() {
        return getReactApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** 同步落盘（commit），进程随时被杀也能读到最新一份 */
    @ReactMethod
    public void write(String json) {
        try {
            prefs().edit().putString(KEY_JSON, json).commit();
        } catch (Exception ignored) {
            // 镜像写失败不能影响播放主流程
        }
    }

    @ReactMethod
    public void read(Promise promise) {
        try {
            promise.resolve(prefs().getString(KEY_JSON, null));
        } catch (Exception error) {
            promise.reject("PLAYBACK_MIRROR_READ_FAILED", error);
        }
    }
}
