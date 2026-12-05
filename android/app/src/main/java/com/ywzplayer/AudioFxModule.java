package com.ywzplayer;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

/**
 * JS 侧入口：读取/切换播放音色（原声 / 流行 / 古典 / 金属 / 人声 / 重低音 / 清亮）。
 * 真正的均衡器实现与播放器接入在 {@link AudioFx} 与 AudioFxVideoPlugin 里。
 */
public class AudioFxModule extends ReactContextBaseJavaModule {

    public static final String NAME = "YWZAudioFx";

    private final ReactApplicationContext reactContext;

    public AudioFxModule(ReactApplicationContext reactContext) {
        super(reactContext);
        this.reactContext = reactContext;
        AudioFx.init(reactContext);
    }

    @Override
    public String getName() {
        return NAME;
    }

    @ReactMethod
    public void getPreset(Promise promise) {
        promise.resolve(AudioFx.getPreset());
    }

    /**
     * @return true 表示本机音效可用；false 表示设备/系统不支持 AudioEffect（JS 侧提示后不影响播放）
     */
    @ReactMethod
    public void setPreset(String preset, Promise promise) {
        promise.resolve(AudioFx.setPreset(reactContext, preset));
    }
}
