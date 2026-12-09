package dev.engender.app.photos;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

@RunWith(AndroidJUnit4.class)
public class VideoCaptureTest {
    private Context context;

    @Before
    public void setUp() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
    }

    @After
    public void tearDown() {
        VideoCapture.cancel(context);
    }

    /** What a camera app does with EXTRA_OUTPUT: write the 90 s fixture to it. */
    private void cameraWrites(Uri output) throws Exception {
        cameraWrites(output, "ninety-seconds.mp4");
    }

    private void cameraWrites(Uri output, String fixture) throws Exception {
        Context test = InstrumentationRegistry.getInstrumentation().getContext();
        try (InputStream in = test.getAssets().open("video/" + fixture);
             OutputStream out = context.getContentResolver().openOutputStream(output)) {
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        }
    }

    private static File written(Context context, byte[] bytes) throws Exception {
        File file = new File(context.getCacheDir(), "video-capture-test.mp4");
        try (OutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        }
        return file;
    }

    @Test
    public void theCameraIsAskedForAMinuteIntoTheDisposableFile() throws Exception {
        Intent intent = VideoCapture.prepare(context);
        assertEquals(MediaStore.ACTION_VIDEO_CAPTURE, intent.getAction());
        assertEquals(60, intent.getIntExtra(MediaStore.EXTRA_DURATION_LIMIT, 0));
        Uri output = intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT);
        assertNotNull(output);
        assertEquals(context.getPackageName() + ".camera-files", output.getAuthority());
        assertEquals(output, intent.getClipData().getItemAt(0).getUri());
        assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            intent.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION));
    }

    /* A camera app that ignores EXTRA_DURATION_LIMIT hands back 90 s: the
       note is its first 60, and nothing is left in the cache. */
    @Test
    public void aClipPastTheLimitComesBackAsItsFirstMinute() throws Exception {
        Intent intent = VideoCapture.prepare(context);
        cameraWrites(intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT));

        VideoCapture.Clip clip = VideoCapture.consume(context, PhotosPlugin.VIDEO_SIZE_CEILING);
        assertTrue("a 90 s clip is said to be cut", clip.trimmed);

        File file = written(context, clip.bytes);
        try {
            long[] kept = VideoTrimTest.lastSampleAndTracks(file);
            assertTrue("last sample at " + kept[0], kept[0] < VideoCapture.LIMIT_US);
            assertTrue("last sample at " + kept[0], kept[0] >= VideoCapture.LIMIT_US - 2 * 1_000_000L / 15);
            assertEquals(2, kept[1]);
        } finally {
            file.delete();
        }
        assertFalse(VideoCapture.output(context).exists());
        assertEquals(0, new File(context.getCacheDir(), "camera-capture").list().length);
    }

    /* The ceiling applies to the cut clip, before it is read. A clip over it is
       re-encoded to fit; one that still does not, at the lowest rate worth
       keeping, is refused and leaves nothing behind. */
    @Test
    public void aCutClipOverTheCeilingIsRefusedAndRemoved() throws Exception {
        Intent intent = VideoCapture.prepare(context);
        cameraWrites(intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT));

        IOException refused = assertThrows(IOException.class, () -> VideoCapture.consume(context, 600_000));

        assertEquals("too-large", refused.getMessage());
        assertEquals(0, new File(context.getCacheDir(), "camera-capture").list().length);
    }

    /* An emulator's camera, and a camcorder profile on some phones, records
       AMR audio, which the WebView cannot decode: the note would play silent. */
    @Test
    public void amrAudioComesBackAsAac() throws Exception {
        Intent intent = VideoCapture.prepare(context);
        cameraWrites(intent.getParcelableExtra(MediaStore.EXTRA_OUTPUT), "twenty-seconds-amr.3gp");

        VideoCapture.Clip clip = VideoCapture.consume(context, PhotosPlugin.VIDEO_SIZE_CEILING);
        assertFalse("a 20 s clip is not cut", clip.trimmed);
        File file = written(context, clip.bytes);
        android.media.MediaExtractor extractor = new android.media.MediaExtractor();
        try {
            extractor.setDataSource(file.getPath());
            assertEquals(2, extractor.getTrackCount());
            assertEquals("video/avc", extractor.getTrackFormat(0).getString(android.media.MediaFormat.KEY_MIME));
            assertEquals("audio/mp4a-latm", extractor.getTrackFormat(1).getString(android.media.MediaFormat.KEY_MIME));
        } finally {
            extractor.release();
            file.delete();
        }
        assertEquals(0, new File(context.getCacheDir(), "camera-capture").list().length);
    }

    @Test
    public void anEmptyCaptureIsRefused() throws Exception {
        VideoCapture.prepare(context);
        assertThrows(IOException.class, () -> VideoCapture.consume(context, PhotosPlugin.VIDEO_SIZE_CEILING));
        assertFalse(VideoCapture.output(context).exists());
    }
}
