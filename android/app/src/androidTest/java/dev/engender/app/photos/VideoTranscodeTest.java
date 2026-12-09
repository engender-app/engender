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
import java.util.ArrayList;
import java.util.List;

/* The fixture is 20 s of 320x240 H.264 at 600 kbps with AMR-NB audio in 3GP,
   the audio codec a camcorder profile can pick and the WebView cannot play,
   made from ffmpeg's testsrc and sine sources. */
@RunWith(AndroidJUnit4.class)
public class VideoTranscodeTest {
    private File dir;

    @Before
    public void setUp() {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        dir = new File(target.getCacheDir(), "video-transcode-test");
        dir.mkdirs();
    }

    @After
    public void tearDown() {
        for (File file : dir.listFiles()) file.delete();
        dir.delete();
    }

    private File fixture(String name) throws Exception {
        File file = new File(dir, name);
        Context test = InstrumentationRegistry.getInstrumentation().getContext();
        try (InputStream in = test.getAssets().open("video/" + name);
             OutputStream out = new FileOutputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
        }
        return file;
    }

    /** Each track's mime and its last sample time. */
    private static List<String> tracks(File file) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(file.getPath());
            List<String> out = new ArrayList<>();
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                extractor.selectTrack(i);
                out.add(extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME));
            }
            long[] last = new long[extractor.getTrackCount()];
            while (extractor.getSampleTrackIndex() >= 0) {
                last[extractor.getSampleTrackIndex()] = extractor.getSampleTime();
                extractor.advance();
            }
            for (int i = 0; i < last.length; i++) out.set(i, out.get(i) + "@" + last[i] / 100_000);
            return out;
        } finally {
            extractor.release();
        }
    }

    @Test
    public void amrAudioBecomesAacAndThePictureIsCopied() throws Exception {
        File source = fixture("twenty-seconds-amr.3gp");
        long started = System.nanoTime();
        File out = VideoTranscode.run(source, new File(dir, "out.mp4"), 0, true);
        Log.i("VideoTranscodeTest", "AMR to AAC on 20 s in " + (System.nanoTime() - started) / 1_000_000 + " ms");
        List<String> after = tracks(out);
        assertTrue(after.toString(), after.get(0).startsWith("video/avc@19"));
        assertTrue(after.toString(), after.get(1).startsWith("audio/mp4a-latm@19"));
    }

    @Test
    public void aPictureOverItsBudgetIsReencodedSmallerAtTheSameLength() throws Exception {
        File source = fixture("twenty-seconds-amr.3gp");
        long started = System.nanoTime();
        File out = VideoTranscode.run(source, new File(dir, "out.mp4"), 150_000, true);
        Log.i("VideoTranscodeTest", "re-encoded 20 s of 320x240 in " + (System.nanoTime() - started) / 1_000_000 + " ms, "
            + source.length() + " to " + out.length() + " bytes");
        assertTrue(source.length() + " to " + out.length(), out.length() < source.length() * 7 / 10);
        List<String> after = tracks(out);
        assertTrue(after.toString(), after.get(0).startsWith("video/avc@19"));
        assertTrue(after.toString(), after.get(1).startsWith("audio/mp4a-latm@19"));
    }

    /* A clip whose tracks the muxer cannot copy is re-encoded whole, and the
       limit holds there too. */
    @Test
    public void aWholeReencodeKeepsOnlyWhatPlaysBeforeTheLimit() throws Exception {
        File source = fixture("twenty-seconds-amr.3gp");
        File out = VideoTranscode.run(source, new File(dir, "out.mp4"), 300_000, true, 5_000_000L);
        List<String> after = tracks(out);
        assertTrue(after.toString(), after.get(0).matches("video/avc@4\\d"));
        assertTrue(after.toString(), after.get(1).matches("audio/mp4a-latm@4\\d"));
    }

    @Test
    public void theRateFitsTheCeilingWithAacBesideIt() {
        int bits = VideoTranscode.videoBitsFor(20L * 1024 * 1024, 60_000_000L);
        assertTrue("rate " + bits, (bits + VideoTranscode.AUDIO_BITS) * 60L / 8 < 20L * 1024 * 1024);
        assertEquals(VideoTranscode.MIN_VIDEO_BITS, VideoTranscode.videoBitsFor(100_000, 60_000_000L));
    }

    @Test
    public void onlyWhatTheWebViewCannotPlayIsAskedFor() throws Exception {
        File amr = fixture("twenty-seconds-amr.3gp");
        VideoTranscode.Needs needs = VideoTranscode.needs(amr, amr.length() + 1);
        assertEquals(false, needs.picture);
        assertEquals(true, needs.audio);
        File aac = fixture("ninety-seconds.mp4");
        needs = VideoTranscode.needs(aac, aac.length() - 1);
        assertEquals(true, needs.picture);
        assertEquals(false, needs.audio);
    }
}
