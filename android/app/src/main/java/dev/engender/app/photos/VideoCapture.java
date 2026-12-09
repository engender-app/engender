package dev.engender.app.photos;

import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/**
 * A video note from the system camera or a pick, cut to its first minute.
 *
 * <p>The camera writes only to one disposable file in the capture directory,
 * as {@link CameraCapture} does for a photo. {@code EXTRA_DURATION_LIMIT} asks
 * the camera to stop at the limit, and a camera app is free to ignore it, so
 * the limit holds by {@link VideoTrim} afterwards. The stored ceiling is
 * checked on the cut file before it is read; whatever happens, the grants are
 * revoked and every file is deleted.
 */
public final class VideoCapture {
    static final int LIMIT_SECONDS = 60;
    static final long LIMIT_US = LIMIT_SECONDS * 1_000_000L;

    private VideoCapture() {}

    private static File directory(Context context) {
        return new File(context.getCacheDir(), "camera-capture");
    }

    static File output(Context context) {
        return new File(directory(context), "capture.mp4");
    }

    private static File picked(Context context) {
        return new File(directory(context), "picked-video");
    }

    private static File cut(Context context) {
        return new File(directory(context), "cut-video");
    }

    private static File reencoded(Context context) {
        return new File(directory(context), "reencoded-video");
    }

    private static Uri uri(Context context) {
        return FileProvider.getUriForFile(context, context.getPackageName() + ".camera-files", output(context));
    }

    public static Intent prepare(Context context) throws IOException {
        cancel(context);
        File file = output(context);
        if (!directory(context).isDirectory() && !directory(context).mkdirs()) {
            throw new IOException("could not create camera cache");
        }
        if (!file.createNewFile()) throw new IOException("could not create camera output");
        Uri uri = uri(context);
        Intent intent = new Intent(MediaStore.ACTION_VIDEO_CAPTURE)
            .putExtra(MediaStore.EXTRA_OUTPUT, uri)
            .putExtra(MediaStore.EXTRA_DURATION_LIMIT, LIMIT_SECONDS)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        intent.setClipData(ClipData.newRawUri("camera output", uri));
        return intent;
    }

    /** The captured clip's first minute, refused with {@code too-large} when
        that is still over {@code ceiling}. */
    static byte[] consume(Context context, long ceiling) throws IOException {
        try {
            context.revokeUriPermission(uri(context),
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            File file = output(context);
            if (file.length() == 0) throw new IOException("camera returned no video");
            return firstMinute(context, file, ceiling);
        } finally {
            cancel(context);
        }
    }

    /** A picked clip, copied out of its provider first: the extractor needs a
        file it can seek in. The copy stops at {@code sourceCeiling}, so a pick
        cannot fill the cache. */
    static byte[] consumePicked(Context context, Uri uri, long sourceCeiling, long ceiling) throws IOException {
        try {
            File file = picked(context);
            if (!directory(context).isDirectory() && !directory(context).mkdirs()) {
                throw new IOException("could not create camera cache");
            }
            try (InputStream in = context.getContentResolver().openInputStream(uri);
                 OutputStream out = new FileOutputStream(file)) {
                if (in == null) throw new IOException("picked video could not be opened");
                InputStream bounded = PhotoPickChannel.limit(in, sourceCeiling);
                byte[] buffer = new byte[256 * 1024];
                for (int n; (n = bounded.read(buffer)) > 0; ) out.write(buffer, 0, n);
            }
            return firstMinute(context, file, ceiling);
        } finally {
            cancel(context);
        }
    }

    /** {@link VideoTrim}'s copy of {@code source} when the muxer can write its
        tracks, otherwise the source as it is, for the page to cut; then
        {@link VideoTranscode} where its audio would play silent or the cut is
        over {@code ceiling}. Refused with {@code too-large} when even that is
        over it. */
    private static byte[] firstMinute(Context context, File source, long ceiling) throws IOException {
        File kept = storable(context, source, ceiling);
        if (kept.length() > ceiling) throw new IOException("too-large");
        try (InputStream stream = PhotoPickChannel.limit(new FileInputStream(kept), ceiling)) {
            byte[] bytes = PhotoPickChannel.readFully(stream);
            if (bytes.length == 0) throw new IOException("camera returned no video");
            return bytes;
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(e);
        }
    }

    static File storable(Context context, File source, long ceiling) throws IOException {
        File kept;
        try {
            kept = VideoTrim.toLimit(source, cut(context), LIMIT_US);
        } catch (IOException e) {
            return source;
        }
        boolean[] needs = VideoTranscode.needs(kept, ceiling);
        if (!needs[0] && !needs[1]) return kept;
        int videoBits = needs[0] ? VideoTranscode.videoBitsFor(ceiling, Math.min(LIMIT_US, durationUs(kept))) : 0;
        return VideoTranscode.run(kept, reencoded(context), videoBits, needs[1]);
    }

    private static long durationUs(File file) throws IOException {
        android.media.MediaExtractor extractor = new android.media.MediaExtractor();
        try {
            extractor.setDataSource(file.getPath());
            long duration = 0;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                android.media.MediaFormat format = extractor.getTrackFormat(i);
                if (format.containsKey(android.media.MediaFormat.KEY_DURATION)) {
                    duration = Math.max(duration, format.getLong(android.media.MediaFormat.KEY_DURATION));
                }
            }
            return duration;
        } finally {
            extractor.release();
        }
    }

    public static void cancel(Context context) {
        context.revokeUriPermission(uri(context),
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        output(context).delete();
        picked(context).delete();
        cut(context).delete();
        reencoded(context).delete();
    }
}
