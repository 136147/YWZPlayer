package com.ywzplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 模型下载服务。
 *
 * 之前用系统 DownloadManager，但部分机型/精简系统上 DownloadProvider 没有注册
 * （getSystemService 返回 null，enqueue 直接 NPE），下载会静默失败。这里改成自带的
 * 前台服务：通知栏显示进度条，切走或锁屏都会继续下载，文件落在 App 私有目录
 * files/models 下；进程被杀后重新进入编辑器会按「文件是否已存在」判断，没下完的
 * 可以重新下（.part 续传已实现，但跨进程需要重新排队）。
 */
public class ModelDownloadService extends Service {

    public static final String ACTION_START = "com.ywzplayer.model.DOWNLOAD_START";
    public static final String ACTION_CANCEL = "com.ywzplayer.model.DOWNLOAD_CANCEL";

    private static final String CHANNEL_ID = "ywz_model_download";
    private static final int NOTIFICATION_ID = 4301;
    private static final String PART_SUFFIX = ".part";

    /** id = fileName.hashCode()，JS 侧按这个 id 轮询进度。 */
    private static final ConcurrentHashMap<Integer, Job> JOBS = new ConcurrentHashMap<>();

    public static class Job {
        public String fileName;
        public String title;
        public long downloaded;
        public long total;
        /** pending / running / successful / failed */
        public String status = "pending";
        public String error;
    }

    private static volatile Job activeJob;
    private static final AtomicBoolean workRunning = new AtomicBoolean(false);
    private volatile boolean cancelRequested;

