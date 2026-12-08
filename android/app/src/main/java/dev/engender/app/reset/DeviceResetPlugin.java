package dev.engender.app.reset;

import android.webkit.WebStorage;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The reset's third call from the WebView. The other two are the journal
 * itself and belong to the plugins that made it - Sqlite deletes the
 * database, Keystore erases the wrapped data key. This one is {@link
 * DeviceStores}, which is everything else.
 */
@CapacitorPlugin(name = "DeviceReset")
public class DeviceResetPlugin extends Plugin {

    @PluginMethod
    public void wipe(PluginCall call) {
        try {
            DeviceStores.wipe(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject(message(e), e);
        }
    }

    /**
     * The WebView's own storage: localStorage, IndexedDB and the rest. The journal is not
     * in it, but its leveldb log keeps the text of keys the page has since removed, such as
     * the boot mirror's palette and lock timing. Called last in the reset, because the page
     * has to finish its own steps first and then reload on a clean store. WebStorage must
     * be used from the main thread.
     */
    @PluginMethod
    public void clearWebStorage(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                WebStorage.getInstance().deleteAllData();
                call.resolve();
            } catch (Exception e) {
                call.reject(message(e), e);
            }
        });
    }

    private static String message(Exception e) {
        String detail = e.getMessage();
        return detail == null || detail.isEmpty() ? e.getClass().getName() : detail;
    }
}
