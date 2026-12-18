import { beforeEach, expect, test, vi } from 'vitest';
vi.mock('#lib/data/fileDialog.ts', () => ({ chooseFiles: vi.fn() }));
vi.mock('#lib/data/media/playable.ts', () => ({ checkPlayable: vi.fn() }));
vi.mock('#lib/platform.ts', () => ({ isNative: vi.fn() }));
vi.mock('#lib/data/photos/native-bridge.ts', () => ({ nativePhotos: { captureVideo: vi.fn(), pickVideo: vi.fn() } }));
vi.mock('#lib/data/photos/picker.ts', () => ({ androidPickedBytes: vi.fn() }));
vi.mock('#lib/paraglide/messages.js', () => ({ m: {
  video_not_a_video: () => 'not a video', media_format_unsupported: () => 'format', video_too_large: () => 'too large',
  photo_camera_denied: () => 'camera denied', picker_failed: () => 'picker failed', picked_while_locked_lost: () => 'lost',
  video_trimmed: () => 'shortened'
} }));
vi.mock('./toasts.svelte', () => ({ toast: vi.fn() }));
vi.mock('#lib/data/videoNotes/reencode.ts', () => ({ reencodeVideo: vi.fn() }));
vi.mock('#lib/data/videoNotes/limits.ts', async () => import('../data/videoNotes/limits'));
import { takeVideo, VideoDeferredError } from './videoRecording';
import { chooseFiles } from '#lib/data/fileDialog.ts';
import { checkPlayable } from '#lib/data/media/playable.ts';
import { isNative } from '#lib/platform.ts';
import { nativePhotos } from '#lib/data/photos/native-bridge.ts';
import { androidPickedBytes } from '#lib/data/photos/picker.ts';
import { reencodeVideo } from '#lib/data/videoNotes/reencode.ts';
import { VIDEO_SIZE_CEILING, reencodeRates } from '../data/videoNotes/limits';
import { toast } from './toasts.svelte';

class Recorder {
  static isTypeSupported() { return true; }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('MediaRecorder', Recorder);
  vi.mocked(isNative).mockReturnValue(false);
});

const file = (size = 10, type = 'video/mp4') =>
  ({ type, size, arrayBuffer: async () => new ArrayBuffer(size) }) as unknown as File;
const lasting = (durationMs: number | null) =>
  vi.mocked(checkPlayable).mockResolvedValue({ playable: true, durationMs });

// The web records in the page (startVideoRecording); its pick is a plain file input.
test('a pick on the web is a plain file input, with no capture hint', async () => {
  vi.mocked(chooseFiles).mockResolvedValue([]);
  expect(await takeVideo('file')).toBeNull();
  expect(chooseFiles).toHaveBeenCalledWith('video/*');
});

