/* Choosing a photo to add.

   One seam, two platforms. On the web this is a file input; on Android it
   is Capacitor's photo picker, which hands back the one photo the user
   chose without ever asking for the read-the-whole-gallery permission.
   The Android half lands with the shell - what matters now is
   that the call sites above never learn which one they got.

   Bytes, not File objects or URIs: a File is a web type and a content://
   URI is an Android one, and normalize() takes neither. On Android the
   bytes arrive in two steps - the pick answers with a token and the bytes
   follow over the pick channel - and that is internal to this module too:
   a token is an Android type as much as a content:// URI is. */

import { chooseFiles } from '../fileDialog';
import { takeWebcamPhoto } from '../../stores/webcamPhoto.svelte';
import { isNative } from '../../platform';
import { nativePhotos } from './native-bridge';
import { PhotoChannelTimeoutError } from './channel-timeout';
import { readPickedOverChannel } from './android-pick-channel';
import { refuseLargePhoto, PhotoTooLargeError } from './limits';
import { refuseAboveCeiling, refuseTooLarge } from '../documents/accept';
import { MAX_PICK_COUNT, MediaBudgetError, refuseSelectionOverBudget } from '../media/budget';

interface PhotoPicker {
  /** The bytes of everything the user chose, or an empty array if they
      backed out. Cancelling is an ordinary outcome, not an error. */
  pick(): Promise<Uint8Array[]>;
  /** Asked by the caller once it has finished with the bytes (normalizing)
      and is about to hand the result to its screen. Rejects with
      PickDeferredError when the app locked meanwhile, after giving the last
      pick's files back to native under their tokens. Absent on the web. */
  recheck?(): Promise<void>;
}

/** One chosen file's bytes, read when this is called and not before. */
export type PickedBytes = () => Promise<Uint8Array>;

interface PhotoSelectionPicker {
  /** What the user chose, as one reader per file, or an empty array if they backed out.
      Nothing is read until a reader is called, so a caller that normalizes each photo
      before asking for the next holds one file's raw bytes at a time, however many were
      picked. `multiple: false` asks the picker itself for one photo. */
  pick(options?: { multiple?: boolean }): Promise<PickedBytes[]>;
  /** As PhotoPicker.recheck, for the files read so far. */
  recheck?(): Promise<void>;
}

// The fallback transport's own decode: a bridge response crosses as JSON,
// so on a WebView too old for the pick channel a picked file is still a
// base64 string and this is still what it costs.
function base64ToBytes(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

/**
  * On the fallback plugin path, native reads a chunk at a time
  * and signals done on the last one. A single 25 MB scan would
  * require a 34 MB base64 string that the native heap can refuse.
  * Decode each chunk separately to avoid rebuilding that string.
  * Join only the byte arrays at the end, when both chunks and
  * the assembled buffer are live.
  */
async function pickedBytesInChunks(token: string): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;

  for (;;) {
    const { base64, done } = await nativePhotos.readPickedChunk({ token });
    const chunk = base64ToBytes(base64);
    chunks.push(chunk);
    length += chunk.length;
    refuseLargePhoto(length);
    if (done) break;
  }

  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/** The bytes of one file an Android pick handed back a token for.

    Two transports, chosen the same way native-file-store.ts chooses one
    for a write: the message channel when the WebView can carry a
    structured clone, the chunked base64 bridge call when it cannot
    (android-pick-channel.ts returns null to say so). The fast path is the
    default and the slow one is the floor's - a 25 MB scan measured 1054ms
    of blocked main thread through base64 against 4ms through a typed
    decode, and held three copies of itself live while it did it.

    Exported because the OCR lab picks an image through the same bridge
    without going through the pickers below (labs/ocr-adapters.ts), and
    one place deciding which transport a token is read over is the point. */
export async function androidPickedBytes(token: string): Promise<Uint8Array> {
  const viaChannel = readPickedOverChannel(token);
  if (viaChannel) {
    try {
      return await viaChannel;
    } catch (error) {
      if (!(error instanceof PhotoChannelTimeoutError)) throw error;
    }
  }
  return pickedBytesInChunks(token);
}

/** Runs an Android bridge pick, turning the native side's own too-large
    refusal into the same DocumentRefusedError the web ceiling check throws
    - PhotosPlugin.java queries the content provider's declared size and
    rejects before it ever opens the file, the same "before it is read" this
    ceiling means on the web. Anything else the bridge rejects with is
    rethrown unchanged. */
async function pickOnAndroid<T>(call: () => Promise<T>, photo = false): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof Error && error.message.includes('selection-too-large')) {
      throw new MediaBudgetError('pick-selection', error.message);
    }
    if (error instanceof Error && error.message.includes('too-large')) {
      if (photo) throw new PhotoTooLargeError();
      refuseTooLarge();
    }
    throw error;
  }
}

