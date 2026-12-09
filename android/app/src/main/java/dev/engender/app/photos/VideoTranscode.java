package dev.engender.app.photos;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.view.Surface;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;

/**
 * A cut clip made storable, on the device's own codecs and faster than the
 * clip plays.
 *
 * <p>Two things make a camera's clip unusable as it is. Its audio can be in
 * a codec the WebView cannot decode (AMR, which a camcorder profile may
 * choose), and the note then plays silent; that audio becomes AAC. And at a
 * phone camera's default rate a minute weighs several times the stored
 * ceiling; the picture is then re-encoded to H.264 at the rate that fits,
 * the same arithmetic as videoNotes/limits.ts. The picture keeps its size
 * and its orientation; only the rate changes. A track that needs neither is
 * copied as it is.
 *
 * <p>The audio is small (a minute of AAC is under half a megabyte), so it is
 * encoded whole into memory first, then written beside the picture in time
 * order: the muxer cannot start until every track's format is known, and an
 * encoder's is known only once it has produced output.
 */
final class VideoTranscode {
    /** The rate AAC audio is written at, as REENCODE_AUDIO_BITS. */
    static final int AUDIO_BITS = 64_000;
    /** A picture re-encoded below this is not worth keeping. */
    static final int MIN_VIDEO_BITS = 250_000;
    private static final double HEADROOM = 0.85;
    private static final long TIMEOUT_US = 1_000;
    /** A codec that produces nothing for this long has stalled: the clip is
        given up rather than holding the one video thread for good. */
    private static final long STALL_NS = 10_000_000_000L;

    private VideoTranscode() {}

    /** The video rate that puts {@code durationUs} under {@code ceiling} bytes
        with AAC audio beside it: limits.ts's reencodeTarget. */
    static int videoBitsFor(long ceiling, long durationUs) {
        double seconds = Math.max(1, durationUs) / 1_000_000.0;
        long total = (long) Math.floor(ceiling * 8 * HEADROOM / seconds);
        return (int) Math.max(MIN_VIDEO_BITS, Math.min(Integer.MAX_VALUE, total - AUDIO_BITS));
    }

    /** Whether the WebView plays this audio codec. */
    static boolean playableAudio(String mime) {
        return MediaFormat.MIMETYPE_AUDIO_AAC.equals(mime)
            || MediaFormat.MIMETYPE_AUDIO_OPUS.equals(mime)
            || MediaFormat.MIMETYPE_AUDIO_VORBIS.equals(mime);
    }

    /** What a cut clip needs before it is stored. */
    static final class Needs {
        /** The picture is over the ceiling and has to be re-encoded smaller. */
        final boolean picture;
        /** The audio is in a codec the WebView plays as silence. */
        final boolean audio;
        /** How long the clip is, for the rate a smaller picture is written at. */
        final long durationUs;

        Needs(boolean picture, boolean audio, long durationUs) {
            this.picture = picture;
            this.audio = audio;
            this.durationUs = durationUs;
        }

        boolean any() {
            return picture || audio;
        }
    }

