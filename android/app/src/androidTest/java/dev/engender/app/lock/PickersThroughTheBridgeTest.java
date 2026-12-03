package dev.engender.app.lock;

import static org.junit.Assert.assertEquals;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Intent;
import android.content.IntentFilter;
import android.provider.MediaStore;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import dev.engender.app.MainActivity;
import dev.engender.app.webview.WebViewProbe;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Every picker a plugin opens, asked for the way the page asks: through the
 * bridge, so the launch comes from Capacitor's plugin thread, with a lock set
 * so the leave cover goes up. A launch that throws there ends the process and
 * the run with it.
 */
@RunWith(AndroidJUnit4.class)
public class PickersThroughTheBridgeTest {
    private final Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();

    @After public void tearDown() {
        LeaveCover.set(false, "#000000");
        LeaveCover.reveal();
    }

    /* Below Android 13 the plugin asks for ACTION_GET_CONTENT instead. */
    @SdkSuppress(minSdkVersion = 33)
    @Test public void thePhotoPickerOpensAndAnswers() throws Exception {
        IntentFilter filter = new IntentFilter(MediaStore.ACTION_PICK_IMAGES);
        filter.addDataType("image/*");
        assertEquals("{\"tokens\":[]}", backedOutOf(filter, "Photos", "pickImages", new JSONObject().put("multiple", true)));
    }

    @Test public void theDocumentPickerOpensAndAnswers() throws Exception {
        IntentFilter filter = new IntentFilter(Intent.ACTION_OPEN_DOCUMENT);
        filter.addCategory(Intent.CATEGORY_OPENABLE);
        filter.addDataType("*/*");
        assertEquals("{\"token\":null}", backedOutOf(filter, "Photos", "pickDocument", new JSONObject()));
    }

    @Test public void theCameraOpensAndAnswers() throws Exception {
        instrumentation.getUiAutomation().grantRuntimePermission(
            instrumentation.getTargetContext().getPackageName(), android.Manifest.permission.CAMERA);
        IntentFilter filter = new IntentFilter(MediaStore.ACTION_IMAGE_CAPTURE);
        assertEquals("{\"token\":null}", backedOutOf(filter, "Photos", "captureImage", new JSONObject()));
    }

    @Test public void theBackupFolderPickerOpensAndAnswers() throws Exception {
        IntentFilter filter = new IntentFilter(Intent.ACTION_OPEN_DOCUMENT_TREE);
        String answer = backedOutOf(filter, "AutoExport", "pickDestination", new JSONObject());
        assertEquals(answer, false, new JSONObject(answer).getBoolean("picked"));
    }

    /** What the plugin call resolves with when the person backs out of the picker it opened. */
    private String backedOutOf(IntentFilter picker, String plugin, String method, JSONObject arguments) throws Exception {
        Instrumentation.ActivityMonitor monitor = instrumentation.addMonitor(picker,
            new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null), true);
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            WebViewProbe probe = new WebViewProbe(scenario, 60);
            probe.awaitTrue("!!window.Capacitor && !!window.Capacitor.Plugins && !!window.Capacitor.Plugins." + plugin);
            // The page mirrors "no lock" into the cover when it boots; pin the mirror for this call.
            scenario.onActivity(activity -> LeaveCover.set(true, "#101820"));
            JSONObject answered = probe.awaitCall(probe.startCall(plugin, method, arguments));
            assertEquals(answered.toString(), "resolved", answered.getString("state"));
            assertEquals("the picker was never asked for", 1, monitor.getHits());
            return answered.getJSONObject("result").toString();
        } finally {
            instrumentation.removeMonitor(monitor);
        }
    }
}
