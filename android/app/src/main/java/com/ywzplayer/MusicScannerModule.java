package com.ywzplayer;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.provider.DocumentsContract;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * YWZPlayer 原生媒体模块。
 *
 * 职责：
 * 1) 通过 MediaStore 扫描本地音频（默认只保留时长 >= 30s 的可解码音频，排除视频）；
 * 2) 探测同目录同名 .lrc 歌词并读取（UTF-8 / GB18030 自动识别）；
 * 3) 权限状态查询、「所有文件访问」引导；
 * 4) 屏幕方向锁定（自动 / 竖屏 / 横屏）。
 */
public class MusicScannerModule extends ReactContextBaseJavaModule {

    public static final String NAME = "MusicScanner";

    /** 扫描分批事件：每 200 首向 JS 推一次，减少桥接层一次性大对象分配 */
    private static final int SCAN_BATCH_SIZE = 200;
    private static final String SCAN_BATCH_EVENT = "MusicScanBatch";

    /**
     * 当前是否停留在首页级（Tabs 根）。返回键的"两次退出"由 MainActivity 原生消费，
     * JS 在路由变化时通过 setAtRoot 同步；默认 true，避免启动瞬间按键无人处理。
     */
    private static volatile boolean atRootTab = true;

    public static boolean isAtRootTab() {
        return atRootTab;
    }

    @ReactMethod
    public void setAtRoot(boolean isRoot) {
        atRootTab = isRoot;
    }

    /**
     * 探测某首歌同目录下是否存在同名 .lrc（大小写不敏感）。
     * 播放页/歌词页每次进入时调用，兼容「扫描之后才把歌词放进目录」的场景。
     * resolve 值：文件绝对路径字符串，或 null。
     */
    @ReactMethod
    public void findLyrics(String songPath, Promise promise) {
        try {
            File lrc = findSidecarLrc(songPath, new HashMap<>());
            promise.resolve(lrc == null ? null : lrc.getAbsolutePath());
        } catch (Exception e) {
            promise.reject("FIND_LYRICS_FAILED", e);
        }
    }

    /**
     * 歌词目录（统一放公共 Download/YWZPlayer/lyrics，系统文件管理器可直接打开）。
     * 没开「所有文件访问」时退回 App 专属目录 files/lyrics，保证保存仍可用；
     * 旧版遗留在 files/lyrics 的歌词会在这里被迁移到新目录。
     */
    @ReactMethod
    public void getLyricsDir(Promise promise) {
        try {
            promise.resolve(ensureLyricsDir(getReactApplicationContext()).getAbsolutePath());
        } catch (Exception e) {
            promise.reject("LYRICS_DIR_FAILED", e);
        }
    }

