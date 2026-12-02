package com.ywzplayer;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;

import androidx.annotation.NonNull;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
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
            File direct = new File(dir, base + ".lrc");
            if (direct.isFile() && direct.canRead()) {
                return direct;
            }
            String dirKey = dir.getAbsolutePath();
            File[] siblings = dirCache.get(dirKey);
            if (siblings == null) {
                siblings = dir.listFiles();
                dirCache.put(dirKey, siblings == null ? new File[0] : siblings);
            }
            String target = (base + ".lrc").toLowerCase(Locale.ROOT);
            for (File sibling : siblings) {
                if (sibling.isFile()
                    && sibling.getName().toLowerCase(Locale.ROOT).equals(target)
                    && sibling.canRead()) {
                    return sibling;
                }
            }
        } catch (Exception ignored) {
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
