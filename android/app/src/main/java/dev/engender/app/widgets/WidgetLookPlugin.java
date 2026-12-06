package dev.engender.app.widgets;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONException;

/** Where the page hands the mood widget its colours and words (src/lib/android/widget-look.ts). */
@CapacitorPlugin(name = "WidgetLook")
public class WidgetLookPlugin extends Plugin {

    @PluginMethod
    public void setLook(PluginCall call) {
        JSObject look = call.getObject("look");
        if (look == null) {
            call.reject("Missing widget look");
            return;
        }
        try {
            QuickLogWidgetProvider.storeLook(getContext(), look.toString());
        } catch (JSONException e) {
            call.reject("Unreadable widget look", e);
            return;
        }
        new QuickLogWidgetProvider().updateAll(getContext());
        call.resolve();
    }
}
