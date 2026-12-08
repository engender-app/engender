import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { checkPlayable, hasMediaContainer } from './playable';

/* A media element that answers when the test says so. */
class FakeElement {
  duration = NaN;
  currentTime = 0;
  preload = '';
  muted = false;
  src = '';
  onerror: (() => void) | null = null;
  onloadedmetadata: (() => void) | null = null;
  ondurationchange: (() => void) | null = null;
  removeAttribute() {}
  load() {}
}
let element: FakeElement;

beforeEach(() => {
  element = new FakeElement();
  vi.stubGlobal('document', { createElement: () => element });
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const file = (bytes: number[] | string) =>
  new Blob([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)]);
const wav = [...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WAVE'].map((c) => c.charCodeAt(0)));

test('a finite duration above zero is playable, in milliseconds', async () => {
  const result = checkPlayable(file(wav), 'audio');
  await vi.waitFor(() => expect(element.onloadedmetadata).toBeTruthy());
  element.duration = 2.5;
  element.onloadedmetadata!();
  expect(await result).toEqual({ playable: true, durationMs: 2500 });
});

test('a zero duration is refused, and the first bytes decide which message', async () => {
  const result = checkPlayable(file('plain text'), 'audio');
  await vi.waitFor(() => expect(element.onloadedmetadata).toBeTruthy());
  element.duration = 0;
  element.onloadedmetadata!();
  expect(await result).toEqual({ playable: false, reason: 'not-media' });
});

test('a recognised container that will not decode is an unsupported format', async () => {
  const result = checkPlayable(file(wav), 'audio');
  await vi.waitFor(() => expect(element.onerror).toBeTruthy());
  element.onerror!();
  expect(await result).toEqual({ playable: false, reason: 'unsupported-format' });
});

test('an Infinity duration is worked out by seeking past the end', async () => {
  const result = checkPlayable(file(wav), 'video');
  await vi.waitFor(() => expect(element.onloadedmetadata).toBeTruthy());
  element.duration = Infinity;
  element.onloadedmetadata!();
  expect(element.currentTime).toBe(1e101);
  element.duration = 4;
  element.ondurationchange!();
  expect(await result).toEqual({ playable: true, durationMs: 4000 });
});

test('no answer in 30 s lets the file through with its length unknown', async () => {
  vi.useFakeTimers();
  const result = checkPlayable(file(wav), 'video');
  await vi.advanceTimersByTimeAsync(30000);
  expect(await result).toEqual({ playable: true, durationMs: null });
});

test('a zero-byte file is refused without loading anything', async () => {
  expect(await checkPlayable(file([]), 'audio')).toEqual({ playable: false, reason: 'not-media' });
});

test('the container sniff knows media from text and images', () => {
  const bytes = (s: string, at = 0) => Uint8Array.from([...' '.repeat(at) + s].map((c) => c.charCodeAt(0)));
  expect(hasMediaContainer(bytes('ftyp', 4))).toBe(true);
  expect(hasMediaContainer(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3]))).toBe(true);
  expect(hasMediaContainer(bytes('OggS'))).toBe(true);
  expect(hasMediaContainer(bytes('ID3'))).toBe(true);
  expect(hasMediaContainer(Uint8Array.from([0xff, 0xfb, 0x90]))).toBe(true);
  expect(hasMediaContainer(bytes('fLaC'))).toBe(true);
  expect(hasMediaContainer(bytes('#!AMR'))).toBe(true);
  expect(hasMediaContainer(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(false);
  expect(hasMediaContainer(bytes('hello world\n'))).toBe(false);
  expect(hasMediaContainer(new Uint8Array())).toBe(false);
});
