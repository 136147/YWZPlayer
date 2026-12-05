package com.ywzplayer;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 未捕获异常兜底：把 Java 侧崩溃堆栈写进 App 自己的诊断日志。
 *
 * <p>App 之前的诊断日志（{@link DiagModule}）只记录业务事件，闪退后没有任何堆栈，
 * 分析时只能看到「进程突然消失 + 重新冷启动」。这里挂上默认异常处理器，崩溃时把
 * 线程名和完整堆栈追加到 ywzplayer-diag.log（tag = crash），导出日志即可定位。</p>
 *
 * <p>只在 Java 线程未捕获异常时生效；native 段错误（SIGSEGV）、C++ 里 exit(-1)、
 * malloc 失败 abort 都不会走到这里 —— 这些靠 {@link #logProcessExitReasons} 在下次
 * 启动时从系统历史退出原因里补回来。</p>
 */
final class CrashLogger {

    private static final String STATE = "ywz_diag_state";
    private static final String KEY_LAST_EXIT_TS = "lastExitTs";
    private static final SimpleDateFormat TIME =
            new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US);

    private CrashLogger() {
    }

    static void install(final Context context) {
        final Context appContext = context.getApplicationContext();
        final Thread.UncaughtExceptionHandler previous =
                Thread.getDefaultUncaughtExceptionHandler();
        if (previous instanceof Handler) {
            // 已经装过（Activity 重建时再次进入 onCreate），不重复包一层。
            return;
        }
        Thread.setDefaultUncaughtExceptionHandler(new Handler(appContext, previous));
    }

    /**
     * 把「上一次进程是怎么死的」补进诊断日志。
     *
     * <p>native 崩溃（SIGSEGV）、sherpa/ONNX 里的 exit(-1)、std::bad_alloc 触发的 abort
     * 都不会经过 Java 层，日志里只会看到「突然重启」。Android 11+ 的
     * {@link ActivityManager#getHistoricalProcessExitReasons} 能拿到系统记录：
     * reason=CRASH_NATIVE + status=信号值 就能区分 SIGSEGV(11)/SIGABRT(6)/OOM(REASON_LOW_MEMORY)。</p>
     *
     * <p>只记录上次看过的记录之后的新条目（时间戳存 SharedPreferences），不会每次启动重复刷。</p>
     */
    static void logProcessExitReasons(final Context context) {
        logAppStart(context);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            return;
        }
        try {
            ActivityManager manager =
                    (ActivityManager) context.getSystemService(Context.ACTIVITY_SERVICE);
            if (manager == null) {
                return;
            }
            List<ApplicationExitInfo> infos =
                    manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, 8);
            if (infos == null || infos.isEmpty()) {
                return;
            }
            SharedPreferences prefs = context.getSharedPreferences(STATE, Context.MODE_PRIVATE);
            long since = prefs.getLong(KEY_LAST_EXIT_TS, 0L);
            long newest = since;
            for (ApplicationExitInfo info : infos) {
                long stamp = info.getTimestamp();
                if (stamp <= since) {
                    continue;
                }
                newest = Math.max(newest, stamp);
                StringBuilder line = new StringBuilder();
                line.append("reason=").append(reasonName(info.getReason()))
                        .append('(').append(info.getReason()).append(')')
                        .append(" status=").append(info.getStatus())
                        .append(" importance=").append(info.getImportance())
                        .append(" pid=").append(info.getPid())
                        .append(" at=").append(TIME.format(new Date(stamp)));
                String description = info.getDescription();
                if (description != null && !description.isEmpty()) {
                    line.append(" desc=").append(description.replace('\n', ' '));
                }
                DiagModule.write(context, "exit-reason", line.toString());
                String trace = readTrace(info);
                if (trace != null && !trace.isEmpty()) {
                    DiagModule.write(context, "exit-trace", trace);
                }
            }
            if (newest != since) {
                prefs.edit().putLong(KEY_LAST_EXIT_TS, newest).apply();
            }
        } catch (Throwable ignored) {
            // 取证失败不能影响启动
        }
    }

    /** 启动标记：确认「装的是哪个版本」，也把进程重启点显式标出来 */
    private static void logAppStart(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            // compileSdk 36 里 PackageInfo.getVersionCode() 已被移除，只有 API 28+ 的
            // getLongVersionCode()；低版本取不到就退化成 0（诊断用，不影响功能）。
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : 0L;
            String version = info.versionName + "(" + code + ")";
            DiagModule.write(
                    context,
                    "app-start",
                    "v" + version + " sdk=" + Build.VERSION.SDK_INT + " pid=" + android.os.Process.myPid());
        } catch (Throwable ignored) {
            // 版本读取失败无关紧要
        }
    }

    private static String reasonName(int reason) {
        switch (reason) {
            case ApplicationExitInfo.REASON_EXIT_SELF:
                return "EXIT_SELF";
            case ApplicationExitInfo.REASON_SIGNALED:
                return "SIGNALED";
            case ApplicationExitInfo.REASON_LOW_MEMORY:
                return "LOW_MEMORY";
            case ApplicationExitInfo.REASON_CRASH:
                return "CRASH";
            case ApplicationExitInfo.REASON_CRASH_NATIVE:
                return "CRASH_NATIVE";
            case ApplicationExitInfo.REASON_ANR:
                return "ANR";
            case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE:
                return "INIT_FAILURE";
            case ApplicationExitInfo.REASON_PERMISSION_CHANGE:
                return "PERMISSION_CHANGE";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE:
                return "EXCESSIVE_RESOURCE";
            case ApplicationExitInfo.REASON_USER_REQUESTED:
                return "USER_REQUESTED";
            case ApplicationExitInfo.REASON_USER_STOPPED:
                return "USER_STOPPED";
            case ApplicationExitInfo.REASON_DEPENDENCY_DIED:
                return "DEPENDENCY_DIED";
            case ApplicationExitInfo.REASON_OTHER:
                return "OTHER";
            case ApplicationExitInfo.REASON_FREEZER:
                return "FREEZER";
            case ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE:
                return "PKG_STATE_CHANGE";
            case ApplicationExitInfo.REASON_PACKAGE_UPDATED:
                return "PKG_UPDATED";
            default:
                return "UNKNOWN";
        }
    }

    /** 原生崩溃的 tombstone 片段：系统不授权时返回 null，直接跳过 */
    private static String readTrace(ApplicationExitInfo info) {
        try {
            InputStream in = info.getTraceInputStream();
            if (in == null) {
                return null;
            }
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int total = 0;
            int read;
            while ((read = in.read(chunk)) != -1 && total < 16384) {
                buffer.write(chunk, 0, read);
                total += read;
            }
            in.close();
            String text = buffer.toString("UTF-8").trim();
            return text.isEmpty() ? null : text;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static final class Handler implements Thread.UncaughtExceptionHandler {
        private final Context context;
        private final Thread.UncaughtExceptionHandler previous;

        Handler(Context context, Thread.UncaughtExceptionHandler previous) {
            this.context = context;
            this.previous = previous;
        }

        @Override
        public void uncaughtException(Thread thread, Throwable throwable) {
            try {
                StringWriter buffer = new StringWriter();
                PrintWriter writer = new PrintWriter(buffer);
                writer.println("thread=" + thread.getName());
                throwable.printStackTrace(writer);
                writer.flush();
                DiagModule.write(context, "crash", buffer.toString());
            } catch (Throwable ignored) {
                // 记录崩溃本身不能再引发崩溃。
            }
            if (previous != null) {
                previous.uncaughtException(thread, throwable);
            }
        }
    }
}
