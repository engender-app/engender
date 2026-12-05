package dev.engender.app.crash;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** The web side's way to the record {@link NativeCrash} left (support/lastCrash.svelte.ts). */
@CapacitorPlugin(name = "NativeCrash")
public class NativeCrashPlugin extends Plugin {

    @PluginMethod
    public void read(PluginCall call) {
        JSObject result = new JSObject();
        try {
            String record = NativeCrash.read(NativeCrash.file(getContext()));
            result.put("record", record == null ? null : new JSObject(record));
        } catch (Exception unreadable) {
            // A torn or foreign file is no record; the next write replaces it.
            result.put("record", null);
        }
        call.resolve(result);
    }

    @PluginMethod
    public void forget(PluginCall call) {
        try {
            NativeCrash.forget(NativeCrash.file(getContext()));
            call.resolve();
        } catch (Exception e) {
            call.reject("could not forget the crash record", e);
        }
    }
}
