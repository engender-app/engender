package dev.engender.app.photos;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;

import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;

/**
 * A video note's first {@code limitUs}, copied sample by sample into a new
 * container without decoding: a 60-second cut takes well under a second where
 * the web's re-encode takes the clip's own length.
 *
 * <p>The clip starts at its first keyframe, so only the end is cut, and the
 * end needs no keyframe: every sample before the cut refers only to samples
 * before it. Samples are read in decode order and a track stops at its first
 * sample timed at or past the limit, so a frame that a dropped later frame
 * would have predicted is dropped with it. The result is at most one frame
 * short of the limit and never past it.
 *
 * <p>A clip under the limit is copied whole by the same loop, which leaves the
 * camera's own metadata (its location among it) behind: the muxer writes only
 * the tracks and their orientation.
 */
final class VideoTrim {
    private VideoTrim() {}

    /** Writes the first {@code limitUs} of {@code source} to {@code target}, in
        the source's own container (MP4, or WebM for a WebM pick), and returns
        {@code target}. Throws when a track is in a format the muxer cannot
        write. */
    static File toLimit(File source, File target, long limitUs) throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        MediaMuxer muxer = null;
        boolean started = false;
        try {
            extractor.setDataSource(source.getPath());
            int count = extractor.getTrackCount();
            int[] tracks = new int[count];
            int bufferSize = 1 << 20;
            int rotation = 0;
            boolean webm = false;
            for (int i = 0; i < count; i++) {
                String mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME);
                if (mime != null && (mime.equals(MediaFormat.MIMETYPE_VIDEO_VP8) || mime.equals(MediaFormat.MIMETYPE_VIDEO_VP9)
                    || mime.equals(MediaFormat.MIMETYPE_AUDIO_OPUS) || mime.equals(MediaFormat.MIMETYPE_AUDIO_VORBIS))) webm = true;
            }
            muxer = new MediaMuxer(target.getPath(), webm
                ? MediaMuxer.OutputFormat.MUXER_OUTPUT_WEBM : MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int selected = 0;
            for (int i = 0; i < count; i++) {
                MediaFormat format = extractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                tracks[i] = -1;
                if (mime == null || !(mime.startsWith("video/") || mime.startsWith("audio/"))) continue;
                tracks[i] = muxer.addTrack(format);
                extractor.selectTrack(i);
                selected++;
                if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    bufferSize = Math.max(bufferSize, format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
                }
                if (mime.startsWith("video/") && format.containsKey(MediaFormat.KEY_ROTATION)) {
                    rotation = format.getInteger(MediaFormat.KEY_ROTATION);
                }
            }
            if (selected == 0) throw new IOException("no video or audio track");
            if (!webm) muxer.setOrientationHint(rotation);
            muxer.start();
            started = true;

            ByteBuffer buffer = ByteBuffer.allocate(bufferSize);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean[] ended = new boolean[count];
            int open = selected;
            for (int track; open > 0 && (track = extractor.getSampleTrackIndex()) >= 0; extractor.advance()) {
                if (ended[track]) continue;
                long time = extractor.getSampleTime();
                if (time >= limitUs) {
                    ended[track] = true;
                    open--;
                    continue;
                }
                info.offset = 0;
                info.size = extractor.readSampleData(buffer, 0);
                if (info.size < 0) break;
                info.presentationTimeUs = time;
                info.flags = (extractor.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0
                    ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                muxer.writeSampleData(tracks[track], buffer, info);
            }
            return target;
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw new IOException(e);
        } finally {
            if (muxer != null) {
                try {
                    if (started) muxer.stop();
                } catch (IllegalStateException ignored) {
                    /* A muxer that wrote nothing refuses to stop; the file is deleted by the caller. */
                }
                muxer.release();
            }
            extractor.release();
        }
    }
}
