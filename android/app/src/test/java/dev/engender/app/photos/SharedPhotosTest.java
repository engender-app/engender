package dev.engender.app.photos;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Intent;

import org.junit.Test;

/** Which intents count as a share to take, and which shared files may be read. */
public class SharedPhotosTest {

    private static final String OWN = "dev.engender.app";

    @Test
    public void oneImageOrSeveralIsAShare() {
        assertTrue(SharedPhotos.isFreshShare(Intent.ACTION_SEND, "image/jpeg", 0, false));
        assertTrue(SharedPhotos.isFreshShare(Intent.ACTION_SEND_MULTIPLE, "image/*", 0, false));
    }

    @Test
    public void anythingButAnImageIsNot() {
        assertFalse(SharedPhotos.isFreshShare(Intent.ACTION_SEND, "video/mp4", 0, false));
        assertFalse(SharedPhotos.isFreshShare(Intent.ACTION_SEND, null, 0, false));
        assertFalse(SharedPhotos.isFreshShare(Intent.ACTION_MAIN, "image/png", 0, false));
    }

    /** Reopened from Recents, or rebuilt after Android ended the process, the
        activity gets the old share intent again; the share was already taken
        or is lost, so it is not taken twice. */
    @Test
    public void aReplayedShareIsNotTakenAgain() {
        assertFalse(SharedPhotos.isFreshShare(Intent.ACTION_SEND, "image/jpeg", Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY, false));
        assertFalse(SharedPhotos.isFreshShare(Intent.ACTION_SEND, "image/jpeg", 0, true));
    }

    @Test
    public void anotherAppsContentIsReadable() {
        assertTrue(SharedPhotos.readable("content", "media", OWN));
        assertTrue(SharedPhotos.readable("content", "com.google.android.apps.photos.contentprovider", OWN));
        assertTrue(SharedPhotos.readable("content", "dev.engender.application", OWN));
    }

    /** A share must not be a way to read this app's own files into the journal:
        no bare paths, and none of this app's own providers. */
    @Test
    public void ownFilesAndBarePathsAreNot() {
        assertFalse(SharedPhotos.readable("file", null, OWN));
        assertFalse(SharedPhotos.readable("content", OWN + ".camera-files", OWN));
        assertFalse(SharedPhotos.readable("content", OWN, OWN));
        assertFalse(SharedPhotos.readable("content", null, OWN));
    }
}
