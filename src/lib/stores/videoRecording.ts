/* A video note, three ways (ADR-0033). On Android the system camera app
   records it and a pick takes one the person already has; both arrive
   through PhotosPlugin, already cut to their first minute by MediaMuxer
   without re-encoding (VideoCapture.java), behind a token like a photo. On
   the web the page records from the webcam (startVideoRecording, below),
   and a pick is a file input's file.

   A note answers to the caps in limits.ts wherever it came from, because the
   caps exist to keep the archive exportable. What still arrives longer than
   a minute (the web, or a pick in a container the Android muxer cannot
   write) keeps its first minute, re-encoded here; over the size ceiling is
   re-encoded down. Both take as long as the minute they keep, which is why
   Android does its cut natively. */

import { chooseFiles } from '#lib/data/fileDialog.ts';
import { checkPlayable } from '#lib/data/media/playable.ts';
import { m } from '#lib/paraglide/messages.js';
import { isNative } from '#lib/platform.ts';
import { nativePhotos } from '#lib/data/photos/native-bridge.ts';
import { androidPickedBytes } from '#lib/data/photos/picker.ts';
import { reencodeVideo } from '#lib/data/videoNotes/reencode.ts';
import {
  VIDEO_CAPTURE_BITS,
  VIDEO_MAX_DURATION_MS,
  VIDEO_SIZE_CEILING,
  reencodeRates,
  videoCaptureConstraints
} from '#lib/data/videoNotes/limits.ts';
import { toast } from './toasts.svelte';

/** A video note in an editor: one its entry already has, or one just made
    and not yet stored - EditorRecording's split, for the same reason. */
export type EditorVideo =
  | { kind: 'stored'; video: { id: string; fileName: string } }
  | { kind: 'recorded'; bytes: Uint8Array };

/** The system camera (Android), or the videos already on the device. */
export type VideoSource = 'camera' | 'file';

/** A clip that came back while the app was locked: only its token is kept
    (stores/pendingPick.ts), and the editor claims it after the unlock. */
export class VideoDeferredError extends Error {
  constructor(readonly token: string) {
    super('video-deferred');
  }
}

/** Containers the web re-encode can write, preferred codecs first. */
const MIME_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

const supportedMimeType = (): string | null =>
  typeof MediaRecorder === 'undefined' ? null :
    MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;

/** The note's bytes, or null when the person backed out or the clip was
    refused, which is said with a toast here. `deferIf` is asked once the
    camera or picker has answered: a lock in between defers the clip.
    `onCut` is told when the clip has to be re-encoded here, the wait the
    person sees. */
export async function takeVideo(
  source: VideoSource,
  deferIf: () => boolean = () => false,
  onCut: () => void = () => {}
): Promise<Uint8Array | null> {
  try {
    if (isNative()) {
      const { token, trimmed } = await (source === 'camera' ? nativePhotos.captureVideo() : nativePhotos.pickVideo());
      if (!token) return null;
      if (deferIf()) throw new VideoDeferredError(token);
      return told(await admit(new Blob([(await androidPickedBytes(token)) as BlobPart]), onCut), trimmed === true);
    }
    const [file] = await chooseFiles('video/*');
    return file ? told(await admit(file, onCut)) : null;
  } catch (error) {
    if (error instanceof VideoDeferredError) throw error;
    const message = error instanceof Error ? error.message : '';
    // PhotosPlugin's own wordings.
    if (message === 'camera permission denied') toast(m.photo_camera_denied());
    else if (message.includes('too-large')) toast(m.video_too_large());
    else {
      console.error('a video note could not be taken', error);
      toast(m.picker_failed());
    }
    return null;
  }
}

/** The bytes of a clip the token kept for the editor. */
export async function claimVideo(token: string): Promise<Uint8Array | null> {
  try {
    return told(await admit(new Blob([(await androidPickedBytes(token)) as BlobPart])));
  } catch (error) {
    console.error('a deferred video note could not be read', error);
    toast(m.picked_while_locked_lost());
    return null;
  }
}

/** A note's bytes, and whether they are a longer clip's first minute. */
interface Kept {
  bytes: Uint8Array;
  trimmed: boolean;
}

/** The bytes, having said so when the clip was cut to its first minute -
    here (`kept.trimmed`) or natively before it arrived (`cutNatively`). */
function told(kept: Kept | null, cutNatively = false): Uint8Array | null {
  if (kept && (kept.trimmed || cutNatively)) toast(m.video_trimmed());
  return kept?.bytes ?? null;
}

/** `file` held to the caps, or null with the refusal toasted.

    A file the browser cannot read a length from is not a video note,
    whatever its extension says. A browser that gives no answer at all lets
    it through with the length unknown. The half-second of slack is for a
    clip recorded at exactly the limit: a container that rounds up is not
    cut for it. */