test('a clip inside both caps is kept as it is', async () => {
  vi.mocked(chooseFiles).mockResolvedValue([file(10)]);
  lasting(45_000);
  expect(await takeVideo('file')).toEqual(new Uint8Array(10));
  expect(reencodeVideo).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

test('a 90-second clip is kept as its first minute, not refused, and says so', async () => {
  const onCut = vi.fn();
  vi.mocked(chooseFiles).mockResolvedValue([file(10)]);
  lasting(90_000);
  vi.mocked(reencodeVideo).mockResolvedValue(new Blob([new Uint8Array(7)]));
  expect(await takeVideo('camera', () => false, onCut)).toEqual(new Uint8Array(7));
  expect(reencodeVideo).toHaveBeenCalledWith(expect.anything(), reencodeRates(60_000), expect.any(String));
  expect(onCut).toHaveBeenCalledOnce();
  expect(vi.mocked(toast).mock.calls).toEqual([['shortened']]);
});

test('the half-second of slack keeps a clip recorded at exactly the minute whole', async () => {
  vi.mocked(chooseFiles).mockResolvedValue([file(10)]);
  lasting(60_400);
  expect(await takeVideo('file')).toEqual(new Uint8Array(10));
  expect(reencodeVideo).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

test('over the size ceiling is re-encoded down, and refused when that cannot be done', async () => {
  vi.mocked(chooseFiles).mockResolvedValue([file(VIDEO_SIZE_CEILING + 1)]);
  lasting(20_000);
  vi.mocked(reencodeVideo).mockResolvedValueOnce(new Blob([new Uint8Array(5)]));
  expect(await takeVideo('file')).toEqual(new Uint8Array(5));
  vi.mocked(reencodeVideo).mockResolvedValueOnce(null);
  expect(await takeVideo('file')).toBeNull();
  expect(toast).toHaveBeenCalledWith('too large');
});

test('a file that is not a video is refused by what it is', async () => {
  vi.mocked(chooseFiles).mockResolvedValue([file(10, 'text/plain')]);
  expect(await takeVideo('file')).toBeNull();
  vi.mocked(chooseFiles).mockResolvedValue([file(10)]);
  vi.mocked(checkPlayable).mockResolvedValue({ playable: false, reason: 'unsupported-format' });
  expect(await takeVideo('file')).toBeNull();
  expect(vi.mocked(toast).mock.calls).toEqual([['not a video'], ['format']]);
});

test('on Android the camera hands back a token, already cut, read like a photo', async () => {
  vi.mocked(isNative).mockReturnValue(true);
  vi.mocked(nativePhotos.captureVideo).mockResolvedValue({ token: 'clip' });
  vi.mocked(androidPickedBytes).mockResolvedValue(new Uint8Array(12));
  lasting(59_990);
  expect(await takeVideo('camera')).toEqual(new Uint8Array(12));
  expect(androidPickedBytes).toHaveBeenCalledWith('clip');
  expect(reencodeVideo).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

/* VideoCapture.java cuts a long camera clip or pick before the page sees it,
   and says so in `trimmed`: the person is told, the same as for a cut here. */
test('a clip Android cut to its first minute says so; one under a minute does not', async () => {
  vi.mocked(isNative).mockReturnValue(true);
  vi.mocked(androidPickedBytes).mockResolvedValue(new Uint8Array(12));
  lasting(60_000);
  vi.mocked(nativePhotos.captureVideo).mockResolvedValueOnce({ token: 'long', trimmed: true });
  expect(await takeVideo('camera')).toEqual(new Uint8Array(12));
  vi.mocked(nativePhotos.pickVideo).mockResolvedValueOnce({ token: 'short', trimmed: false });
  expect(await takeVideo('file')).toEqual(new Uint8Array(12));
  expect(vi.mocked(toast).mock.calls).toEqual([['shortened']]);
});

test('a camera closed without a clip adds nothing and says nothing', async () => {
  vi.mocked(isNative).mockReturnValue(true);
  vi.mocked(nativePhotos.captureVideo).mockResolvedValue({ token: null });
  expect(await takeVideo('camera')).toBeNull();
  expect(toast).not.toHaveBeenCalled();
});

test("the native refusals are told apart: the camera permission, and a cut clip over the ceiling", async () => {
  vi.mocked(isNative).mockReturnValue(true);
  vi.mocked(nativePhotos.captureVideo).mockRejectedValueOnce(new Error('camera permission denied'));
  expect(await takeVideo('camera')).toBeNull();
  vi.mocked(nativePhotos.pickVideo).mockRejectedValueOnce(new Error('too-large'));
  expect(await takeVideo('file')).toBeNull();
  expect(vi.mocked(toast).mock.calls).toEqual([['camera denied'], ['too large']]);
});

test('a clip that comes back while the app is locked is deferred unread', async () => {
  vi.mocked(isNative).mockReturnValue(true);
  vi.mocked(nativePhotos.captureVideo).mockResolvedValue({ token: 'clip' });
  await expect(takeVideo('camera', () => true)).rejects.toEqual(new VideoDeferredError('clip'));
  expect(androidPickedBytes).not.toHaveBeenCalled();
});
