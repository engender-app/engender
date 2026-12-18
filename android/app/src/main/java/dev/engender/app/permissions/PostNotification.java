package dev.engender.app.permissions;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Posts a notification only while the person lets the app post one. The grant can be
 * withdrawn between the check and the post (Android 13+), and some builds answer that
 * with a SecurityException; then the notification is dropped, as it would be had the
 * check come a moment later, rather than taking the receiver or plugin call down with it.
 */
public final class PostNotification {
    private PostNotification() {}

    /** Whether a notification posted now would reach the shade. */
    static boolean allowed(boolean enabled, int sdk, boolean granted) {
        if (!enabled) return false;
        return sdk < Build.VERSION_CODES.TIRAMISU || granted;
    }

    public static boolean allowed(Context context) {
        int sdk = Build.VERSION.SDK_INT;
        boolean granted = sdk >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        return allowed(NotificationManagerCompat.from(context).areNotificationsEnabled(), sdk, granted);
    }

    /** Posts it if allowed; false when it was not shown. Lint does not follow the grant
        check and the SecurityException catch into the overload below, hence the suppression. */
    @SuppressLint("MissingPermission")
    public static boolean post(Context context, String tag, int id, Notification notification) {
        return post(allowed(context), () -> NotificationManagerCompat.from(context).notify(tag, id, notification));
    }

    static boolean post(boolean allowed, Runnable notify) {
        if (!allowed) return false;
        try {
            notify.run();
            return true;
        } catch (SecurityException withdrawn) {
            return false;
        }
    }
}