async function admit(file: Blob, onCut: () => void = () => {}): Promise<Kept | null> {
  if (file.type && !file.type.startsWith('video/')) {
    toast(m.video_not_a_video());
    return null;
  }
  const playable = await checkPlayable(file, 'video');
  if (!playable.playable) {
    toast(playable.reason === 'not-media' ? m.video_not_a_video() : m.media_format_unsupported());
    return null;
  }
  const durationMs = playable.durationMs;
  const tooLong = durationMs != null && durationMs > VIDEO_MAX_DURATION_MS + 500;
  if (!tooLong && file.size <= VIDEO_SIZE_CEILING) return { bytes: new Uint8Array(await file.arrayBuffer()), trimmed: false };

  onCut();
  const mimeType = supportedMimeType();
  const smaller = mimeType ? await reencodeVideo(file, reencodeRates(durationMs ?? VIDEO_MAX_DURATION_MS), mimeType) : null;
  if (!smaller || smaller.size > VIDEO_SIZE_CEILING) {
    toast(m.video_too_large());
    return null;
  }
  return { bytes: new Uint8Array(await smaller.arrayBuffer()), trimmed: tooLong };
}

export interface ActiveVideoRecording {
  /** The live stream, for the editor's preview - recording video without
      seeing the frame is not something to ask of anyone. Muted playback
      only: routing the microphone back to the speaker would howl. */
  readonly stream: MediaStream;
  /** Resolves on its own when the minute is up, so the caller does not have
      to run a timer of its own to notice. */
  readonly capped: Promise<void>;
  /** Stops capture and returns the stored bytes - re-encoded first if the
      capture came out over the size ceiling - or null if nothing was
      captured. An empty recording is not useful content to attach. */
  stop(): Promise<Uint8Array | null>;
}

/** Why the webcam would not record, for the editor to say so and offer a
    file instead. */
export type CameraRefusal = 'unsupported' | 'camera';

/** The web's own recorder: opens the webcam and microphone and starts
    capturing. Null with `onRefused` told why when the browser refused -
    no getUserMedia or no WebM encoder, permission denied, no camera - which
    is an ordinary outcome, not an error. A cancelled owner closes a late
    stream before any recorder or feedback is created. */
export async function startVideoRecording(
  signal?: AbortSignal,
  onRefused: (why: CameraRefusal) => void = () => {}
): Promise<ActiveVideoRecording | null> {
  if (signal?.aborted) return null;
  const mimeType = supportedMimeType();
  if (typeof MediaRecorder === 'undefined' || !mimeType || !navigator.mediaDevices?.getUserMedia) {
    onRefused('unsupported');
    return null;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(videoCaptureConstraints());
  } catch (error) {
    console.error('the camera could not be opened', error);
    if (!signal?.aborted) onRefused('camera');
    return null;
  }
  const stopTracks = () => {
    for (const track of stream.getTracks()) track.stop();
  };
  if (signal?.aborted) {
    stopTracks();
    return null;
  }

  const chunks: Blob[] = [];
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: VIDEO_CAPTURE_BITS.video,
      audioBitsPerSecond: VIDEO_CAPTURE_BITS.audio
    });
  } catch (error) {
    stopTracks();
    throw error;
  }
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  let cap: ReturnType<typeof setTimeout> | undefined;
  let failure: unknown;
  let failed = false;
  let settle!: () => void;
  const stopped = new Promise<void>((resolve) => { settle = resolve; });
  const release = () => {
    clearTimeout(cap);
    stopTracks();
    settle();
  };
  recorder.onstop = release;
  recorder.onerror = (event) => {
    failed = true;
    failure = (event as Event & { error: DOMException }).error;
    release();
  };
  const stopRecorder = () => {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch (error) {
      failed = true;
      failure = error;
      release();
    } finally {
      clearTimeout(cap);
      stopTracks();
    }
  };

  const startedAt = performance.now();
  try {
    recorder.start();
  } catch (error) {
    release();
    throw error;
  }

  /* The minute, enforced here rather than trusted to the caller: the ceiling
     only holds if a minute is the most that can ever be captured. Stopping
     the recorder is enough - `stop()` below awaits the same promise whether
     the timer or the person got there first. */
  cap = setTimeout(stopRecorder, VIDEO_MAX_DURATION_MS);

  const finish = async (): Promise<Uint8Array | null> => {
    if (!failed) stopRecorder();
    await stopped;
    if (failed) throw failure;
    const durationMs = performance.now() - startedAt;
    if (chunks.length === 0) return null;

    const captured = new Blob(chunks, { type: mimeType });
    if (captured.size <= VIDEO_SIZE_CEILING) return new Uint8Array(await captured.arrayBuffer());
    /* Over the ceiling despite the bitrate hint: compressed further rather
       than accepted as-is (ADR-0008's photo rule applied to video), keeping
       whichever came out smaller. */
    const smaller = await reencodeVideo(captured, reencodeRates(durationMs), mimeType);
    const stored = smaller && smaller.size < captured.size ? smaller : captured;
    return new Uint8Array(await stored.arrayBuffer());
  };

  let result: Promise<Uint8Array | null> | undefined;
  return {
    stream,
    capped: stopped,
    stop() {
      return result ??= finish();
    }
  };
}

