package com.ywzplayer;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.TypedArray;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.LinearGradient;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.TextPaint;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Choreographer;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.ReadableType;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 桌面歌词悬浮窗。
 *
 * 按网易云 / QQ 音乐桌面歌词那一套做：固定宽度半透明（可调透明度）圆角卡片、
 * 当前句高亮 + 下一句提示、底部进度线、逐字高亮、字体/字号/颜色/描边可调，
 * 点一下弹出控制条（样式 / 锁定 / 关闭），点「样式」展开设置面板。
 *
 * 宿主是前台服务 {@link MediaNotificationService}；本类不持有 Activity。
 */
final class DesktopLyricsController {

    static final String EVENT_ON = "desktopLyrics:on";
    static final String EVENT_OFF = "desktopLyrics:off";
    static final String EVENT_DENIED = "desktopLyrics:denied";

    private static final String PREFS = "ywz_desktop_lyrics";
    private static final String KEY_ENABLED = "enabled";
    private static final String KEY_LOCKED = "locked";
    private static final String KEY_X = "x";
    private static final String KEY_Y = "y";
    private static final String KEY_FONT_SP = "fontSp";
    private static final String KEY_TEXT_COLOR = "textColor";
    private static final String KEY_GRADIENT = "gradient";
    private static final String KEY_BG_LEVEL = "bgLevel";
    private static final String KEY_FONT_STYLE = "fontStyle";
    private static final String KEY_BOLD = "bold";
    private static final String KEY_STROKE = "stroke";
    private static final String KEY_TWO_LINES = "twoLines";
    private static final String KEY_KARAOKE = "karaoke";
    private static final String KEY_PAGING = "paging";

    private static final int TICK_MS = 150;
    /**
     * 双行 + 逐字渲染时，本句的「渲染结束/切句时刻」比内容实际结束（下一句开始）提前的毫秒数。
     * 尾巴几个字常常和下一句开头撞在一起，提前 50ms 收尾更干净；未开逐字时按实际时间切换。
     */
    private static final long TWO_LINE_SWITCH_LEAD_MS = 50L;
    /** 样式面板打开时固定显示的预览文案（只换样式、不换文案，方便边调边看）。 */
    private static final String STYLE_PREVIEW_TOP = "样式预览 · 夜色温柔 你来时正好";
    private static final String STYLE_PREVIEW_BOTTOM = "第二行预览 · 灯光再亮也抱住你";
    private static final int LONG_PRESS_MS = 500;
    private static final int CONTROLS_HIDE_MS = 8000;

    private static final float DEFAULT_FONT_SP = 21f;
    private static final float MIN_FONT_SP = 13f;
    private static final float MAX_FONT_SP = 32f;
    private static final float FONT_STEP_SP = 1.5f;
    /** 悬浮歌词固定占屏幕宽度的 90%。 */
    private static final float WIDTH_FRACTION = 1.0f;

    private static final int COLOR_ACCENT = 0xFFFFB300;
    private static final int COLOR_NEXT = 0xA6FFFFFF;

    /** 预设文字颜色：白 / 黄 / 粉 / 蓝 / 绿 / 紫。 */
    private static final int[] TEXT_COLORS = {
            0xFFFFFFFF, 0xFFFFD54F, 0xFFFF8FC7, 0xFF7FD3FF, 0xFF9CF07A, 0xFFC9A0FF
    };
    private static final String[] TEXT_COLOR_NAMES = {"白", "黄", "粉", "蓝", "绿", "紫"};
    /** 背景透明度档位：透明 / 淡 / 中 / 浓。 */
    private static final String[] BG_NAMES = {"透明", "淡", "中", "浓"};
    private static final int[] BG_COLORS = {0x00000000, 0x66161A22, 0xB0161A22, 0xE6161A22};
    private static final String[] FONT_NAMES = {"默认", "细体", "衬线", "等宽"};

    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    /**
     * 悬浮窗的视图树必须和创建它的线程一致：RN 原生模块在 mqt_v_native 线程调用过来时
     * 直接把 WindowManager/View 操作放到主线程，避免
     * ViewRootImpl$CalledFromWrongThreadException 闪退（真机日志确认过）。
     */
    private static boolean onMainThread() {
        return Looper.myLooper() == Looper.getMainLooper();
    }

    private static void runOnMain(Runnable action) {
        if (action == null) {
            return;
        }
        if (onMainThread()) {
            action.run();
        } else {
            MAIN.post(action);
        }
    }

    /* ---------------------------------------------------------------- 状态 */

    private static Service service;
    private static WindowManager windowManager;
    private static FrameLayout overlayView;
    private static WindowManager.LayoutParams layoutParams;

    private static LyricLineView currentLineView;
    private static LyricLineView nextLineView;
    private static LinearLayout controlsView;
    private static LinearLayout settingsPanel;
    private static ProgressLine progressView;
    private static ImageView lockButton;
    private static ImageView lockBadgeView;

    private static final List<String> LINES = Collections.synchronizedList(new ArrayList<String>());
    private static final List<Long> STARTS = Collections.synchronizedList(new ArrayList<Long>());
    /** 每句「百分比铺满时刻」（进度条终点）与「切句时刻」分开缓存；进程重启即清空。 */
    private static final List<Long> FILL_ENDS = Collections.synchronizedList(new ArrayList<Long>());
    private static final List<Long> SWITCHES = Collections.synchronizedList(new ArrayList<Long>());
    /**
     * 每句在歌词文件里的「真实结束时间」（.ywzlrc 有显式 endMs；.lrc 没有，存 -1）。
     * 与 FILL_ENDS 的区别：FILL_ENDS 是逐字填充/切句用的时刻（双行+逐字会提前 50ms），
     * REAL_ENDS 用来判断「这句还在唱 / 已经进入两句之间的间隔」。
     */
    private static final List<Long> REAL_ENDS = Collections.synchronizedList(new ArrayList<Long>());
    /** 两句之间的间隔小于这个值就不留白，继续显示上一句（避免短间隔闪一下）。 */
    private static final long GAP_HOLD_MS = 260L;
    /** 每句字数预计算（和起止表一起重建，进程重启后自然清空）。 */
    private static final List<Integer> CHAR_COUNTS = Collections.synchronizedList(new ArrayList<Integer>());

    /**
     * 切句提前量：在「该切的时候」基础上提前 100ms 切，新句先以 0% 显示，
     * 等它自己的时间戳到了才开始逐字，不会出现「没到这句就开始渲染」。
     */
    private static final long EARLY_SWITCH_MS = 100L;

    /** 两句间隔不超过 5s 就按歌词文件的间隔铺百分比（用户要求）；超过才按字数预估。 */
    private static final long MAX_PERCENT_GAP_MS = 5000L;

    private static String songTitle = "";
    private static String songArtist = "";
    private static long positionMs = 0L;
    private static long durationMs = 0L;
    private static boolean playing = false;

    private static int currentIndex = -2;
    /** 双行模式当前显示的「一组」：pairBase 顶行，pairBottom 底行（-1 = 没有下一句） */
    private static int pairBase = -1;
    private static int pairBottom = -1;
    private static int offsetX = -1;
    private static int offsetY = -1;
    private static boolean enabled = false;
    private static boolean locked = false;
    private static boolean controlsVisible = false;
    private static boolean settingsOpen = false;

    /** 服务上报的播放位置 + 上报时刻，用来插值出 60fps 的平滑进度。 */
    private static long basePositionMs = 0L;
    private static long baseUptimeMs = 0L;
    private static boolean frameLoopRunning = false;

    /** App 是否在前台：前台不显示悬浮歌词，只有退到后台（且开着）才出现。 */
    private static boolean foreground = true;

    /** 上下翻页模式：三行轨道上下滚动，当前句居中高亮。 */
    private static boolean pagingMode = true;
    private static FrameLayout pagingBox;
    private static LinearLayout pagingTrack;
    private static LyricLineView pagingPrevView;
    private static LyricLineView pagingCurrentView;
    private static LyricLineView pagingNextView;
    private static int pagingLineHeight = 0;
    private static boolean pagingAnimating = false;
    /** 当前显示的那一对歌词的起始行（偶数行成对） */
    private static int pagingBase = 0;

    // 上一帧真正写进 View 的文本：TextView.setText 即使内容相同也会走一遍排版，
    // 每帧都写会整块闪/卡，所以只在内容真的变了才 setText（真机日志：dl paging 每句都重排）。
    private static String lastPagingTop = "";
    private static String lastPagingBottom = "";
    private static String lastLineTop = "";
    private static String lastLineBottom = "";
    // 帧率自检：每 300 帧记一次平均帧间隔，卡顿/闪动时能直接从日志看出来
    private static int frameCount = 0;
    private static long frameGapSumMs = 0L;
    private static long lastFrameUptimeMs = 0L;
    private static boolean inSmoothProgress = false;
    private static int lastPairBaseLogged = -1;

    /* 样式（网易云/QQ 音乐那套设置项） */
    private static float fontSp = DEFAULT_FONT_SP;
    private static int textColor = 0xFFFFFFFF;
    private static boolean gradientEnabled = true;
    private static int bgLevel = 0;
    private static int fontStyle = 3;
    private static boolean boldEnabled = true;
    private static boolean strokeEnabled = true;
    private static boolean twoLines = true;
    private static boolean karaokeEnabled = true;

    private static ViewConfiguration viewConfiguration;
    private static int touchSlop = 16;
    private static float downRawX = 0f;
    private static float downRawY = 0f;
    private static int dragStartX = 0;
    private static int dragStartY = 0;
    private static boolean dragging = false;
    private static boolean longPressFired = false;

    private static final Runnable LONG_PRESS = new Runnable() {
        @Override
        public void run() {
            if (overlayView == null || dragging) {
                return;
            }
            longPressFired = true;
            setLocked(!locked);
        }
    };

    private static final Runnable HIDE_CONTROLS = new Runnable() {
        @Override
        public void run() {
            // 样式面板打开时不再自动收起：用户要边调样式边看固定预览歌词
            if (settingsOpen) {
                return;
            }
            setControlsVisible(false);
        }
    };

    private static final Runnable TICKER = new Runnable() {
        @Override
        public void run() {
            if (overlayView == null) {
                return;
            }
            if (settingsOpen) {
                // 样式面板里显示固定预览：任何把它藏掉/改写的路径都靠这里自愈，并在日志里留证
                ensureStylePreview();
            } else {
                updateOverlayText(false);
            }
            MAIN.postDelayed(this, TICK_MS);
        }
    };

    private DesktopLyricsController() {
    }

    /* ------------------------------------------------------------ 对外 API */

    static boolean hasOverlayPermission(Context context) {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                || Settings.canDrawOverlays(context.getApplicationContext());
    }

