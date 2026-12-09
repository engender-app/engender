/* Drive real browser APIs in Chromium with fake camera and microphone
   and pre-granted permissions. Re-encode a clip containing moving
   video and a tone and check the smaller file keeps both tracks.
   The playback video is muted for autoplay, so check the recording
   still has sound. limits.ts covers bitrate decisions in Node. */

import { reencodeVideo } from '../../src/lib/data/videoNotes/reencode.ts';
import {
  reencodeTarget,
  VIDEO_MAX_SHORT_EDGE,
  VIDEO_SIZE_CEILING
} from '../../src/lib/data/videoNotes/limits.ts';
import { videoFileName } from '../../src/lib/data/videoNotes/names.ts';
import { publish } from '../probe-handshake.mjs';

const NAME = 'video-note-probe';
const MIME = 'video/webm';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A real clip off Chromium's fake camera and microphone (run.mjs supplies
    the flags): a moving pattern plus a tone, so the bytes have both halves a
    video note is supposed to have and the re-encode has something real to
    carry over. Recorded here because the app no longer records video itself:
    notes come from the system camera. */
async function fakeCameraClip(ms: number): Promise<Uint8Array | null> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { max: 640 } }, audio: true });
  const recorder = new MediaRecorder(stream, { mimeType: MIME });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
  const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  recorder.start();
  await delay(ms);
  recorder.stop();
  await stopped;
  for (const track of stream.getTracks()) track.stop();
  return chunks.length ? new Uint8Array(await new Blob(chunks).arrayBuffer()) : null;
}

/** How long `blob` plays for, worked out the way playable.ts does for a
    MediaRecorder file with no length in its header. */
async function lengthMs(blob: Blob): Promise<number> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'metadata';
  try {
    return await new Promise<number>((resolve) => {
      const answer = () => { if (Number.isFinite(video.duration)) resolve(video.duration * 1000); };
      video.onloadedmetadata = () => {
        if (Number.isFinite(video.duration)) return answer();
        video.ondurationchange = answer;
        video.currentTime = 1e101;
      };
      video.src = url;
    });
  } finally {
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

/** The centre of the marker quadrant in the video's first presented frame.

    Played rather than seeked, for journey-probe.ts's reason: WebM out of
    MediaRecorder carries no duration, so there is no timestamp to seek to,
    and `loadeddata` is too early to draw from - requestVideoFrameCallback is
    the event that means a frame exists. */
async function firstFrame(blob: Blob): Promise<{ width: number; height: number; marker: number[] }> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('the re-encoded video did not decode'));
    });
    await video.play();
    await new Promise<void>((resolve) => {
      const withCallback = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };
      if (withCallback.requestVideoFrameCallback) withCallback.requestVideoFrameCallback(() => resolve());
      else setTimeout(resolve, 300);
    });

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(video, 0, 0);
    const at = context.getImageData(video.videoWidth / 4, video.videoHeight / 4, 1, 1).data;
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      marker: [at[0], at[1], at[2]]
    };
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

/** How many audio tracks the file actually carries, read by handing it to a
    fresh element and asking - `audioTracks` is not in Chromium, so this uses
    the mozHasAudio/webkitAudioDecodedByteCount pair the platform does expose. */
async function hasAudio(blob: Blob): Promise<boolean> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('did not decode while checking for audio'));
    });
    await video.play();
    // Decoded byte counters only move once something has actually been
    // decoded, so give playback a moment before reading them.
    await delay(400);
    const probe = video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number };
    return (probe.webkitAudioDecodedByteCount ?? 0) > 0;
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

async function run() {
  const result: Record<string, unknown> = {};
  const step = (name: string) => console.log('STEP', name);

  step('capture');
  const captured = await fakeCameraClip(2000);
  result.captured = captured !== null;
  if (!captured) {
    publish(NAME, { ...result, error: 'the fake camera gave no clip, so there is nothing to re-encode' });
    return;
  }
  const uuid = '11111111-2222-3333-4444-555555555555';
  result.fileName = videoFileName(uuid, captured);
  result.mp4FileName = videoFileName(uuid, new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]));

  const source = new Blob([captured as BlobPart], { type: MIME });
  result.sourceSize = source.size;
  step('sourceFrame');
  result.sourceFrame = await firstFrame(source);
  step('sourceAudio');
  result.sourceHasAudio = await hasAudio(source);

  /* Under the ceiling, so the store returned the capture untouched - which is
     the ordinary path and worth stating, because it is what keeps the
     real-time re-encode off the common case. */
  result.capturedIsUnderCeiling = source.size <= VIDEO_SIZE_CEILING;
  result.targetForCapture = reencodeTarget(source.size, 2000);

  /* The target the store would use for a file that had overshot, taken from
     limits.ts rather than invented here. */
  result.targetForOversized = reencodeTarget(VIDEO_SIZE_CEILING + 1, 2000);

  /* A deliberately punishing target over the real capture, to prove the
     re-encode both shrinks the file and keeps both of its tracks. */
  step('reencode');
  const reencoded = await reencodeVideo(source, { videoBitsPerSecond: 200_000, audioBitsPerSecond: 32_000 }, MIME);
  result.reencodedSize = reencoded?.size ?? null;
  result.reencodedType = reencoded?.type ?? null;
  try {
    step('reencodedFrame');
    result.reencodedFrame = reencoded ? await firstFrame(reencoded) : null;
  } catch (error) {
    result.reencodedFrame = null;
    result.reencodedFrameError = String((error as Error)?.message ?? error);
  }
  try {
    step('reencodedAudio');
    result.reencodedHasAudio = reencoded ? await hasAudio(reencoded) : null;
  } catch (error) {
    result.reencodedHasAudio = null;
    result.reencodedAudioError = String((error as Error)?.message ?? error);
  }

  result.maxShortEdge = VIDEO_MAX_SHORT_EDGE;

  /* The web's cut: what plays past the limit is not kept. The limit is a
     second here rather than the minute, which would hold every run for one. */
  step('cut');
  const cut = await reencodeVideo(source, { videoBitsPerSecond: 400_000, audioBitsPerSecond: 64_000 }, MIME, 1000);
  result.sourceMs = await lengthMs(source);
  result.cutMs = cut ? await lengthMs(cut) : null;

  // Nothing to decode: the caller keeps its capture rather than losing it.
  const rubbish = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], { type: MIME });
  step('undecodable');
  result.undecodableGivesNull =
    (await reencodeVideo(rubbish, { videoBitsPerSecond: 400_000, audioBitsPerSecond: 64_000 }, MIME)) === null;

  publish(NAME, result);
}

run().catch((err) => publish(NAME, { error: String(err?.stack ?? err) }));
