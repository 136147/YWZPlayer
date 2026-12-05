package com.ywzplayer;

import android.app.Activity;
import android.graphics.Color;
import android.os.Build;
import android.view.Window;

import androidx.annotation.NonNull;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.UiThreadUtil;

/**
 * 系统栏外观同步。
 *
 * <p>App 现在是 edge-to-edge（decorFits=false），底部 Tab 栏用 insets.bottom 让位。
 * 导航栏本身透明（Android 14 及以下显式置透明，Android 15+ 系统强制透明），所以：
 * <ul>
 *   <li>浅色主题下必须把导航栏图标切成深色，否则白色图标压在白色 surface 上看不见；</li>
 *   <li>深色主题下保持浅色图标；</li>
 *   <li>Android 14 及以下再把导航栏底色设成 Tab 栏的 surface，避免透明后露出别的颜色。</li>
 * </ul>
 */
public class SystemBarsModule extends ReactContextBaseJavaModule {

    public SystemBarsModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @NonNull
    @Override
    public String getName() {
        return "SystemBars";
    }

    /**
     * @param darkIcons  true = 浅色背景下用深色导航栏图标
     * @param colorHex   Android 14 及以下用的导航栏底色（#RRGGBB），可为 null
     */
    @SuppressWarnings("deprecation")
    @ReactMethod
    public void setNavigationBarAppearance(final boolean darkIcons, final String colorHex) {
        // ReactMethod 可能从 JS 线程调用，窗口操作必须在 UI 线程
        UiThreadUtil.runOnUiThread(() -> {
            Activity activity = getCurrentActivity();
            if (activity == null) {
                return;
            }
            Window window = activity.getWindow();
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, window.getDecorView());
            controller.setAppearanceLightNavigationBars(darkIcons);
            // Android 15 起 setNavigationBarColor 已废弃且被系统忽略，只在旧系统上生效
            if (Build.VERSION.SDK_INT < 35 && colorHex != null) {
                try {
                    window.setNavigationBarColor(Color.parseColor(colorHex));
                } catch (IllegalArgumentException ignored) {
                    // 非法颜色不致命，保持透明导航栏
                }
            }
        });
    }
}
