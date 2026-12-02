package com.ywzplayer;

import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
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
        hideNavigationBar();
    }

    /** 全屏手势条：隐藏底部系统导航条，侧滑可临时呼出，随后自动隐藏 */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideNavigationBar();
        }
    }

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