/** The single-file half of documentPicker() and cameraPhotoPicker() on the
    web: open the same file input, refuse by size before reading, read if
    not. `chooseFiles`'s own arguments are the only difference between the
    two callers. */
async function pickOneFile(...args: Parameters<typeof chooseFiles>): Promise<Uint8Array[]> {
  const [file] = await chooseFiles(...args);
  if (!file) return [];
  if (args[0] === 'image/*') refuseLargePhoto(file.size);
  else refuseAboveCeiling(file.size);
  return [new Uint8Array(await file.arrayBuffer())];
}

/** The camera permission was refused, at the system's prompt or before it,
    so the camera never opened. Its own error because the reader is told to
    check the permission rather than that the picker failed. */
export class CameraDeniedError extends Error {}

/** A pick that came back while the app was locked: the page holds only the
    tokens, never the bytes (stores/pendingPick.ts). */
export class PickDeferredError extends Error {
  constructor(readonly tokens: string[]) {
    super('pick-deferred');
  }
}

export type PickerOptions = {
  /** True while the app is locked; asked once the native pick has answered. */
  deferIf?: () => boolean;
};

/** The bytes of a pick's tokens, one at a time. The app can lock while they
    are read (the grace ran out and the page locks as the person returns), and
    the screen that asked is then about to unmount: native gives each file
    back under its token and the pick is deferred, so nothing goes to it. */
async function readTokens(options: PickerOptions | undefined, tokens: string[], last: { tokens: string[]; read?: number }): Promise<Uint8Array[]> {
  const bytes: Uint8Array[] = [];
  last.tokens = tokens;
  for (const [index, token] of tokens.entries()) {
    bytes.push(await androidPickedBytes(token));
    // After every file, not once at the end: a lock that lands early stops the
    // reading, and the files not read yet are still held under their tokens.
    if (options?.deferIf?.()) {
      last.tokens = [];
      await deferTokens(tokens, index + 1);
    }
  }
  return bytes;
}

/** Gives the first `read` files back to native and defers the whole pick. */
async function deferTokens(tokens: string[], read: number): Promise<never> {
  const back = await Promise.all(tokens.slice(0, read).map((token) => nativePhotos.reopenPicked({ token })));
  // A newer pick can have replaced what native retained; a token that cannot be redeemed is lost.
  if (back.some((answer) => !answer.reopened)) throw new Error('picked-file-lost');
  throw new PickDeferredError(tokens);
}

/** The picker's `recheck`: the files of the pick just read, if the app has
    locked since. */
function recheckFor(options: PickerOptions | undefined, last: { tokens: string[]; read?: number }): () => Promise<void> {
  return async () => {
    const tokens = last.tokens;
    // A lazy pick reads only the files its caller asked for; those are the ones native gives back.
    const read = last.read ?? tokens.length;
    last.tokens = [];
    if (tokens.length && options?.deferIf?.()) await deferTokens(tokens, read);
  };
}

function deferWhileLocked(options: PickerOptions | undefined, tokens: string[]): void {
  if (tokens.length && options?.deferIf?.()) throw new PickDeferredError(tokens);
}

/** The tokens native holds for photos another app shared (PhotosPlugin
    takeShared), each checked by declared size and the selection by count and
    total, as a gallery pick is. Empty when nothing was shared. */
export async function sharedPhotoTokens(): Promise<string[]> {
  return pickOnAndroid(async () => {
    const { tokens } = await nativePhotos.takeShared();
    if (tokens.length > MAX_PICK_COUNT) {
      throw new MediaBudgetError('pick-selection', `Shared ${tokens.length} files; the limit is ${MAX_PICK_COUNT}`);
    }
    return tokens;
  }, true);
}

