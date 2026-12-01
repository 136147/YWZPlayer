package com.ywzplayer;

import android.os.SystemClock;
import android.widget.Toast;

import com.facebook.react.ReactActivity;
import com.facebook.react.ReactActivityDelegate;
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint;
import com.facebook.react.defaults.DefaultReactActivityDelegate;

public class MainActivity extends ReactActivity {

    private static final long EXIT_WINDOW_MS = 2000L;

    private long lastBackAt = 0L;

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
     * 根 Tab 上的两次返回退出放在原生做：
     * JS 的 BackHandler 在 RN 0.8x + 预测式返回下会丢事件（用户反馈「时灵时不灵」，
     * 只有从通知栏进来才正常）。这里不依赖 JS 事件，直接在 Activity 层判断。
     *
     * - 停在根 Tab：第一次提示，2 秒内第二次 finish()；
     * - 其它页面（播放页/队列/文件夹管理…）：交回 super，让 JS/native-stack 正常出栈。
     */
    @Override
    public void onBackPressed() {
        if (MusicScannerModule.isAtRootTab()) {
            long now = SystemClock.elapsedRealtime();
            if (lastBackAt > 0 && now - lastBackAt <= EXIT_WINDOW_MS) {
                lastBackAt = 0L;
                finish();
                return;
            }
            lastBackAt = now;
            Toast.makeText(getApplicationContext(), "再按一次退出 YWZPlayer", Toast.LENGTH_SHORT).show();
            return;
        }
        lastBackAt = 0L;
        super.onBackPressed();
    }
}
