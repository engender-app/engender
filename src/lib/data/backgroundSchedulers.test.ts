import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const { startExport, stopExport, startWeb, stopWeb } = vi.hoisted(() => ({
  startExport: vi.fn(),
  stopExport: vi.fn(),
  startWeb: vi.fn(),
  stopWeb: vi.fn()
}));

vi.mock('./archive/auto-export-scheduler', () => ({
  startAutoExportScheduler: startExport,
  stopAutoExportScheduler: stopExport
}));
vi.mock('./archive/web-backup-scheduler', () => ({
  startWebBackupScheduler: startWeb,
  stopWebBackupScheduler: stopWeb
}));
import { CHECK_EVERY_MS, periodicCheck, startBackgroundSchedulers } from './backgroundSchedulers';

const listeners = new Map<string, () => void>();
const doc = {
  visibilityState: 'visible' as DocumentVisibilityState,
  addEventListener: vi.fn((type: string, fn: () => void) => listeners.set(type, fn)),
  removeEventListener: vi.fn((type: string) => listeners.delete(type))
};

const flush = async () => {
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  listeners.clear();
  doc.visibilityState = 'visible';
  vi.stubGlobal('document', doc);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a periodic check', () => {
  test('runs on start, then every fifteen minutes', async () => {
    const run = vi.fn();
    const check = periodicCheck(run);
    check.start();
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(run).toHaveBeenCalledTimes(2);
    expect(CHECK_EVERY_MS).toBe(15 * 60 * 1000);
    check.stop();
  });

  test('runs again when the app comes back to the foreground, not when it leaves', () => {
    const run = vi.fn();
    const check = periodicCheck(run);
    check.start();

    doc.visibilityState = 'hidden';
    listeners.get('visibilitychange')?.();
    expect(run).toHaveBeenCalledTimes(1);

    doc.visibilityState = 'visible';
    listeners.get('visibilitychange')?.();
    expect(run).toHaveBeenCalledTimes(2);
    check.stop();
  });

  test('starting twice is one schedule', async () => {
    const run = vi.fn();
    const check = periodicCheck(run);
    check.start();
    check.start();
    expect(run).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(run).toHaveBeenCalledTimes(2);
    check.stop();
  });

  test('stops running on the timer and on visibility once stopped', async () => {
    const run = vi.fn();
    const check = periodicCheck(run);
    check.start();
    check.stop();

    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS * 2);
    expect(listeners.has('visibilitychange')).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('the background scheduler', () => {
  test('starts and stops export', async () => {
    const stop = startBackgroundSchedulers('android');
    await flush();
    expect(startExport).toHaveBeenCalledTimes(1);

    stop();
    expect(stopExport).toHaveBeenCalledTimes(1);
    expect(startWeb).not.toHaveBeenCalled();
  });

  test('on the web it starts and stops the web build\'s backups instead', async () => {
    const stop = startBackgroundSchedulers('web');
    await flush();
    expect(startWeb).toHaveBeenCalledTimes(1);
    expect(startExport).not.toHaveBeenCalled();

    stop();
    expect(stopWeb).toHaveBeenCalledTimes(1);
  });

  test('never start if stopped before its module arrives', async () => {
    const stop = startBackgroundSchedulers('android');
    stop();
    await flush();

    expect(startExport).not.toHaveBeenCalled();
  });
});
