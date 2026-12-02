package com.ywzplayer;

import android.os.Bundle;
import android.os.SystemClock;
import android.widget.Toast;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactActivityDelegate;

public class MainActivity extends ReactActivity {

    /** 两次返回退出的时间窗 */
    private static final long EXIT_WINDOW_MS = 2000L;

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
                finish();
                return;
            }
            lastBackAt = now;
            Toast.makeText(this, "再按一次退出 YWZPlayer", Toast.LENGTH_SHORT).show();
            return;
        }
        super.onBackPressed();
    }
}
