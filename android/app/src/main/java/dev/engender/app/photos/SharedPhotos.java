package dev.engender.app.photos;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;

import androidx.core.content.IntentCompat;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Photos another app shared, kept as the Uris the share named until the page
 * asks for them after unlock ({@link PhotosPlugin#takeShared}).
 *
 * <p>Nothing is read or copied here: before unlock the app keeps no trace of
 * the share but these references, in memory. The read grant that came with
 * the share lasts while MainActivity's task does, which covers the gate. If
 * Android ends the process first, the share is gone and nothing says it came.
 */
public final class SharedPhotos {

    private static List<Uri> held = Collections.emptyList();

    private SharedPhotos() {}

    /** Takes the share an intent carries, replacing any not taken yet. Any
        other intent, or a share with nothing readable in it, leaves a waiting
        share alone. */
    public static synchronized void capture(Intent intent, boolean restored, String ownPackage) {
        if (intent == null) return;
        if (!isFreshShare(intent.getAction(), intent.getType(), intent.getFlags(), restored)) return;
        List<Uri> uris = new ArrayList<>();
        for (Uri uri : streams(intent)) {
            if (uri != null && readable(uri.getScheme(), uri.getAuthority(), ownPackage)) uris.add(uri);
        }
        if (!uris.isEmpty()) held = uris;
    }

    /** The waiting share, once. */
    static synchronized List<Uri> take() {
        List<Uri> taken = held;
        held = Collections.emptyList();
        return taken;
    }

    /** The device reset: a share not taken yet goes with the journal. */
    public static synchronized void clear() {
        held = Collections.emptyList();
    }

    /** One image or several, delivered now. Reopened from Recents, or rebuilt
        after the process ended ({@code restored}), the activity is handed the
        old share intent again, and that share was taken already or is lost. */
    static boolean isFreshShare(String action, String type, int flags, boolean restored) {
        if (restored || (flags & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        boolean send = Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action);
        return send && type != null && type.startsWith("image/");
    }

    /** Content from another app only: a bare path or one of this app's own
        providers would read the app's own files into the journal. */
    static boolean readable(String scheme, String authority, String ownPackage) {
        if (!"content".equals(scheme) || authority == null) return false;
        return !authority.equals(ownPackage) && !authority.startsWith(ownPackage + ".");
    }

    /** ClipData first: it is what carries the read grant. EXTRA_STREAM for a
        sender that set only that. */
    private static List<Uri> streams(Intent intent) {
        List<Uri> uris = new ArrayList<>();
        ClipData clip = intent.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
        }
        if (!uris.isEmpty()) return uris;
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            List<Uri> many = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (many != null) uris.addAll(many);
        } else {
            uris.add(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class));
        }
        return uris;
    }
}