    /** What {@code source} needs. A WebM pick plays as it is, and the page
        re-encodes one over the ceiling, so it needs nothing here. */
    static Needs needs(File source, long ceiling) throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(source.getPath());
            boolean audio = false;
            long duration = 0;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat format = extractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (format.containsKey(MediaFormat.KEY_DURATION)) duration = Math.max(duration, format.getLong(MediaFormat.KEY_DURATION));
                if (mime == null) continue;
                if (mime.equals(MediaFormat.MIMETYPE_VIDEO_VP8) || mime.equals(MediaFormat.MIMETYPE_VIDEO_VP9)) {
                    return new Needs(false, false, duration);
                }
                if (mime.startsWith("audio/") && !playableAudio(mime)) audio = true;
            }
            return new Needs(source.length() > ceiling, audio, duration);
        } finally {
            extractor.release();
        }
    }

    /** Writes {@code source} to {@code target} as MP4: the picture re-encoded at
        {@code videoBits} when that is above zero and copied otherwise, the
        audio as AAC when {@code reencodeAudio} and copied otherwise. */
    static File run(File source, File target, int videoBits, boolean reencodeAudio) throws IOException {
        return run(source, target, videoBits, reencodeAudio, Long.MAX_VALUE);
    }

    /** {@link #run(File, File, int, boolean)} keeping only what plays before
        {@code limitUs}: the way to a first minute for a clip VideoTrim cannot
        copy, whose tracks are then all re-encoded. */
    static File run(File source, File target, int videoBits, boolean reencodeAudio, long limitUs) throws IOException {
        MediaExtractor probe = new MediaExtractor();
        int videoTrack = -1;
        int audioTrack = -1;
        MediaFormat videoFormat = null;
        try {
            probe.setDataSource(source.getPath());
            for (int i = 0; i < probe.getTrackCount(); i++) {
                MediaFormat format = probe.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (mime == null) continue;
                if (mime.startsWith("video/") && videoTrack < 0) { videoTrack = i; videoFormat = format; }
                if (mime.startsWith("audio/") && audioTrack < 0) audioTrack = i;
            }
        } finally {
            probe.release();
        }
        if (videoFormat == null) throw new IOException("no video track");

        Audio audio = audioTrack < 0 ? null
            : reencodeAudio ? encodeAudio(source, audioTrack, limitUs) : copyAudio(source, audioTrack, limitUs);
        int rotation = videoFormat.containsKey(MediaFormat.KEY_ROTATION) ? videoFormat.getInteger(MediaFormat.KEY_ROTATION) : 0;
        MediaMuxer muxer = new MediaMuxer(target.getPath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
        muxer.setOrientationHint(rotation);
        Writer writer = new Writer(muxer, audio);
        try {
            if (videoBits > 0) encodeVideo(source, videoTrack, videoFormat, videoBits, writer, limitUs);
            else copyVideo(source, videoTrack, videoFormat, writer, limitUs);
            writer.finish();
            return target;
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw new IOException(e);
        } finally {
            writer.release();
        }
    }

    /** One encoded sample, held until the picture beside it is written. */
    private static final class Sample {
        final byte[] data;
        final long timeUs;
        final int flags;

        Sample(ByteBuffer buffer, MediaCodec.BufferInfo info) {
            data = new byte[info.size];
            buffer.position(info.offset);
            buffer.get(data, 0, info.size);
            timeUs = info.presentationTimeUs;
            flags = info.flags;
        }
    }

    private static final class Audio {
        MediaFormat format;
        final List<Sample> samples = new ArrayList<>();
    }

    /** Starts the muxer once the picture's format is known and interleaves the
        held audio with the picture by time. */
    private static final class Writer {
        private final MediaMuxer muxer;
        private final Audio audio;
        private int video = -1;
        private int sound = -1;
        private int next;
        private boolean started;
        private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();

        Writer(MediaMuxer muxer, Audio audio) {
            this.muxer = muxer;
            this.audio = audio;
        }

        void start(MediaFormat videoFormat) {
            video = muxer.addTrack(videoFormat);
            if (audio != null && audio.format != null) sound = muxer.addTrack(audio.format);
            muxer.start();
            started = true;
        }

        void writeVideo(ByteBuffer buffer, MediaCodec.BufferInfo sample) {
            writeAudioUpTo(sample.presentationTimeUs);
            muxer.writeSampleData(video, buffer, sample);
        }

        private void writeAudioUpTo(long timeUs) {
            if (sound < 0) return;
            while (next < audio.samples.size() && audio.samples.get(next).timeUs <= timeUs) {
                Sample sample = audio.samples.get(next++);
                info.set(0, sample.data.length, sample.timeUs, sample.flags);
                muxer.writeSampleData(sound, ByteBuffer.wrap(sample.data), info);
            }
        }

        void finish() {
            if (!started) throw new IllegalStateException("no picture was written");
            writeAudioUpTo(Long.MAX_VALUE);
            muxer.stop();
            started = false;
        }

        void release() {
            if (started) {
                try {
                    muxer.stop();
                } catch (IllegalStateException ignored) {
                    /* Nothing usable was written; the caller deletes the file. */
                }
            }
            muxer.release();
        }
    }

    private static MediaExtractor open(File source, int track) throws IOException {
        MediaExtractor extractor = new MediaExtractor();
        extractor.setDataSource(source.getPath());
        extractor.selectTrack(track);
        return extractor;
    }

    private static int bufferSize(MediaFormat format) {
        return format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)
            ? Math.max(1 << 16, format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE)) : 1 << 20;
    }

    private static Audio copyAudio(File source, int track, long limitUs) throws IOException {
        MediaExtractor extractor = open(source, track);
        try {
            Audio audio = new Audio();
            audio.format = extractor.getTrackFormat(track);
            ByteBuffer buffer = ByteBuffer.allocate(bufferSize(audio.format));
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            for (int size; (size = extractor.readSampleData(buffer, 0)) >= 0 && extractor.getSampleTime() < limitUs; extractor.advance()) {
                info.set(0, size, extractor.getSampleTime(), 0);
                audio.samples.add(new Sample(buffer, info));
            }
            return audio;
        } finally {
            extractor.release();
        }
    }

    private static void copyVideo(File source, int track, MediaFormat format, Writer writer, long limitUs) throws IOException {
        MediaExtractor extractor = open(source, track);
        try {
            writer.start(format);
            ByteBuffer buffer = ByteBuffer.allocate(bufferSize(format));
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            for (int size; (size = extractor.readSampleData(buffer, 0)) >= 0 && extractor.getSampleTime() < limitUs; extractor.advance()) {
                int flags = (extractor.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0 ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0;
                info.set(0, size, extractor.getSampleTime(), flags);
                writer.writeVideo(buffer, info);
            }
        } finally {
            extractor.release();
        }
    }

    /** Throws when a codec has produced nothing for {@link #STALL_NS}. */
    private static final class Progress {
        private long last = System.nanoTime();

        void moved() {
            last = System.nanoTime();
        }

        void check() throws IOException {
            if (System.nanoTime() - last > STALL_NS) throw new IOException("a codec stalled");
        }
    }

    /** The source's audio decoded to PCM and encoded as AAC, whole, in memory:
        first all of it to PCM, then the PCM in blocks as large as the encoder
        takes. Interleaving the two codecs a frame at a time spent most of its
        time waiting on one or the other. */
    private static Audio encodeAudio(File source, int track, long limitUs) throws IOException {
        ByteArrayOutputStream pcm = new ByteArrayOutputStream();
        int sampleRate;
        int channels;
        long startUs = -1;
        MediaExtractor extractor = null;
        MediaCodec decoder = null;
        try {
            extractor = open(source, track);
            MediaFormat input = extractor.getTrackFormat(track);
            sampleRate = input.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            channels = input.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            decoder = MediaCodec.createDecoderByType(input.getString(MediaFormat.KEY_MIME));
            decoder.configure(input, null, null, 0);
            decoder.start();
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            Progress progress = new Progress();
            boolean inputDone = false;
            for (boolean done = false; !done; ) {
                progress.check();
                while (!inputDone) {
                    int index = decoder.dequeueInputBuffer(0);
                    if (index < 0) break;
                    int size = extractor.readSampleData(decoder.getInputBuffer(index), 0);
                    if (size < 0 || extractor.getSampleTime() >= limitUs) {
                        decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                        inputDone = true;
                    } else {
                        decoder.queueInputBuffer(index, 0, size, extractor.getSampleTime(), 0);
                        extractor.advance();
                    }
                }
                int index = decoder.dequeueOutputBuffer(info, TIMEOUT_US);
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat format = decoder.getOutputFormat();
                    sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                } else if (index >= 0) {
                    progress.moved();
                    if (info.size > 0) {
                        if (startUs < 0) startUs = info.presentationTimeUs;
                        ByteBuffer out = decoder.getOutputBuffer(index);
                        byte[] bytes = new byte[info.size];
                        out.position(info.offset);
                        out.get(bytes);
                        pcm.write(bytes, 0, bytes.length);
                    }
                    done = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    decoder.releaseOutputBuffer(index, false);
                }
            }
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw new IOException(e);
        } finally {
            if (decoder != null) decoder.release();
            if (extractor != null) extractor.release();
        }
        byte[] all = pcm.toByteArray();
        if (all.length == 0) throw new IOException("the audio decoded to nothing");

        Audio audio = new Audio();
        MediaCodec encoder = null;
        try {
            encoder = startAacEncoder(sampleRate, channels);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            Progress progress = new Progress();
            int bytesPerSecond = 2 * channels * sampleRate;
            int at = 0;
            boolean inputDone = false;
            for (boolean done = false; !done; ) {
                progress.check();
                while (!inputDone) {
                    int index = encoder.dequeueInputBuffer(0);
                    if (index < 0) break;
                    ByteBuffer buffer = encoder.getInputBuffer(index);
                    int size = Math.min(buffer.remaining(), all.length - at);
                    buffer.put(all, at, size);
                    long timeUs = Math.max(0, startUs) + at * 1_000_000L / bytesPerSecond;
                    at += size;
                    inputDone = at >= all.length;
                    encoder.queueInputBuffer(index, 0, size, timeUs, inputDone ? MediaCodec.BUFFER_FLAG_END_OF_STREAM : 0);
                }
                int index = encoder.dequeueOutputBuffer(info, TIMEOUT_US);
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    audio.format = encoder.getOutputFormat();
                } else if (index >= 0) {
                    progress.moved();
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && info.size > 0) {
                        audio.samples.add(new Sample(encoder.getOutputBuffer(index), info));
                    }
                    done = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    encoder.releaseOutputBuffer(index, false);
                }
            }
            // An encoder that never named its format would leave the note silent without a word.
            if (audio.format == null || audio.samples.isEmpty()) throw new IOException("the audio could not be encoded");
            return audio;
        } catch (IllegalArgumentException | IllegalStateException e) {
            throw new IOException(e);
        } finally {
            if (encoder != null) encoder.release();
        }
    }

    private static MediaCodec startAacEncoder(int sampleRate, int channels) throws IOException {
        MediaFormat format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, channels);
        format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        format.setInteger(MediaFormat.KEY_BIT_RATE, AUDIO_BITS);
        MediaCodec encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC);
        encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
        encoder.start();
        return encoder;
    }

    /** The picture decoded straight onto the encoder's input surface, so no
        frame passes through this process's memory. */
    private static void encodeVideo(File source, int track, MediaFormat input, int videoBits, Writer writer, long limitUs) throws IOException {
        MediaExtractor extractor = null;
        MediaCodec encoder = null;
        MediaCodec decoder = null;
        Surface surface = null;
        try {
            extractor = open(source, track);
            int width = input.getInteger(MediaFormat.KEY_WIDTH);
            int height = input.getInteger(MediaFormat.KEY_HEIGHT);
            MediaFormat output = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
            output.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface);
            output.setInteger(MediaFormat.KEY_BIT_RATE, videoBits);
            output.setInteger(MediaFormat.KEY_FRAME_RATE, input.containsKey(MediaFormat.KEY_FRAME_RATE)
                ? input.getInteger(MediaFormat.KEY_FRAME_RATE) : 30);
            output.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2);
            encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
            encoder.configure(output, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE);
            surface = encoder.createInputSurface();
            encoder.start();
            decoder = MediaCodec.createDecoderByType(input.getString(MediaFormat.KEY_MIME));
            /* Unrotated frames: the orientation travels as the muxer's hint. */
            input.setInteger(MediaFormat.KEY_ROTATION, 0);
            decoder.configure(input, surface, null, 0);
            decoder.start();
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            Progress progress = new Progress();
            boolean inputDone = false;
            boolean decoderDone = false;
            boolean encoderDone = false;
            while (!encoderDone) {
                progress.check();
                if (!inputDone) {
                    int index = decoder.dequeueInputBuffer(TIMEOUT_US);
                    if (index >= 0) {
                        int size = extractor.readSampleData(decoder.getInputBuffer(index), 0);
                        if (size < 0 || extractor.getSampleTime() >= limitUs) {
                            decoder.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            decoder.queueInputBuffer(index, 0, size, extractor.getSampleTime(), 0);
                            extractor.advance();
                        }
                    }
                }
                if (!decoderDone) {
                    int index = decoder.dequeueOutputBuffer(info, TIMEOUT_US);
                    if (index >= 0) {
                        progress.moved();
                        boolean end = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                        decoder.releaseOutputBuffer(index, info.size > 0);
                        if (end) {
                            encoder.signalEndOfInputStream();
                            decoderDone = true;
                        }
                    }
                }
                int index = encoder.dequeueOutputBuffer(info, TIMEOUT_US);
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    writer.start(encoder.getOutputFormat());
                } else if (index >= 0) {
                    progress.moved();
                    if ((info.flags & MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && info.size > 0) {
                        writer.writeVideo(encoder.getOutputBuffer(index), info);
                    }
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) encoderDone = true;
                    encoder.releaseOutputBuffer(index, false);
                }
            }
        } finally {
            if (decoder != null) decoder.release();
            if (encoder != null) encoder.release();
            if (surface != null) surface.release();
            if (extractor != null) extractor.release();
        }
    }
}
