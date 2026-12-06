package dev.engender.app;

import com.capacitorjs.plugins.app.AppPlugin;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import dev.engender.app.backup.AutoExportPlugin;
import dev.engender.app.files.FileDeliveryPlugin;
import dev.engender.app.chrome.StatusBarAppearancePlugin;
import dev.engender.app.navigation.StepBackPlugin;
import dev.engender.app.clipboard.SensitiveClipboardPlugin;
import dev.engender.app.crash.NativeCrashPlugin;
import dev.engender.app.disguise.DisguisePlugin;
import dev.engender.app.keystore.KeystorePlugin;
import dev.engender.app.keystore.PinBindingPlugin;
import dev.engender.app.permissions.PermissionsPlugin;
import dev.engender.app.photos.PhotosPlugin;
import dev.engender.app.print.PrintPlugin;
import dev.engender.app.lock.LockTimingPlugin;
import dev.engender.app.reminders.RemindersPlugin;
import dev.engender.app.reset.DeviceResetPlugin;
import dev.engender.app.screencapture.ScreenCapturePlugin;
import dev.engender.app.sqlite.SqlitePlugin;
import dev.engender.app.widgets.WidgetLookPlugin;

/**
 * Canonical required Android plugin list: each plugin ID and the class
 * MainActivity must register before the bridge is built.
 */
public final class AndroidPluginRegistry {
    private AndroidPluginRegistry() {}

    private static final List<PluginEntry> REQUIRED = Arrays.asList(
        new PluginEntry("Sqlite", SqlitePlugin.class),
        new PluginEntry("Keystore", KeystorePlugin.class),
        new PluginEntry("PinBinding", PinBindingPlugin.class),
        new PluginEntry("Photos", PhotosPlugin.class),
        new PluginEntry("Reminders", RemindersPlugin.class),
        new PluginEntry("AutoExport", AutoExportPlugin.class),
        new PluginEntry("FileDelivery", FileDeliveryPlugin.class),
        new PluginEntry("Disguise", DisguisePlugin.class),
        new PluginEntry("LockTiming", LockTimingPlugin.class),
        new PluginEntry("ScreenCapture", ScreenCapturePlugin.class),
        new PluginEntry("DeviceReset", DeviceResetPlugin.class),
        new PluginEntry("Print", PrintPlugin.class),
        new PluginEntry("Permissions", PermissionsPlugin.class),
        new PluginEntry("SensitiveClipboard", SensitiveClipboardPlugin.class),
        new PluginEntry("StatusBarAppearance", StatusBarAppearancePlugin.class),
        new PluginEntry("StepBack", StepBackPlugin.class),
        new PluginEntry("NativeCrash", NativeCrashPlugin.class),
        new PluginEntry("WidgetLook", WidgetLookPlugin.class),
        // NAV-001/NAV-002: the official @capacitor/app plugin, registered
        // the same way as our own plugins so the Android back gesture
        // (src/lib/android/back-navigation.ts) has something real to call.
        new PluginEntry("App", AppPlugin.class)
    );

    public static List<Class<? extends Plugin>> requiredPluginClasses() {
        ArrayList<Class<? extends Plugin>> classes = new ArrayList<>(REQUIRED.size());
        for (PluginEntry entry : REQUIRED) {
            classes.add(entry.pluginClass);
        }
        return classes;
    }

    public static List<String> requiredPluginIds() {
        ArrayList<String> ids = new ArrayList<>(REQUIRED.size());
        for (PluginEntry entry : REQUIRED) {
            ids.add(entry.pluginId);
        }
        return ids;
    }

    public static void assertRequiredPluginIds(Set<String> registeredPluginIds) {
        Set<String> missing = new LinkedHashSet<>();
        for (String pluginId : requiredPluginIds()) {
            if (!registeredPluginIds.contains(pluginId)) {
                missing.add(pluginId);
            }
        }
        if (missing.isEmpty()) return;
        throw new IllegalStateException(
            "Missing required Android plugins at startup: " + String.join(", ", missing)
        );
    }

    public static void assertRequiredPluginClassesExposeExpectedIds() {
        Set<String> declaredPluginIds = new LinkedHashSet<>();
        for (PluginEntry entry : REQUIRED) {
            CapacitorPlugin annotation = entry.pluginClass.getAnnotation(CapacitorPlugin.class);
            if (annotation == null || annotation.name().isEmpty()) {
                throw new IllegalStateException(
                    "Required plugin class "
                        + entry.pluginClass.getName()
                        + " is missing @CapacitorPlugin(name = ...) for "
                        + entry.pluginId
                );
            }
            if (!entry.pluginId.equals(annotation.name())) {
                throw new IllegalStateException(
                    "Required plugin "
                        + entry.pluginId
                        + " maps to "
                        + entry.pluginClass.getName()
                        + " but declares "
                        + annotation.name()
                );
            }
            declaredPluginIds.add(annotation.name());
        }
        assertRequiredPluginIds(declaredPluginIds);
    }

    private static final class PluginEntry {
        final String pluginId;
        final Class<? extends Plugin> pluginClass;

        PluginEntry(String pluginId, Class<? extends Plugin> pluginClass) {
            this.pluginId = pluginId;
            this.pluginClass = pluginClass;
        }
    }
}