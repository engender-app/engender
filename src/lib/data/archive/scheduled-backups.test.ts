/* The one place the platform picks its scheduled backups. */

import { beforeEach, describe, expect, test, vi } from 'vitest';

const { android, startAndroid, stopAndroid, startWeb, stopWeb } = vi.hoisted(() => ({
  android: { value: false },
  startAndroid: vi.fn(),
  stopAndroid: vi.fn(async () => {}),
  startWeb: vi.fn(),
  stopWeb: vi.fn(async () => {})
}));

vi.mock('../../platform', () => ({ isAndroid: () => android.value }));
vi.mock('./auto-export-scheduler', () => ({ startAutoExportScheduler: startAndroid, stopAutoExportScheduler: stopAndroid }));
vi.mock('./web-backup-scheduler', () => ({ startWebBackupScheduler: startWeb, stopWebBackupScheduler: stopWeb }));

import { startScheduledBackups, stopScheduledBackups } from './scheduled-backups';

beforeEach(() => vi.clearAllMocks());

describe('scheduled backups by platform', () => {
  test('Android starts and stops its own', async () => {
    android.value = true;
    startScheduledBackups();
    await stopScheduledBackups();
    expect(startAndroid).toHaveBeenCalledTimes(1);
    expect(stopAndroid).toHaveBeenCalledTimes(1);
    expect(startWeb).not.toHaveBeenCalled();
  });

  test('the web build starts and stops the folder schedule', async () => {
    android.value = false;
    startScheduledBackups();
    await stopScheduledBackups();
    expect(startWeb).toHaveBeenCalledTimes(1);
    expect(stopWeb).toHaveBeenCalledTimes(1);
    expect(startAndroid).not.toHaveBeenCalled();
  });
});
