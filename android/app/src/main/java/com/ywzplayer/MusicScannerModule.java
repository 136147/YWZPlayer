package com.ywzplayer;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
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
import java.io.OutputStream;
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
     * 歌词目录（固定公共 Download/YWZPlayer/lyrics，系统文件管理器可直接打开）。
     * 没有「所有文件访问」时不再退回 Android/data：读写由 MediaStore 完成，落到同一个公共路径。
     * 旧版遗留在 files/lyrics 的歌词仍在被用到时单首迁移过来。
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
     * 传到这类受限路径时也直接换成公共歌词目录，避免用户点了没反应。
     */
    @ReactMethod
    public void openDirectory(String path, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            File target;
            if (path == null || path.isEmpty() || isRestrictedPath(path)) {
                // 歌词永远在公共目录：先确保目录真实存在，再打开它
                ensurePublicLyricsDirExists(ctx);
                target = publicLyricsDir(ctx);
                if (path != null && !path.isEmpty()) {
                    DiagModule.write(ctx, "scanner",
                            "open-directory fallback path=" + path
                                    + " restricted=true public=" + target.getAbsolutePath());
                }
            } else {
                target = new File(path);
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

    /**
     * Open a directory with whatever the system offers. Layered on purpose: the classic
     * ACTION_VIEW + DocumentsContract document URI is handled by DocumentsUI on stock Android but
     * throws ActivityNotFoundException on some HyperOS/OneUI builds, so we also try the SAF tree
     * picker (always present) and a few known file managers before giving up.
     */
    private static boolean openSystemDirectory(Context ctx, File dir) {
        if (dir == null) {
            return false;
        }
        String root = Environment.getExternalStorageDirectory().getAbsolutePath();
        String absolute = dir.getAbsolutePath();
        if (!absolute.startsWith(root)) {
            // App private storage is not browsable by the system file manager
            return false;
        }
        String relative = absolute.substring(root.length());
        if (relative.startsWith("/")) {
            relative = relative.substring(1);
        }
        StringBuilder attempts = new StringBuilder();
        String candidate = relative;
        while (true) {
            if (openDocumentsDir(ctx, candidate, attempts)) {
                return true;
            }
            int slash = candidate.lastIndexOf('/');
            if (slash < 0) {
                break;
            }
            candidate = candidate.substring(0, slash);
        }
        if (openDocumentsDir(ctx, "", attempts)) {
            return true;
        }
        if (openDocumentsRoot(ctx, attempts)) {
            return true;
        }
        if (openDocumentTreeDir(ctx, relative, attempts)) {
            return true;
        }
        if (openKnownFileManager(ctx, attempts)) {
            return true;
        }
        DiagModule.write(ctx, "scanner", "open-directory exhausted attempts=" + attempts);
        return false;
    }

    /** ACTION_VIEW on a documents:// document URI; some ROMs only accept one of these MIME types. */
    private static boolean openDocumentsDir(Context ctx, String relative, StringBuilder attempts) {
        String docId = relative.isEmpty() ? "primary:" : "primary:" + relative;
        String[] types = new String[] {
            DocumentsContract.Document.MIME_TYPE_DIR,
            "resource/folder",
            "*/*",
        };
        for (String type : types) {
            try {
                Uri uri = DocumentsContract.buildDocumentUri(
                        "com.android.externalstorage.documents", docId);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, type);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (attempts.length() == 0) {
                    ActivityInfo resolver = ctx.getPackageManager().resolveActivity(intent, 0) == null
                            ? null
                            : ctx.getPackageManager().resolveActivity(intent, 0).activityInfo;
                    DiagModule.write(ctx, "scanner", "open-directory resolver doc=" + docId
                            + " type=" + type + " activity=" + (resolver == null ? "none" : resolver.name));
                }
                ctx.startActivity(intent);
                return true;
            } catch (Throwable error) {
                attempts.append("doc:").append(type).append('=').append(error.getClass().getSimpleName()).append(' ');
            }
        }
        return false;
    }

    /** ACTION_VIEW on the external storage root, then let the user navigate. */
    private static boolean openDocumentsRoot(Context ctx, StringBuilder attempts) {
        try {
            Uri uri = DocumentsContract.buildRootUri("com.android.externalstorage.documents", "primary");
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            ctx.startActivity(intent);
            return true;
        } catch (Throwable error) {
            attempts.append("root=").append(error.getClass().getSimpleName()).append(' ');
            return false;
        }
    }

    /** Storage Access Framework picker positioned at our folder; available on every device. */
    private static boolean openDocumentTreeDir(Context ctx, String relative, StringBuilder attempts) {
        try {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_GRANT_READ_URI_PERMISSION
                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                    | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
            if (Build.VERSION.SDK_INT >= 26) {
                String docId = "primary:" + (relative.isEmpty() ? "Download" : relative);
                try {
                    Uri initial = DocumentsContract.buildDocumentUri(
                            "com.android.externalstorage.documents", docId);
                    intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, initial);
                } catch (Throwable ignored) {
                    // No initial position; the picker still opens.
                }
            }
            ctx.startActivity(intent);
            return true;
        } catch (Throwable error) {
            attempts.append("tree=").append(error.getClass().getSimpleName()).append(' ');
            return false;
        }
    }

    /** Last resort: just bring a known file manager to the foreground. */
    private static boolean openKnownFileManager(Context ctx, StringBuilder attempts) {
        String[] packages = new String[] {
            "com.mi.android.globalFileexplorer",
            "com.android.fileexplorer",
            "com.android.documentsui",
            "com.google.android.documentsui",
            "com.sec.android.app.myfiles",
        };
        PackageManager manager = ctx.getPackageManager();
        for (String pkg : packages) {
            try {
                Intent launch = manager.getLaunchIntentForPackage(pkg);
                if (launch == null) {
                    continue;
                }
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(launch);
                return true;
            } catch (Throwable error) {
                attempts.append(pkg).append('=').append(error.getClass().getSimpleName()).append(' ');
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

    // ===== 公共歌词目录访问层 =====
    // 位置固定 /storage/emulated/0/Download/YWZPlayer/lyrics（系统文件管理器能直接打开）。
    // Android 10+ 没开「所有文件访问」时分存储不允许 File 直写公共目录，读写统一改走 MediaStore：
    // 文件仍然落在上面那个路径，但不需要任何权限；开了「所有文件访问」则走 File（能读到用户自己拷进来的文件）。

    /** MediaStore 里歌词目录的相对路径（末尾带斜杠，MediaStore 的标准写法） */
    private static final String LYRICS_RELATIVE_PATH = "Download/YWZPlayer/lyrics/";

    /** MediaStore 查询歌词目录用的字段 */
    private static final String[] LYRICS_PROJECTION = {
        MediaStore.MediaColumns._ID,
        MediaStore.MediaColumns.DISPLAY_NAME,
        MediaStore.MediaColumns.RELATIVE_PATH,
        MediaStore.MediaColumns.SIZE,
        MediaStore.MediaColumns.DATE_MODIFIED,
    };

    /** MediaStore 里的一条歌词记录 */
    private static final class StoredLyrics {
        final String name;
        final long size;
        final long modifiedAt;
        final Uri uri;

        StoredLyrics(String name, long size, long modifiedAt, Uri uri) {
            this.name = name;
            this.size = size;
            this.modifiedAt = modifiedAt;
            this.uri = uri;
        }
    }

    /** 是否已拿到「所有文件访问」（Android 11+ 才有这个权限；Android 10 上只能走 MediaStore） */
    private static boolean hasAllFilesAccess() {
        return Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager();
    }

    /**
     * 是否必须绕过分区存储的限制：Android 10+ 且没有「所有文件访问」时为 true。
     * 这时歌词的读/写/删/改名/列表全部走 MediaStore，不需要任何权限。
     */
    private static boolean lyricsNeedMediaStore() {
        return Build.VERSION.SDK_INT >= 29 && !hasAllFilesAccess();
    }

    private static Uri mediaStoreDownloads() {
        return MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
    }

    /** 路径是否落在公共歌词目录里 */
    private static boolean isPublicLyricsPath(Context ctx, String path) {
        if (path == null) {
            return false;
        }
        String dir = publicLyricsDir(ctx).getAbsolutePath();
        return path.equals(dir) || path.startsWith(dir + "/");
    }

    /** MediaStore 里的 RELATIVE_PATH 是不是歌词目录（各版本末尾斜杠写法不一致，去掉再比） */
    private static boolean isLyricsRelativePath(String relative) {
        if (relative == null) {
            return false;
        }
        String trimmed = relative.trim();
        while (trimmed.endsWith("/")) {
            trimmed = trimmed.substring(0, trimmed.length() - 1);
        }
        return trimmed.equalsIgnoreCase("Download/YWZPlayer/lyrics");
    }

    /**
     * 查歌词目录里的文件，按修改时间倒序。
     * 注意：没有「所有文件访问」时只能查到本 App 自己写入的条目，别人拷进这个目录的文件不可见。
     */
    private static List<StoredLyrics> queryStoredLyrics(Context ctx) {
        List<StoredLyrics> rows = new ArrayList<>();
        if (Build.VERSION.SDK_INT < 29) {
            return rows;
        }
        ContentResolver resolver = ctx.getContentResolver();
        try (Cursor cursor = resolver.query(mediaStoreDownloads(), LYRICS_PROJECTION, null, null,
                MediaStore.MediaColumns.DATE_MODIFIED + " DESC")) {
            if (cursor == null) {
                return rows;
            }
            while (cursor.moveToNext()) {
                if (!isLyricsRelativePath(cursor.getString(2))) {
                    continue;
                }
                String name = cursor.getString(1);
                if (name == null || !isLyricsName(name)) {
                    continue;
                }
                long id = cursor.getLong(0);
                long size = cursor.getLong(3);
                // MediaStore 的 DATE_MODIFIED 是秒，统一换成毫秒给 JS
                long modifiedAt = cursor.getLong(4) * 1000L;
                rows.add(new StoredLyrics(name, size, modifiedAt,
                        ContentUris.withAppendedId(mediaStoreDownloads(), id)));
            }
        } catch (Throwable t) {
            DiagModule.write(ctx, "scanner", "media-store lyrics query failed error=" + t);
        }
        return rows;
    }

    private static StoredLyrics findStoredLyricsRow(Context ctx, String name) {
        if (name == null) {
            return null;
        }
        for (StoredLyrics row : queryStoredLyrics(ctx)) {
            if (row.name.equalsIgnoreCase(name)) {
                return row;
            }
        }
        return null;
    }

    private static byte[] readStoredLyricsBytes(Context ctx, StoredLyrics row) throws IOException {
        try (InputStream in = ctx.getContentResolver().openInputStream(row.uri)) {
            if (in == null) {
                throw new IOException("打不开歌词文件：" + row.name);
            }
            return readAllBytes(in);
        }
    }

    private static String mimeTypeForLyrics(String name) {
        return name != null && name.toLowerCase(Locale.ROOT).endsWith(".lrc")
                ? "text/plain"
                : "application/octet-stream";
    }

    /** MediaStore 通道写入（新建或覆盖），返回标准公共路径 */
    private static String writeStoredLyrics(Context ctx, String name, byte[] bytes) throws IOException {
        ContentResolver resolver = ctx.getContentResolver();
        StoredLyrics existing = findStoredLyricsRow(ctx, name);
        Uri uri = existing == null ? null : existing.uri;
        boolean created = false;
        if (uri == null) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeTypeForLyrics(name));
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, LYRICS_RELATIVE_PATH);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = resolver.insert(mediaStoreDownloads(), values);
            if (uri == null) {
                throw new IOException("系统不允许在 Download 下写入歌词：" + name);
            }
            created = true;
        }
        try (OutputStream out = resolver.openOutputStream(uri, "wt")) {
            if (out == null) {
                throw new IOException("打不开歌词写入流：" + name);
            }
            out.write(bytes);
            out.flush();
        } catch (IOException error) {
            if (created) {
                //noinspection ResultOfMethodCallIgnored
                resolver.delete(uri, null, null);
            }
            throw error;
        }
        if (created) {
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
        }
        return new File(publicLyricsDir(ctx), name).getAbsolutePath();
    }

    /** MediaStore 通道删除；本来就没有也算删干净 */
    private static boolean deleteStoredLyrics(Context ctx, String name) {
        StoredLyrics row = findStoredLyricsRow(ctx, name);
        if (row == null) {
            return true;
        }
        try {
            return ctx.getContentResolver().delete(row.uri, null, null) > 0;
        } catch (Throwable t) {
            DiagModule.write(ctx, "scanner", "media-store delete failed name=" + name + " error=" + t);
            return false;
        }
    }

    /** MediaStore 通道改名（改 DISPLAY_NAME 同时会改磁盘上的文件名） */
    private static boolean renameStoredLyrics(Context ctx, String name, String newName) {
        StoredLyrics row = findStoredLyricsRow(ctx, name);
        if (row == null) {
            return false;
        }
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, newName);
        try {
            return ctx.getContentResolver().update(row.uri, values, null, null) > 0;
        } catch (Throwable t) {
            DiagModule.write(ctx, "scanner", "media-store rename failed name=" + name + " error=" + t);
            return false;
        }
    }

    /**
     * 保证公共歌词目录在磁盘上存在（「打开目录」按钮、系统文件管理器都需要真实目录）。
     * MediaStore 通道下 File.mkdirs() 会被分存储拦掉，先落一个临时文件把目录建出来再删掉它。
     */
    private static void ensurePublicLyricsDirExists(Context ctx) {
        File dir = publicLyricsDir(ctx);
        if (dir.isDirectory()) {
            return;
        }
        if (!lyricsNeedMediaStore()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            return;
        }
        // 临时文件不是歌词，不能走 deleteStoredLyrics（它按歌词名过滤），这里直接 insert/delete
        ContentResolver resolver = ctx.getContentResolver();
        Uri uri = null;
        try {
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, "YWZPlayer 歌词目录.txt");
            values.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, LYRICS_RELATIVE_PATH);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = resolver.insert(mediaStoreDownloads(), values);
            if (uri == null) {
                DiagModule.write(ctx, "scanner", "media-store create dir failed reason=insert-null");
                return;
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
        } catch (Throwable t) {
            DiagModule.write(ctx, "scanner", "media-store create dir failed error=" + t);
        } finally {
            if (uri != null) {
                try {
                    resolver.delete(uri, null, null);
                } catch (Throwable ignored) {
                    // 删不掉也没关系：目录已经建好，这个 txt 只是占位
                }
            }
        }
    }

    /** 公共歌词目录的绝对路径（不保证此刻存在；写入时由 MediaStore 自动建目录） */
    @ReactMethod
    public void getPublicLyricsDir(Promise promise) {
        try {
            Context ctx = getReactApplicationContext();
            ensurePublicLyricsDirExists(ctx);
            promise.resolve(publicLyricsDir(ctx).getAbsolutePath());
        } catch (Exception e) {
            promise.reject("PUBLIC_LYRICS_DIR_FAILED", e);
        }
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

    /** 本地歌词库列表里的一条（File 通道 / MediaStore 通道共用） */
    private static final class LyricsListItem {
        final String name;
        final String path;
        final long size;
        final long modifiedAt;
        final int lineCount;

        LyricsListItem(String name, String path, long size, long modifiedAt, int lineCount) {
            this.name = name;
            this.path = path;
            this.size = size;
            this.modifiedAt = modifiedAt;
            this.lineCount = lineCount;
        }
    }

    /** 本地歌词库列表：歌词目录下的 .ywzlrc（不含 .lrc，避免和导出副本互相冲突）＋旧目录里尚未迁移的，按修改时间倒序 */
    @ReactMethod
    public void listLocalLyrics(Promise promise) {
        try {
            Context ctx = getReactApplicationContext();
            File dir = ensureLyricsDir(ctx);
            List<LyricsListItem> items = new ArrayList<>();
            Set<String> names = new HashSet<>();
            if (lyricsNeedMediaStore()) {
                // 没有「所有文件访问」：File 看不到公共目录，改查 MediaStore（只能查到本 App 写入的歌词）
                for (StoredLyrics row : queryStoredLyrics(ctx)) {
                    if (!row.name.toLowerCase(Locale.ROOT).endsWith(".ywzlrc")) {
                        continue;
                    }
                    if (!names.add(row.name.toLowerCase(Locale.ROOT))) {
                        continue;
                    }
                    int lines = 0;
                    try {
                        lines = countLyricLines(readStoredLyricsBytes(ctx, row), row.name);
                    } catch (Throwable ignored) {
                        // 读不到就显示 0 句，不影响列表
                    }
                    items.add(new LyricsListItem(row.name, new File(dir, row.name).getAbsolutePath(),
                            row.size, row.modifiedAt, lines));
                }
            } else {
                File[] files = dir.listFiles();
                if (files != null) {
                    for (File file : files) {
                        // 只列打轴产物 .ywzlrc：同目录的 .lrc 是导出副本，在这里改会和源文件冲突
                        if (file.isFile() && file.getName().toLowerCase(Locale.ROOT).endsWith(".ywzlrc")) {
                            names.add(file.getName().toLowerCase(Locale.ROOT));
                            items.add(new LyricsListItem(file.getName(), file.getAbsolutePath(),
                                    file.length(), file.lastModified(), countLyricLines(file)));
                        }
                    }
                }
            }
            // 旧目录里还没迁过来的歌词也列出来（只读列出，打开/改到某一首时才单首迁移），不改动别的歌曲
            File legacy = legacyLyricsDir(ctx);
            File[] legacyFiles = legacy.getAbsolutePath().equals(dir.getAbsolutePath())
                    ? null : legacy.listFiles();
            if (legacyFiles != null) {
                for (File file : legacyFiles) {
                    String lower = file.getName().toLowerCase(Locale.ROOT);
                    if (file.isFile() && lower.endsWith(".ywzlrc") && !names.contains(lower)) {
                        names.add(lower);
                        items.add(new LyricsListItem(file.getName(), file.getAbsolutePath(),
                                file.length(), file.lastModified(), countLyricLines(file)));
                    }
                }
            }
            items.sort((left, right) -> Long.compare(right.modifiedAt, left.modifiedAt));
            WritableArray array = Arguments.createArray();
            for (LyricsListItem item : items) {
                WritableMap map = Arguments.createMap();
                map.putString("fileName", item.name);
                map.putString("path", item.path);
                map.putDouble("size", (double) item.size);
                map.putDouble("updatedAt", (double) item.modifiedAt);
                map.putInt("lineCount", item.lineCount);
                array.pushMap(map);
            }
            promise.resolve(array);
        } catch (Exception e) {
            promise.reject("LIST_LOCAL_LYRICS_FAILED", e);
        }
    }

    /** 删除任意一条本地歌词（绝对路径），旧目录里的同名残留一并清掉 */
    @ReactMethod
    public void deleteLyricsFile(String path, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            String name = path == null ? "" : new File(path).getName();
            if (!isLyricsName(name)) {
                promise.reject("INVALID_LYRICS_PATH", "不是歌词文件：" + path);
                return;
            }
            boolean deleted;
            boolean publicDeleted;
            if (lyricsNeedMediaStore()) {
                publicDeleted = deleteStoredLyrics(ctx, name);
                File legacy = new File(legacyLyricsDir(ctx), name);
                boolean legacyDeleted = !legacy.exists() || legacy.delete();
                deleted = publicDeleted || legacyDeleted;
            } else {
                File target = new File(path);
                deleted = !target.exists() || target.delete();
                publicDeleted = deletePublicLyricsCopy(ctx, name);
            }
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

    /** 重命名本地歌词库里的文件（MediaStore 通道改 DISPLAY_NAME，File 通道直接 renameTo） */
    @ReactMethod
    public void renameLocalLyrics(String fileName, String newName, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            if (lyricsNeedMediaStore()) {
                String normalized = normalizeLyricsName(fileName == null ? "" : fileName, newName);
                if (normalized == null) {
                    promise.reject("INVALID_FILE_NAME", "非法歌词文件名：" + newName);
                    return;
                }
                boolean exists = findStoredLyricsRow(ctx, normalized) != null
                        || new File(legacyLyricsDir(ctx), normalized).exists();
                if (exists) {
                    promise.reject("LYRICS_EXISTS", "已存在同名歌词：" + normalized);
                    return;
                }
                boolean renamed = renameStoredLyrics(ctx, fileName, normalized);
                if (!renamed) {
                    // 可能在旧目录里：读出来写成新名字，再删旧文件
                    File legacySource = new File(legacyLyricsDir(ctx), fileName == null ? "" : fileName);
                    if (!legacySource.isFile()) {
                        promise.reject("LYRICS_NOT_FOUND", "歌词不存在：" + fileName);
                        return;
                    }
                    writeStoredLyrics(ctx, normalized, readAllBytes(legacySource));
                    //noinspection ResultOfMethodCallIgnored
                    legacySource.delete();
                }
                String path = new File(publicLyricsDir(ctx), normalized).getAbsolutePath();
                WritableMap map = Arguments.createMap();
                map.putString("fileName", normalized);
                map.putString("path", path);
                map.putBoolean("publicCopied", true);
                DiagModule.write(ctx, "scanner", "rename-lyrics(media-store) from=" + fileName + " to=" + normalized);
                promise.resolve(map);
                return;
            }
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

    /** 覆盖写入本地歌词库里的文件（歌词文本编辑） */
    @ReactMethod
    public void writeLocalLyrics(String fileName, String content, Promise promise) {
        ReactApplicationContext ctx = getReactApplicationContext();
        try {
            String text = content == null ? "" : content;
            if (lyricsNeedMediaStore()) {
                if (!isLyricsName(fileName)) {
                    promise.reject("INVALID_FILE_NAME", "非法歌词文件名：" + fileName);
                    return;
                }
                String absolute = writeStoredLyrics(ctx, fileName, text.getBytes(StandardCharsets.UTF_8));
                WritableMap map = Arguments.createMap();
                map.putString("path", absolute);
                map.putBoolean("publicCopied", true);
                DiagModule.write(ctx, "scanner", "write-lyrics(media-store) file=" + fileName
                        + " bytes=" + text.getBytes(StandardCharsets.UTF_8).length);
                promise.resolve(map);
                return;
            }
            File target = lyricsFileEntry(ctx, fileName);
            if (target == null) {
                promise.reject("INVALID_FILE_NAME", "非法歌词文件名：" + fileName);
                return;
            }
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

    /** 校验文件名并返回歌词目录下的条目；该文件只在旧目录里时单首迁移过来；带路径分隔符或非法后缀返回 null */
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
        File dir = ensureLyricsDir(ctx);
        File direct = new File(dir, name);
        if (direct.isFile()) {
            return direct;
        }
        File legacyFile = new File(legacyLyricsDir(ctx), name);
        if (legacyFile.isFile()) {
            return migrateLyricFile(ctx, dir, legacyFile);
        }
        return direct;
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
        try {
            return countLyricLines(readAllBytes(file), file.getName());
        } catch (Throwable ignored) {
            return 0;
        }
    }

    /** 数句数：.ywzlrc 数 "startMs" 出现次数，.lrc 数以 [ 开头且含 ] 的行 */
    private static int countLyricLines(byte[] bytes, String name) {
        try {
            String text = new String(bytes, StandardCharsets.UTF_8);
            if (name != null && name.toLowerCase(Locale.ROOT).endsWith(".ywzlrc")) {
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

    /** 把单个歌词文件写到公共目录（MediaStore 通道走 ContentResolver）；已经就在公共目录时直接返回 true */
    private static boolean copyLyricsToPublic(Context ctx, File file) {
        try {
            File publicDir = publicLyricsDir(ctx);
            File out = new File(publicDir, file.getName());
            // 歌词现在默认就存在公共目录：同路径再拷会先把源文件截断，必须跳过
            if (out.getAbsolutePath().equals(file.getAbsolutePath())) {
                return true;
            }
            if (lyricsNeedMediaStore()) {
                writeStoredLyrics(ctx, file.getName(), readAllBytes(file));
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

    /** 删除公共目录里的同名歌词；本来就不存在也算成功 */
    private static boolean deletePublicLyricsCopy(Context ctx, String fileName) {
        try {
            if (lyricsNeedMediaStore()) {
                return deleteStoredLyrics(ctx, fileName);
            }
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

    /** 读取 UTF-8 文本（歌词/.lrc 用）；公共歌词目录在没有「所有文件访问」时走 MediaStore 读取 */
    @ReactMethod
    public void readTextFile(String path, Promise promise) {
        try {
            ReactApplicationContext ctx = getReactApplicationContext();
            byte[] bytes;
            if (lyricsNeedMediaStore() && isPublicLyricsPath(ctx, path)) {
                StoredLyrics row = findStoredLyricsRow(ctx, new File(path).getName());
                if (row == null) {
                    promise.reject("READ_TEXT_FAILED",
                            "歌词文件不存在（没有「所有文件访问」权限时，只能读到 App 自己写入的歌词）：" + path);
                    return;
                }
                bytes = readStoredLyricsBytes(ctx, row);
            } else {
                bytes = readAllBytes(new File(path));
            }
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

    /** 写入 UTF-8 文本（歌词编辑页保存 .ywzlrc 用）；公共歌词目录在没有「所有文件访问」时走 MediaStore */
    @ReactMethod
    public void writeTextFile(String path, String content, Promise promise) {
        try {
            if (path == null || path.isEmpty()) {
                promise.reject("WRITE_TEXT_EMPTY_PATH", "path is empty");
                return;
            }
            ReactApplicationContext ctx = getReactApplicationContext();
            byte[] bytes = content == null
                    ? new byte[0]
                    : content.getBytes(StandardCharsets.UTF_8);
            if (lyricsNeedMediaStore() && isPublicLyricsPath(ctx, path)) {
                promise.resolve(writeStoredLyrics(ctx, new File(path).getName(), bytes));
                return;
            }
            File file = new File(path);
            File parent = file.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                promise.reject("WRITE_TEXT_MKDIR_FAILED",
                        "cannot create " + parent.getAbsolutePath());
                return;
            }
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
     * 歌词目录：永远返回公共 Download/YWZPlayer/lyrics。
     * 没有「所有文件访问」时目录内容的读/写/删/列表都走 MediaStore（见 {@link writeStoredLyrics} 等），
     * 所以这里不需要 File.mkdirs 成功，也绝不再退回 Android/data（系统文件管理器打不开那个目录）。
     * 旧版 files/lyrics 里的歌词由 {@link findStoredLyricsFile} / {@link lyricsFileEntry} 在用到某一首时单首迁移。
     */
    public static File ensureLyricsDir(Context context) {
        File publicDir = publicLyricsDir(context);
        if (!lyricsNeedMediaStore() && !publicDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            if (!publicDir.mkdirs()) {
                DiagModule.write(context, "scanner",
                        "lyrics-dir mkdir failed (MediaStore 写入仍可用) public=" + publicDir.getAbsolutePath());
            }
        }
        return publicDir;
    }

    /** 把单个旧歌词文件迁到新目录（写成功才删旧文件）；失败时仍返回旧文件，保证这一首还能读。 */
    private static File migrateLyricFile(Context context, File targetDir, File legacyFile) {
        File out = new File(targetDir, legacyFile.getName());
        if (out.getAbsolutePath().equals(legacyFile.getAbsolutePath())) {
            return legacyFile;
        }
        try {
            if (lyricsNeedMediaStore()) {
                writeStoredLyrics(context, legacyFile.getName(), readAllBytes(legacyFile));
            } else {
                copyFile(legacyFile, out);
            }
            //noinspection ResultOfMethodCallIgnored
            legacyFile.delete();
            DiagModule.write(context, "scanner", "migrate-lyric file=" + legacyFile.getName()
                    + " to=" + out.getAbsolutePath());
            return out;
        } catch (Throwable t) {
            DiagModule.write(context, "scanner", "migrate-lyric failed file=" + legacyFile.getName()
                    + " error=" + t);
            return legacyFile;
        }
    }

    /** 在某个目录里按歌曲主名找歌词：精确同名（大小写不敏感）+ 去空格兜底；找不到返回 null。 */
    private static File findLyricsInDir(File dir, String base) {
        if (dir == null || !dir.isDirectory()) {
            return null;
        }
        for (String extension : LYRIC_EXTENSIONS) {
            File direct = new File(dir, base + "." + extension);
            if (direct.isFile() && direct.canRead()) {
                return direct;
            }
        }
        File[] siblings = dir.listFiles();
        if (siblings == null) {
            return null;
        }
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
        if (normalizedBase.isEmpty()) {
            return null;
        }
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
        return null;
    }

    /** 在公共歌词目录（MediaStore）里按歌曲主名找文件名，规则同 {@link findLyricsInDir}。 */
    private static String findPublicLyricsName(Context context, String base) {
        List<StoredLyrics> rows = queryStoredLyrics(context);
        if (rows.isEmpty()) {
            return null;
        }
        for (String extension : LYRIC_EXTENSIONS) {
            String target = (base + "." + extension).toLowerCase(Locale.ROOT);
            for (StoredLyrics row : rows) {
                if (row.name.toLowerCase(Locale.ROOT).equals(target)) {
                    return row.name;
                }
            }
        }
        String normalizedBase = stripWhitespaceForKey(base);
        if (normalizedBase.isEmpty()) {
            return null;
        }
        for (String extension : LYRIC_EXTENSIONS) {
            for (StoredLyrics row : rows) {
                String name = row.name;
                if (!extensionOf(name).equals(extension)) {
                    continue;
                }
                if (stripWhitespaceForKey(stripExtension(name)).equals(normalizedBase)) {
                    return name;
                }
            }
        }
        return null;
    }

    /**
     * 找这首歌的已存歌词：先在歌词目录找；只有旧版 files/lyrics 里有时，就地只迁这一首，
     * 不动别的歌曲（避免保存/播放一首歌时把整个旧目录搬过去）。
     */
    private static File findStoredLyricsFile(Context context, String songPath) {
        String base = stripExtension(new File(songPath).getName());
        File publicDir = ensureLyricsDir(context);
        if (lyricsNeedMediaStore()) {
            String name = findPublicLyricsName(context, base);
            if (name != null) {
                return new File(publicDir, name);
            }
            File legacyFound = findLyricsInDir(legacyLyricsDir(context), base);
            if (legacyFound == null) {
                return null;
            }
            return migrateLyricFile(context, publicDir, legacyFound);
        }
        File found = findLyricsInDir(publicDir, base);
        if (found != null) {
            return found;
        }
        File legacyFound = findLyricsInDir(legacyLyricsDir(context), base);
        if (legacyFound == null) {
            return null;
        }
        return migrateLyricFile(context, publicDir, legacyFound);
    }

    private static byte[] readAllBytes(File file) throws Exception {
        try (FileInputStream in = new FileInputStream(file)) {
            return readAllBytes((InputStream) in);
        }
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(Math.max(1024, in.available()));
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }
}
