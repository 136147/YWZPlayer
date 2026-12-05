package com.ywzplayer;

import android.app.Application;
import android.os.Build;

import com.facebook.react.PackageList;
import com.facebook.react.ReactApplication;
import com.facebook.react.ReactHost;
import com.facebook.react.ReactNativeHost;
import com.facebook.react.ReactPackage;
import com.facebook.react.defaults.DefaultReactHost;
import com.facebook.react.defaults.DefaultReactNativeHost;
import com.facebook.react.ReactNativeApplicationEntryPoint;

import com.brentvatne.react.ReactNativeVideoManager;

import java.util.List;

public class MainApplication extends Application implements ReactApplication {

    private final ReactNativeHost mReactNativeHost =
        new DefaultReactNativeHost(this) {
            @Override
            public boolean getUseDeveloperSupport() {
                return BuildConfig.DEBUG;
            }

            @Override
            protected List<ReactPackage> getPackages() {
                List<ReactPackage> packages = new PackageList(this).getPackages();
                // YWZPlayer 自定义原生模块：本地音频扫描 / 歌词读取 / 方向锁定
                packages.add(new MusicScannerPackage());
                // 通知栏 / 锁屏媒体控制（前台服务 + MediaSession）
                packages.add(new MediaNotificationPackage());
                // 系统栏外观（底部导航栏图标明暗 / 旧系统底色）
                packages.add(new SystemBarsPackage());
                // 播放音色（均衡器，挂在 ExoPlayer 的 audio session 上）
                packages.add(new AudioFxPackage());
                return packages;
            }

            @Override
            protected String getJSMainModuleName() {
                return "index";
            }

            @Override
            protected boolean isNewArchEnabled() {
                return BuildConfig.IS_NEW_ARCHITECTURE_ENABLED;
            }

            @Override
            protected boolean isHermesEnabled() {
                return BuildConfig.IS_HERMES_ENABLED;
            }
        };

    @Override
    public ReactNativeHost getReactNativeHost() {
        return mReactNativeHost;
    }

    @Override
    public ReactHost getReactHost() {
        return DefaultReactHost.getDefaultReactHost(
            this,
            getReactNativeHost(),
            null
        );
    }

    @Override
    public void onCreate() {
        super.onCreate();
        // 音色（均衡器）要先拿到 App Context，并把插件注册给 react-native-video：
        // 之后每个 ExoPlayer 实例创建时都会回调，把播放器接到我们自己的 audio session 上。
        AudioFx.init(this);
        ReactNativeVideoManager.Companion.getInstance().registerPlugin(new AudioFxVideoPlugin());
        ReactNativeApplicationEntryPoint.loadReactNative(this);
    }
}
