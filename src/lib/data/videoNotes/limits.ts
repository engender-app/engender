/* What a video note is allowed to be.

   Pure arithmetic, no browser: the caps videoRecording.ts holds a note to,
   and reencode.ts's target worked out here so the decision to re-encode is
   under Node-tier tests rather than only observable in a file somebody has
   to measure. PhotosPlugin.java repeats the ceiling and VideoCapture.java
   the minute for the Android cut.

   ADR-0008's photo reasoning applied to video, and harder. A photo is
   re-encoded on the way in because a few years of 4-12MB shots make the
   encrypted archive impractical to produce; a minute of video is an
   order of magnitude worse per item, and there is no original kept to go
   back to either way. So the caps are fixed with no setting: nothing the
   user can turn up, because the thing being protected is the backup, not
   the picture. */

/** Fixed caps.

    "1080p" is a claim about the short edge, not about height: a phone held upright reports
    its track as 1080x1920, which is 1080p by any ordinary reading, and capping height at
    1080 would squash it to 608x1080 - half the picture thrown away to honour a number that
    already described it. So the pair of caps is short edge 1080, long edge 1920, in
    whichever orientation the camera hands them over. */
export const VIDEO_MAX_DURATION_MS = 60_000;
/* VIDEO_MAX_SHORT_EDGE stays exported for its own test, and cross-checked in
   video-notes-probe.ts. */
export const VIDEO_MAX_SHORT_EDGE = 1080;
/* VIDEO_MAX_LONG_EDGE stays exported only for its own test. */
export const VIDEO_MAX_LONG_EDGE = 1920;

/** The size a stored video note may not exceed.

    20 MiB for a minute: the same bits per second as the 10 MiB the
    30-second cap had, roughly 40 normalized photos a note, weighed as
    ADR-0008 weighed lossiness, against archives too large to export. A
    camera app's default is often several times this rate, so this is the
    rate a clip over it is re-encoded down to (VideoTranscode.java on
    Android, reencode.ts on the web), not a refusal. */
export const VIDEO_SIZE_CEILING = 20 * 1024 * 1024;

/** The audio a re-encode keeps whatever else it gives up. Fixed rather than
    scaled with the video: a video note of a person talking is worth less
    with a soft picture than with mangled speech, so the picture is what
    absorbs the cut. */
/* REENCODE_AUDIO_BITS stays exported only for its own test. */
export const REENCODE_AUDIO_BITS = 64_000;

/** How much of the ceiling a re-encode aims at, leaving room for container
    overhead and for MediaRecorder overshooting its hint a second time. */
const REENCODE_HEADROOM = 0.85;

export interface VideoBitrates {
  videoBitsPerSecond: number;
  audioBitsPerSecond: number;
}

/** The size a stored frame is drawn at: inside both caps, in whichever
    orientation it arrived, with the aspect ratio kept and never upscaled.

    Never upscaling is normalize.ts's rule for the same reason (ADR-0008):
    there is no detail left to recover, so a bigger draw only buys a softer
    picture and a bigger file. A capture already inside the caps keeps its own
    size - re-encoding is about bitrate, not about resolution. */
export function frameSize(width: number, height: number): { width: number; height: number } {
  const shortEdge = Math.min(width, height);
  const longEdge = Math.max(width, height);
  const scale = Math.min(1, VIDEO_MAX_SHORT_EDGE / shortEdge, VIDEO_MAX_LONG_EDGE / longEdge);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** The rates to re-encode at, or null when the captured file already fits.

    One pass is enough, and the arithmetic is why. A file over the ceiling at
    duration D was necessarily written at more than CEILING*8/D bits per
    second, so a target of CEILING*8/D scaled by the headroom is always
    strictly below the rate that produced the oversized file - there is no
    input for which this asks the encoder to make the file bigger, and
    nothing to iterate on.

    `durationMs` is how long the stored note will be: the clip's own length,
    or the minute it is cut to. A caller that has none gets the full minute
    assumed, which is the lowest target and so the safest guess. */
export function reencodeTarget(byteLength: number, durationMs: number): VideoBitrates | null {
  if (byteLength <= VIDEO_SIZE_CEILING) return null;
  return reencodeRates(durationMs);
}

/** The rates that put `durationMs` of video under the ceiling, whatever it
    weighs now: also what a cut to the first minute is re-encoded at. */
export function reencodeRates(durationMs: number): VideoBitrates {
  const seconds = Math.min(durationMs > 0 ? durationMs : VIDEO_MAX_DURATION_MS, VIDEO_MAX_DURATION_MS) / 1000;
  const total = Math.floor((VIDEO_SIZE_CEILING * 8 * REENCODE_HEADROOM) / seconds);
  return {
    videoBitsPerSecond: total - REENCODE_AUDIO_BITS,
    audioBitsPerSecond: REENCODE_AUDIO_BITS
  };
}
