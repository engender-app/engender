package dev.engender.app.crash;

import android.content.Context;
import android.os.Process;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.IdentityHashMap;
import java.util.Locale;
import java.util.Set;
import java.util.function.Supplier;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The newest crash of this app's own process, kept in its private storage until the next
 * start that gets past every gate (ADR draft-crash-location-outside-the-journal). The web
 * side reads it through {@link NativeCrashPlugin} and shows it in the same After a crash
 * notice as a web crash, so the record has the web record's shape: a type, frames, the app version and the day.
 *
 * <p>Only class names and frames are kept. {@code getMessage()} is never called, because a
 * message can hold a path, a query or something the person wrote. Frames are written as
 * {@code at class.method(File:line)} with {@code Caused by: class} between throwables,
 * which is the form R8's retrace reads with the release's mapping file.
 *
 * <p>Not caught, because the platform gives the app no chance to see them: Android ending
 * the app for memory, a force stop, and an app that stops responding.
 */
public final class NativeCrash {
    private NativeCrash() {}

    /** The record's kind when the WebView's renderer has gone, which has no frames. */
    public static final String RENDERER_GONE = "WebViewRendererGone";
    static final int MAX_FRAMES = 12;
    static final int MAX_THROWABLES = 4;
    private static final String FILE_NAME = "last-crash.json";

    public static File file(Context context) {
        return new File(context.getFilesDir(), FILE_NAME);
    }

    /** First thing in Application.onCreate, so a crash in any later start-up code counts. */
    public static void install(Context context) {
        String version = appVersion(context);
        File file = file(context);
        Thread.setDefaultUncaughtExceptionHandler(
            handler(file, version, NativeCrash::today, Thread.getDefaultUncaughtExceptionHandler()));
    }

    /** Writes the record, then hands the exception on, so the app still ends the way Android
        expects: the platform's own handler shows the dialog and ends the process. */
    static Thread.UncaughtExceptionHandler handler(
        File file, String appVersion, Supplier<String> day, Thread.UncaughtExceptionHandler before
    ) {
        return (thread, error) -> {
            try {
                write(file, recordOf(error, appVersion, day.get()));
            } catch (Throwable ignored) {
                // A record that cannot be written must not stop the crash it was about.
            } finally {
                if (before != null) before.uncaughtException(thread, error);
                else {
                    Process.killProcess(Process.myPid());
                    System.exit(10);
                }
            }
        };
    }

    public static void rememberRendererGone(Context context) {
        try {
            write(file(context), rendererGone(appVersion(context), today()));
        } catch (IOException | JSONException ignored) {
            // The bridge is rebuilt either way; a lost record only loses the notice.
        }
    }

    static String recordOf(Throwable error, String appVersion, String day) throws JSONException {
        JSONArray frames = new JSONArray();
        Set<Throwable> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        Throwable current = error;
        StackTraceElement[] around = new StackTraceElement[0];
        for (int depth = 0; current != null && depth < MAX_THROWABLES && seen.add(current); depth++) {
            if (depth > 0) frames.put("Caused by: " + current.getClass().getName());
            StackTraceElement[] stack = current.getStackTrace();
            /* As Throwable.printStackTrace does, a cause leaves out the frames at the bottom
               it shares with the trace around it; retrace passes "... N more" through. */
            int own = stack.length;
            for (int j = around.length - 1; own > 0 && j >= 0 && stack[own - 1].equals(around[j]); j--) own--;
            int shown = Math.min(own, MAX_FRAMES);
            for (int i = 0; i < shown; i++) frames.put("at " + frame(stack[i]));
            if (shown < stack.length) frames.put("... " + (stack.length - shown) + " more");
            around = stack;
            current = current.getCause();
        }
        return record(error.getClass().getName(), frames, appVersion, day);
    }

    static String rendererGone(String appVersion, String day) throws JSONException {
        return record(RENDERER_GONE, new JSONArray(), appVersion, day);
    }

    /** By hand rather than StackTraceElement.toString, which a JVM prefixes with its class
        loader's name and which retrace would not read. */
    private static String frame(StackTraceElement element) {
        String where;
        if (element.isNativeMethod()) where = "Native Method";
        else if (element.getFileName() == null) where = "Unknown Source";
        else if (element.getLineNumber() >= 0) where = element.getFileName() + ":" + element.getLineNumber();
        else where = element.getFileName();
        return element.getClassName() + "." + element.getMethodName() + "(" + where + ")";
    }

    private static String record(String type, JSONArray frames, String appVersion, String day) throws JSONException {
        return new JSONObject()
            .put("type", type)
            .put("frames", frames)
            .put("appVersion", appVersion)
            .put("day", day)
            .toString();
    }

    /** Whole or not at all: a process killed mid-write leaves the old record or none. */
    static void write(File file, String record) throws IOException {
        File temp = new File(file.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(record.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!temp.renameTo(file)) {
            temp.delete();
            throw new IOException("could not replace the crash record");
        }
    }

    static String read(File file) throws IOException {
        if (!file.exists()) return null;
        return new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
    }

    static void forget(File file) throws IOException {
        if (file.exists() && !file.delete()) throw new IOException("could not delete the crash record");
    }

    /** The device reset's part (DeviceStores). */
    public static void wipe(Context context) throws IOException {
        forget(file(context));
    }

    private static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date());
    }

    private static String appVersion(Context context) {
        try {
            String name = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
            return name == null ? "unknown" : name;
        } catch (Exception e) {
            return "unknown";
        }
    }
}
