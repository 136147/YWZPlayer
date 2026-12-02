package com.ywzplayer;

import android.app.Activity;
import android.view.View;
import android.view.ViewGroup;

import com.brentvatne.common.api.Source;
import com.brentvatne.exoplayer.ReactExoplayerView;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.WritableNativeMap;

/**
 * 后台兜底桥：App 退到后台后，RN 会挂起 React 的挂载提交，JS 侧
 * <Video source={...}> 的变化到不了原生，表现为「通知栏已经是下一首、
 * 进度条在走，但声音停在上一首或干脆没声」。这里绕过 React，直接找到
 * react-native-video 的视图并把当前曲目重新 setSrc。
 *
 * 注意：这里必须用编译期直接引用，不能用反射——release 包经 R8 后
 * RNV 的类名会被重命名（真机日志里曾出现 f0.i.parse 的 NoSuchMethodException），
 * 直接调用由 R8 统一改名，不受混淆影响。
 */
final class NativeVideoBridge {

    private NativeVideoBridge() {}

    static void forceReload(final ReactApplicationContext ctx, final String uri) {
        if (uri == null || uri.isEmpty() || ctx == null) {
            return;
        }
        final Activity activity = ctx.getCurrentActivity();
        if (activity == null) {
            DiagModule.write(ctx, "nvr", "no-activity uri=" + uri);
            return;
        }
        activity.runOnUiThread(
                () -> {
                    try {
                        View root =
                                activity.getWindow() != null
                                        ? activity.getWindow().getDecorView()
                                        : null;
                        ReactExoplayerView view = findView(root, 0);
                        if (view == null) {
                            DiagModule.write(activity, "nvr", "view-not-found uri=" + uri);
                            return;
                        }
                        Source source = buildSource(activity, uri);
                        if (source == null) {
                            DiagModule.write(activity, "nvr", "source-null uri=" + uri);
                            return;
                        }
                        view.setSrc(source);
                        DiagModule.write(activity, "nvr", "reload uri=" + uri);
                    } catch (Throwable t) {
                        DiagModule.write(activity, "nvr", "fail " + t);
                    }
                });
    }

    /**
     * 后台暂停/继续兜底：App 退到后台后 React 停止挂载提交，JS 的
     * <Video paused> 到不了原生播放器（真机/模拟器日志都复现了「通知栏暂停后
     * 声音还在播」），所以通知栏的 play/pause 直接打到播放器视图上。
     */
    static void setPaused(final ReactApplicationContext ctx, final boolean paused) {
        if (ctx == null) {
            return;
        }
        final Activity activity = ctx.getCurrentActivity();
        if (activity == null) {
            DiagModule.write(ctx, "nvr", "pause-no-activity paused=" + paused);
            return;
        }
        activity.runOnUiThread(
                () -> {
                    try {
                        ReactExoplayerView view = findView(rootOf(activity), 0);
                        if (view == null) {
                            DiagModule.write(activity, "nvr", "pause-view-not-found");
                            return;
                        }
                        view.setPausedModifier(paused);
                        DiagModule.write(activity, "nvr", "paused=" + paused);
                    } catch (Throwable t) {
                        DiagModule.write(activity, "nvr", "pause-fail " + t);
                    }
                });
    }

    /** 后台拖动通知栏进度条兜底：直接把 seek 打到播放器视图。 */
    static void seekTo(final ReactApplicationContext ctx, final long positionMs) {
        if (ctx == null) {
            return;
        }
        final Activity activity = ctx.getCurrentActivity();
        if (activity == null) {
            DiagModule.write(ctx, "nvr", "seek-no-activity ms=" + positionMs);
            return;
        }
        activity.runOnUiThread(
                () -> {
                    try {
                        ReactExoplayerView view = findView(rootOf(activity), 0);
                        if (view == null) {
                            DiagModule.write(activity, "nvr", "seek-view-not-found");
                            return;
                        }
                        view.seekTo(Math.max(0L, positionMs));
                        DiagModule.write(activity, "nvr", "seek ms=" + positionMs);
                    } catch (Throwable t) {
                        DiagModule.write(activity, "nvr", "seek-fail " + t);
                    }
                });
    }

    private static View rootOf(Activity activity) {
        return activity.getWindow() != null ? activity.getWindow().getDecorView() : null;
    }

    /**
     * 用与 react-native-video JS 层（Video.tsx 的 sourceToUnternalSource）一致的方式
     * 构造 Source：file:// / content:// / . 开头的本地资源要带上 isLocalAssetFile 与
     * isAsset 标志。否则 Source.equals 判定不相等，setSrc 会重建 ExoPlayer，
     * 表现为「回到 App / 切歌时同一首歌从头再播一次」。
     */
    private static Source buildSource(Activity activity, String uri) {
        WritableNativeMap map = new WritableNativeMap();
        map.putString("uri", uri);
        // react-native-video 的 JS 层会把 source.type 归一成空串（Video.tsx: type: resolvedSource.type || ''），
        // 而 Source.parse 用 "type" 填 extension 字段：缺 key 时是 null、空串时是 ""，
        // 两者在 Source.equals 里不相等 → setSrc 重建播放器。这里补一个空串对齐 JS。
        map.putString("type", "");
        if (uri.startsWith("file://") || uri.startsWith("content://") || uri.startsWith(".")) {
            map.putBoolean("isLocalAssetFile", true);
            map.putBoolean("isAsset", true);
        }
        return Source.parse(map, activity);
    }

    private static ReactExoplayerView findView(View view, int depth) {
        if (view == null || depth > 200) {
            return null;
        }
        if (view instanceof ReactExoplayerView) {
            return (ReactExoplayerView) view;
        }
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                ReactExoplayerView found = findView(group.getChildAt(i), depth + 1);
                if (found != null) {
                    return found;
                }
            }
        }
        return null;
    }
}
