/* A video note from the system camera app or from the videos the person
   already has, the way photos come in (ADR-0033). On Android both arrive
   through PhotosPlugin, already cut to their first minute by MediaMuxer
   without re-encoding (VideoCapture.java), behind a token like a photo. On
   the web they are a file input's file, `capture` for the camera.

   A note answers to the caps in limits.ts wherever it came from, because the
   caps exist to keep the archive exportable. What still arrives longer than
   a minute (the web, or a pick in a container the Android muxer cannot
   write) keeps its first minute, re-encoded here; over the size ceiling is
   re-encoded down. Both take as long as the minute they keep, which is why
   Android does its cut natively. */

import { chooseFiles } from '$lib/data/fileDialog';
import { checkPlayable } from '$lib/data/media/playable';
import { m } from '$lib/paraglide/messages';
import { isNative } from '$lib/platform';
import { nativePhotos } from '$lib/data/photos/native-bridge';
import { androidPickedBytes } from '$lib/data/photos/picker';
import { reencodeVideo } from '$lib/data/videoNotes/reencode';
import { VIDEO_MAX_DURATION_MS, VIDEO_SIZE_CEILING, reencodeRates } from '$lib/data/videoNotes/limits';
import { toast } from './toasts.svelte';

/** A video note in an editor: one its entry already has, or one just made
    and not yet stored - EditorRecording's split, for the same reason. */
export type EditorVideo =
  | { kind: 'stored'; video: { id: string; fileName: string } }
  | { kind: 'recorded'; bytes: Uint8Array };

/** The system camera, or the videos already on the device. */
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
      const { token } = await (source === 'camera' ? nativePhotos.captureVideo() : nativePhotos.pickVideo());
      if (!token) return null;
      if (deferIf()) throw new VideoDeferredError(token);
      return await admit(new Blob([(await androidPickedBytes(token)) as BlobPart]), onCut);
    }
    const [file] = await chooseFiles('video/*', source === 'camera' ? { capture: 'environment' } : {});
    return file ? await admit(file, onCut) : null;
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
    return await admit(new Blob([(await androidPickedBytes(token)) as BlobPart]));
  } catch (error) {
    console.error('a deferred video note could not be read', error);
    toast(m.picked_while_locked_lost());
    return null;
  }
}

/** `file` held to the caps, or null with the refusal toasted.

    A file the browser cannot read a length from is not a video note,
    whatever its extension says. A browser that gives no answer at all lets
    it through with the length unknown. The half-second of slack is for a
    clip recorded at exactly the limit: a container that rounds up is not
    cut for it. */
async function admit(file: Blob, onCut: () => void = () => {}): Promise<Uint8Array | null> {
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
  if (!tooLong && file.size <= VIDEO_SIZE_CEILING) return new Uint8Array(await file.arrayBuffer());

  onCut();
  const mimeType = supportedMimeType();
  const smaller = mimeType ? await reencodeVideo(file, reencodeRates(durationMs ?? VIDEO_MAX_DURATION_MS), mimeType) : null;
  if (!smaller || smaller.size > VIDEO_SIZE_CEILING) {
    toast(m.video_too_large());
    return null;
  }
  return new Uint8Array(await smaller.arrayBuffer());
}
