package com.ywzplayer;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Append-only diagnostic log for background playback debugging.
 * JS and native code append lines to a file under the app external files dir;
 * export() copies that file into the public Downloads folder so the user can
 * send it without adb.
 */
public class DiagModule extends ReactContextBaseJavaModule {

    public static final String NAME = "Diag";
    private static final String FILE_NAME = "ywzplayer-diag.log";
    private static final SimpleDateFormat TIME = new SimpleDateFormat("HH:mm:ss.SSS", Locale.US);
    private static final long MAX_BYTES = 2L * 1024 * 1024;

    public DiagModule(ReactApplicationContext reactContext) {
        super(reactContext);
    }

    @Override
    public String getName() {
        return NAME;
    }

    private static File logFile(Context context) {
        File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS);
        if (dir == null) {
            dir = context.getFilesDir();
        }
        return new File(dir, FILE_NAME);
    }

    /** Thread-safe append used by both JS and native callers. */
    public static void write(Context context, String tag, String message) {
        if (context == null) {
            return;
        }
        try {
            File file = logFile(context);
            if (file.length() > MAX_BYTES) {
                // Trim: keep it simple, start a fresh file once it gets too large.
                //noinspection ResultOfMethodCallIgnored
                file.delete();
            }
            String line = TIME.format(new Date()) + " " + tag + " " + message + "\n";
            synchronized (DiagModule.class) {
                FileOutputStream out = new FileOutputStream(file, true);
                try {
                    out.write(line.getBytes("UTF-8"));
                } finally {
                    out.close();
                }
            }
        } catch (Exception ignored) {
            // Diagnostics must never break playback.
        }
    }

    @ReactMethod
    public void append(String tag, String message) {
        write(getReactApplicationContext(), tag, message);
    }

    @ReactMethod
    public void clear() {
        File file = logFile(getReactApplicationContext());
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    @ReactMethod
    public void export(Promise promise) {
        ReactApplicationContext context = getReactApplicationContext();
        try {
            File source = logFile(context);
            if (!source.exists() || source.length() == 0) {
                promise.resolve("");
                return;
            }
            String stamp = new SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(new Date());
            String displayName = "ywzplayer-diag-" + stamp + ".log";
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = context.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, displayName);
                values.put(MediaStore.Downloads.MIME_TYPE, "text/plain");
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    promise.resolve("");
                    return;
                }
                OutputStream out = resolver.openOutputStream(uri);
                copy(source, out);
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(uri, values, null, null);
                promise.resolve(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                        .getAbsolutePath() + "/" + displayName);
            } else {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (!dir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dir.mkdirs();
                }
                File target = new File(dir, displayName);
                FileOutputStream out = new FileOutputStream(target);
                copy(source, out);
                promise.resolve(target.getAbsolutePath());
            }
        } catch (Exception e) {
            promise.reject("DIAG_EXPORT_FAILED", e);
        }
    }

    private static void copy(File source, OutputStream out) throws Exception {
        FileInputStream in = new FileInputStream(source);
        try {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
            }
            out.flush();
        } finally {
            try {
                in.close();
            } finally {
                out.close();
            }
        }
    }
}