    static void requestOverlayPermission(Context context) {
        Context host = context.getApplicationContext();
        if (hasOverlayPermission(host)) {
            Toast.makeText(host, "已拥有悬浮窗权限", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + host.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            host.startActivity(intent);
            Toast.makeText(host, "请允许「显示在其他应用上层」", Toast.LENGTH_LONG).show();
        } catch (Exception error) {
            Toast.makeText(host, "无法打开悬浮窗权限设置", Toast.LENGTH_SHORT).show();
        }
    }

    static void setEnabled(Context context, boolean next) {
        if (!onMainThread()) {
            runOnMain(() -> setEnabled(context, next));
            return;
        }
        Context host = context.getApplicationContext();
        if (next && !hasOverlayPermission(host)) {
            requestOverlayPermission(host);
            return;
        }
        applyEnabled(host, next);
    }

    /** 通知栏按钮 / 媒体会话自定义按钮统一入口：锁定中先解锁，否则开/关切换。 */
    static void onNotificationAction(Context context) {
        if (!onMainThread()) {
            runOnMain(() -> onNotificationAction(context));
            return;
        }
        Context host = context.getApplicationContext();
        if (locked) {
            setLocked(false);
            return;
        }
        if (!enabled) {
            setEnabled(host, true);
            return;
        }
        setEnabled(host, false);
    }

    static boolean isEnabled() {
        return enabled;
    }

    static boolean isLocked() {
        return locked;
    }

    /**
     * App 前后台切换：前台收起悬浮歌词（不挡界面、也避免「一进 App 就冒出来」），
     * 退到后台且开关开着时再显示。开关状态本身不变。
     */
    static void setForeground(Context context, boolean isForeground) {
        if (!onMainThread()) {
            runOnMain(() -> setForeground(context, isForeground));
            return;
        }
        if (foreground == isForeground) {
            return;
        }
        foreground = isForeground;
        Context host = context == null ? null : context.getApplicationContext();
        if (!enabled || host == null) {
            return;
        }
        if (isForeground) {
            hideOverlay();
        } else {
            showOverlay(host);
        }
    }

    static void attach(Service host) {
        if (!onMainThread()) {
            runOnMain(() -> attach(host));
            return;
        }
        service = host;
        windowManager = (WindowManager) host.getSystemService(Context.WINDOW_SERVICE);
        viewConfiguration = ViewConfiguration.get(host);
        touchSlop = Math.max(8, viewConfiguration.getScaledTouchSlop());
        SharedPreferences prefs = host.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        enabled = prefs.getBoolean(KEY_ENABLED, false);
        locked = prefs.getBoolean(KEY_LOCKED, false);
        offsetX = prefs.getInt(KEY_X, -1);
        offsetY = prefs.getInt(KEY_Y, -1);
        loadStyle(prefs);
        if (enabled && !foreground) {
            showOverlay(host);
        }
    }

    static void detach() {
        if (!onMainThread()) {
            runOnMain(DesktopLyricsController::detach);
            return;
        }
        stopTicker();
        MAIN.removeCallbacks(HIDE_CONTROLS);
        MAIN.removeCallbacks(LONG_PRESS);
        hideOverlay();
        service = null;
        windowManager = null;
        enabled = false;
        locked = false;
        currentIndex = -2;
    }

    static void updateLyrics(ReadableArray lines, String title, String artist) {
        if (!onMainThread()) {
            runOnMain(() -> updateLyrics(lines, title, artist));
            return;
        }
        List<String> next = new ArrayList<>();
        List<Long> starts = new ArrayList<>();
        List<Long> ends = new ArrayList<>();
        if (lines != null) {
            for (int i = 0; i < lines.size(); i++) {
                String text = "";
                long startMs = -1L;
                long endMs = -1L;
                // JS 传的是 [{timeMs, text}] 对象数组；老版本传纯字符串数组时也要能读
                try {
                    ReadableType type = lines.getType(i);
                    if (type == ReadableType.Map) {
                        ReadableMap row = lines.getMap(i);
                        if (row != null) {
                            try {
                                if (row.hasKey("text")) {
                                    String rawText = row.getString("text");
                                    text = rawText == null ? "" : rawText;
                                }
                            } catch (Throwable ignored) {
                            }
                            try {
                                if (row.hasKey("timeMs")) {
                                    startMs = (long) row.getDouble("timeMs");
                                }
                            } catch (Throwable ignored) {
                            }
                            // .ywzlrc 的显式结束时间：JS 端从 LyricLine.endMs 传过来，没有就是 -1
                            try {
                                if (row.hasKey("endMs")) {
                                    endMs = (long) row.getDouble("endMs");
                                }
                            } catch (Throwable ignored) {
                            }
                        }
                    } else if (type == ReadableType.String) {
                        String rawText = lines.getString(i);
                        text = rawText == null ? "" : rawText;
                    }
                } catch (Throwable ignored) {
                }
                next.add(text.trim());
                starts.add(startMs < 0L ? Math.max(0L, i * 1000L) : startMs);
                ends.add(endMs);
            }
        }
        synchronized (LINES) {
            LINES.clear();
            LINES.addAll(next);
        }
        synchronized (STARTS) {
            STARTS.clear();
            STARTS.addAll(starts);
        }
        synchronized (REAL_ENDS) {
            REAL_ENDS.clear();
            REAL_ENDS.addAll(ends);
        }
        rebuildEndTimes();
        songTitle = title == null ? "" : title.trim();
        songArtist = artist == null ? "" : artist.trim();
        currentIndex = -2;
        positionMs = 0L;
        durationMs = 0L;
        pagingBase = 0;
        updateOverlayText(true);
        updateOverlaySize();
    }

    static void onProgress(long position, long duration, boolean isPlaying) {
        if (!onMainThread()) {
            runOnMain(() -> onProgress(position, duration, isPlaying));
            return;
        }
        positionMs = Math.max(0L, position);
        if (duration > 0) {
            durationMs = duration;
        }
        playing = isPlaying;
        basePositionMs = positionMs;
        baseUptimeMs = SystemClock.uptimeMillis();
        if (overlayView == null) {
            return;
        }
        updateOverlayText(false);
        if (playing) {
            scheduleFrame();
        }
    }

    /* ------------------------------------------------------------ 开关实现 */

    private static void applyEnabled(Context context, boolean next) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_ENABLED, next).apply();
        enabled = next;
        if (next) {
            if (!hasOverlayPermission(context)) {
                enabled = false;
                prefs.edit().putBoolean(KEY_ENABLED, false).apply();
                MediaNotificationModule.emitDesktopLyricsDenied();
                return;
            }
            // 重新开启时一律解锁：避免上次锁死状态被继承、开了却点不动
            locked = false;
            prefs.edit().putBoolean(KEY_LOCKED, false).apply();
            // 前台不显示：悬浮歌词只在退到后台后出现
            if (!foreground) {
                showOverlay(context);
            }
        } else {
            hideOverlay();
        }
        MediaNotificationModule.emitDesktopLyricsState(next);
        MediaNotificationService.notifyLyricsStateChanged();
    }

    private static void setLocked(boolean next) {
        locked = next;
        Context context = hostContext();
        if (context != null) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit().putBoolean(KEY_LOCKED, next).apply();
        }
        if (overlayView != null && layoutParams != null && windowManager != null) {
            // 锁定后窗口仍可接收触摸：正文的点击/拖动被忽略，但右上角小锁和长按可以解锁，
            // 避免「锁定后彻底点不到、再也解不开」（真机反馈）。
            layoutParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS;
            try {
                windowManager.updateViewLayout(overlayView, layoutParams);
            } catch (Exception ignored) {
            }
        }
        updateLockButton();
        MediaNotificationService.notifyLyricsStateChanged();
        if (context != null) {
            Toast.makeText(context, next ? "已锁定：点右上角小锁或长按解锁" : "已解锁，可拖动",
                    Toast.LENGTH_SHORT).show();
            MediaNotificationModule.emitDesktopLyricsState(enabled);
        }
        if (next) {
            setSettingsOpen(false);
            setControlsVisible(false);
        }
    }

    /* --------------------------------------------------------------- 样式 */

    private static void loadStyle(SharedPreferences prefs) {
        fontSp = clampFont(prefs.getFloat(KEY_FONT_SP, DEFAULT_FONT_SP));
        textColor = prefs.getInt(KEY_TEXT_COLOR, 0xFFFFFFFF);
        gradientEnabled = prefs.getBoolean(KEY_GRADIENT, true);
        bgLevel = prefs.getInt(KEY_BG_LEVEL, 0);
        fontStyle = prefs.getInt(KEY_FONT_STYLE, 3);
        boldEnabled = prefs.getBoolean(KEY_BOLD, true);
        strokeEnabled = prefs.getBoolean(KEY_STROKE, true);
        twoLines = prefs.getBoolean(KEY_TWO_LINES, true);
        karaokeEnabled = prefs.getBoolean(KEY_KARAOKE, true);
        // 「翻页」效果已去掉（用户反馈效果差）：不再从 prefs 恢复，避免老配置把翻页又打开
        pagingMode = false;
    }

    private static void saveStyle(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putFloat(KEY_FONT_SP, fontSp)
                .putInt(KEY_TEXT_COLOR, textColor)
                .putBoolean(KEY_GRADIENT, gradientEnabled)
                .putInt(KEY_BG_LEVEL, bgLevel)
                .putInt(KEY_FONT_STYLE, fontStyle)
                .putBoolean(KEY_BOLD, boldEnabled)
                .putBoolean(KEY_STROKE, strokeEnabled)
                .putBoolean(KEY_TWO_LINES, twoLines)
                .putBoolean(KEY_KARAOKE, karaokeEnabled)
                .putBoolean(KEY_PAGING, pagingMode)
                .apply();
    }

    /** 把当前样式套到视图上（字体、颜色/渐变、描边、背景）；字号/透明度按「当前句」单独算。 */
    private static void applyStyle(Context host) {
        logPreview("apply-style-before");
        if (currentLineView != null) {
            // 样式/单双行切换时清掉换句动画残留的位移与透明度
            currentLineView.animate().cancel();
            currentLineView.setTranslationY(0f);
            currentLineView.setAlpha(1f);
        }
        if (currentLineView != null) {
            currentLineView.setTypeface(fontFace());
            // 单行显示：行高固定，窗口高度才不会随歌词长短变化（真机反馈：切换两行时卡顿/闪动）
            currentLineView.setMaxLines(1);
            currentLineView.setTextColor(textColor);
            currentLineView.setHighlightColor(COLOR_ACCENT);
        }
        if (nextLineView != null) {
            nextLineView.setTypeface(fontFace());
            nextLineView.setTextColor(withAlpha(textColor, 0xA6));
            nextLineView.setMaxLines(1);
        }
        applyPagingMetrics(host);
        if (host != null) {
            int rowHeight = pagingLineHeight(host);
            fixRowHeight(currentLineView, rowHeight);
            fixRowHeight(nextLineView, rowHeight);
        }
        applyPagingPresentation(host);
        applyLinePresentation(host);
        applyBackground(host);
        logPreview("apply-style-after");
    }

    private static int pagingLineHeight(Context host) {
        return Math.max(1, Math.round(spToPx(host, fontSp) * 1.62f));
    }

    private static LyricLineView makePagingLine(Context host) {
        LyricLineView view = new LyricLineView(host);
        view.setIncludeFontPadding(false);
        view.setMaxLines(1);
        view.setEllipsize(TextUtils.TruncateAt.END);
        view.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        return view;
    }

    /** 行高固定：内容再怎么变，两行的高度都不变，窗口就不会跟着内容跳动（真机「切换两行明显卡顿」）。 */
    private static void fixRowHeight(View view, int height) {
        if (view == null) {
            return;
        }
        ViewGroup.LayoutParams params = view.getLayoutParams();
        if (params != null) {
            if (params.height != height) {
                params.height = height;
                view.setLayoutParams(params);
            }
        } else {
            view.setMinimumHeight(height);
        }
    }

    private static void applyPagingMetrics(Context host) {
        if (host == null || pagingBox == null || pagingTrack == null) {
            return;
        }
        int lineHeight = pagingLineHeight(host);
        pagingLineHeight = lineHeight;
        fixRowHeight(pagingBox, lineHeight * 2);
        fixRowHeight(pagingTrack, lineHeight * 2);
        fixRowHeight(pagingPrevView, lineHeight);
        fixRowHeight(pagingCurrentView, lineHeight);
        fixRowHeight(pagingNextView, lineHeight);
        pagingAnimating = false;
        pagingTrack.animate().cancel();
        pagingTrack.setTranslationY(0f);
    }

    private static void applyPagingPresentation(Context host) {
        if (pagingCurrentView == null) {
            return;
        }
        boolean show = pagingMode && !settingsOpen;
        if (pagingBox != null) {
            pagingBox.setVisibility(show ? View.VISIBLE : View.GONE);
        }
        if (currentLineView != null) {
            // 样式面板打开时显示的是固定预览（showStylePreview），这里必须把预览行放出来：
            // 面板里每点一次样式都会重新 applyStyle，若在这里按 settingsOpen 隐藏，预览就会整行消失。
            setRowVisible(currentLineView, !(pagingMode && !settingsOpen), "paging-presentation");
        }
        if (nextLineView != null) {
            // 第二行的最终可见性由 applyLinePresentation 按「两行 + 有没有下一句」决定，
            // 这里只保证翻页模式（且样式面板未打开）时把它藏起来。
            setRowVisible(nextLineView, !(pagingMode && !settingsOpen), "paging-presentation");
        }
        if (!show) {
            return;
        }
        // 两行等大：成对显示，正在唱的那行亮、另一行暗（透明度在 refreshPagingAlpha 里按行号设置）
        stylePagingLine(host, pagingPrevView, 1f, 0.5f);
        stylePagingLine(host, pagingCurrentView, 1f, 1f);
        stylePagingLine(host, pagingNextView, 1f, 0.66f);
        if (pagingPrevView != null) {
            pagingPrevView.setVisibility(View.GONE);
        }
        if (pagingCurrentView != null) {
            pagingCurrentView.setVisibility(View.VISIBLE);
        }
        if (pagingNextView != null) {
            pagingNextView.setVisibility(View.VISIBLE);
        }
        refreshPagingAlpha();
    }

    private static void stylePagingLine(Context host, LyricLineView view, float scale, float alpha) {
        if (view == null) {
            return;
        }
        view.setTypeface(fontFace());
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, fontSp * scale);
        view.setTextColor(textColor);
        view.setAlpha(alpha);
        if (host != null) {
            applyStrokeShadow(host, view);
        }
        applyGradient(view);
    }

    /**
     * 当前这一对歌词的起始行号：按偶数行成对。
     * 第二行唱完（进度满）就立刻切到下一对，不等下一句的时间戳——用户要求「第二行唱完马上显示下两行」。
     */
    private static int pagingPairBase(long atPosition) {
        int size;
        synchronized (LINES) {
            size = LINES.size();
        }
        if (size <= 0) {
            return 0;
        }
        int base = Math.max(0, pagingBase);
        if (currentIndex >= 0) {
            if (currentIndex < base || currentIndex > base + 1) {
                // 切歌 / 拖动进度条：重新对齐到当前句所在的那一对
                base = currentIndex;
            } else if (currentIndex == base + 1 && lineProgress(atPosition) >= 0.999f) {
                base += 2;
            }
        }
        base -= base % 2; // 成对起点固定在偶数行
        if (base > size - 1) {
            base = size - 1;
            base -= base % 2;
        }
        return base;
    }

    /** 把这一对的两行文本填到悬浮窗上，并同步高亮行。 */
    private static void applyPagingPairText(long atPosition) {
        if (pagingCurrentView == null || pagingNextView == null) {
            return;
        }
        int base = pagingPairBase(atPosition);
        if (base != lastPairBaseLogged && overlayView != null) {
            lastPairBaseLogged = base;
            Context host = overlayView.getContext();
            long end = lineEndMs(base);
            DiagModule.write(host, "dl",
                    "pair base=" + base
                            + " pos=" + atPosition
                            + " lineStart=" + (STARTS.isEmpty() ? -1 : STARTS.get(Math.min(base, STARTS.size() - 1)))
                            + " end=" + end
                            + " lp=" + String.format(java.util.Locale.US, "%.2f", lineProgress(atPosition)));
        }
        pagingBase = base;
        String top = lineText(base);
        if (top.length() == 0) {
            top = nextNonEmptyText(base);
        }
        if (top.length() == 0) {
            top = "♪";
        }
        String bottom = lineText(base + 1);
        if (bottom.length() == 0) {
            // 这一对第二行是空行（间奏/换段）：往下取最近的实句，别让第二行空着
            bottom = nextNonEmptyText(base + 1);
        }
        // 只有内容真的变了才写 View：每帧 setText 会触发整块重新排版，表现为卡顿和闪动
        if (!top.equals(lastPagingTop)) {
            lastPagingTop = top;
            pagingCurrentView.setText(top);
        }
        if (!bottom.equals(lastPagingBottom)) {
            lastPagingBottom = bottom;
            pagingNextView.setText(bottom);
        }
        refreshPagingAlpha();
    }

    /** 两行等大：正在唱的那行亮、另一行暗；换行只改透明度，不再改字号，避免整块跳动。 */
    private static void refreshPagingAlpha() {
        if (pagingCurrentView == null || pagingNextView == null) {
            return;
        }
        boolean topActive = currentIndex <= pagingBase;
        pagingCurrentView.setAlpha(topActive ? 1f : 0.62f);
        pagingNextView.setAlpha(topActive ? 0.62f : 1f);
    }

    /** 第 i 行歌词文本（越界返回空串）。 */
    private static String lineText(int index) {
        synchronized (LINES) {
            if (index < 0 || index >= LINES.size()) {
                return "";
            }
            String text = LINES.get(index);
            return text == null ? "" : text;
        }
    }

    /** 从 from 往后找第一句非空歌词（LRC 里大量空行是间奏，不能让它们占掉第二行）。 */
    private static String nextNonEmptyText(int from) {
        synchronized (LINES) {
            for (int i = Math.max(0, from); i < LINES.size(); i++) {
                String line = LINES.get(i);
                if (line != null && line.length() > 0) {
                    return line;
                }
            }
        }
        return "";
    }

    /** 从 from 往前找第一句非空歌词。 */
    private static String previousNonEmptyText(int from) {
        synchronized (LINES) {
            for (int i = Math.min(from, LINES.size() - 1); i >= 0; i--) {
                String line = LINES.get(i);
                if (line != null && line.length() > 0) {
                    return line;
                }
            }
        }
        return "";
    }

    private static String logSafe(String text) {
        if (text == null) {
            return "";
        }
        String line = text.replace('\n', ' ').replace('\r', ' ');
        return line.length() > 20 ? line.substring(0, 20) : line;
    }

    /** 统一记录歌词行可见性变化：真机反馈「点样式项后预览消失」，靠这些日志定位是哪条路径把它藏了。 */
    private static void setRowVisible(TextView view, boolean visible, String reason) {
        if (view == null) {
            return;
        }
        int before = view.getVisibility();
        view.setVisibility(visible ? View.VISIBLE : View.GONE);
        if (before != view.getVisibility()) {
            Context ctx = hostContext();
            if (ctx != null) {
                DiagModule.write(ctx, "dl", "row " + rowName(view)
                        + " -> " + (visible ? "VISIBLE" : "GONE")
                        + " reason=" + reason
                        + " text=" + logSafe(textOf(view)));
            }
        }
    }

    private static String rowName(TextView view) {
        if (view == null) {
            return "-";
        }
        return view == currentLineView ? "top" : (view == nextLineView ? "below" : "other");
    }

    private static String textOf(TextView view) {
        if (view == null || view.getText() == null) {
            return "";
        }
        return view.getText().toString();
    }

    private static String visOf(View view) {
        if (view == null) {
            return "null";
        }
        return view.getVisibility() == View.VISIBLE ? "V" : "H";
    }

    /** 预览状态快照：面板每次点样式都打一条，确认预览行到底是被隐藏、换文案还是窗口被裁掉。 */
    private static void logPreview(String tag) {
        Context ctx = hostContext();
        if (ctx == null) {
            return;
        }
        DiagModule.write(ctx, "dl", "preview " + tag
                + " open=" + settingsOpen
                + " two=" + twoLines
                + " karaoke=" + karaokeEnabled
                + " top=" + visOf(currentLineView) + "/" + logSafe(textOf(currentLineView))
                + "/" + (currentLineView == null ? 0 : currentLineView.getWidth())
                + "x" + (currentLineView == null ? 0 : currentLineView.getHeight())
                + " below=" + visOf(nextLineView) + "/" + logSafe(textOf(nextLineView))
                + " panel=" + visOf(settingsPanel)
                + " win=" + (layoutParams == null ? 0 : layoutParams.height));
    }

    /** 样式面板打开期间的兜底：预览被任何路径藏掉/改写时，下一次 tick 自动重画并在日志里留证。 */
    private static void ensureStylePreview() {
        if (currentLineView == null) {
            return;
        }
        boolean lost = currentLineView.getVisibility() != View.VISIBLE
                || !STYLE_PREVIEW_TOP.equals(textOf(currentLineView))
                || (nextLineView != null && twoLines
                && (nextLineView.getVisibility() != View.VISIBLE
                || !STYLE_PREVIEW_BOTTOM.equals(textOf(nextLineView))));
        if (lost) {
            logPreview("repair-needed");
            showStylePreview();
            logPreview("repaired");
        }
    }

    /** 单行：旧句向上滚出淡出、新句从下方滚入淡入（网易云/QQ 音乐同款观感）；
     *  双行：只换词，行高与窗口高度都固定，不触发任何重排。 */
    private static void showLineWithTransition(Context context, String top, String below) {
        if (currentLineView == null) {
            return;
        }
        if (twoLines) {
            currentLineView.setText(top);
            currentLineView.setAlpha(1f);
            if (nextLineView != null) {
                nextLineView.setText(below);
                // 描边与单行一致：视图不压暗，层次感交给 withAlpha(textColor, 0xA6)
                nextLineView.setAlpha(1f);
                setRowVisible(nextLineView, below != null && below.length() > 0, "transition-two-lines");
            }
            return;
        }
        if (nextLineView != null) {
            setRowVisible(nextLineView, false, "transition-single");
        }
        int rowHeight = currentLineView.getMeasuredHeight() > 0
                ? currentLineView.getMeasuredHeight()
                : (context != null ? pagingLineHeight(context) : 46);
        float shift = Math.max(context != null ? dp(context, 26) : 26f, rowHeight * 0.45f);
        currentLineView.animate().cancel();
        currentLineView.animate()
                .translationY(-shift)
                .alpha(0f)
                .setDuration(110)
                .setInterpolator(new DecelerateInterpolator())
                .withEndAction(() -> {
                    currentLineView.setTranslationY(shift);
                    currentLineView.setText(top);
                    currentLineView.animate()
                            .translationY(0f)
                            .alpha(1f)
                            .setDuration(170)
                            .setInterpolator(new DecelerateInterpolator())
                            .start();
                })
                .start();
    }

    /** 两行排版：当前句大、亮靠左；下一句小、暗靠右；单行时居中，过渡动画由 showLineWithTransition 负责。 */
    private static void applyLinePresentation(Context host) {
        if (currentLineView != null) {
            currentLineView.setGravity(twoLines ? Gravity.START : Gravity.CENTER);
            currentLineView.setTextSize(TypedValue.COMPLEX_UNIT_SP, fontSp);
            if (twoLines) {
                currentLineView.setAlpha(1f);
            }
            if (host != null) {
                applyStrokeShadow(host, currentLineView);
            }
            applyGradient(currentLineView);
        }
        if (nextLineView != null) {
            boolean hasNext = nextLineView.getText().length() > 0;
            // 样式面板打开时这里画的是固定预览的第二行，同样要按 twoLines 显示，
            // 否则调样式时 preview 的第二行会莫名消失（点其他项预览不刷新）。
            nextLineView.setVisibility(
                    twoLines && hasNext ? View.VISIBLE : View.GONE);
            if (!twoLines || !hasNext) {
                logPreview("line-presentation-hidden");
            }
            nextLineView.setGravity(Gravity.END);
            // 双行两行同号：真机反馈「下一行字体跟当前行不统一」，这里不再缩到 0.74×。
            nextLineView.setTextSize(TypedValue.COMPLEX_UNIT_SP, fontSp);
            // 与单行保持一致：不再用 0.72 的视图透明度压暗（压暗会连描边一起变淡，
            // 真机反馈「双行描边比单行浅」）。下一句的层次感只靠文字颜色的 A6 透明度区分。
            nextLineView.setAlpha(1f);
            if (host != null) {
                applyStrokeShadow(host, nextLineView);
            }
            applyGradient(nextLineView);
        }
    }

    private static void applyStrokeShadow(Context host, TextView view) {
        if (strokeEnabled) {
            view.setShadowLayer(Math.max(1f, dp(host, 3)), 0f, 0f, 0xF0000000);
        } else {
            view.setShadowLayer(dp(host, 2), 0f, dp(host, 1), 0x99000000);
        }
    }

    private static void applyGradient(TextView view) {
        if (view == null) {
            return;
        }
        TextPaint paint = view.getPaint();
        if (!gradientEnabled) {
            paint.setShader(null);
            view.invalidate();
            return;
        }
        int width = Math.max(1, view.getWidth());
        paint.setShader(new LinearGradient(0f, 0f, width, 0f,
                textColor, COLOR_ACCENT, Shader.TileMode.CLAMP));
        view.invalidate();
    }

    private static void applyBackground(Context host) {
        if (overlayView == null) {
            return;
        }
        int level = Math.max(0, Math.min(BG_COLORS.length - 1, bgLevel));
        // 平时只要文字（全透明）；点开控制条/样式面板时垫一层半透明底，保证按钮和面板看得清
        if (level == 0 && (controlsVisible || settingsOpen)) {
            level = 1;
        }
        if (level == 0) {
            overlayView.setBackground(null);
            return;
        }
        GradientDrawable background = new GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{lighten(BG_COLORS[level]), BG_COLORS[level]});
        background.setCornerRadius(dp(host, 18));
        background.setStroke(Math.max(1, dp(host, 1)), 0x1FFFFFFF);
        overlayView.setBackground(background);
    }

    private static Typeface fontFace() {
        int weight = boldEnabled ? Typeface.BOLD : Typeface.NORMAL;
        switch (fontStyle) {
            case 1:
                return Typeface.create("sans-serif-light", Typeface.NORMAL);
            case 2:
                return Typeface.create(Typeface.SERIF, weight);
            case 3:
                return Typeface.create(Typeface.MONOSPACE, weight);
            default:
                return Typeface.create("sans-serif", weight);
        }
    }

    /* --------------------------------------------------------------- 视图 */

    private static Context hostContext() {
        if (overlayView != null) {
            return overlayView.getContext().getApplicationContext();
        }
        if (service != null) {
            return service.getApplicationContext();
        }
        return null;
    }

    private static View buildOverlayView(Context host) {
        FrameLayout container = new FrameLayout(host);

        LinearLayout column = new LinearLayout(host);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER_HORIZONTAL);
        column.setPadding(dp(host, 18), dp(host, 12), dp(host, 18), dp(host, 11));
        container.addView(column, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));

        currentLineView = new LyricLineView(host);
        currentLineView.setIncludeFontPadding(false);
        currentLineView.setGravity(Gravity.CENTER);
        currentLineView.setEllipsize(TextUtils.TruncateAt.END);
        column.addView(currentLineView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        nextLineView = new LyricLineView(host);
        nextLineView.setIncludeFontPadding(false);
        nextLineView.setGravity(Gravity.CENTER);
        nextLineView.setMaxLines(1);
        nextLineView.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams nextParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        nextParams.topMargin = dp(host, 3);
        column.addView(nextLineView, nextParams);

        // 上下翻页模式：两行高的可视窗口里放三行轨道，换句时整体上移一行（被裁掉的部分不可见）
        pagingBox = new FrameLayout(host);
        pagingBox.setClipChildren(true);
        pagingBox.setVisibility(View.GONE);
        pagingTrack = new LinearLayout(host);
        pagingTrack.setOrientation(LinearLayout.VERTICAL);
        pagingPrevView = makePagingLine(host);
        pagingCurrentView = makePagingLine(host);
        pagingNextView = makePagingLine(host);
        pagingTrack.addView(pagingPrevView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        pagingTrack.addView(pagingCurrentView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        pagingTrack.addView(pagingNextView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        pagingBox.addView(pagingTrack, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT));
        column.addView(pagingBox, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        progressView = new ProgressLine(host);
        LinearLayout.LayoutParams progressParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, Math.max(2, dp(host, 2)));
        progressParams.topMargin = dp(host, 9);
        progressParams.leftMargin = dp(host, 10);
        progressParams.rightMargin = dp(host, 10);
        column.addView(progressView, progressParams);

        controlsView = new LinearLayout(host);
        controlsView.setOrientation(LinearLayout.HORIZONTAL);
        controlsView.setGravity(Gravity.CENTER);
        controlsView.setVisibility(View.GONE);
        LinearLayout.LayoutParams controlsParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        controlsParams.topMargin = dp(host, 7);
        column.addView(controlsView, controlsParams);

        TextView styleButton = makeTextButton(host, "样式", 12f);
        styleButton.setOnClickListener(v -> {
            setControlsVisible(false);
            setSettingsOpen(true);
        });
        lockButton = makeIconButton(host, R.drawable.ic_dl_lock, "锁定");
        lockButton.setOnClickListener(v -> setLocked(!locked));
        ImageView closeButton = makeIconButton(host, R.drawable.ic_dl_close, "关闭桌面歌词");
        closeButton.setOnClickListener(v -> {
            Context context = hostContext();
            if (context != null) {
                // 等这次点击派发结束再拆窗口，避免在自身触摸链路里 removeView
                MAIN.post(() -> applyEnabled(context, false));
            }
        });
        controlsView.addView(styleButton, buttonParams(host, 52));
        controlsView.addView(lockButton, buttonParams(host, 42));
        controlsView.addView(closeButton, buttonParams(host, 42));

        settingsPanel = new LinearLayout(host);
        settingsPanel.setOrientation(LinearLayout.VERTICAL);
        settingsPanel.setVisibility(View.GONE);
        column.addView(settingsPanel, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        lockBadgeView = new ImageView(host);
        lockBadgeView.setImageResource(R.drawable.ic_dl_lock);
        lockBadgeView.setAlpha(0.85f);
        lockBadgeView.setContentDescription("解锁桌面歌词");
        lockBadgeView.setPadding(dp(host, 3), dp(host, 3), dp(host, 3), dp(host, 3));
        lockBadgeView.setVisibility(View.GONE);
        lockBadgeView.setOnClickListener(v -> setLocked(false));
        FrameLayout.LayoutParams badgeParams = new FrameLayout.LayoutParams(
                dp(host, 26), dp(host, 26), Gravity.TOP | Gravity.END);
        badgeParams.topMargin = dp(host, 3);
        badgeParams.rightMargin = dp(host, 3);
        container.addView(lockBadgeView, badgeParams);

        currentLineView.addOnLayoutChangeListener(
                (v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom)
                        -> applyGradient(currentLineView));
        nextLineView.addOnLayoutChangeListener(
                (v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom)
                        -> applyGradient(nextLineView));

        applyStyle(host);
        rebuildSettings(host);
        updateLockButton();

        container.setOnTouchListener(new View.OnTouchListener() {
            @Override
            public boolean onTouch(View view, MotionEvent event) {
                return handleTouch(view, event);
            }
        });
        return container;
    }

    private static LinearLayout.LayoutParams buttonParams(Context host, int widthDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                dp(host, widthDp), dp(host, 34));
        params.leftMargin = dp(host, 4);
        params.rightMargin = dp(host, 4);
        return params;
    }

    private static TextView makeTextButton(Context host, String text, float sizeSp) {
        TextView button = new TextView(host);
        button.setText(text);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        button.setTextColor(0xE6FFFFFF);
        button.setTypeface(Typeface.DEFAULT_BOLD);
        button.setGravity(Gravity.CENTER);
        button.setIncludeFontPadding(false);
        button.setClickable(true);
        applyRipple(host, button);
        return button;
    }

    private static ImageView makeIconButton(Context host, int resource, String description) {
        ImageView button = new ImageView(host);
        button.setImageResource(resource);
        button.setContentDescription(description);
        button.setScaleType(ImageView.ScaleType.CENTER);
        button.setPadding(dp(host, 8), dp(host, 8), dp(host, 8), dp(host, 8));
        button.setClickable(true);
        applyRipple(host, button);
        return button;
    }

    private static void applyRipple(Context host, View view) {
        try {
            TypedValue value = new TypedValue();
            if (host.getTheme().resolveAttribute(
                    android.R.attr.selectableItemBackgroundBorderless, value, true)
                    && value.resourceId != 0) {
                view.setBackgroundResource(value.resourceId);
            }
        } catch (Throwable ignored) {
            // 主题里没有该属性时保持无背景，不影响功能。
        }
    }

    /* ----------------------------------------------------------- 设置面板 */

    private static TextView makeChip(Context host, String label, boolean selected, Runnable action) {
        TextView chip = new TextView(host);
        chip.setText(label);
        chip.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f);
        chip.setTextColor(selected ? 0xFF15171C : 0xE6FFFFFF);
        chip.setTypeface(Typeface.DEFAULT_BOLD);
        chip.setGravity(Gravity.CENTER);
        chip.setIncludeFontPadding(false);
        chip.setPadding(dp(host, 10), dp(host, 5), dp(host, 10), dp(host, 5));
        GradientDrawable background = new GradientDrawable();
        background.setCornerRadius(dp(host, 9));
        background.setColor(selected ? COLOR_ACCENT : 0x2EFFFFFF);
        if (selected) {
            background.setStroke(Math.max(1, dp(host, 1)), 0x66FFFFFF);
        }
        chip.setBackground(background);
        chip.setClickable(true);
        if (action != null) {
            chip.setOnClickListener(v -> action.run());
        }
        return chip;
    }

    private static View makeRow(Context host, View... children) {
        HorizontalScrollView scroller = new HorizontalScrollView(host);
        scroller.setHorizontalScrollBarEnabled(false);
        scroller.setOverScrollMode(View.OVER_SCROLL_NEVER);
        LinearLayout row = new LinearLayout(host);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        for (View child : children) {
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT, dp(host, 26));
            params.leftMargin = dp(host, 3);
            params.rightMargin = dp(host, 3);
            row.addView(child, params);
        }
        scroller.addView(row);
        LinearLayout.LayoutParams outer = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        outer.topMargin = dp(host, 6);
        scroller.setLayoutParams(outer);
        return scroller;
    }

    private static void rebuildSettings(Context host) {
        if (settingsPanel == null) {
            return;
        }
        settingsPanel.removeAllViews();

        // 顶部标题栏：右上角「返回」，点它收起样式面板、回到歌词控制条。
        LinearLayout header = new LinearLayout(host);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView headerTitle = new TextView(host);
        headerTitle.setText("桌面歌词样式");
        headerTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f);
        headerTitle.setTextColor(0xCCFFFFFF);
        headerTitle.setTypeface(Typeface.DEFAULT_BOLD);
        headerTitle.setIncludeFontPadding(false);
        LinearLayout.LayoutParams titleParams =
                new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        titleParams.leftMargin = dp(host, 4);
        header.addView(headerTitle, titleParams);
        ImageView settingsBack = makeIconButton(host, R.drawable.ic_dl_close, "返回");
        settingsBack.setOnClickListener(v -> {
            setSettingsOpen(false);
            setControlsVisible(true);
        });
        header.addView(settingsBack, new LinearLayout.LayoutParams(dp(host, 34), dp(host, 30)));
        LinearLayout.LayoutParams headerParams = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        headerParams.topMargin = dp(host, 2);
        settingsPanel.addView(header, headerParams);

        TextView fontDown = makeChip(host, "A-", false, () -> changeFontSize(-1));
        TextView fontValue = makeChip(host, Math.round(fontSp) + "号", true, null);
        TextView fontUp = makeChip(host, "A+", false, () -> changeFontSize(1));
        settingsPanel.addView(makeRow(host, fontDown, fontValue, fontUp));

        View[] colors = new View[TEXT_COLOR_NAMES.length + 1];
        for (int i = 0; i < TEXT_COLOR_NAMES.length; i++) {
            final int color = TEXT_COLORS[i];
            colors[i] = makeChip(host, TEXT_COLOR_NAMES[i],
                    !gradientEnabled && textColor == color, () -> {
                        textColor = color;
                        gradientEnabled = false;
                        applyStyleAndSave();
                    });
        }
        colors[TEXT_COLOR_NAMES.length] = makeChip(host, "渐变", gradientEnabled, () -> {
            gradientEnabled = !gradientEnabled;
            applyStyleAndSave();
        });
        settingsPanel.addView(makeRow(host, colors));

        View[] backgrounds = new View[BG_NAMES.length];
        for (int i = 0; i < BG_NAMES.length; i++) {
            final int level = i;
            backgrounds[i] = makeChip(host, BG_NAMES[i], bgLevel == level, () -> {
                bgLevel = level;
                applyStyleAndSave();
            });
        }
        settingsPanel.addView(makeRow(host, backgrounds));

        View[] fonts = new View[FONT_NAMES.length + 1];
        for (int i = 0; i < FONT_NAMES.length; i++) {
            final int style = i;
            fonts[i] = makeChip(host, FONT_NAMES[i], fontStyle == style, () -> {
                fontStyle = style;
                applyStyleAndSave();
            });
        }
        fonts[FONT_NAMES.length] = makeChip(host, "加粗", boldEnabled, () -> {
            boldEnabled = !boldEnabled;
            applyStyleAndSave();
        });
        settingsPanel.addView(makeRow(host, fonts));

        TextView oneLine = makeChip(host, "单行", !twoLines, () -> {
            twoLines = false;
            pagingMode = false;
            applyStyleAndSave();
        });
        TextView two = makeChip(host, "双行", twoLines, () -> {
            twoLines = true;
            pagingMode = false;
            applyStyleAndSave();
        });
        TextView stroke = makeChip(host, "描边", strokeEnabled, () -> {
            strokeEnabled = !strokeEnabled;
            applyStyleAndSave();
        });
        TextView karaoke = makeChip(host, "逐字", karaokeEnabled, () -> {
            karaokeEnabled = !karaokeEnabled;
            applyStyleAndSave();
        });
        settingsPanel.addView(makeRow(host, oneLine, two, stroke, karaoke));

        TextView reset = makeChip(host, "恢复默认", false, () -> resetStyle());
        settingsPanel.addView(makeRow(host, reset));
    }

    private static void applyStyleAndSave() {
        Context context = hostContext();
        if (context != null) {
            applyStyle(context);
            // 单双行 / 逐字切换会改变每句的结束与切句时刻（双行逐字提前 50ms），这里按新规则重算一遍
            rebuildEndTimes();
            if (settingsOpen) {
                // 样式面板打开时画面是固定预览：applyStyle 会按「真实歌词」的排版规则收拾可见性，
                // 这里立刻把预览文案重新画出来，否则点任何样式项（字号/颜色/字体/两行…）预览都会整个消失。
                showStylePreview();
                // 面板重建 / 窗口重排可能在同一帧里把预览收起：80ms 后再兜一次并留下日志
                MAIN.postDelayed(() -> {
                    if (settingsOpen) {
                        showStylePreview();
                        logPreview("reassert-80ms");
                    }
                }, 80L);
            } else {
                // 单双行切换要按新的分组重排（否则下一句还是旧的 index+1）
                updateOverlayText(true);
            }
            updateOverlaySize();
            saveStyle(context);
            rebuildSettings(context);
        }
        restartControlsTimer();
    }

    private static void resetStyle() {
        fontSp = DEFAULT_FONT_SP;
        textColor = 0xFFFFFFFF;
        gradientEnabled = true;
        bgLevel = 0;
        fontStyle = 3;
        boldEnabled = true;
        strokeEnabled = true;
        twoLines = true;
        karaokeEnabled = true;
        // 翻页效果已移除：恢复默认不能又把它打开
        pagingMode = false;
        applyStyleAndSave();
    }

    private static void changeFontSize(int direction) {
        float next = clampFont(fontSp + direction * FONT_STEP_SP);
        if (next == fontSp) {
            return;
        }
        fontSp = next;
        applyStyleAndSave();
        updateOverlaySize();
    }

    private static void updateLockButton() {
        if (lockBadgeView != null) {
            lockBadgeView.setVisibility(locked ? View.VISIBLE : View.GONE);
        }
        if (lockButton == null) {
            return;
        }
        lockButton.setAlpha(locked ? 1f : 0.55f);
        lockButton.setContentDescription(locked ? "解锁桌面歌词" : "锁定桌面歌词");
    }

    /* ------------------------------------------------------------ 窗口管理 */

    private static void showOverlay(Context context) {
        if (!onMainThread()) {
            runOnMain(() -> showOverlay(context));
            return;
        }
        if (overlayView != null || windowManager == null) {
            return;
        }
        try {
            FrameLayout view = (FrameLayout) buildOverlayView(context);
            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                    computeWidth(context),
                    contentHeight(context),
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                            : WindowManager.LayoutParams.TYPE_PHONE,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                            | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                    PixelFormat.TRANSLUCENT);
            params.gravity = Gravity.TOP | Gravity.START;
            windowManager.addView(view, params);
            overlayView = view;
            layoutParams = params;
            DiagModule.write(context, "dl",
                    "show view=" + System.identityHashCode(view)
                            + " lines=" + LINES.size()
                            + " km=" + System.identityHashCode(windowManager));
            currentIndex = -2;
            // 背景/字体等样式只有在窗口挂上去之后才能落到根容器上
            applyStyle(context);
            updateOverlayText(true);
            applyPositions(context, params);
            updateLockButton();
            setControlsVisible(false);
            startTicker();
        } catch (Exception error) {
            DiagModule.write(context, "dl", "show error " + error);
            overlayView = null;
            layoutParams = null;
            enabled = false;
        }
    }

    private static void hideOverlay() {
        if (!onMainThread()) {
            runOnMain(DesktopLyricsController::hideOverlay);
            return;
        }
        stopTicker();
        MAIN.removeCallbacks(HIDE_CONTROLS);
        if (overlayView != null && windowManager != null) {
            try {
                windowManager.removeView(overlayView);
                Context context = overlayView.getContext();
                DiagModule.write(context, "dl",
                        "hide view=" + System.identityHashCode(overlayView));
            } catch (Exception error) {
                DiagModule.write(overlayView.getContext(), "dl", "hide error " + error);
            }
        }
        overlayView = null;
        layoutParams = null;
        currentLineView = null;
        nextLineView = null;
        controlsView = null;
        settingsPanel = null;
        progressView = null;
        lockButton = null;
        lockBadgeView = null;
        controlsVisible = false;
        settingsOpen = false;
        currentIndex = -2;
    }

    private static int computeWidth(Context context) {
        int screenWidth = context.getResources().getDisplayMetrics().widthPixels;
        return Math.max(1, (int) (screenWidth * WIDTH_FRACTION));
    }

    /** 播放中窗口高度固定（两行 + 进度线），只有打开控制条/样式面板时才临时变高。
     *  之前窗口是 WRAP_CONTENT，每换一对歌词就重排一次、高度在 348/492/933 之间跳（真机日志），
     *  表现就是「切换两行时明显卡顿、闪动」。 */
    private static int contentHeight(Context context) {
        int rows = twoLines ? 2 : 1;
        int height = dp(context, 12) + dp(context, 11) + rows * pagingLineHeight(context)
                + dp(context, 9) + Math.max(2, dp(context, 2));
        if (controlsVisible) {
            height += dp(context, 7) + dp(context, 34);
        }
        return height;
    }

    /** 同步窗口宽高：歌词/字号变化后重算，打开样式面板时退回 WRAP_CONTENT 以便完整显示。 */
    private static void applyWindowSize(Context context, WindowManager.LayoutParams params) {
        if (context == null || params == null) {
            return;
        }
        int width = computeWidth(context);
        int height = settingsOpen
                ? WindowManager.LayoutParams.WRAP_CONTENT
                : contentHeight(context);
        if (params.width != width || params.height != height) {
            params.width = width;
            params.height = height;
            if (overlayView != null && windowManager != null) {
                try {
                    windowManager.updateViewLayout(overlayView, params);
                } catch (Exception ignored) {
                }
            }
            applyPositions(context, params);
        }
    }

    /** 歌词/字号变化后同步窗口宽高，并重新钳制位置。 */
    private static void updateOverlaySize() {
        if (overlayView == null || layoutParams == null || windowManager == null) {
            return;
        }
        applyWindowSize(overlayView.getContext(), layoutParams);
    }

    private static void applyPositions(Context context, WindowManager.LayoutParams params) {
        int screenWidth = context.getResources().getDisplayMetrics().widthPixels;
        int screenHeight = context.getResources().getDisplayMetrics().heightPixels;
        int width = overlayView == null ? 0 : overlayView.getWidth();
        int height = params.height > 0 ? params.height
                : (overlayView == null ? 0 : overlayView.getHeight());
        if (width <= 0) {
            width = params.width;
        }
        if (height <= 0) {
            height = dp(context, 90);
        }
        int maxX = Math.max(0, screenWidth - width);
        int maxY = Math.max(0, screenHeight - height);
        // 只有「从没定位过」才回默认位置：拖动时手指拖出屏幕外会短暂算出负数，
        // 不能把 -1 当成未初始化把窗口弹回 12% 位置（真机反馈：拖到最上面会闪一下弹走）
        if (!dragging && (offsetX < 0 || offsetY < 0)) {
            if (offsetX < 0) {
                offsetX = (screenWidth - width) / 2;
            }
            if (offsetY < 0) {
                offsetY = (int) (screenHeight * 0.12f);
            }
        }
        offsetX = Math.max(0, Math.min(offsetX, maxX));
        offsetY = Math.max(0, Math.min(offsetY, maxY));
        params.x = offsetX;
        params.y = offsetY;
    }

    private static void savePosition() {
        Context context = hostContext();
        if (context == null) {
            return;
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putInt(KEY_X, offsetX).putInt(KEY_Y, offsetY).apply();
    }

    /* ------------------------------------------------------------ 手势交互 */

    private static boolean handleTouch(View view, MotionEvent event) {
        Context context = view.getContext();
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downRawX = event.getRawX();
                downRawY = event.getRawY();
                dragStartX = layoutParams == null ? 0 : layoutParams.x;
                dragStartY = layoutParams == null ? 0 : layoutParams.y;
                dragging = false;
                longPressFired = false;
                MAIN.postDelayed(LONG_PRESS, LONG_PRESS_MS);
                return true;
            case MotionEvent.ACTION_MOVE:
                if (layoutParams == null || windowManager == null || overlayView == null || locked) {
                    return true;
                }
                float deltaY = event.getRawY() - downRawY;
                // 悬浮窗铺满屏宽，只允许上下拖动（左右拖没有意义，也容易误触）
                if (!dragging && Math.abs(deltaY) > touchSlop) {
                    dragging = true;
                    MAIN.removeCallbacks(LONG_PRESS);
                    setControlsVisible(false);
                    setSettingsOpen(false);
                }
                if (dragging) {
                    offsetX = dragStartX;
                    offsetY = Math.round(dragStartY + deltaY);
                    applyPositions(context, layoutParams);
                    try {
                        windowManager.updateViewLayout(overlayView, layoutParams);
                    } catch (Exception ignored) {
                    }
                }
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                MAIN.removeCallbacks(LONG_PRESS);
                if (dragging) {
                    dragging = false;
                    savePosition();
                    // 松手后再落一次位置，避免最后一次 MOVE 被系统吞掉导致停留在旧位置
                    if (layoutParams != null && overlayView != null && windowManager != null) {
                        applyPositions(context, layoutParams);
                        try {
                            windowManager.updateViewLayout(overlayView, layoutParams);
                        } catch (Exception ignored) {
                        }
                    }
                    return true;
                }
                if (event.getActionMasked() == MotionEvent.ACTION_UP && !longPressFired) {
                    if (locked) {
                        Toast.makeText(context, "已锁定：点右上角小锁或长按解锁",
                                Toast.LENGTH_SHORT).show();
                    } else if (settingsOpen) {
                        setSettingsOpen(false);
                        setControlsVisible(true);
                    } else {
                        toggleControls();
                    }
                }
                longPressFired = false;
                return true;
            default:
                return true;
        }
    }

    private static void toggleControls() {
        setControlsVisible(!controlsVisible);
    }

    private static void setControlsVisible(boolean visible) {
        if (controlsView == null) {
            return;
        }
        controlsVisible = visible && !settingsOpen;
        MAIN.removeCallbacks(HIDE_CONTROLS);
        controlsView.setVisibility(controlsVisible ? View.VISIBLE : View.GONE);
        if (progressView != null) {
            progressView.setAlpha(controlsVisible || settingsOpen || bgLevel > 0 ? 1f : 0f);
        }
        applyBackground(hostContext());
        relayoutWindow();
        if (controlsVisible) {
            MAIN.postDelayed(HIDE_CONTROLS, CONTROLS_HIDE_MS);
        }
        Context ctrlCtx = hostContext();
        if (ctrlCtx != null) {
            DiagModule.write(ctrlCtx, "dl", "controls=" + controlsVisible);
        }
    }

    private static void setSettingsOpen(boolean open) {
        settingsOpen = open && controlsView != null;
        if (settingsPanel != null) {
            settingsPanel.setVisibility(settingsOpen ? View.VISIBLE : View.GONE);
        }
        if (currentLineView != null) {
            setRowVisible(currentLineView, !pagingMode, "panel-current");
        }
        if (nextLineView != null) {
            setRowVisible(nextLineView, !pagingMode && twoLines, "panel-below");
        }
        if (pagingBox != null) {
            pagingBox.setVisibility(pagingMode ? View.VISIBLE : View.GONE);
        }
        if (progressView != null) {
            progressView.setVisibility(settingsOpen || pagingMode ? View.GONE : View.VISIBLE);
        }
        if (settingsOpen) {
            controlsView.setVisibility(View.GONE);
            controlsVisible = false;
            // 面板打开期间固定显示预览歌词，调样式时能直接看到效果
            showStylePreview();
        } else {
            // 关闭面板后立刻用真实歌词覆盖预览
            currentIndex = -2;
            updateOverlayText(true);
        }
        if (settingsOpen && settingsPanel != null && settingsPanel.getChildCount() == 0) {
            Context context = hostContext();
            if (context != null) {
                rebuildSettings(context);
            }
        }
        applyBackground(hostContext());
        relayoutWindow();
        MAIN.removeCallbacks(HIDE_CONTROLS);
        if (settingsOpen || controlsVisible) {
            MAIN.postDelayed(HIDE_CONTROLS, CONTROLS_HIDE_MS);
        }
        Context panelCtx = hostContext();
        if (panelCtx != null) {
            DiagModule.write(panelCtx, "dl", "panel open=" + settingsOpen
                    + " top=" + lastLineTop + " below=" + lastLineBottom);
            logPreview(settingsOpen ? "panel-open" : "panel-close");
        }
    }

    /** 样式面板打开时的固定预览文案（不跟随播放进度），调字号/颜色/描边能立刻看到效果。 */
    private static void showStylePreview() {
        if (currentLineView == null) {
            return;
        }
        String top = STYLE_PREVIEW_TOP;
        String bottom = STYLE_PREVIEW_BOTTOM;
        lastLineTop = top;
        lastLineBottom = bottom;
        currentLineView.setText(top);
        setRowVisible(currentLineView, true, "preview-top");
        currentLineView.setProgress(0.55f);
        if (nextLineView != null) {
            nextLineView.setText(bottom);
            setRowVisible(nextLineView, twoLines, "preview-below");
            nextLineView.setProgress(0.25f);
        }
        updateOverlaySize();
        logPreview("show-style");
    }

    private static void relayoutWindow() {
        if (overlayView == null || layoutParams == null || windowManager == null) {
            return;
        }
        applyWindowSize(overlayView.getContext(), layoutParams);
    }

    private static void restartControlsTimer() {
        if (settingsOpen || controlsVisible) {
            MAIN.removeCallbacks(HIDE_CONTROLS);
            MAIN.postDelayed(HIDE_CONTROLS, CONTROLS_HIDE_MS);
        }
    }

    /* --------------------------------------------------------------- 文案 */

    private static void startTicker() {
        stopTicker();
        MAIN.postDelayed(TICKER, TICK_MS);
        if (playing) {
            scheduleFrame();
        }
    }

    private static void stopTicker() {
        MAIN.removeCallbacks(TICKER);
        stopFrameLoop();
    }

    private static void updateOverlayText(boolean force) {
        if (!onMainThread()) {
            runOnMain(() -> updateOverlayText(force));
            return;
        }
        if (overlayView == null || currentLineView == null) {
            return;
        }
        // 样式面板打开期间显示固定预览文案，不让播放进度覆盖它
        if (settingsOpen) {
            return;
        }
        boolean two = twoLines;
        // 双行按「两句一组」：组内第一句在左、第二句在右；两句都唱完（到达下一组首句）才换。
        int index = displayIndex();
        if (force || index != currentIndex) {
            currentIndex = index;
            Context context = overlayView.getContext();
            String top;
            String bottom = "";
            synchronized (LINES) {
                if (LINES.isEmpty()) {
                    top = songTitle.length() > 0 ? songTitle : "暂无歌词";
                } else if (index < 0) {
                    // 两句之间有间隔（.ywzlrc 有显式结束时间）：这段时间留白，等下一句开始再显示；
                    // 只有还没唱到第一句时，才用歌名/首句做占位提示。
                    if (inGapAt(animatedPositionMs())) {
                        top = "";
                    } else {
                        top = songTitle.length() > 0 ? songTitle : firstNonEmptyLine();
                    }
                } else {
                    String raw = LINES.get(index);
                    top = (raw == null || raw.length() == 0) ? "♪" : raw;
                    if (two) {
                        // 双行第二行 = 本对里紧接着的那句非空歌词（间奏空行不占位）
                        bottom = pairBottom >= 0 ? lineText(pairBottom) : "";
                    }
                }
            }
            if (top == null) {
                // 间隔留白时 top 为空串：不再兜底成 ♪，否则间隔里会一直显示一个音符
                top = "";
            }
            if (two && bottom.equals(top)) {
                bottom = "";
            }
            boolean topChanged = !top.equals(lastLineTop);
            boolean bottomChanged = !bottom.equals(lastLineBottom);
            if (topChanged) {
                lastLineTop = top;
            }
            if (bottomChanged) {
                lastLineBottom = bottom;
            }
            if (topChanged) {
                // 单行：旧句向上滚出淡出、新句从下方滚入淡入；双行：只换词（行高/窗口高度固定，不会重排）
                showLineWithTransition(context, top, bottom);
            } else if (two && bottomChanged && nextLineView != null) {
                nextLineView.setText(bottom);
                nextLineView.setAlpha(1f);
                setRowVisible(nextLineView, bottom.length() > 0, "overlay-text-bottom");
            }
            DiagModule.write(context, "dl",
                    "switch index=" + index
                            + " two=" + two
                            + " top=" + logSafe(top)
                            + " below=" + logSafe(bottom)
                            + " lp=" + String.format(java.util.Locale.US, "%.2f",
                            lineProgress(animatedPositionMs())));
        }
        if (progressView != null) {
            progressView.setFraction(durationMs > 0 ? (float) animatedPositionMs() / (float) durationMs : 0f);
        }
        applySmoothProgress();
    }

    /**
     * 第 index 句的「唱完时间」：直接取下一句的开始时间（用户要求「按每句到下一句时间的百分比渲染」）。
     * 不再按字数估算人声时长，也不再提前切换——避免「有时切太快 / 唱完了还没切」。
     */
    private static long lineEndMs(int index) {
        synchronized (FILL_ENDS) {
            if (index >= 0 && index < FILL_ENDS.size()) {
                return FILL_ENDS.get(index);
            }
        }
        return -1L;
    }

    /** 第 index 句在歌词文件里的显式结束时间（.ywzlrc 才有；.lrc 为 -1）。 */
    private static long realEndAt(int index) {
        synchronized (REAL_ENDS) {
            if (index >= 0 && index < REAL_ENDS.size()) {
                return REAL_ENDS.get(index);
            }
        }
        return -1L;
    }

    /**
     * 第 index 句的真实结束时间（含兜底）：显式 endMs → 下一句起点 → 歌曲时长 → 默认 3 秒。
     * 用来区分「这句还在唱」和「已经进入两句之间的间隔」，与逐字填充用的 lineEndMs 分开。
     */
    private static long lineRealEndMs(int index) {
        long start;
        synchronized (STARTS) {
            if (index < 0 || index >= STARTS.size()) {
                return -1L;
            }
            start = STARTS.get(index);
        }
        long explicitEnd = realEndAt(index);
        if (explicitEnd > start) {
            return explicitEnd;
        }
        long nextStart;
        synchronized (STARTS) {
            nextStart = index + 1 < STARTS.size() ? STARTS.get(index + 1) : -1L;
        }
        if (nextStart > start) {
            return nextStart;
        }
        if (durationMs > start) {
            return durationMs;
        }
        return start + 3000L;
    }

    /**
     * 当前句：按「开始 ~ 真实结束」判断。.ywzlrc 的句间间隔里返回 -1（不显示上一句、留出间隔）；
     * 间隔短于 GAP_HOLD_MS 时仍算上一句，避免相邻两句之间闪一下空白。
     */
    private static int activeIndexAt(long position) {
        int index = findLineIndex(position);
        if (index < 0) {
            return -1;
        }
        long end = lineRealEndMs(index);
        if (position < end) {
            return index;
        }
        long nextStart;
        synchronized (STARTS) {
            nextStart = index + 1 < STARTS.size() ? STARTS.get(index + 1) : Long.MAX_VALUE;
        }
        if (nextStart - end < GAP_HOLD_MS) {
            return index;
        }
        return -1;
    }

    /** 当前是否处在两句之间的间隔（.ywzlrc 有显式结束时间时才会出现）。 */
    private static boolean inGapAt(long position) {
        return findLineIndex(position) >= 0 && activeIndexAt(position) < 0;
    }

    /**
     * 换歌时一次性建好「每句起止」缓存：每句的结束/切换时刻 = 下一句开始时间。
     * 逐字渲染用「本句起点 → 下一句起点」的时间百分比，不再按字数估算人声时长。
     * 缓存只存在内存里，进程重启即清空，换歌/换歌词也会重建。
     */
    private static void rebuildEndTimes() {
        List<Long> fills = new ArrayList<>();
        List<Long> switches = new ArrayList<>();
        List<Integer> counts = new ArrayList<>();
        synchronized (STARTS) {
            for (int i = 0; i < STARTS.size(); i++) {
                long start = STARTS.get(i);
                long nextStart = i + 1 < STARTS.size() ? STARTS.get(i + 1) : -1L;
                // .ywzlrc 自带每句的显式结束时间：优先用它（句与句之间可以留间隔）；.lrc 才用下一句起点兜底
                long explicitEnd = realEndAt(i);
                long end;
                if (explicitEnd > start) {
                    end = explicitEnd;
                } else if (nextStart > start) {
                    end = nextStart;
                } else if (durationMs > start) {
                    end = durationMs;
                } else {
                    end = start + 3000;
                }
                // 双行 + 逐字：本句渲染结束/切句比「内容实际结束（下一句开始）」提前 50ms，
                // 避免最后几个字和下一句开头撞在一起；未开逐字时按实际时间切换。
                long renderEnd = end;
                if (twoLines && karaokeEnabled && end > start + TWO_LINE_SWITCH_LEAD_MS) {
                    renderEnd = Math.max(start + 1L, end - TWO_LINE_SWITCH_LEAD_MS);
                }
                fills.add(renderEnd);
                switches.add(renderEnd);
                counts.add(Math.max(1, countChars(lineText(i))));
            }
        }
        synchronized (FILL_ENDS) {
            FILL_ENDS.clear();
            FILL_ENDS.addAll(fills);
        }
        synchronized (SWITCHES) {
            SWITCHES.clear();
            SWITCHES.addAll(switches);
        }
        synchronized (CHAR_COUNTS) {
            CHAR_COUNTS.clear();
            CHAR_COUNTS.addAll(counts);
        }
        if (overlayView != null && !fills.isEmpty()) {
            int total = 0;
            for (int count : counts) {
                total += count;
            }
            DiagModule.write(overlayView.getContext(), "dl",
                    "timing lines=" + fills.size() + " chars=" + total
                            + " avgChars=" + (total / Math.max(1, counts.size()))
                            + " leadMs=" + (twoLines && karaokeEnabled ? TWO_LINE_SWITCH_LEAD_MS : 0L));
        }
    }

    private static int countChars(String text) {
        int chars = 0;
        if (text != null) {
            for (int i = 0; i < text.length(); i++) {
                if (!Character.isWhitespace(text.charAt(i))) {
                    chars++;
                }
            }
        }
        return chars;
    }

    /** 当前句内部的播放进度（0~1），逐字高亮用；拿不到起止时间就返回 0。 */
    private static float lineProgress(long atPosition) {
        return lineProgressFor(currentIndex, atPosition);
    }

    /** 指定句在某个播放位置的渲染进度（0~1）：0 表示还没到这句，1 表示唱满。 */
    private static float lineProgressFor(int index, long atPosition) {
        long start;
        synchronized (STARTS) {
            if (index < 0 || index >= STARTS.size()) {
                return 0f;
            }
            start = STARTS.get(index);
        }
        long end = lineEndMs(index);
        if (end <= start) {
            end = start + 900L;
        }
        float fraction = (atPosition - start) / (float) (end - start);
        return Math.max(0f, Math.min(1f, fraction));
    }

    /** 服务每秒上报一次位置，这里按 uptime 插值出当前时刻的位置，让逐字高亮连续前进。 */
    private static long animatedPositionMs() {
        long elapsed = playing ? Math.max(0L, SystemClock.uptimeMillis() - baseUptimeMs) : 0L;
        long position = basePositionMs + elapsed;
        if (durationMs > 0L) {
            position = Math.min(position, durationMs);
        }
        return position;
    }

    private static void applySmoothProgress() {
        if (!onMainThread()) {
            runOnMain(DesktopLyricsController::applySmoothProgress);
            return;
        }
        if (inSmoothProgress) {
            return;
        }
        // 样式面板打开时显示固定预览：不覆盖逐字进度
        if (settingsOpen) {
            return;
        }
        inSmoothProgress = true;
        long position = animatedPositionMs();
        // 帧间隔自检：每 300 帧落一条日志（约 5 秒），卡顿时能看出平均帧率
        long frameNow = SystemClock.uptimeMillis();
        if (lastFrameUptimeMs > 0L) {
            frameGapSumMs += frameNow - lastFrameUptimeMs;
        }
        lastFrameUptimeMs = frameNow;
        frameCount++;
        if (frameCount >= 300) {
            if (overlayView != null) {
                String viewText = currentLineView == null ? "-" : String.valueOf(currentLineView.getText());
                TextPaint probe = currentLineView == null ? null : currentLineView.getPaint();
                DiagModule.write(overlayView.getContext(), "dl",
                        String.format(java.util.Locale.US,
                                "fps avgGap=%.1fms frames=%d idx=%d cur=%d views=%d/%d lp=%s/%s text=%s alpha=%.2f",
                                frameGapSumMs / (float) (frameCount - 1), frameCount,
                                displayIndex(), currentIndex,
                                System.identityHashCode(currentLineView),
                                System.identityHashCode(nextLineView),
                                currentLineView == null ? "-" : String.format(java.util.Locale.US, "%.2f", lineProgressFor(currentIndex, position)),
                                nextLineView == null ? "-" : String.format(java.util.Locale.US, "%.2f", lineProgressFor(currentIndex + 1, position)),
                                viewText.length() > 14 ? viewText.substring(0, 14) : viewText,
                                currentLineView == null ? 0f : currentLineView.getAlpha()));
                if (probe != null) {
                    // 触发一次重绘，排除「invalidate 没到合成器」的怀疑
                    currentLineView.invalidate();
                }
            }
            frameCount = 0;
            frameGapSumMs = 0L;
        }
        // 每帧检查该显示的句子：单行按句切换，双行按「两句一组」切换
        if (overlayView != null) {
            int want = displayIndex();
            if (want != currentIndex) {
                updateOverlayText(false);
            }
        }
        if (pagingMode) {
            // 「翻页」效果已去掉；这里保留旧实现但永不进入（pagingMode 恒为 false）
            applyPagingPairText(position);
        } else if (twoLines) {
            // 左右两行都做逐字渲染：左边当前句、右边同组下一句，各自按自己的时间戳走
            if (currentLineView != null) {
                currentLineView.setProgress(karaokeEnabled
                        ? lineProgressFor(currentIndex, position) : 0f);
            }
            if (nextLineView != null) {
                int bottomIndex = pairBottom;
                nextLineView.setProgress(karaokeEnabled && bottomIndex >= 0
                        ? lineProgressFor(bottomIndex, position) : 0f);
            }
        } else {
            float fraction = lineProgress(position);
            if (currentLineView != null) {
                currentLineView.setProgress(karaokeEnabled ? fraction : 0f);
            }
            if (nextLineView != null) {
                nextLineView.setProgress(0f);
            }
        }
        if (progressView != null) {
            progressView.setFraction(durationMs > 0L
                    ? (float) position / (float) durationMs : 0f);
        }
        inSmoothProgress = false;
    }

    private static final Choreographer.FrameCallback FRAME_CALLBACK =
            new Choreographer.FrameCallback() {
                @Override
                public void doFrame(long frameTimeNanos) {
                    frameLoopRunning = false;
                    if (overlayView == null) {
                        return;
                    }
                    applySmoothProgress();
                    if (enabled && playing) {
                        scheduleFrame();
                    }
                }
            };

    private static void scheduleFrame() {
        if (!onMainThread()) {
            runOnMain(DesktopLyricsController::scheduleFrame);
            return;
        }
        if (frameLoopRunning || overlayView == null) {
            return;
        }
        frameLoopRunning = true;
        try {
            Choreographer.getInstance().postFrameCallback(FRAME_CALLBACK);
        } catch (Throwable ignored) {
            frameLoopRunning = false;
        }
    }

    private static void stopFrameLoop() {
        if (!frameLoopRunning) {
            return;
        }
        frameLoopRunning = false;
        try {
            Choreographer.getInstance().removeFrameCallback(FRAME_CALLBACK);
        } catch (Throwable ignored) {
            // 回调已经执行或线程无 Choreographer 时忽略即可。
        }
    }

    private static String firstNonEmptyLine() {
        synchronized (LINES) {
            for (int i = 0; i < LINES.size(); i++) {
                String line = LINES.get(i);
                if (line != null && line.length() > 0) {
                    return line;
                }
            }
        }
        return "♪";
    }

    private static int findLineIndex(long position) {
        synchronized (STARTS) {
            if (STARTS.isEmpty()) {
                return -1;
            }
            int low = 0;
            int high = STARTS.size() - 1;
            int result = -1;
            while (low <= high) {
                int mid = (low + high) >>> 1;
                if (STARTS.get(mid) <= position) {
                    result = mid;
                    low = mid + 1;
                } else {
                    high = mid - 1;
                }
            }
            return result;
        }
    }

    /**
     * 当前该显示的句号：按歌词文件里的「开始 ~ 真实结束」判断（.ywzlrc 有逐句结束时间，
     * .lrc 用下一句起点兜底）；两句之间真正的间隔里返回 -1，显隐与取对由 displayIndex 处理。
     */
    private static int renderIndex() {
        return activeIndexAt(animatedPositionMs());
    }

    /**
     * 双行显示：歌词按「非空行序号」两两成组（第 0+1 句、第 2+3 句……），
     * 顶行=组内第一句、底行=组内第二句；组内第一句唱完由底行接着按自己的时间戳逐字渲染，
     * 两句都渲染完、下一组第一句真正开始才换组。
     * 逐字裁切按文字实际左右边界（见 LyricLineView.onDraw），右对齐的底行不会晚一拍。
     *
     * 两句之间的间隔（.ywzlrc 显式 endMs 与下一句 start 相隔 ≥ GAP_HOLD_MS）里没有「正在唱」的句子，
     * 这里保持当前组不动（组内两句都渲染着），等下一组第一句到点再整体换组——
     * 旧实现会在间隔结束时「从下一句重新成对」，把底行那句顶到顶行，导致有间隔的歌词底行永远
     * 拿不到逐字（用户反馈：第二句一到播放就跳到第一行）。
     *
     * 组号只由播放位置决定，拖动进度条/换歌不需要额外的状态复位（currentIndex=-2 只是触发重绘）。
     */
    private static int displayIndex() {
        int index = renderIndex();
        if (!twoLines) {
            pairBase = -1;
            pairBottom = -1;
            return index;
        }
        // 间隔里 renderIndex() 返回 -1，此时按「最后一句已开始的歌词」继续算组号，让当前组保持显示
        int lineIndex = index >= 0 ? index : findLineIndex(animatedPositionMs());
        if (lineIndex < 0) {
            // 还没唱到第一句：保持原来的歌名/首句占位
            pairBase = -1;
            pairBottom = -1;
            return index;
        }
        int ordinal = nonEmptyOrdinalUpTo(lineIndex);
        if (ordinal < 0) {
            // 一句非空歌词都没有（纯间奏）：退回单句占位，别把两行都清空
            pairBase = lineIndex;
            pairBottom = nextNonEmptyIndex(lineIndex + 1);
            return pairBase;
        }
        int groupStart = ordinal - (ordinal % 2);
        int base = indexOfNonEmptyOrdinal(groupStart);
        pairBase = base >= 0 ? base : lineIndex;
        pairBottom = nextNonEmptyIndex(pairBase + 1);
        return pairBase;
    }

    /** 非空歌词的序号（0 起）：lineIndex 是间奏空行时按它前面最近的非空行算；一句非空都没有返回 -1。 */
    private static int nonEmptyOrdinalUpTo(int lineIndex) {
        int ordinal = -1;
        synchronized (LINES) {
            int limit = Math.min(lineIndex, LINES.size() - 1);
            for (int i = 0; i <= limit; i++) {
                String line = LINES.get(i);
                if (line != null && line.length() > 0) {
                    ordinal++;
                }
            }
        }
        return ordinal;
    }

    /** 非空歌词序号 -> 行号；越界返回 -1。 */
    private static int indexOfNonEmptyOrdinal(int ordinal) {
        if (ordinal < 0) {
            return -1;
        }
        int seen = 0;
        synchronized (LINES) {
            for (int i = 0; i < LINES.size(); i++) {
                String line = LINES.get(i);
                if (line != null && line.length() > 0) {
                    if (seen == ordinal) {
                        return i;
                    }
                    seen++;
                }
            }
        }
        return -1;
    }

    /** 从 from 往后找第一句非空歌词的句号（间奏空行不占位），找不到返回 -1。 */
    private static int nextNonEmptyIndex(int from) {
        synchronized (LINES) {
            for (int i = Math.max(0, from); i < LINES.size(); i++) {
                String line = LINES.get(i);
                if (line != null && line.length() > 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    /** 按「切句时刻」找当前该显示的句号（单行用）。 */
    /* --------------------------------------------------------------- 工具 */

    private static float clampFont(float value) {
        return Math.max(MIN_FONT_SP, Math.min(MAX_FONT_SP, value));
    }

    private static int withAlpha(int color, int alpha) {
        return (color & 0x00FFFFFF) | (alpha << 24);
    }

    private static int lighten(int color) {
        int alpha = (color >>> 24) & 0xFF;
        int red = Math.min(255, ((color >> 16) & 0xFF) + 0x12);
        int green = Math.min(255, ((color >> 8) & 0xFF) + 0x12);
        int blue = Math.min(255, (color & 0xFF) + 0x12);
        return (alpha << 24) | (red << 16) | (green << 8) | blue;
    }

    private static int dp(Context context, float value) {
        return (int) (value * context.getResources().getDisplayMetrics().density + 0.5f);
    }

    private static float spToPx(Context context, float value) {
        return TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value,
                context.getResources().getDisplayMetrics());
    }

    /** 当前句：支持「逐字高亮」（唱到哪亮到哪，网易云那套）。 */
    private static final class LyricLineView extends TextView {
        private float progress = 0f;

        LyricLineView(Context context) {
            super(context);
        }

        void setProgress(float value) {
            float next = Math.max(0f, Math.min(1f, value));
            if (Math.abs(next - progress) < 0.004f) {
                return;
            }
            progress = next;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            if (progress <= 0f || getLayout() == null) {
                return;
            }
            TextPaint paint = getPaint();
            int originalColor = paint.getColor();
            Shader originalShader = paint.getShader();
            paint.setShader(null);
            paint.setColor(COLOR_ACCENT);
            // 逐字填充必须按「文字实际的左右边界」裁切：第二行是右对齐（Gravity.END），
            // 若仍从视图左边缘 0 开始裁，短句要等进度走到 60%~70% 才盖到文字，
            // 看起来就是第二行比第一行慢一拍/两拍。
            float textLeft = getLayout().getLineLeft(0);
            float textRight = getLayout().getLineRight(0);
            if (textRight <= textLeft) {
                paint.setColor(originalColor);
                paint.setShader(originalShader);
                return;
            }
            float fillRight = textLeft + (textRight - textLeft) * progress;
            int save = canvas.save();
            canvas.clipRect(textLeft, 0, fillRight, getHeight());
            getLayout().draw(canvas);
            canvas.restoreToCount(save);
            paint.setColor(originalColor);
            paint.setShader(originalShader);
        }
    }

    /** 底部细进度线：圆角轨道 + 高亮已播放部分。 */
    private static final class ProgressLine extends View {
        private final Paint trackPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF rect = new RectF();
        private float fraction = 0f;

        ProgressLine(Context context) {
            super(context);
            trackPaint.setColor(0x33FFFFFF);
            fillPaint.setColor(COLOR_ACCENT);
            setWillNotDraw(false);
        }

        void setFraction(float value) {
            float next = Math.max(0f, Math.min(1f, value));
            if (Math.abs(next - fraction) < 0.002f) {
                return;
            }
            fraction = next;
            invalidate();
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float height = getHeight();
            float radius = height / 2f;
            rect.set(0f, 0f, getWidth(), height);
            canvas.drawRoundRect(rect, radius, radius, trackPaint);
            if (fraction > 0f) {
                rect.set(0f, 0f, Math.max(height, getWidth() * fraction), height);
                canvas.drawRoundRect(rect, radius, radius, fillPaint);
            }
        }
    }
}