    public static File modelDir(Context context) {
        File dir = context.getExternalFilesDir("models");
        if (dir == null) dir = new File(context.getFilesDir(), "models");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public static int jobIdFor(String fileName) {
        return fileName == null ? 0 : fileName.hashCode();
    }

    public static synchronized Job jobFor(int id) {
        return JOBS.get(id);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;
        String action = intent.getAction();
        if (ACTION_CANCEL.equals(action)) {
            cancelRequested = true;
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!ACTION_START.equals(action)) return START_NOT_STICKY;

        String url = intent.getStringExtra("url");
        String fileName = intent.getStringExtra("fileName");
        String title = intent.getStringExtra("title");
        if (url == null || fileName == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        Job job = new Job();
        job.fileName = fileName;
        job.title = title == null ? fileName : title;
        job.status = "running";
        activeJob = job;
        JOBS.put(jobIdFor(fileName), job);

        startForeground(NOTIFICATION_ID, buildNotification(job));
        if (!workRunning.getAndSet(true)) {
            new Thread(() -> download(url, job), "ywz-model-download").start();
        }
        return START_NOT_STICKY;
    }

    private void download(String url, Job job) {
        File dir = modelDir(this);
        File target = new File(dir, job.fileName);
        File part = new File(dir, job.fileName + PART_SUFFIX);
        HttpURLConnection connection = null;
        long existing = part.exists() ? part.length() : 0L;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(30000);
            connection.setInstanceFollowRedirects(true);
            connection.setRequestProperty("User-Agent", "YWZPlayer/1.0 (Android)");
            if (existing > 0) connection.setRequestProperty("Range", "bytes=" + existing + "-");
            int code = connection.getResponseCode();
            if (code == 416) {
                // 已经下完：但 .part 比远端还长时说明之前写坏了（换过 URL/版本），
                // 直接 rename 会留下尾部垃圾，模型加载时才报错，删掉重下更稳。
                long remote = parseContentRangeTotal(
                        connection.getHeaderField("Content-Range"));
                if (remote > 0 && part.length() != remote) {
                    DiagModule.write(this, "model",
                            "download 416 size mismatch " + job.fileName
                                    + " part=" + part.length() + " remote=" + remote);
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    finish(job, "failed", "已下载文件大小不符，请重新下载");
                    return;
                }
                if (part.renameTo(target)) {
                    job.total = target.length();
                    finish(job, "successful", null);
                } else {
                    finish(job, "failed", "文件重命名失败");
                }
                return;
            }
            if (code != 200 && code != 206) {
                finish(job, "failed", "HTTP " + code);
                return;
            }
            long contentLength = connection.getContentLengthLong();
            long total = contentLength > 0 ? (code == 206 ? existing + contentLength : contentLength) : -1;
            job.total = total;

            long written = code == 206 ? existing : 0;
            if (code == 200 && existing > 0) {
                // 服务器不支持续传，从头写
                if (!part.delete()) part.getAbsoluteFile().getParentFile();
                existing = 0;
                written = 0;
            }
            job.downloaded = written;
            notifyProgress(job);

            byte[] buffer = new byte[64 * 1024];
            long lastUpdate = 0L;
            try (BufferedInputStream input = new BufferedInputStream(connection.getInputStream(), 64 * 1024);
                 RandomAccessFile output = new RandomAccessFile(part, "rw")) {
                output.seek(code == 206 ? existing : 0L);
                if (code == 200) output.setLength(0);
                int read;
                while ((read = input.read(buffer)) != -1) {
                    if (cancelRequested) {
                        finish(job, "failed", "已取消");
                        return;
                    }
                    output.write(buffer, 0, read);
                    written += read;
                    job.downloaded = written;
                    long now = System.currentTimeMillis();
                    if (now - lastUpdate > 300 || (total > 0 && written >= total)) {
                        lastUpdate = now;
                        notifyProgress(job);
                    }
                }
            }

            if (total > 0 && written != total) {
                // 服务器提前断流时 input.read() 同样返回 -1：不核对总长度就会把半截模型
                // 当成下载成功 rename 过去，之后加载模型时原生层直接崩（而且重启后
                // resolveModelFile 只看「文件非空」，会一直认为模型已经下载好了）。
                DiagModule.write(this, "model", "download truncated " + job.fileName
                        + " " + written + "/" + total);
                finish(job, "failed", "下载不完整（" + written + "/" + total + " 字节），请重试");
                return;
            }

            if (target.exists() && !target.delete()) {
                finish(job, "failed", "无法覆盖旧文件");
                return;
            }
            if (!part.renameTo(target)) {
                finish(job, "failed", "文件重命名失败");
                return;
            }
            job.total = target.length();
            finish(job, "successful", null);
        } catch (Exception error) {
            finish(job, "failed", error.getMessage() == null ? error.toString() : error.getMessage());
        } finally {
            if (connection != null) connection.disconnect();
            workRunning.set(false);
        }
    }

    private void finish(Job job, String status, String error) {
        job.status = status;
        job.error = error;
        if ("successful".equals(status)) {
            job.downloaded = job.total;
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            Notification done = buildNotification(job);
            manager.notify(NOTIFICATION_ID, done);
            DiagModule.write(this, "model", "download ok " + job.fileName + " bytes=" + job.total);
            stopForeground(false);
            stopSelf();
        } else {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            manager.notify(NOTIFICATION_ID, buildNotification(job));
            DiagModule.write(this, "model", "download failed " + job.fileName + " err=" + error);
            stopForeground(false);
            stopSelf();
        }
    }

    private void notifyProgress(Job job) {
        try {
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            manager.notify(NOTIFICATION_ID, buildNotification(job));
        } catch (Exception ignored) {
            // 通知渠道被禁用时不影响下载本身
        }
    }

    private Notification buildNotification(Job job) {
        ensureChannel();
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder = new Notification.Builder(this, CHANNEL_ID);
        } else {
            builder = new Notification.Builder(this);
        }
        int icon = getApplicationInfo().icon;
        builder.setSmallIcon(icon)
                .setOnlyAlertOnce(true)
                .setOngoing(true)
                .setShowWhen(false)
                .setContentTitle("正在下载识别模型");
        if ("successful".equals(job.status)) {
            builder.setContentText(job.fileName + " 下载完成")
                    .setOngoing(false)
                    .setAutoCancel(true);
        } else if ("failed".equals(job.status)) {
            builder.setContentText("下载失败" + (job.error == null ? "" : "：" + job.error))
                    .setOngoing(false)
                    .setAutoCancel(true);
        } else {
            if (job.total > 0) {
                int percent = (int) Math.min(100, job.downloaded * 100 / job.total);
                builder.setContentText(String.format(Locale.US, "%d%% · %s / %s",
                        percent, human(job.downloaded), human(job.total)))
                        .setProgress(100, percent, false);
            } else {
                builder.setContentText(human(job.downloaded))
                        .setProgress(0, 0, true);
            }
        }
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) {
            builder.setContentIntent(PendingIntent.getActivity(this, 0, launch, immutableFlags()));
        }
        return builder.build();
    }

    private int immutableFlags() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                : PendingIntent.FLAG_UPDATE_CURRENT;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "识别模型下载", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("下载语音识别模型时的进度通知");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        manager.createNotificationChannel(channel);
    }

    static String human(long bytes) {
        if (bytes <= 0) return "0B";
        String[] units = {"B", "KB", "MB", "GB"};
        int index = 0;
        double value = bytes;
        while (value >= 1024 && index < units.length - 1) {
            value /= 1024;
            index++;
        }
        return String.format(Locale.US, index == 0 ? "%.0f%s" : "%.1f%s", value, units[index]);
    }

    /** 从 416 响应的 Content-Range（bytes *\/12345）里取远端文件总长，取不到返回 -1 */
    private static long parseContentRangeTotal(String header) {
        if (header == null || header.isEmpty()) {
            return -1L;
        }
        int slash = header.lastIndexOf('/');
        if (slash < 0 || slash + 1 >= header.length()) {
            return -1L;
        }
        try {
            return Long.parseLong(header.substring(slash + 1).trim());
        } catch (NumberFormatException e) {
            return -1L;
        }
    }

    /** 给 React 模块用：查状态（文件已存在优先返回成功）。 */
    public static Bundle queryState(Context context, int id) {
        Bundle bundle = new Bundle();
        if (id <= 0) {
            bundle.putString("status", "failed");
            return bundle;
        }
        Job job = JOBS.get(id);
        String fileName = job == null ? null : job.fileName;
        if (job != null) {
            bundle.putString("status", job.status);
            bundle.putLong("downloaded", job.downloaded);
            bundle.putLong("total", job.total);
            if (job.error != null) bundle.putString("error", job.error);
        } else {
            bundle.putString("status", "pending");
            bundle.putLong("downloaded", 0L);
            bundle.putLong("total", 0L);
        }
        if (fileName != null) {
            File target = new File(modelDir(context), fileName);
            if (target.exists() && target.length() > 0) {
                bundle.putString("status", "successful");
                bundle.putLong("downloaded", target.length());
                bundle.putLong("total", target.length());
            }
        }
        return bundle;
    }

    public static void requestCancel(Context context, int id) {
        Job job = JOBS.get(id);
        Intent intent = new Intent(context, ModelDownloadService.class);
        intent.setAction(ACTION_CANCEL);
        if (job != null) intent.putExtra("fileName", job.fileName);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent);
        } else {
            context.startService(intent);
        }
    }
}
