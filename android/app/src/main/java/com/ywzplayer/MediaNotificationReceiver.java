package com.ywzplayer;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 通知栏按钮 -> JS 的回调通道。
 * 按钮用显式广播（只在本应用内），收到后把动作抛给 JS 播放器执行。
 */
public class MediaNotificationReceiver extends BroadcastReceiver {

    static final String ACTION_PLAY = "com.ywzplayer.media.PLAY";
    static final String ACTION_PAUSE = "com.ywzplayer.media.PAUSE";
    static final String ACTION_TOGGLE = "com.ywzplayer.media.TOGGLE";
    static final String ACTION_NEXT = "com.ywzplayer.media.NEXT";
    static final String ACTION_PREV = "com.ywzplayer.media.PREV";
    static final String ACTION_STOP = "com.ywzplayer.media.STOP";
    static final String ACTION_DESKTOP_LYRICS = "com.ywzplayer.media.DESKTOP_LYRICS";

    static PendingIntent pending(Context context, String action, int requestCode) {
        Intent intent = new Intent(context, MediaNotificationReceiver.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, requestCode, intent, flags);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null) {
            return;
        }
        switch (action) {
            case ACTION_PLAY:
                MediaNotificationModule.dispatch("play");
                break;
            case ACTION_PAUSE:
                MediaNotificationModule.dispatch("pause");
                break;
            case ACTION_TOGGLE:
                MediaNotificationModule.dispatch("toggle");
                break;
            case ACTION_NEXT:
                MediaNotificationModule.dispatch("next");
                break;
            case ACTION_PREV:
                MediaNotificationModule.dispatch("prev");
                break;
            case ACTION_STOP:
                MediaNotificationModule.dispatch("stop");
                break;
            case ACTION_DESKTOP_LYRICS:
                // 悬浮窗由服务直接持有，不必绕回 JS：开关/解锁瞬间生效，再抛事件同步设置项
                DesktopLyricsController.onNotificationAction(context);
                break;
            default:
                break;
        }
    }
}
