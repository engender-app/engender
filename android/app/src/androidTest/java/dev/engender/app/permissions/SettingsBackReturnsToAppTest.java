package dev.engender.app.permissions;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.accessibilityservice.AccessibilityService;
import android.app.ActivityManager;
import android.content.ComponentName;
import android.content.Context;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import dev.engender.app.MainActivity;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The system settings pages the app sends people to open inside the app's
 * own task, so Back from them can only come back to the app. Opened in a
 * task of their own, Back ends that task and Android may show the launcher
 * instead of the app.
 */
@RunWith(AndroidJUnit4.class)
public class SettingsBackReturnsToAppTest {

    @Test
    public void appInfo() throws Exception {
        opensInsideTheAppAndBackReturns("Capacitor.Plugins.Permissions.openAppInfo()");
    }

    @Test
    public void notificationSettings() throws Exception {
        opensInsideTheAppAndBackReturns("Capacitor.Plugins.Reminders.openNotificationSettings({})");
    }

    @Test
    public void exactAlarmSettings() throws Exception {
        opensInsideTheAppAndBackReturns("Capacitor.Plugins.Reminders.requestExactAlarmPermission({})");
    }

    @Test
    public void batterySettings() throws Exception {
        opensInsideTheAppAndBackReturns("Capacitor.Plugins.Reminders.openBatterySettings({})");
    }

    private static void opensInsideTheAppAndBackReturns(String call) throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            awaitPlugins(scenario);
            scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(call, null));

            ComponentName top = awaitTop(context, false);
            assertTrue("the settings page opened outside the app's task; top of the app's task is " + top,
                top != null && !context.getPackageName().equals(top.getPackageName()));

            InstrumentationRegistry.getInstrumentation().getUiAutomation()
                .performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK);
            top = awaitTop(context, true);
            assertEquals("Back did not return to the app", MainActivity.class.getName(),
                top == null ? null : top.getClassName());
        }
    }

    /** The top of the app's task once it is (or is not) the app's own activity. */
    private static ComponentName awaitTop(Context context, boolean ours) throws InterruptedException {
        ActivityManager manager = context.getSystemService(ActivityManager.class);
        ComponentName top = null;
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (System.nanoTime() < deadline) {
            List<ActivityManager.AppTask> tasks = manager.getAppTasks();
            top = tasks.isEmpty() ? null : tasks.get(0).getTaskInfo().topActivity;
            if (top != null && context.getPackageName().equals(top.getPackageName()) == ours) return top;
            Thread.sleep(200);
        }
        return top;
    }

    private static void awaitPlugins(ActivityScenario<MainActivity> scenario) throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(30);
        while (System.nanoTime() < deadline) {
            AtomicReference<String> value = new AtomicReference<>();
            CountDownLatch evaluated = new CountDownLatch(1);
            scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(
                "!!(window.Capacitor&&Capacitor.Plugins.Permissions&&Capacitor.Plugins.Reminders)",
                result -> {
                    value.set(result);
                    evaluated.countDown();
                }));
            if (!evaluated.await(10, TimeUnit.SECONDS)) throw new AssertionError("the WebView stopped answering");
            if ("true".equals(value.get())) return;
            Thread.sleep(250);
        }
        throw new AssertionError("plugins did not become available");
    }
}
