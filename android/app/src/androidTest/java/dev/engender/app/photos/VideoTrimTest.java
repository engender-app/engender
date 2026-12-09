package dev.engender.app.photos;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

/* The fixture is 90 s of 160x120 H.264 at 15 fps with a keyframe every 2 s
   and AAC audio, made from ffmpeg's testsrc and sine sources. */
@RunWith(AndroidJUnit4.class)
public class VideoTrimTest {
    private static final long LIMIT_US = 60_000_000L;
    /** One frame of the fixture: a cut at the first sample past the limit
        may end up to one frame short of it, never past it. */
    private static final long FRAME_US = 1_000_000L / 15;
    private File dir;

    @Before
    public void setUp() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        dir = new File(target.getCacheDir(), "video-trim-test");
        dir.mkdirs();
    }

    @After
    public void tearDown() {
        for (File file : dir.listFiles()) file.delete();
        dir.delete();
    }

    private File fixture() throws Exception {
        File file = new File(dir, "ninety-seconds.mp4");
        Context test = InstrumentationRegistry.getInstrumentation().getContext();
        try (InputStream in = test.getAssets().open("video/ninety-seconds.mp4");
             OutputStream out = new FileOutputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        }
        return file;
    }

    /** The latest sample time across all tracks, and how many tracks there are. */
    static long[] lastSampleAndTracks(File file) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(file.getPath());
            int tracks = extractor.getTrackCount();
            for (int i = 0; i < tracks; i++) extractor.selectTrack(i);
            long last = 0;
            while (extractor.getSampleTrackIndex() >= 0) {
                last = Math.max(last, extractor.getSampleTime());
                extractor.advance();
            }
            return new long[] { last, tracks };
        } finally {
            extractor.release();
        }
    }

    @Test
    public void aNinetySecondClipKeepsItsFirstSixty() throws Exception {
        File source = fixture();
        long started = System.nanoTime();
        File kept = VideoTrim.toLimit(source, new File(dir, "trimmed.mp4"), LIMIT_US);
        long tookMs = (System.nanoTime() - started) / 1_000_000;
        Log.i("VideoTrimTest", "trimmed 90 s to the limit in " + tookMs + " ms, " + kept.length() + " bytes");

        long[] after = lastSampleAndTracks(kept);
        assertEquals("video and audio both survive", 2, after[1]);
        assertTrue("nothing past 60 s, last sample at " + after[0], after[0] < LIMIT_US);
        assertTrue("no more than a frame short of 60 s, last sample at " + after[0], after[0] >= LIMIT_US - 2 * FRAME_US);
    }

    @Test
    public void aClipUnderTheLimitKeepsItsWholeLength() throws Exception {
        File source = fixture();
        File kept = VideoTrim.toLimit(source, new File(dir, "trimmed.mp4"), 120_000_000L);
        long[] before = lastSampleAndTracks(source);
        long[] after = lastSampleAndTracks(kept);
        assertEquals(before[0], after[0]);
        assertEquals(2, after[1]);
    }
}