export function filePhotoPicker(options?: PickerOptions): PhotoSelectionPicker {
  const last = { tokens: [] as string[], read: 0 };
  return {
    recheck: recheckFor(options, last),
    async pick({ multiple = true } = {}) {
      if (isNative()) {
        return pickOnAndroid(async () => {
          const { tokens } = await nativePhotos.pickImages({ multiple });
          // The native side refuses an oversized selection too (PhotosPlugin
          // pickedImages); this is the same count held on this side of the
          // bridge, so an older shell cannot hand over more.
          if (tokens.length > MAX_PICK_COUNT) {
            throw new MediaBudgetError('pick-selection', `Selected ${tokens.length} files; the limit is ${MAX_PICK_COUNT}`);
          }
          deferWhileLocked(options, tokens);
          last.tokens = tokens;
          last.read = 0;
          // One reader per token, called one after another by the caller:
          // a multi-pick can be several files at the ceiling, and fetching
          // them concurrently would hold every one of them in the heap
          // together. The fallback transport needs the same discipline -
          // PickedFiles keeps one chunked read open at a time, so a second
          // token's first chunk ends the first file's read wherever it had
          // got to.
          // A read that hits the native stream limit still says too-large.
          // After every file the lock is asked again, as readTokens does: a
          // lock that lands stops the reading, the files read so far go back
          // to native and the whole pick is deferred.
          return tokens.map(
            (token, index): PickedBytes =>
              async () => {
                const bytes = await pickOnAndroid(() => androidPickedBytes(token), true);
                last.read = index + 1;
                if (options?.deferIf?.()) {
                  last.tokens = [];
                  await deferTokens(tokens, index + 1);
                }
                return bytes;
              }
          );
        }, true);
      }

      // Whatever the OS decides matches "image/*", HEIC included: the bytes
      // still go through normalize(). An entry holds several photos, so one
      // trip through the dialog can bring back several.
      const files = await chooseFiles('image/*', { multiple });
      // Every file's size is checked before any of them is read, so one
      // oversized photo in a multi-pick refuses the batch before the others
      // are read too - not partway through it. The count and the total are
      // the same kind of check (media/budget.ts).
      refuseSelectionOverBudget(files.map((file) => file.size));
      for (const file of files) refuseLargePhoto(file.size);
      return files.map((file): PickedBytes => async () => new Uint8Array(await file.arrayBuffer()));
    }
  };
}

/** A document to file, one at a time - PDF or image. Same split
    as filePhotoPicker(): Capacitor's native `ACTION_OPEN_DOCUMENT` pick on
    Android, so a document never takes the WebView file input's crash path;
    the same web file input elsewhere. Bytes only, same as
    every other picker here - accept.ts is what tells a PDF from an image. */
export function documentPicker(options?: PickerOptions): PhotoPicker {
  const last = { tokens: [] as string[] };
  return {
    recheck: recheckFor(options, last),
    async pick() {
      if (isNative()) {
        return pickOnAndroid(async () => {
          const { token } = await nativePhotos.pickDocument();
          deferWhileLocked(options, token ? [token] : []);
          return readTokens(options, token ? [token] : [], last);
        });
      }

      return pickOneFile('application/pdf,image/*');
    }
  };
}

/** Bytes straight from the device camera rather than the gallery, one shot
    at a time. Same PhotoPicker shape as above, so photoPicking.ts's
    normalize step doesn't need to know which one supplied the bytes.

    On Android this is android-bridge.ts's captureImage(), which opens the
    camera app with an app-private output URI. The app reads the full photo
    and deletes that cache file; it never writes to MediaStore. A camera app
    may keep its own copy, so gallery behaviour depends on that camera. On
    the web, the file input's `capture` hint opens the device camera instead of
    the usual chooser. */
export function cameraPhotoPicker(options?: PickerOptions): PhotoPicker {
  const last = { tokens: [] as string[] };
  return {
    recheck: recheckFor(options, last),
    async pick() {
      if (isNative()) {
        return pickOnAndroid(async () => {
          // PhotosPlugin.cameraPermissionResult's wording.
          const { token } = await nativePhotos.captureImage().catch((error: unknown) => {
            if (error instanceof Error && error.message === 'camera permission denied') throw new CameraDeniedError(error.message);
            throw error;
          });
          deferWhileLocked(options, token ? [token] : []);
          return readTokens(options, token ? [token] : [], last);
        }, true);
      }

      /* The web takes the shot with the webcam in the page (ADR-0033); a file
         input's `capture` hint opened a file dialog on a desktop. */
      const shot = await takeWebcamPhoto();
      if (shot === 'file') return pickOneFile('image/*');
      return shot ? [shot] : [];
    }
  };
}
