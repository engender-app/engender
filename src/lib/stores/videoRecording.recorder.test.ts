/* The web's in-page recorder (ADR-0033), the part of videoRecording.ts that
   records from the webcam. The Android and pick paths are videoRecording.test.ts. */
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
vi.mock('#lib/data/fileDialog.ts', () => ({ chooseFiles: vi.fn() }));
vi.mock('#lib/data/media/playable.ts', () => ({ checkPlayable: vi.fn() }));
vi.mock('#lib/paraglide/messages.js', () => ({ m: {
  video_unsupported: () => 'unsupported', video_camera_failed: () => 'camera failed',
  video_not_a_video: () => 'not a video', media_format_unsupported: () => 'format', video_too_long: () => 'too long'
} }));
vi.mock('./toasts.svelte', () => ({ toast: vi.fn() }));
vi.mock('#lib/data/videoNotes/reencode.ts', () => ({ reencodeVideo: vi.fn() }));
vi.mock('#lib/data/videoNotes/limits.ts', async () => import('../data/videoNotes/limits'));
vi.mock('#lib/platform.ts', () => ({ isNative: () => false }));
vi.mock('#lib/data/photos/native-bridge.ts', () => ({ nativePhotos: {} }));
vi.mock('#lib/data/photos/picker.ts', () => ({ androidPickedBytes: vi.fn() }));
import { startVideoRecording } from './videoRecording';
import { VIDEO_MAX_DURATION_MS } from '../data/videoNotes/limits';
import { toast } from './toasts.svelte';

let failure: 'constructor' | 'start' | 'stop' | undefined;
let recorder: FakeRecorder;
class FakeRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: { error: Error }) => void) | null = null;
  constructor() {
    if (failure === 'constructor') throw new Error('synthetic constructor failure');
    recorder = this;
  }
  start() {
    if (failure === 'start') throw new Error('synthetic start failure');
    this.state = 'recording';
  }
  stop() {
    if (failure === 'stop') throw new Error('synthetic stop failure');
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['captured']) });
    this.onstop?.();
  }
}
const tracks = [vi.fn(), vi.fn()];
const stream = { getTracks: () => tracks.map(stop => ({ stop })) } as unknown as MediaStream;
const getUserMedia = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  failure = undefined;
  getUserMedia.mockResolvedValue(stream);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const expectReleased = () => {
  for (const stop of tracks) expect(stop).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
};

test('a browser that cannot record says so, without throwing', async () => {
  const refused = vi.fn();
  vi.stubGlobal('MediaRecorder', undefined);
  expect(await startVideoRecording(undefined, refused)).toBeNull();
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('navigator', {});
  expect(await startVideoRecording(undefined, refused)).toBeNull();
  expect(refused.mock.calls).toEqual([['unsupported'], ['unsupported']]);
});

/* No camera or a refused permission is told to the editor, which says so and
   offers a file (EntryEditor offerVideoFile): never a silent failure. */
test('a refused or missing camera is told, not swallowed', async () => {
  const refused = vi.fn();
  getUserMedia.mockRejectedValue(new DOMException('no camera', 'NotFoundError'));
  expect(await startVideoRecording(undefined, refused)).toBeNull();
  expect(refused).toHaveBeenCalledWith('camera');
});

test('the recorder stops itself at a minute', async () => {
  const active = (await startVideoRecording())!;
  vi.advanceTimersByTime(59_999);
  expect(recorder.state).toBe('recording');
  vi.advanceTimersByTime(1);
  await active.capped;
  expect(recorder.state).toBe('inactive');
});

for (const phase of ['constructor', 'start', 'stop'] as const) {
  test(`a video recorder ${phase} failure releases every track and timer`, async () => {
    failure = phase;
    await expect((async () => {
      const active = await startVideoRecording();
      if (phase === 'stop') await active!.stop();
    })()).rejects.toThrow(`synthetic ${phase} failure`);
    expectReleased();
  });
}

test('a throwing duration cap releases tracks and preserves the stop error', async () => {
  failure = 'stop';
  const active = (await startVideoRecording())!;
  vi.advanceTimersByTime(VIDEO_MAX_DURATION_MS);
  await active.capped;
  expectReleased();
  await expect(active.stop()).rejects.toThrow('synthetic stop failure');
});

test('a recorder error releases tracks and preserves the error for its owner', async () => {
  const active = (await startVideoRecording())!;
  const error = new Error('synthetic recording failure');
  recorder.onerror!({ error });
  await active.capped;
  expectReleased();
  await expect(active.stop()).rejects.toBe(error);
});

test('stop returns one collection promise and retains captured bytes', async () => {
  const active = (await startVideoRecording())!;
  const first = active.stop();
  expect(active.stop()).toBe(first);
  expect(await first).toEqual(new TextEncoder().encode('captured'));
  expectReleased();
});

test('the duration cap stops tracks before its owner collects bytes', async () => {
  const active = (await startVideoRecording())!;
  vi.advanceTimersByTime(VIDEO_MAX_DURATION_MS);
  await active.capped;
  expectReleased();
  expect(await active.stop()).toEqual(new TextEncoder().encode('captured'));
});

for (const outcome of ['success', 'refusal'] as const) {
  test(`a cancelled late video ${outcome} starts no recorder or feedback`, async () => {
    let release!: (stream: MediaStream) => void;
    let refuse!: (error: Error) => void;
    getUserMedia.mockImplementation(() => new Promise((resolve, reject) => { release = resolve; refuse = reject; }));
    const controller = new AbortController();
    const active = startVideoRecording(controller.signal);
    controller.abort();
    if (outcome === 'success') release(stream);
    else refuse(new DOMException('synthetic permission refusal', 'NotAllowedError'));
    expect(await active).toBeNull();
    expect(toast).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    if (outcome === 'success') expectReleased();
  });
}

test('a cancelled request acquires no camera', async () => {
  const controller = new AbortController();
  controller.abort();
  expect(await startVideoRecording(controller.signal)).toBeNull();
  expect(getUserMedia).not.toHaveBeenCalled();
});

