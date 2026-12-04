package dev.engender.app.crash;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/**
 * What a crash leaves in the app's private storage: class names and frames, the shape
 * the web build's crash record has, and never a message, which can hold a path, a query or
 * something the person wrote.
 */
public class NativeCrashTest {
    private static final String MARKER = "Dr Kowalska said 42";

    @Rule public final TemporaryFolder folder = new TemporaryFolder();

    private static Throwable chain() {
        IllegalArgumentException root = new IllegalArgumentException(MARKER);
        root.setStackTrace(new StackTraceElement[] {
            new StackTraceElement("dev.engender.app.photos.PhotoFiles", "decode", "PhotoFiles.java", 88)
        });
        IllegalStateException top = new IllegalStateException("wrapping: " + MARKER, root);
        top.setStackTrace(new StackTraceElement[] {
            new StackTraceElement("dev.engender.app.photos.PhotosPlugin", "save", "PhotosPlugin.java", 120),
            new StackTraceElement("android.os.Handler", "dispatchMessage", null, -1),
            new StackTraceElement("dalvik.system.VMStack", "getThreadStackTrace", "VMStack.java", -2)
        });
        return top;
    }

    @Test
    public void keepsClassNamesAndFramesOfEveryCauseInTheFormRetraceReads() throws Exception {
        JSONObject record = new JSONObject(NativeCrash.recordOf(chain(), "1.3.0", "2026-12-04"));

        assertEquals("java.lang.IllegalStateException", record.getString("type"));
        assertEquals("1.3.0", record.getString("appVersion"));
        assertEquals("2026-12-04", record.getString("day"));
        assertEquals(List.of(
            "at dev.engender.app.photos.PhotosPlugin.save(PhotosPlugin.java:120)",
            "at android.os.Handler.dispatchMessage(Unknown Source)",
            "at dalvik.system.VMStack.getThreadStackTrace(Native Method)",
            "Caused by: java.lang.IllegalArgumentException",
            "at dev.engender.app.photos.PhotoFiles.decode(PhotoFiles.java:88)"
        ), strings(record.getJSONArray("frames")));
    }

    @Test
    public void aCauseLeavesOutTheFramesItSharesWithTheTraceAroundIt() throws Exception {
        StackTraceElement loop = new StackTraceElement("android.os.Looper", "loop", "Looper.java", 317);
        StackTraceElement main = new StackTraceElement("android.app.ActivityThread", "main", "ActivityThread.java", 8705);
        IllegalArgumentException cause = new IllegalArgumentException();
        cause.setStackTrace(new StackTraceElement[] {
            new StackTraceElement("dev.engender.app.Photos", "decode", "Photos.java", 88), loop, main });
        IllegalStateException outer = new IllegalStateException(cause);
        outer.setStackTrace(new StackTraceElement[] {
            new StackTraceElement("dev.engender.app.Photos", "save", "Photos.java", 120), loop, main });

        assertEquals(List.of(
            "at dev.engender.app.Photos.save(Photos.java:120)",
            "at android.os.Looper.loop(Looper.java:317)",
            "at android.app.ActivityThread.main(ActivityThread.java:8705)",
            "Caused by: java.lang.IllegalArgumentException",
            "at dev.engender.app.Photos.decode(Photos.java:88)",
            "... 2 more"
        ), strings(new JSONObject(NativeCrash.recordOf(outer, "1", "d")).getJSONArray("frames")));
    }

    @Test
    public void aMessageNeverReachesTheFile() throws Exception {
        File file = new File(folder.getRoot(), "last-crash.json");
        NativeCrash.handler(file, "1.3.0", () -> "2026-12-04", (thread, error) -> {})
            .uncaughtException(Thread.currentThread(), chain());
        assertTrue(file.exists());

        String stored = new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8);
        assertFalse(stored, stored.contains("Kowalska"));
        assertFalse(stored, stored.contains("42"));
    }

    @Test
    public void aCauseCycleAndALongStackStayBounded() throws Exception {
        RuntimeException a = new RuntimeException();
        RuntimeException b = new RuntimeException(a);
        a.initCause(b);
        StackTraceElement[] deep = new StackTraceElement[200];
        for (int i = 0; i < deep.length; i++) deep[i] = new StackTraceElement("k.C", "m" + i, "C.java", i);
        a.setStackTrace(deep);
        b.setStackTrace(deep);

        JSONArray frames = new JSONObject(NativeCrash.recordOf(b, "1", "d")).getJSONArray("frames");
        assertTrue(String.valueOf(frames.length()), frames.length() <= (NativeCrash.MAX_FRAMES + 2) * NativeCrash.MAX_THROWABLES);
    }

    @Test
    public void aGoneRendererIsItsOwnKindWithNoFrames() throws Exception {
        JSONObject record = new JSONObject(NativeCrash.rendererGone("1.3.0", "2026-12-04"));

        assertEquals(NativeCrash.RENDERER_GONE, record.getString("type"));
        assertEquals(0, record.getJSONArray("frames").length());
    }

    @Test
    public void readsBackWhatWasWrittenAndForgetsIt() throws Exception {
        File file = new File(folder.getRoot(), "last-crash.json");
        assertNull(NativeCrash.read(file));

        String record = NativeCrash.rendererGone("1.3.0", "2026-12-04");
        NativeCrash.write(file, record);
        assertEquals(record, NativeCrash.read(file));

        NativeCrash.forget(file);
        assertNull(NativeCrash.read(file));
        assertFalse(new File(folder.getRoot(), "last-crash.json.tmp").exists());
    }

    @Test
    public void theHandlerRecordsAndThenHandsOnToTheOneBefore() throws Exception {
        File file = new File(folder.getRoot(), "last-crash.json");
        List<Throwable> handedOn = new ArrayList<>();
        Thread.UncaughtExceptionHandler before = (thread, error) -> handedOn.add(error);
        Thread.UncaughtExceptionHandler handler = NativeCrash.handler(file, "1.3.0", () -> "2026-12-04", before);

        Throwable crash = chain();
        handler.uncaughtException(Thread.currentThread(), crash);

        assertEquals(List.of(crash), handedOn);
        assertEquals("java.lang.IllegalStateException", new JSONObject(NativeCrash.read(file)).getString("type"));
    }

    @Test
    public void aFailedWriteStillHandsOn() {
        File unwritable = new File(new File(folder.getRoot(), "missing-dir"), "last-crash.json");
        List<Throwable> handedOn = new ArrayList<>();
        Thread.UncaughtExceptionHandler handler =
            NativeCrash.handler(unwritable, "1.3.0", () -> "2026-12-04", (thread, error) -> handedOn.add(error));

        handler.uncaughtException(Thread.currentThread(), chain());

        assertEquals(1, handedOn.size());
    }

    private static List<String> strings(JSONArray array) throws Exception {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) out.add(array.getString(i));
        return out;
    }
}
