package com.ywzplayer;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.Window;
import android.widget.Toast;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.ReactApplication;
import com.facebook.react.ReactDelegate;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactActivityDelegate;
import com.facebook.react.modules.core.DeviceEventManagerModule;

public class MainActivity extends ReactActivity {

    /** 两次返回退出的时间窗 */
    private static final long EXIT_WINDOW_MS = 2000L;

    /** 退出前等 JS 把播放记录写进 AsyncStorage 的宽限时间 */
    private static final long EXIT_FLUSH_DELAY_MS = 400L;

    private long lastBackAt = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        CrashLogger.install(getApplicationContext());
        // 原生崩溃/exit(-1) 不会经过 Java 异常处理器：启动时把系统记录的上次退出原因
        // （REASON_CRASH_NATIVE + 信号值 / REASON_LOW_MEMORY）补进诊断日志。
        CrashLogger.logProcessExitReasons(getApplicationContext());
        forceEdgeToEdge();
        hideNavigationBar();
    }

    /**
     * 强制窗口拉到「边到边」（edge-to-edge）。
     *
     * Android 15+（targetSdk 35+）由系统强制 edge-to-edge；旧系统（例如 Android 14 的
     * VIVO）默认仍会把窗口缩进到系统导航条之上，于是 Tab 栏下面会露出系统导航栏区域，
     * VIVO 在那条区域上画灰色渐变/阴影，表现为「底部多出一条明显空白」。这里显式关闭
     * decorFits，让 RN 布局一直铺到屏幕物理底部，由 Tab 栏用 insets.bottom 自己让位。
     *
     * 底部系统导航条走沉浸式隐藏（见 {@link #hideNavigationBar()}）：用户明确要求 App 内
     * 不显示系统虚拟导航栏，侧滑只临时呼出。若某些 ROM（Android 15+ 手势导航条由系统强制
     * 保留）拒绝隐藏，窗口仍是 edge-to-edge、导航栏透明，Tab 栏按 insets.bottom 让位、
     * 用 surface 铺满那块区域，文字不会被系统栏盖住。图标明暗与底色由 SystemBarsModule
     * 按主题同步。
     */
    @SuppressWarnings("deprecation")
    private void forceEdgeToEdge() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT < 35) {
            window.setNavigationBarColor(Color.TRANSPARENT);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // 从通知/最近任务回来时系统栏可能重新出现，重新进入沉浸模式
        if (hasFocus) {
            hideNavigationBar();
        }
    }

    /**
     * 隐藏底部系统虚拟导航栏（沉浸式全屏）。
     *
     * <p>用 BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE：隐藏后从边缘侧滑只会短暂浮出系统栏，
     * 松手自动消失，不占布局高度。Android 15+ 上若系统拒绝隐藏（手势导航条常驻），
     * insets 会如实报出高度，Tab 栏由 JS 侧按 insets.bottom 让位。</p>
     */
    private void hideNavigationBar() {
        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.navigationBars());
    }

    @Override
    protected String getMainComponentName() {
        return "YWZPlayer";
    }

    @Override
    protected ReactActivityDelegate createReactActivityDelegate() {
        return new DefaultReactActivityDelegate(
            this,
            getMainComponentName(),
            DefaultNewArchitectureEntryPoint.getFabricEnabled());
    }

    /**
     * 返回键单一真源在原生：
     * - 首页级（JS 通过 MusicScanner.setAtRoot(true) 同步）：2 秒内连按两次 finish 退出；
     * - 其他页面：交回 super → JS 的 BackHandler 处理出栈 / 切回首页。
     *
     * 之前把二次退出完全交给 JS 后，VIVO 等机型高版本上返回事件不一定送进 JS，
     * 表现为"两次退出不生效"。原生消费 + JS 兜底，两侧不会同时处理同一次按键。
     */
    @Override
    public void onBackPressed() {
        if (MusicScannerModule.isAtRootTab()) {
            long now = SystemClock.elapsedRealtime();
            if (now - lastBackAt <= EXIT_WINDOW_MS) {
                lastBackAt = 0L;
                // 先让 JS 落盘播放记录，再延迟 finish；
                // 以前直接 finish 会立刻杀进程，异步写 AsyncStorage 经常来不及，
                // 表现为「退出后记录不是最后播的那首 / 没有播放记录」。
                notifyJsExiting();
                new Handler(Looper.getMainLooper())
                    .postDelayed(this::finish, EXIT_FLUSH_DELAY_MS);
                return;
            }
            lastBackAt = now;
            Toast.makeText(this, "再按一次退出 YWZPlayer", Toast.LENGTH_SHORT).show();
            return;
        }
        super.onBackPressed();
    }

    /** 通知 JS「即将退出」，让播放器先把记录写进 AsyncStorage */
    @SuppressWarnings("deprecation")
    private void notifyJsExiting() {
        ReactContext legacy = null;
        String legacyError = "";
        try {
            ReactApplication application = (ReactApplication) getApplication();
            legacy =
                application.getReactNativeHost().getReactInstanceManager().getCurrentReactContext();
        } catch (RuntimeException error) {
            legacyError = error.getClass().getSimpleName();
            if (error.getMessage() != null) {
                legacyError += ":" + error.getMessage();
            }
        }

        // 新架构（bridgeless）下必须走 ReactDelegate，旧 ReactInstanceManager 不会启动
        ReactContext delegate = null;
        try {
            ReactDelegate reactDelegate = getReactDelegate();
            delegate = reactDelegate == null ? null : reactDelegate.getCurrentReactContext();
        } catch (RuntimeException ignored) {
            // 上下文不可用时下面的 diag 会记录下来
        }

        // 模块构造时缓存的兜底上下文（Activity 已进入销毁流程时仍可用）
        ReactApplicationContext cached = PlaybackStoreModule.getStaticContext();

        boolean legacyActive = legacy != null && legacy.hasActiveReactInstance();
        boolean delegateActive = delegate != null && delegate.hasActiveReactInstance();
        boolean cachedActive = cached != null && cached.hasActiveReactInstance();

        DiagModule.write(
            this,
            "exit",
            "legacy="
                + describeContext(legacy, legacyActive, legacyError)
                + " delegate="
                + describeContext(delegate, delegateActive, "")
                + " cached="
                + describeContext(cached, cachedActive, ""));

        ReactContext target = null;
        if (delegateActive) {
            target = delegate;
        } else if (legacyActive) {
            target = legacy;
        } else if (cachedActive) {
            target = cached;
        }
        if (target == null) {
            DiagModule.write(this, "exit", "no active react context, skip emit");
            return;
        }

        try {
            target
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                .emit("YWZAppExiting", null);
            DiagModule.write(
                this,
                "exit",
                "emit YWZAppExiting via "
                    + (target == delegate ? "delegate" : target == legacy ? "legacy" : "cached"));
        } catch (RuntimeException error) {
            DiagModule.write(this, "exit", "emit failed: " + error.getClass().getSimpleName());
        }
    }

    private String describeContext(ReactContext context, boolean active, String error) {
        if (context == null) {
            return error.isEmpty() ? "null" : "null(" + error + ")";
        }
        return (active ? "active" : "inactive") + "@" + context.getClass().getSimpleName();
    }
}