    /**
     * 用系统文件管理器打开目录（「打开保存目录」「打开本地歌词库」）。
     * 传空串打开歌词目录（公共 Download/YWZPlayer/lyrics）；Android 11+ 系统文件管理器对 Android/data 有限制，
     * 这里先精确打开目标目录，不行再逐级回退到上级目录，尽量让用户落到能看见文件的位置。
     */
    @ReactMethod
    public void openDirectory(String path, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            File target;
            if (path == null || path.isEmpty()) {
                target = ensureLyricsDir(ctx);
            } else {
                target = new File(path);
            }
            // Android 11+ 的系统文件管理器进不了 Android/data、Android/obb：这种路径点了也是空白/被拦，
            // 用户观感就是「没反应」。直接换成公共歌词目录（Download/YWZPlayer/lyrics）。
            if (isRestrictedPath(target.getAbsolutePath())) {
                File publicDir = publicLyricsDir(ctx);
                DiagModule.write(ctx, "scanner",
                        "open-directory fallback path=" + target.getAbsolutePath()
                                + " restricted=true public=" + publicDir.getAbsolutePath());
                target = publicDir;
            }
            if (!target.exists() && !target.mkdirs()) {
                DiagModule.write(ctx, "scanner",
                        "open-directory mkdirs-failed path=" + target.getAbsolutePath());
                promise.resolve(false);
                return;
            }
            boolean opened = openSystemDirectory(ctx, target);
            DiagModule.write(ctx, "scanner",
                    "open-directory path=" + target.getAbsolutePath() + " opened=" + opened);
            promise.resolve(opened);
        } catch (Exception e) {
            DiagModule.write(ctx, "scanner", "open-directory failed path=" + path + " error=" + e);
            promise.reject("OPEN_DIRECTORY_FAILED", e);
        }
    }

    /** Android 11+ 系统文件管理器不能浏览的目录：应用专属外部目录（Android/data、Android/obb）。 */
    private static boolean isRestrictedPath(String absolutePath) {
        return absolutePath.contains("/Android/data/") || absolutePath.endsWith("/Android/data")
                || absolutePath.contains("/Android/obb/") || absolutePath.endsWith("/Android/obb");
    }

    /** 逐级尝试用系统的「文件」应用打开目录；全部失败返回 false。 */
    private static boolean openSystemDirectory(Context ctx, File dir) {
        if (dir == null) {
            return false;
        }
        String root = Environment.getExternalStorageDirectory().getAbsolutePath();
        String absolute = dir.getAbsolutePath();
        if (!absolute.startsWith(root)) {
            // App 私有目录（/data/user/0/...）系统文件管理器无法浏览
            return false;
        }
        String relative = absolute.substring(root.length());
        if (relative.startsWith("/")) {
            relative = relative.substring(1);
        }
        String candidate = relative;
        while (true) {
            if (openDocumentsDir(ctx, candidate)) {
                return true;
            }
            int slash = candidate.lastIndexOf('/');
            if (slash < 0) {
                break;
            }
            candidate = candidate.substring(0, slash);
        }
        return openDocumentsDir(ctx, "");
    }

    /** 让系统文件应用直接落到 externalstorage 的某个目录；意图无法处理时返回 false 交给上层回退。 */
    private static boolean openDocumentsDir(Context ctx, String relative) {
        String docId = relative.isEmpty() ? "primary:" : "primary:" + relative;
        Uri uri;
        try {
            uri = DocumentsContract.buildDocumentUri(
                "com.android.externalstorage.documents", docId);
        } catch (Throwable ignored) {
            return false;
        }
        // 各家 ROM 注册的 MIME 不一样：目录标准是 vnd.android.document/directory，
        // 有的文件管理器只认 resource/folder 或 */*，逐个试，能开就行。
        String[] types = new String[] {
            DocumentsContract.Document.MIME_TYPE_DIR,
            "resource/folder",
            "*/*",
        };
        for (String type : types) {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, type);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                ctx.startActivity(intent);
                return true;
            } catch (Throwable ignored) {
                // 换下一个 MIME 继续试
            }
        }
        return false;
    }

    /** 公共同步目录：Download/YWZPlayer/lyrics（系统文件管理器可直接进入，不像 Android/data 受限） */
    private static File publicLyricsDir(Context context) {
        // 直接用公共存储根目录拼 Download：部分编译环境的 Environment 常量不全，避免依赖它
        File download = new File(Environment.getExternalStorageDirectory(), "Download");
        return new File(download, "YWZPlayer/lyrics");
    }

    /** 公共歌词目录的绝对路径（不存在时创建） */
    @ReactMethod
    public void getPublicLyricsDir(Promise promise) {
        try {
            File dir = publicLyricsDir(getReactApplicationContext());
            if (!dir.exists() && !dir.mkdirs()) {
                promise.reject("PUBLIC_LYRICS_DIR_FAILED", "无法创建公共歌词目录：" + dir.getAbsolutePath());
                return;
            }
            promise.resolve(dir.getAbsolutePath());
        } catch (Exception e) {
            promise.reject("PUBLIC_LYRICS_DIR_FAILED", e);
        }
    }

    /**
     * 把旧版 files/lyrics 里残留的歌词补导到公共歌词目录（Download/YWZPlayer/lyrics）。
     * 只复制新增/变更的文件（同名且大小一致、时间不旧就跳过），返回 {dir, copied}。
     */
    @ReactMethod
    public void syncLyricsToPublic(Promise promise) {
        Thread worker = new Thread(() -> {
            try {
                Context ctx = getReactApplicationContext();
                File source = legacyLyricsDir(ctx);
                File target = publicLyricsDir(ctx);
                if (!target.exists() && !target.mkdirs()) {
                    promise.reject("SYNC_LYRICS_FAILED", "无法创建公共歌词目录：" + target.getAbsolutePath());
                    return;
                }
                int copied = 0;
                File[] files = source.listFiles();
                if (files != null) {
                    for (File file : files) {
                        String name = file.getName();
                        if (!file.isFile() || !(name.endsWith(".ywzlrc") || name.endsWith(".lrc"))) {
                            continue;
                        }
                        File out = new File(target, name);
                        if (out.getAbsolutePath().equals(file.getAbsolutePath())) {
                            continue;
                        }
                        if (out.isFile() && out.length() == file.length()
                            && out.lastModified() >= file.lastModified()) {
                            continue;
                        }
                        copyFile(file, out);
                        copied++;
                    }
                }
                WritableMap map = Arguments.createMap();
                map.putString("dir", target.getAbsolutePath());
                map.putInt("copied", copied);
                promise.resolve(map);
            } catch (Exception e) {
                promise.reject("SYNC_LYRICS_FAILED", e);
            }
        }, "ywzplayer-lyrics-sync");
        worker.setPriority(Thread.MIN_PRIORITY + 1);
        worker.start();
    }

    private static void copyFile(File source, File target) throws IOException {
        try (FileInputStream in = new FileInputStream(source);
             FileOutputStream out = new FileOutputStream(target)) {
            byte[] buffer = new byte[8 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
        }
        // 保留原始时间戳，下次同步可以按 mtime 跳过未变化的文件
        target.setLastModified(source.lastModified());
    }

    /** 在 App 内部歌词目录里查同名歌词（.ywzlrc 优先，其次 .lrc），返回绝对路径或 null */
    @ReactMethod
    public void findStoredLyrics(String songPath, Promise promise) {
        try {
            File stored = findStoredLyricsFile(getReactApplicationContext(), songPath);
            promise.resolve(stored == null ? null : stored.getAbsolutePath());
        } catch (Exception e) {
            promise.reject("FIND_STORED_LYRICS_FAILED", e);
        }
    }

    // ===== 本地歌词库（列表 / 修改 / 重命名 / 删除）=====

    /** 本地歌词库列表：歌词目录下的 .ywzlrc（不含 .lrc，避免和导出副本互相冲突），按修改时间倒序 */
    @ReactMethod
    public void listLocalLyrics(Promise promise) {
        try {
            Context ctx = getReactApplicationContext();
            File dir = ensureLyricsDir(ctx);
            File[] files = dir.listFiles();
            List<File> items = new ArrayList<>();
            if (files != null) {
                for (File file : files) {
                    // 只列打轴产物 .ywzlrc：同目录的 .lrc 是导出副本，在这里改会和源文件冲突
                    if (file.isFile() && file.getName().toLowerCase(Locale.ROOT).endsWith(".ywzlrc")) {
                        items.add(file);
                    }
                }
            }
            items.sort((left, right) -> Long.compare(right.lastModified(), left.lastModified()));
            WritableArray array = Arguments.createArray();
            for (File file : items) {
                WritableMap map = Arguments.createMap();
                map.putString("fileName", file.getName());
                map.putString("path", file.getAbsolutePath());
                map.putDouble("size", (double) file.length());
                map.putDouble("updatedAt", (double) file.lastModified());
                map.putInt("lineCount", countLyricLines(file));
                array.pushMap(map);
            }
            promise.resolve(array);
        } catch (Exception e) {
            promise.reject("LIST_LOCAL_LYRICS_FAILED", e);
        }
    }

    /** 删除任意一条本地歌词（绝对路径），同时删掉公共目录里的同名导出拷贝 */
    @ReactMethod
    public void deleteLyricsFile(String path, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            File target = new File(path);
            if (!isLyricsName(target.getName())) {
                promise.reject("INVALID_LYRICS_PATH", "不是歌词文件：" + path);
                return;
            }
            boolean deleted = target.delete();
            boolean publicDeleted = deletePublicLyricsCopy(ctx, target.getName());
            DiagModule.write(ctx, "scanner", "delete-lyrics path=" + path
                    + " deleted=" + deleted + " publicDeleted=" + publicDeleted);
            WritableMap map = Arguments.createMap();
            map.putBoolean("deleted", deleted);
            map.putBoolean("publicDeleted", publicDeleted);
            promise.resolve(map);
        } catch (Exception e) {
            DiagModule.write(ctx, "scanner", "delete-lyrics failed path=" + path + " error=" + e);
            promise.reject("DELETE_LYRICS_FAILED", e);
        }
    }

    /** 重命名本地歌词库里的文件（同步公共目录：删旧拷贝、写新拷贝） */
    @ReactMethod
    public void renameLocalLyrics(String fileName, String newName, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            File source = lyricsFileEntry(ctx, fileName);
            if (source == null) {
                promise.reject("INVALID_FILE_NAME", "非法歌词文件名：" + fileName);
                return;
            }
            if (!source.isFile()) {
                promise.reject("LYRICS_NOT_FOUND", "歌词不存在：" + fileName);
                return;
            }
            String normalized = normalizeLyricsName(fileName, newName);
            if (normalized == null) {
                promise.reject("INVALID_FILE_NAME", "非法歌词文件名：" + newName);
                return;
            }
            File target = new File(source.getParentFile(), normalized);
            if (target.exists()) {
                promise.reject("LYRICS_EXISTS", "已存在同名歌词：" + normalized);
                return;
            }
            if (!source.renameTo(target)) {
                promise.reject("RENAME_LYRICS_FAILED", "重命名失败：" + normalized);
                return;
            }
            deletePublicLyricsCopy(ctx, fileName);
            boolean publicCopied = copyLyricsToPublic(ctx, target);
            WritableMap map = Arguments.createMap();
            map.putString("fileName", normalized);
            map.putString("path", target.getAbsolutePath());
            map.putBoolean("publicCopied", publicCopied);
            DiagModule.write(ctx, "scanner", "rename-lyrics from=" + fileName
                    + " to=" + normalized + " publicCopied=" + publicCopied);
            promise.resolve(map);
        } catch (Exception e) {
            promise.reject("RENAME_LYRICS_FAILED", e);
        }
    }

    /** 覆盖写入本地歌词库里的文件（歌词文本编辑），同步公共目录 */
    @ReactMethod
    public void writeLocalLyrics(String fileName, String content, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            File target = lyricsFileEntry(ctx, fileName);
            if (target == null) {
                promise.reject("INVALID_FILE_NAME", "非法歌词文件名：" + fileName);
                return;
            }
            String text = content == null ? "" : content;
            try (FileOutputStream out = new FileOutputStream(target)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
            }
            boolean publicCopied = copyLyricsToPublic(ctx, target);
            WritableMap map = Arguments.createMap();
            map.putString("path", target.getAbsolutePath());
            map.putBoolean("publicCopied", publicCopied);
            DiagModule.write(ctx, "scanner", "write-lyrics file=" + fileName
                    + " bytes=" + target.length() + " publicCopied=" + publicCopied);
            promise.resolve(map);
        } catch (Exception e) {
            promise.reject("WRITE_LYRICS_FAILED", e);
        }
    }

    private static boolean isLyricsName(String name) {
        if (name == null) {
            return false;
        }
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".ywzlrc") || lower.endsWith(".lrc");
    }

    /** 校验文件名并返回内部歌词目录下的条目；带路径分隔符或非法后缀返回 null */
    private static File lyricsFileEntry(Context ctx, String fileName) {
        if (fileName == null) {
            return null;
        }
        String name = fileName.trim();
        if (name.isEmpty() || name.contains("/") || name.contains("\\") || name.contains("..")) {
            return null;
        }
        if (!isLyricsName(name)) {
            return null;
        }
        return new File(ensureLyricsDir(ctx), name);
    }

    /** 新文件名规范化：没写后缀时沿用原后缀；后缀非法或为空返回 null */
    private static String normalizeLyricsName(String oldName, String newName) {
        if (newName == null) {
            return null;
        }
        String name = newName.trim();
        if (name.isEmpty() || name.contains("/") || name.contains("\\") || name.contains("..")) {
            return null;
        }
        if (!isLyricsName(name)) {
            int dot = oldName.lastIndexOf('.');
            if (dot < 0) {
                return null;
            }
            name = name + oldName.substring(dot);
        }
        return isLyricsName(name) ? name : null;
    }

    private static int countLyricLines(File file) {
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8 * 1024];
            int read;
            while ((read = in.read(chunk)) != -1) {
                buffer.write(chunk, 0, read);
            }
            String text = buffer.toString("UTF-8");
            if (isLyricsName(file.getName()) && file.getName().toLowerCase(Locale.ROOT).endsWith(".ywzlrc")) {
                int count = 0;
                int from = 0;
                while (true) {
                    int index = text.indexOf("\"startMs\"", from);
                    if (index < 0) {
                        break;
                    }
                    count++;
                    from = index + 9;
                }
                return count;
            }
            int count = 0;
            for (String line : text.split("\n")) {
                String trimmed = line.trim();
                if (trimmed.startsWith("[") && trimmed.contains("]")) {
                    count++;
                }
            }
            return count;
        } catch (Throwable ignored) {
            return 0;
        }
    }

    /** 把单个歌词文件拷到公共目录（无权限/失败时返回 false，不抛）；已经就在公共目录时直接返回 true */
    private static boolean copyLyricsToPublic(Context ctx, File file) {
        try {
            File publicDir = publicLyricsDir(ctx);
            File out = new File(publicDir, file.getName());
            // 歌词现在默认就存在公共目录：同路径再拷会先把源文件截断，必须跳过
            if (out.getAbsolutePath().equals(file.getAbsolutePath())) {
                return true;
            }
            if (!publicDir.exists() && !publicDir.mkdirs()) {
                return false;
            }
            copyFile(file, out);
            return true;
        } catch (Throwable t) {
            DiagModule.write(ctx, "scanner", "copy-public-lyrics failed file=" + file.getName() + " error=" + t);
            return false;
        }
    }

    /** 删除公共目录里的同名歌词拷贝；本来就不存在也算成功 */
    private static boolean deletePublicLyricsCopy(Context ctx, String fileName) {
        try {
            File copy = new File(publicLyricsDir(ctx), fileName);
            return !copy.exists() || copy.delete();
        } catch (Throwable t) {
            return false;
        }
    }

    /** 删除已下载的语音识别模型文件 */
    @ReactMethod
    public void deleteModelFile(String fileName, Promise promise) {
        try {
            Context ctx = getReactApplicationContext();
            File base = ctx.getExternalFilesDir(null);
            File dir = new File(base != null ? base : ctx.getFilesDir(), "models");
            File file = new File(dir, fileName);
            boolean deleted = !file.exists() || file.delete();
            promise.resolve(deleted);
        } catch (Exception e) {
            promise.reject("DELETE_MODEL_FAILED", e);
        }
    }

    /** ExoPlayer/Android 可解码的主流音频容器（不含视频容器） */
    private static final Set<String> SUPPORTED_EXT = new HashSet<>(Arrays.asList(
        "mp3", "flac", "aac", "m4a", "ogg", "oga", "opus", "wav", "wave",
        "aiff", "aif", "mka", "mp2", "amr", "mid", "midi"));

    /** 明确排除的视频容器（仅用于统计，不进入曲库） */
    private static final Set<String> VIDEO_EXT = new HashSet<>(Arrays.asList(
        "mp4", "m4v", "mkv", "avi", "mov", "wmv", "flv", "webm", "3gp", "3g2",
        "ts", "mts", "m2ts", "mpg", "mpeg", "rmvb", "vob", "ogv", "rm", "asf", "f4v"));

    public MusicScannerModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @NonNull
    @Override
    public String getName() {
        return NAME;
    }

    // ---------------------------------------------------------------------
    // 权限
    // ---------------------------------------------------------------------

    @ReactMethod
    public void getPermissionStatus(Promise promise) {
        try {
            ReactApplicationContext ctx = getReactApplicationContext();
            boolean audio;
            if (Build.VERSION.SDK_INT >= 33) {
                audio = ctx.checkSelfPermission("android.permission.READ_MEDIA_AUDIO")
                    == PackageManager.PERMISSION_GRANTED;
            } else {
                audio = ctx.checkSelfPermission(android.Manifest.permission.READ_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
            }
            boolean allFiles = true;
            if (Build.VERSION.SDK_INT >= 30) {
                allFiles = Environment.isExternalStorageManager();
            }
            WritableMap map = Arguments.createMap();
            map.putBoolean("audio", audio);
            map.putBoolean("allFiles", allFiles);
            map.putInt("sdkInt", Build.VERSION.SDK_INT);
            promise.resolve(map);
        } catch (Exception e) {
            promise.reject("PERMISSION_STATUS_FAILED", e);
        }
    }

    @ReactMethod
    public void openAllFilesSettings(Promise promise) {
        try {
            ReactApplicationContext ctx = getReactApplicationContext();
            Intent intent;
            if (Build.VERSION.SDK_INT >= 30) {
                intent = new Intent(
                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + ctx.getPackageName()));
            } else {
                intent = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + ctx.getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("OPEN_SETTINGS_FAILED", e);
        }
    }

    // ---------------------------------------------------------------------
    // 扫描
    // ---------------------------------------------------------------------

    @ReactMethod
    public void scanAudio(ReadableMap options, Promise promise) {
        // 扫描要逐个文件读标签/歌词（几千个文件），绝不能占住原生模块队列线程，
        // 否则通知、方向设置等其它原生调用会排在后面，表现为切底部 Tab 卡顿。
        Thread worker = new Thread(() -> {
            try {
                scanAudioInternal(options, promise);
            } catch (Throwable error) {
                promise.reject("SCAN_FAILED", error);
            }
        }, "ywzplayer-scan");
        worker.setPriority(Thread.MIN_PRIORITY + 2);
        worker.start();
    }

    private void scanAudioInternal(ReadableMap options, Promise promise) {
        long minDurationMs = 30000L;
        boolean detectLyrics = true;
        if (options != null) {
            if (options.hasKey("minDurationMs")) {
                minDurationMs = (long) options.getDouble("minDurationMs");
            }
            if (options.hasKey("detectLyrics")) {
                detectLyrics = options.getBoolean("detectLyrics");
            }
        }

        long startedAt = System.currentTimeMillis();
        WritableArray songs = Arguments.createArray();
        int skippedShort = 0;
        int skippedUnsupported = 0;
        int skippedVideo = 0;
        int skippedEmpty = 0;
        // 目录级 lrc 索引缓存：一张专辑几十首歌同目录时只 listFiles 一次。
        Map<String, File[]> lrcDirCache = new HashMap<>();
        // 分批推送缓冲区
        WritableArray batch = Arguments.createArray();

        ContentResolver resolver = getReactApplicationContext().getContentResolver();
        String[] projection = {
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.ALBUM_ID,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.DATA,
            MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.TRACK,
            MediaStore.Audio.Media.YEAR,
            MediaStore.Audio.Media.DISPLAY_NAME,
        };
        String selection = null;
        String[] selectionArgs = null;
        String orderBy = MediaStore.Audio.Media.TITLE + " COLLATE NOCASE ASC";

        Cursor cursor = null;
        try {
            cursor = resolver.query(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                selectionArgs,
                orderBy);
        } catch (Exception e) {
            promise.reject("SCAN_QUERY_FAILED", e);
            return;
        }
        if (cursor == null) {
            promise.reject("SCAN_NO_CURSOR", "MediaStore 返回空游标（可能缺少存储权限）");
            return;
        }

        try {
            int idIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
            int titleIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
            int artistIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
            int albumIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
            int albumIdIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID);
            int durationIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION);
            int dataIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATA);
            int sizeIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE);
            int addedIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED);
            int mimeIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE);
            int trackIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TRACK);
            int yearIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.YEAR);

            while (cursor.moveToNext()) {
                String path = cursor.getString(dataIdx);
                if (path == null || path.isEmpty()) {
                    skippedEmpty++;
                    continue;
                }
                String ext = extensionOf(path);
                if (VIDEO_EXT.contains(ext)) {
                    skippedVideo++;
                    continue;
                }
                if (!SUPPORTED_EXT.contains(ext)) {
                    skippedUnsupported++;
                    continue;
                }
                String mime = cursor.getString(mimeIdx);
                if (mime != null && mime.startsWith("video/")) {
                    skippedVideo++;
                    continue;
                }
                long duration = cursor.getLong(durationIdx);
                if (duration < minDurationMs) {
                    skippedShort++;
                    continue;
                }

                long id = cursor.getLong(idIdx);
                long albumId = cursor.getLong(albumIdIdx);
                String title = cursor.getString(titleIdx);
                if (title == null || title.trim().isEmpty()) {
                    title = stripExtension(new File(path).getName());
                }
                String artist = cursor.getString(artistIdx);
                if (artist == null || artist.trim().isEmpty()
                    || MediaStore.UNKNOWN_STRING.equals(artist)) {
                    artist = "未知艺术家";
                }
                String album = cursor.getString(albumIdx);
                if (album == null || album.trim().isEmpty()
                    || MediaStore.UNKNOWN_STRING.equals(album)) {
                    album = "未知专辑";
                }

                WritableMap song = Arguments.createMap();
                song.putString("id", String.valueOf(id));
                song.putString("title", title);
                song.putString("artist", artist);
                song.putString("album", album);
                song.putString("albumId", String.valueOf(albumId));
                song.putString("albumArtUri",
                    ContentUris.withAppendedId(
                        Uri.parse("content://media/external/audio/albumart"), albumId).toString());
                song.putDouble("durationMs", (double) duration);
                song.putString("path", path);
                song.putString("uri", ContentUris.withAppendedId(
                    MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id).toString());
                song.putDouble("size", (double) cursor.getLong(sizeIdx));
                String mimeValue = cursor.getString(mimeIdx);
                song.putString("mimeType", mimeValue == null ? "" : mimeValue);
                song.putDouble("addedAt", cursor.getLong(addedIdx) * 1000.0);
                song.putInt("track", cursor.getInt(trackIdx));
                song.putInt("year", cursor.getInt(yearIdx));
                song.putString("ext", ext);
                applyTags(new File(path), song);
                fixFromFileName(path, song);

                if (detectLyrics) {
                    File lrc = findSidecarLrc(path, lrcDirCache);
                    if (lrc != null) {
                        song.putBoolean("hasLyrics", true);
                        song.putString("lrcPath", lrc.getAbsolutePath());
                    } else {
                        song.putBoolean("hasLyrics", false);
                    }
                }
                // 注意顺序：pushMap 会把 song 的底层数据转移（consume）进数组，
                // 之后再对其 copy/读取都会抛 IllegalStateException("Map already consumed")。
                // 所以先给分批数组拷一份副本，再把原 song 放进最终结果数组。
                WritableMap batchSong = song.copy();
                songs.pushMap(song);
                batch.pushMap(batchSong);
                if (batch.size() >= SCAN_BATCH_SIZE) {
                    emitBatch(batch);
                    batch = Arguments.createArray();
                }
            }
        } catch (Exception e) {
            promise.reject("SCAN_READ_FAILED", e);
            return;
        } finally {
            try {
                cursor.close();
            } catch (Exception ignored) {
            }
        }

        if (batch.size() > 0) {
            emitBatch(batch);
        }

        WritableMap stats = Arguments.createMap();
        stats.putInt("total", songs.size());
        stats.putInt("skippedShort", skippedShort);
        stats.putInt("skippedUnsupported", skippedUnsupported);
        stats.putInt("skippedVideo", skippedVideo);
        stats.putInt("skippedEmpty", skippedEmpty);
        stats.putDouble("elapsedMs", (double) (System.currentTimeMillis() - startedAt));
        stats.putDouble("minDurationMs", (double) minDurationMs);

        WritableMap result = Arguments.createMap();
        result.putArray("songs", songs);
        result.putMap("stats", stats);
        promise.resolve(result);
    }

    /** 把一批歌曲推给 JS；监听方不存在时安静忽略。 */
    private void emitBatch(WritableArray batch) {
        try {
            WritableMap payload = Arguments.createMap();
            payload.putArray("songs", batch);
            getReactApplicationContext().emitDeviceEvent(SCAN_BATCH_EVENT, payload);
        } catch (Exception ignored) {
            // JS 侧尚未订阅或已卸载时忽略
        }
    }

    // ---------------------------------------------------------------------
    // 歌词读取（自动识别 UTF-8 / UTF-16 / GB18030）
    // ---------------------------------------------------------------------

    private void applyTags(File file, WritableMap song) {
        try {
            Map<String, String> tags = TagReader.readTags(file);
            if (tags == null || tags.isEmpty()) {
                return;
            }
            String tagTitle = acceptableText(tags.get("title"));
            String tagArtist = acceptableText(tags.get("artist"));
            String tagAlbum = acceptableText(tags.get("album"));
            if (tagTitle != null) {
                song.putString("title", tagTitle);
            }
            if (tagArtist != null) {
                song.putString("artist", tagArtist);
            }
            if (tagAlbum != null) {
                song.putString("album", tagAlbum);
            }
            String year = tags.get("year");
            if (year != null) {
                try {
                    int parsed = Integer.parseInt(year.trim());
                    if (parsed > 0) {
                        song.putInt("year", parsed);
                    }
                } catch (NumberFormatException ignored) {
                    // ignore
                }
            }
        } catch (Exception ignored) {
            // 标签解析失败时保留 MediaStore 结果
        }
    }

    private static String acceptableText(String value) {
        if (value == null) {
            return null;
        }
        String text = value.replace('\uFFFD', ' ').replace('\u0000', ' ').trim();
        text = text.replaceAll("\\s+", " ");
        if (text.isEmpty()) {
            return null;
        }
        if (text.replace("?", "").replace("？", "").trim().isEmpty()) {
            return null;
        }
        return text;
    }

    /**
     * 标签缺失或乱码（如 MediaStore 把 GBK 标签显示成 ???）时，从「歌手-歌曲」文件名兜底：
     * artist 取第一个 "-" 之前的部分，title 取之后的部分。
     */
    private static void fixFromFileName(String path, WritableMap song) {
        String name = stripExtension(new File(path).getName()).trim();
        if (name.isEmpty()) {
            return;
        }
        String normalized = name.replace('－', '-').replace('—', '-').replace('_', '-').trim();
        String title = song.getString("title");
        String artist = song.getString("artist");
        boolean badArtist = isBadText(artist) || "未知艺术家".equals(artist);
        boolean titleFromFile = isBadText(title) || name.equals(title);
        int sep = normalized.indexOf('-');
        if (badArtist && sep > 0 && sep < normalized.length() - 1) {
            String artistPart = normalized.substring(0, sep).trim();
            if (!artistPart.isEmpty()) {
                song.putString("artist", artistPart);
            }
        }
        if (titleFromFile) {
            String titlePart = sep > 0 && sep < normalized.length() - 1
                ? normalized.substring(sep + 1).trim()
                : name;
            if (!titlePart.isEmpty()) {
                song.putString("title", titlePart);
            }
        }
    }

    private static boolean isBadText(String value) {
        if (value == null) {
            return true;
        }
        String trimmed = value.trim();
        if (trimmed.isEmpty()) {
            return true;
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c != '?' && c != '？' && c != '\uFFFD' && !Character.isWhitespace(c)) {
                return false;
            }
        }
        return true;
    }

    @ReactMethod
    public void readTextFile(String path, Promise promise) {
        try {
            byte[] bytes = readAllBytes(new File(path));
            WritableMap map = Arguments.createMap();
            if (bytes.length >= 3
                && (bytes[0] & 0xFF) == 0xEF
                && (bytes[1] & 0xFF) == 0xBB
                && (bytes[2] & 0xFF) == 0xBF) {
                byte[] body = Arrays.copyOfRange(bytes, 3, bytes.length);
                map.putString("content", new String(body, StandardCharsets.UTF_8));
                map.putString("encoding", "utf-8-bom");
                promise.resolve(map);
                return;
            }
            if (bytes.length >= 2 && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xFE) {
                map.putString("content", new String(bytes, StandardCharsets.UTF_16LE));
                map.putString("encoding", "utf-16le");
                promise.resolve(map);
                return;
            }
            if (bytes.length >= 2 && (bytes[0] & 0xFF) == 0xFE && (bytes[1] & 0xFF) == 0xFF) {
                map.putString("content", new String(bytes, StandardCharsets.UTF_16BE));
                map.putString("encoding", "utf-16be");
                promise.resolve(map);
                return;
            }
            try {
                CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT);
                CharBuffer buffer = decoder.decode(ByteBuffer.wrap(bytes));
                map.putString("content", buffer.toString());
                map.putString("encoding", "utf-8");
            } catch (CharacterCodingException decodeError) {
                // 中文 LRC 常见 GBK/GB18030 编码，作为兜底
                String gb = new String(bytes, Charset.forName("GB18030"));
                map.putString("content", gb);
                map.putString("encoding", "gb18030");
            }
            promise.resolve(map);
        } catch (Exception e) {
            promise.reject("READ_TEXT_FAILED", e);
        }
    }

    // ---------------------------------------------------------------------
    // 屏幕方向 & 应用信息
    // ---------------------------------------------------------------------

    @ReactMethod
    public void setOrientation(String mode, Promise promise) {
        Activity activity = getCurrentActivity();
        if (activity == null) {
            promise.reject("NO_ACTIVITY", "当前没有可用的 Activity");
            return;
        }
        final int orientation;
        if ("portrait".equals(mode)) {
            orientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT;
        } else if ("landscape".equals(mode)) {
            orientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        } else {
            orientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
        }
        activity.runOnUiThread(() -> {
            activity.setRequestedOrientation(orientation);
            promise.resolve(true);
        });
    }

    @ReactMethod
    public void getAppInfo(Promise promise) {
        try {
            ReactApplicationContext ctx = getReactApplicationContext();
            android.content.pm.PackageInfo info = ctx.getPackageManager()
                .getPackageInfo(ctx.getPackageName(), 0);
            WritableMap map = Arguments.createMap();
            map.putString("packageName", ctx.getPackageName());
            map.putString("versionName", info.versionName == null ? "" : info.versionName);
            map.putInt("versionCode",
                Build.VERSION.SDK_INT >= 28 ? (int) info.getLongVersionCode() : info.versionCode);
            promise.resolve(map);
        } catch (Exception e) {
            promise.reject("APP_INFO_FAILED", e);
        }
    }

    // ---------------------------------------------------------------------
    // 歌词编辑 / 语音识别辅助
    // ---------------------------------------------------------------------

    /** 歌词文件后缀查找优先级：自研 .ywzlrc 优先，其次旧 .lrc */
    private static final String[] LYRIC_EXTENSIONS = {"ywzlrc", "lrc"};

    /** 写入 UTF-8 文本（歌词编辑页保存 .ywzlrc 用）；父目录不存在会自动创建 */
    @ReactMethod
    public void writeTextFile(String path, String content, Promise promise) {
        try {
            if (path == null || path.isEmpty()) {
                promise.reject("WRITE_TEXT_EMPTY_PATH", "path is empty");
                return;
            }
            File file = new File(path);
            File parent = file.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                promise.reject("WRITE_TEXT_MKDIR_FAILED",
                        "cannot create " + parent.getAbsolutePath());
                return;
            }
            byte[] bytes = content == null
                    ? new byte[0]
                    : content.getBytes(StandardCharsets.UTF_8);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
                out.flush();
            }
            promise.resolve(file.getAbsolutePath());
        } catch (Exception e) {
            promise.reject("WRITE_TEXT_FAILED", e);
        }
    }

    /**
     * 把 APK assets 里的文件复制到 cacheDir（whisper 模型用）。
     * 目标已存在且大小一致时直接复用，避免每次识别都重拷 30MB。
     */
    @ReactMethod
    public void copyAssetToCache(String assetPath, String fileName, Promise promise) {
        try {
            File target = new File(getReactApplicationContext().getCacheDir(), fileName);
            AssetManager assets = getReactApplicationContext().getAssets();
            long expected = 0;
            try (InputStream probe = assets.open(assetPath)) {
                byte[] probeBuffer = new byte[8192];
                int read = probe.read(probeBuffer);
                while (read != -1) {
                    expected += read;
                    read = probe.read(probeBuffer);
                }
            }
            if (expected <= 0) {
                promise.reject("COPY_ASSET_EMPTY", "asset is empty: " + assetPath);
                return;
            }
            if (target.isFile() && target.length() == expected) {
                promise.resolve(target.getAbsolutePath());
                return;
            }
            File tmp = new File(target.getAbsolutePath() + ".tmp");
            try (InputStream in = assets.open(assetPath);
                 FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] buffer = new byte[65536];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                }
                out.flush();
            }
            if (target.exists() && !target.delete()) {
                throw new Exception("cannot replace " + target.getAbsolutePath());
            }
            if (!tmp.renameTo(target)) {
                throw new Exception("cannot rename to " + target.getAbsolutePath());
            }
            promise.resolve(target.getAbsolutePath());
        } catch (Exception e) {
            promise.reject("COPY_ASSET_FAILED", e);
        }
    }

    /**
     * 模型目录：优先 App 专属外部目录（文件管理里可见 Android/data/&lt;包名&gt;/files/models），
     * 拿不到时退回内部 filesDir/models。
     */
    private static File modelDirectory(ReactApplicationContext context) {
        File dir = context.getExternalFilesDir("models");
        if (dir == null) {
            dir = new File(context.getFilesDir(), "models");
        }
        if (!dir.exists() && !dir.mkdirs()) {
            // 目录建不出来时让上层报错，避免写到错误位置还以为成功
            return dir;
        }
        return dir;
    }

    /** 查询模型文件是否已经下载好；没有返回空串 */
    @ReactMethod
    public void resolveModelFile(String fileName, Promise promise) {
        try {
            File target = new File(modelDirectory(getReactApplicationContext()), fileName);
            promise.resolve(target.isFile() && target.length() > 0 ? target.getAbsolutePath() : "");
        } catch (Exception e) {
            promise.reject("MODEL_PATH_FAILED", e);
        }
    }

    /**
     * 把模型下载到 App 专属目录（files/models），由前台服务 ModelDownloadService 负责：
     * 通知栏带进度条、切后台/锁屏继续下、断点续传。
     *
     * 不用系统 DownloadManager：部分精简系统上 DownloadProvider 没注册，
     * getSystemService(DOWNLOAD_SERVICE) 返回 null，下载会静默失败。
     */
    @ReactMethod
    public void startModelDownload(String url, String fileName, String title, Promise promise) {
        if (url == null || url.isEmpty() || fileName == null || fileName.isEmpty()) {
            promise.reject("DOWNLOAD_INVALID", "url/fileName is empty");
            return;
        }
        try {
            ReactApplicationContext context = getReactApplicationContext();
            File target = new File(modelDirectory(context), fileName);
            if (target.isFile() && target.length() > 0) {
                WritableMap done = Arguments.createMap();
                done.putDouble("downloadId", -1d);
                done.putString("path", target.getAbsolutePath());
                promise.resolve(done);
                return;
            }
            Intent intent = new Intent(context, ModelDownloadService.class);
            intent.setAction(ModelDownloadService.ACTION_START);
            intent.putExtra("url", url);
            intent.putExtra("fileName", fileName);
            intent.putExtra("title", title == null || title.isEmpty() ? fileName : title);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            WritableMap result = Arguments.createMap();
            result.putDouble("downloadId", (double) ModelDownloadService.jobIdFor(fileName));
            result.putString("path", target.getAbsolutePath());
            promise.resolve(result);
        } catch (Exception e) {
            promise.reject("DOWNLOAD_FAILED", e);
        }
    }

    /** 查询下载任务进度（状态：pending/running/successful/failed） */
    @ReactMethod
    public void queryModelDownload(double downloadId, Promise promise) {
        try {
            Bundle state = ModelDownloadService.queryState(
                    getReactApplicationContext(), (int) downloadId);
            WritableMap map = Arguments.createMap();
            map.putString("status", state.getString("status", "pending"));
            map.putDouble("downloaded", (double) state.getLong("downloaded", 0L));
            map.putDouble("total", (double) state.getLong("total", 0L));
            String error = state.getString("error");
            if (error != null) map.putString("error", error);
            promise.resolve(map);
        } catch (Exception e) {
            promise.reject("DOWNLOAD_QUERY_FAILED", e);
        }
    }

    /** 取消正在进行的模型下载 */
    @ReactMethod
    public void cancelModelDownload(double downloadId, Promise promise) {
        try {
            ModelDownloadService.requestCancel(
                    getReactApplicationContext(), (int) downloadId);
            promise.resolve(true);
        } catch (Exception e) {
            promise.reject("DOWNLOAD_CANCEL_FAILED", e);
        }
    }

    /**
     * 把音频解码成 16kHz 单声道 16bit WAV（whisper 识别前处理）。
     * vocalEnhance=true 时用中置提取 + 120Hz 高通近似「人声增强」。
     */
    @ReactMethod
    public void decodeAudioToWav(String inputPath, String outputPath, boolean vocalEnhance,
                                 Promise promise) {
        new Thread(() -> {
            try {
                AudioTranscoder.Result result =
                        AudioTranscoder.decodeToWav(inputPath, outputPath, vocalEnhance);
                WritableMap map = Arguments.createMap();
                map.putString("path", result.path);
                map.putInt("sampleRate", result.sampleRate);
                map.putDouble("durationMs", result.durationMs);
                map.putDouble("samples", result.samples);
                promise.resolve(map);
            } catch (Exception e) {
                promise.reject("DECODE_AUDIO_FAILED", e);
            }
        }, "ywz-audio-transcode").start();
    }

    // ---------------------------------------------------------------------
    // 内部工具
    // ---------------------------------------------------------------------

    private static String extensionOf(String path) {
        int dot = path.lastIndexOf('.');
        if (dot < 0 || dot == path.length() - 1) {
            return "";
        }
        return path.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static String stripExtension(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    /**
     * 同目录同名 .lrc（大小写不敏感）；无「所有文件访问」时 listFiles 会返回 null，安全降级。
     *
     * dirCache 按目录缓存 listFiles 结果：此前每首歌都要把整个目录列一遍，
     * 一张专辑几十首歌就是几十次同目录遍历（大目录下扫描明显变慢）。
     */
    private static File findSidecarLrc(String songPath, Map<String, File[]> dirCache) {
        try {
            File song = new File(songPath);
            File dir = song.getParentFile();
            if (dir == null) {
                return null;
            }
            String base = stripExtension(song.getName());
            // 1) 精确同名：按后缀优先级 .ywzlrc -> .lrc
            for (String extension : LYRIC_EXTENSIONS) {
                File direct = new File(dir, base + "." + extension);
                if (direct.isFile() && direct.canRead()) {
                    return direct;
                }
            }
            String dirKey = dir.getAbsolutePath();
            File[] siblings = dirCache.get(dirKey);
            if (siblings == null) {
                siblings = dir.listFiles();
                dirCache.put(dirKey, siblings == null ? new File[0] : siblings);
            }
            // 2) 大小写不敏感，同样是 .ywzlrc -> .lrc 优先级
            for (String extension : LYRIC_EXTENSIONS) {
                String target = (base + "." + extension).toLowerCase(Locale.ROOT);
                for (File sibling : siblings) {
                    if (sibling.isFile()
                        && sibling.getName().toLowerCase(Locale.ROOT).equals(target)
                        && sibling.canRead()) {
                        return sibling;
                    }
                }
            }
            // 3) 兜底：忽略空格匹配。歌名里常带空格（“周杰伦 - 晴天”），歌词文件却常写成
            // “周杰伦-晴天.lrc”或“周杰伦 晴天.lrc”，精确匹配会漏掉。两边都去掉空白字符
            // （含全角空格 U+3000、NBSP）后再比一次，后缀同样按 .ywzlrc -> .lrc 优先。
            String normalizedBase = stripWhitespaceForKey(base);
            if (!normalizedBase.isEmpty()) {
                for (String extension : LYRIC_EXTENSIONS) {
                    for (File sibling : siblings) {
                        if (!sibling.isFile() || !sibling.canRead()) {
                            continue;
                        }
                        String name = sibling.getName();
                        if (!extensionOf(name).equals(extension)) {
                            continue;
                        }
                        if (stripWhitespaceForKey(stripExtension(name)).equals(normalizedBase)) {
                            return sibling;
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    /** 去掉空白字符（含全角空格/不换行空格）并转小写，仅用于歌词文件名兜底匹配。 */
    private static String stripWhitespaceForKey(String name) {
        StringBuilder sb = new StringBuilder(name.length());
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (c == '\u3000' || c == '\u00A0' || Character.isWhitespace(c)) {
                continue;
            }
            sb.append(c);
        }
        return sb.toString().toLowerCase(Locale.ROOT);
    }

    /** 旧版歌词目录：App 专属外部目录 files/lyrics（只剩迁移用，不再作为保存位置） */
    private static File legacyLyricsDir(Context context) {
        File base = context.getExternalFilesDir(null);
        return new File(base != null ? base : context.getFilesDir(), "lyrics");
    }

    /**
     * 歌词目录，统一放在公共 Download/YWZPlayer/lyrics（系统文件管理器能直接打开、不怕 Android/data 没权限）。
     * 拿不到「所有文件访问」时退回 App 专属目录，保证保存仍可用；两种情况都会迁移旧目录里的歌词。
     */
    public static File ensureLyricsDir(Context context) {
        File publicDir = publicLyricsDir(context);
        if (!publicDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            publicDir.mkdirs();
        }
        if (publicDir.isDirectory() && publicDir.canWrite()) {
            migrateLegacyLyrics(context, publicDir);
            return publicDir;
        }
        File fallback = legacyLyricsDir(context);
        if (!fallback.exists()) {
            //noinspection ResultOfMethodCallIgnored
            fallback.mkdirs();
        }
        DiagModule.write(context, "scanner",
                "lyrics-dir fallback internal=" + fallback.getAbsolutePath()
                        + " public=" + publicDir.getAbsolutePath());
        return fallback;
    }

    /** 把旧版 files/lyrics 里的歌词补到新目录：目标已是最新就只删旧文件，拷成功才删，失败留档。 */
    private static void migrateLegacyLyrics(Context context, File targetDir) {
        File legacy = legacyLyricsDir(context);
        if (legacy.getAbsolutePath().equals(targetDir.getAbsolutePath()) || !legacy.isDirectory()) {
            return;
        }
        File[] files = legacy.listFiles();
        if (files == null || files.length == 0) {
            return;
        }
        int moved = 0;
        for (File file : files) {
            String name = file.getName();
            if (!file.isFile() || !isLyricsName(name)) {
                continue;
            }
            File out = new File(targetDir, name);
            try {
                if (out.isFile() && out.length() == file.length()
                        && out.lastModified() >= file.lastModified()) {
                    //noinspection ResultOfMethodCallIgnored
                    file.delete();
                    continue;
                }
                copyFile(file, out);
                //noinspection ResultOfMethodCallIgnored
                file.delete();
                moved++;
            } catch (Throwable t) {
                DiagModule.write(context, "scanner",
                        "migrate-lyrics failed file=" + name + " error=" + t);
            }
        }
        if (moved > 0) {
            DiagModule.write(context, "scanner", "migrate-lyrics moved=" + moved
                    + " to=" + targetDir.getAbsolutePath());
        }
    }

    /** 在 App 内部歌词目录找同名歌词：精确同名（大小写不敏感）+ 去空格兜底。 */
    private static File findStoredLyricsFile(Context context, String songPath) {
        File song = new File(songPath);
        String base = stripExtension(song.getName());
        File dir = ensureLyricsDir(context);
        for (String extension : LYRIC_EXTENSIONS) {
            File direct = new File(dir, base + "." + extension);
            if (direct.isFile() && direct.canRead()) {
                return direct;
            }
        }
        File[] siblings = dir.listFiles();
        if (siblings != null) {
            for (String extension : LYRIC_EXTENSIONS) {
                String target = (base + "." + extension).toLowerCase(Locale.ROOT);
                for (File sibling : siblings) {
                    if (sibling.isFile()
                        && sibling.getName().toLowerCase(Locale.ROOT).equals(target)) {
                        return sibling;
                    }
                }
            }
            String normalizedBase = stripWhitespaceForKey(base);
            if (!normalizedBase.isEmpty()) {
                for (String extension : LYRIC_EXTENSIONS) {
                    for (File sibling : siblings) {
                        if (!sibling.isFile()) {
                            continue;
                        }
                        String name = sibling.getName();
                        if (!extensionOf(name).equals(extension)) {
                            continue;
                        }
                        if (stripWhitespaceForKey(stripExtension(name)).equals(normalizedBase)) {
                            return sibling;
                        }
                    }
                }
            }
        }
        return null;
    }

    private static byte[] readAllBytes(File file) throws Exception {
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(Math.max(1024, (int) file.length()));
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
            return out.toByteArray();
        }
    }
}
