import { afterEach, beforeEach, expect, test, vi } from 'vitest';
vi.mock('$lib/data/fileDialog', () => ({ chooseFiles: vi.fn() }));
vi.mock('$lib/data/media/playable', () => ({ checkPlayable: vi.fn() }));
vi.mock('$lib/paraglide/messages', () => ({ m: {
  video_unsupported: () => 'unsupported', video_camera_failed: () => 'camera failed',
  video_not_a_video: () => 'not a video', media_format_unsupported: () => 'format', video_too_long: () => 'too long'
} }));
vi.mock('./toasts.svelte', () => ({ toast: vi.fn() }));
vi.mock('$lib/data/videoNotes/reencode', () => ({ reencodeVideo: vi.fn() }));
vi.mock('$lib/data/videoNotes/limits', async () => import('../data/videoNotes/limits'));
import { openVideoCamera, pickVideo } from './videoRecording';
import { chooseFiles } from '$lib/data/fileDialog';
import { checkPlayable } from '$lib/data/media/playable';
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

/** Opens the camera and records at once, for the cases about the recorder itself. */
const startVideoRecording = async (signal?: AbortSignal) => (await openVideoCamera(signal))?.record() ?? null;

const expectReleased = () => {
  for (const stop of tracks) expect(stop).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
};

test('a missing MediaRecorder refuses video without throwing', async () => {
  vi.stubGlobal('MediaRecorder', undefined);
  expect(await startVideoRecording()).toBeNull();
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

test('opening the camera shows the stream and records nothing until asked', async () => {
  const construct = vi.fn();
  vi.stubGlobal('MediaRecorder', class extends FakeRecorder {
    constructor() { super(); construct(); }
  });
  const camera = (await openVideoCamera())!;
  expect(camera.stream).toBe(stream);
  expect(construct).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  for (const stop of tracks) expect(stop).not.toHaveBeenCalled();
  const active = camera.record();
  expect(construct).toHaveBeenCalledOnce();
  expect(recorder.state).toBe('recording');
  expect(active.stream).toBe(stream);
  expect(vi.getTimerCount()).toBe(1);
  expect(await active.stop()).toEqual(new TextEncoder().encode('captured'));
  expectReleased();
});

test('closing the camera unrecorded releases every track and starts no recorder', async () => {
  const construct = vi.fn();
  vi.stubGlobal('MediaRecorder', class extends FakeRecorder {
    constructor() { super(); construct(); }
  });
  const camera = (await openVideoCamera())!;
  camera.close();
  expectReleased();
  expect(construct).not.toHaveBeenCalled();
});

test('a camera that has started recording does not start a second recorder', async () => {
  const camera = (await openVideoCamera())!;
  const first = camera.record();
  expect(camera.record()).toBe(first);
  await first.stop();
});

const picked = (size = 10) =>
  vi.mocked(chooseFiles).mockResolvedValue([
    { type: 'video/mp4', size, arrayBuffer: async () => new ArrayBuffer(size) } as unknown as File
  ]);

test('a picked file in a container the device cannot decode gets the format message', async () => {
  picked();
  vi.mocked(checkPlayable).mockResolvedValueOnce({ playable: false, reason: 'unsupported-format' });
  expect(await pickVideo()).toBeNull();
  expect(toast).toHaveBeenCalledWith('format');
});

test('a picked file with no media container is refused as not a video', async () => {
  picked();
  vi.mocked(checkPlayable).mockResolvedValueOnce({ playable: false, reason: 'not-media' });
  expect(await pickVideo()).toBeNull();
  expect(toast).toHaveBeenCalledWith('not a video');
});

test('a probe that gave no answer lets the file through with its length unknown', async () => {
  picked();
  vi.mocked(checkPlayable).mockResolvedValueOnce({ playable: true, durationMs: null });
  expect(await pickVideo()).toEqual(new Uint8Array(10));
});
