/* limits.ts decides the bitrate. Here, play the video into a canvas
   and record it with MediaRecorder at that bitrate, carrying the
   audio track through, and stop at the note's minute. Re-encoding takes
   as long as what it keeps.
   If the browser cannot decode it, return null so the caller keeps
   the original capture. */

import { VIDEO_MAX_DURATION_MS, frameSize, type VideoBitrates } from './limits';

/** A `<video>` wound up to the point where its dimensions are known and it is
    ready to play. Detached from the document: nothing should see it. */
async function loadSource(blob: Blob): Promise<{ video: HTMLVideoElement; url: string } | null> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  const ready = new Promise<boolean>((resolve) => {
    const done = (loaded: boolean) => {
      clearTimeout(timer);
      video.onloadeddata = null;
      video.onerror = null;
      resolve(loaded);
    };
    const timer = setTimeout(() => done(false), 30_000);
    video.onloadeddata = () => done(true);
    video.onerror = () => done(false);
  });
  if (!(await ready) || !video.videoWidth || !video.videoHeight) {
    video.src = '';
    URL.revokeObjectURL(url);
    return null;
  }
  return { video, url };
}

/** The captured file re-encoded at `target`, or null when this browser could
    not decode or re-record it - in which case the caller keeps what it had.

    `mimeType` is the one the capture already used, so the re-encode lands in
    the same container and the stored `.webm` means what its name says. */
export async function reencodeVideo(
  captured: Blob,
  target: VideoBitrates,
  mimeType: string,
  limitMs: number = VIDEO_MAX_DURATION_MS
): Promise<Blob | null> {
  const loaded = await loadSource(captured);
  if (!loaded) return null;
  const { video, url } = loaded;

  const size = frameSize(video.videoWidth, video.videoHeight);
  // A detached element rather than an OffscreenCanvas, because captureStream()
  // is only on the DOM one (journey-render.ts's header says the same).
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) {
    URL.revokeObjectURL(url);
    return null;
  }

  const stream = canvas.captureStream();
  /* The audio comes off the source's own stream rather than being drawn and
     re-encoded: it is already at the rate limits.ts budgeted for, and there
     is nothing a canvas can do to a sound. captureStream on a media element
     is Chromium-only, which is the same floor the rest of this file assumes;
     a build without it re-encodes the picture and drops the sound rather
     than failing, because a silent video note still shows what happened. */
  const sourceStream = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
  for (const track of sourceStream?.getAudioTracks() ?? []) stream.addTrack(track);

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: target.videoBitsPerSecond,
    audioBitsPerSecond: target.audioBitsPerSecond
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const finished = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  let timedOut = false;
  let frame: { id: number; video: boolean } | undefined;
  const durationMs = Math.min(Number.isFinite(video.duration) && video.duration > 0
    ? video.duration * 1000 : limitMs, limitMs);
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => { timedOut = true; resolve(null); }, durationMs * 2 + 5000);
  });
  try {
    /* Draw on every frame the decoder produces rather than on a timer:
       requestVideoFrameCallback fires once per decoded frame, so the canvas
       never shows a frame twice and never misses one. Playback is the clock,
       the way it is in recordTimelapse. */
    let end!: () => void;
    const ended = new Promise<void>((resolve) => {
      end = resolve;
      video.onended = () => resolve();
    });
    recorder.start();
    if (await Promise.race([video.play().then(() => true), deadline]) === null) return null;

    const draw = () => {
      context.drawImage(video, 0, 0, size.width, size.height);
      // A clip longer than the limit is cut here: its first minute is the note.
      if (video.currentTime * 1000 >= limitMs) {
        video.pause();
        end();
      } else if (!video.ended && !timedOut) frame = requestFrame(video, draw);
    };
    frame = requestFrame(video, draw);
    if (await Promise.race([ended.then(() => true), deadline]) === null) return null;

    if (recorder.state !== 'inactive') recorder.stop();
    if (await Promise.race([finished.then(() => true), deadline]) === null) return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer!);
    if (frame) {
      if (frame.video) video.cancelVideoFrameCallback(frame.id);
      else cancelAnimationFrame(frame.id);
    }
    if (recorder.state !== 'inactive') recorder.stop();
    for (const track of stream.getTracks()) track.stop();
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }

  return chunks.length > 0 ? new Blob(chunks, { type: mimeType }) : null;
}

/** requestVideoFrameCallback where it exists, a repaint otherwise. The
    fallback can duplicate or drop a frame; it cannot fail, which is what
    matters when the alternative is no re-encode at all. */
function requestFrame(video: HTMLVideoElement, draw: () => void): { id: number; video: boolean } {
  const withCallback = video as HTMLVideoElement & {
    requestVideoFrameCallback?: (callback: () => void) => number;
  };
  if (withCallback.requestVideoFrameCallback) return { id: withCallback.requestVideoFrameCallback(draw), video: true };
  return { id: requestAnimationFrame(draw), video: false };
}
