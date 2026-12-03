package dev.engender.app.launch;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * The launcher's New entry shortcut. A static shortcut cannot carry the
 * route nonce, so it lands here, inside the app, and this hands the route on
 * the way a widget does: through {@link AppLaunch#routeIntent}, to whichever
 * launcher alias is enabled, so Recents wears that alias's name and icon.
 * Not exported; it draws nothing, keeps no task of its own and leaves no
 * entry in Recents.
 */
public final class NewEntryShortcut extends Activity {

    static final String ROUTE = "/entry/new/today";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        startActivity(AppLaunch.routeIntent(this, ROUTE, "new-entry-shortcut")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }
}
