import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  REENCODE_AUDIO_BITS,
  VIDEO_MAX_DURATION_MS,
  VIDEO_MAX_LONG_EDGE,
  VIDEO_MAX_SHORT_EDGE,
  VIDEO_SIZE_CEILING,
  frameSize,
  reencodeRates
} from './limits.ts';

const bytesFor = (bitsPerSecond: number, seconds: number) => Math.round((bitsPerSecond * seconds) / 8);

describe('video note limits', () => {
  test('are a minute and 1080p, with no setting to read them from', () => {
    expect(VIDEO_MAX_DURATION_MS).toBe(60_000);
    expect(VIDEO_MAX_SHORT_EDGE).toBe(1080);
    expect(VIDEO_MAX_LONG_EDGE).toBe(1920);
  });
});

describe('reencodeRates', () => {
  test('a re-encode at the rates fits inside the ceiling', () => {
    const rates = reencodeRates(30_000);
    expect(bytesFor(rates.videoBitsPerSecond + rates.audioBitsPerSecond, 30)).toBeLessThan(VIDEO_SIZE_CEILING);
  });

  test('the rates are always below the rate an oversized file was actually written at', () => {
    // Any file over the ceiling at duration D was written above CEILING*8/D,
    // which is what makes one pass enough - no iteration, no measuring twice.
    for (const durationMs of [5_000, 12_500, 30_000, 60_000]) {
      const actual = ((VIDEO_SIZE_CEILING + 1) * 8) / (durationMs / 1000);
      const rates = reencodeRates(durationMs);
      expect(rates.videoBitsPerSecond + rates.audioBitsPerSecond).toBeLessThan(actual);
    }
  });

  test('speech keeps a fixed audio budget and video takes the rest', () => {
    const rates = reencodeRates(30_000);
    expect(rates.audioBitsPerSecond).toBe(REENCODE_AUDIO_BITS);
    expect(rates.videoBitsPerSecond).toBeGreaterThan(0);
  });

  test('a longer clip gets lower rates, because the same ceiling covers more seconds', () => {
    expect(reencodeRates(60_000).videoBitsPerSecond).toBeLessThan(reencodeRates(10_000).videoBitsPerSecond);
  });

  test('an unknown duration is treated as the full minute, the most conservative reading', () => {
    // A MediaRecorder WebM carries no duration, so a caller with none gets
    // the lowest rates rather than a division by zero.
    expect(reencodeRates(0)).toEqual(reencodeRates(VIDEO_MAX_DURATION_MS));
  });

  test('a clip past the minute is budgeted as the minute it is cut to', () => {
    expect(reencodeRates(90_000)).toEqual(reencodeRates(VIDEO_MAX_DURATION_MS));
  });
});

describe('frameSize', () => {
  test('leaves a capture inside the caps at its own size, never upscaling', () => {
    expect(frameSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(frameSize(640, 480)).toEqual({ width: 640, height: 480 });
  });

  test('landscape 1080p is already the cap, so it passes through', () => {
    expect(frameSize(1920, 1080)).toEqual({ width: 1920, height: 1080 });
  });

  test('portrait 1080p passes through too - 1080 is the short edge, not the height', () => {
    expect(frameSize(1080, 1920)).toEqual({ width: 1080, height: 1920 });
  });

  test('an oversized landscape capture comes down to the long-edge cap', () => {
    expect(frameSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
  });

  test('an oversized portrait capture comes down the same way, keeping its shape', () => {
    expect(frameSize(2160, 3840)).toEqual({ width: 1080, height: 1920 });
  });

  test('a square capture is bounded by the short edge, so it cannot sneak past on area', () => {
    // 1920x1920 would be 3.7Mpx against 1080p's 2.07Mpx.
    expect(frameSize(1920, 1920)).toEqual({ width: 1080, height: 1080 });
  });

  test('an unusually wide capture is bounded by whichever cap binds first', () => {
    const size = frameSize(4000, 1000);
    expect(size.width).toBeLessThanOrEqual(VIDEO_MAX_LONG_EDGE);
    expect(Math.min(size.width, size.height)).toBeLessThanOrEqual(VIDEO_MAX_SHORT_EDGE);
    // Aspect ratio preserved.
    expect(size.width / size.height).toBeCloseTo(4, 1);
  });
});


test('the Android cut holds a note to the same ceiling and minute', () => {
  const photos = readFileSync('android/app/src/main/java/dev/engender/app/photos/PhotosPlugin.java', 'utf8');
  const capture = readFileSync('android/app/src/main/java/dev/engender/app/photos/VideoCapture.java', 'utf8');
  const ceiling = /VIDEO_SIZE_CEILING = (\d+)L \* 1024 \* 1024;/.exec(photos);
  expect(Number(ceiling?.[1]) * 1024 * 1024).toBe(VIDEO_SIZE_CEILING);
  expect(Number(/LIMIT_SECONDS = (\d+);/.exec(capture)?.[1]) * 1000).toBe(VIDEO_MAX_DURATION_MS);
});

