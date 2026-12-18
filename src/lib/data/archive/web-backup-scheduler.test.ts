/* Scheduled backups on the web: due, written with nobody pressing anything, while the app is
   open and unlocked. A memory folder stands in for the picked one (the browser tier repeats
   the write on a real OPFS handle) and fake time makes a backup due. */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ArchiveSnapshot } from '../journal/archive.ts';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import { PREFERENCE_DEFAULTS } from '../prefs/catalogue.ts';
import { memoryFolder } from './test-support/memory-folder.ts';
import type { WebBackupDestination, WebFolderSync } from './web-backup-destination.ts';
import { collect } from './container.ts';
import { packArchive } from './pack.ts';
import { portablePreferences } from './payload.ts';

const { toast, stored, preferenceState, archive } = vi.hoisted(() => ({
  toast: vi.fn(),
  stored: {
    destination: null as WebBackupDestination | null,
    sync: null as WebFolderSync | null
  },
  preferenceState: {} as Record<string, unknown>,
  archive: {
    hasBackupPassword: async () => true,
    readBackupPassword: async () => 'the saved backup password' as string | null,
    merge: vi.fn(async (_contents: unknown) => {}),
    snapshot: async (): Promise<ArchiveSnapshot> => {
      throw new Error('set in beforeEach');
    }
  }
}));

vi.mock('#lib/paraglide/messages.js', () => ({
  m: {
    notif_export_failure_notice_title: () => 'Scheduled backup failed',
    exp_folder_merged_toast: () => 'Merged',
    exp_folder_wrong_password_toast: () => 'Another password',
    exp_folder_no_space_toast: () => 'No space',
    exp_folder_failed_toast: () => 'Could not merge'
  }
}));
vi.mock('#lib/stores/toasts.svelte.ts', () => ({ toast }));
vi.mock('#lib/data/prefs/store.svelte.ts', () => ({
  prefs: preferenceState,
  setPreferenceDurably: async (key: string, value: unknown) => {
    preferenceState[key] = value;
  }
}));
vi.mock('#lib/data/live/journal.svelte.ts', () => ({ journal: { archive } }));
/* The destination store is IndexedDB in the browser; here a record in memory, written the
   same way (a new object per write). */
vi.mock('./web-backup-destination', () => ({
  loadBackupDestination: async () => stored.destination,
  recordBackupSuccess: async (destination: WebBackupDestination, at: number, written: string[]) =>
    (stored.destination = { ...destination, lastSuccessAt: at, written, lastFailure: null }),
  recordBackupFailure: async (destination: WebBackupDestination, kind: 'failed' | 'lost-access', at: number) =>
    (stored.destination = { ...destination, lastFailure: { at, kind } }),
  loadFolderSync: async () => stored.sync ?? { enabled: false, position: { through: 0, tried: [] }, last: null, pickedAt: 0 },
  recordFolderSyncOutcome: async (pickedAt: number, position: WebFolderSync['position'], last: WebFolderSync['last']) => {
    const sync = stored.sync!;
    stored.sync = { ...sync, last, ...(sync.pickedAt === pickedAt ? { position } : {}) };
  }
}));

const DAY = 24 * 60 * 60 * 1000;
const START = new Date(2026, 11, 7, 12).getTime(); // a Monday noon, local time

let scheduler: typeof import('./web-backup-scheduler.ts');
let folder: ReturnType<typeof memoryFolder>;
let options: { garble?: boolean };

/* Fake timers do not advance for a dynamic import's own hop, so nudge them, then wait for
   the check itself. */
async function settle() {
  await vi.advanceTimersByTimeAsync(0);
  await scheduler.webBackupIdle();
}

/** The app opens after unlock (or comes back to the front) at `at`. */
async function openAt(at: number) {
  vi.setSystemTime(at);
  scheduler.startWebBackupScheduler();
  await settle();
  await scheduler.stopWebBackupScheduler();
}

const backups = () => [...folder.files.keys()].filter((name) => /^(backup-)?auto-/.test(name)).sort();

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(START);
  toast.mockClear();
  archive.merge.mockReset();
  stored.sync = null;
  Object.assign(preferenceState, { ...PREFERENCE_DEFAULTS, name: 'Alicja', lastBackupAt: null });
  options = {};
  folder = memoryFolder(options);
  stored.destination = { folder: folder.folder, lastSuccessAt: null, written: [], lastFailure: null };
  archive.snapshot = async () => ({
    journal: { ...emptyArchiveJournal() },
    files: [],
    readFile: async () => {
      throw new Error('no files');
    }
  });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: vi.fn(), removeEventListener: vi.fn() });
  scheduler = await import('./web-backup-scheduler.ts');
});

afterEach(async () => {
  await scheduler.stopWebBackupScheduler();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('scheduled backups on the web', () => {
  test('with a backup due, opening the app writes a verified backup with nothing pressed', async () => {
    await openAt(START);

    expect(backups()).toHaveLength(1);
    expect(stored.destination?.lastSuccessAt).toBe(START);
    expect(stored.destination?.written).toEqual(backups());
    // The stale-backup notice counts it.
    expect(preferenceState.lastBackupAt).toBeGreaterThanOrEqual(START);
    expect(folder.asked).not.toContain('request');
  });

  test('a backup that read itself back stamps last verified; one that did not leaves it alone', async () => {
    const earlier = START - 3 * DAY;
    preferenceState.lastVerifiedAt = earlier;
    options.garble = true;
    await openAt(START);
    expect(preferenceState.lastVerifiedAt).toBe(earlier);
    options.garble = false;
    await openAt(START + 4 * 60 * 60 * 1000);
    expect(preferenceState.lastVerifiedAt).toBe(START + 4 * 60 * 60 * 1000);
  });

  test('a new setup is weekly: the next backup is due seven days after the last', async () => {
    expect(PREFERENCE_DEFAULTS.autoExportSchedule).toBe('weekly');
    await openAt(START);
    await openAt(START + 6 * DAY);
    expect(backups()).toHaveLength(1);
    await openAt(START + 7 * DAY);
    expect(backups()).toHaveLength(2);
  });

  test('monthly waits thirty days', async () => {
    preferenceState.autoExportSchedule = 'monthly';
    await openAt(START);
    await openAt(START + 7 * DAY);
    await openAt(START + 29 * DAY);
    expect(backups()).toHaveLength(1);
    await openAt(START + 30 * DAY);
    expect(backups()).toHaveLength(2);
  });

  test('without a backup password nothing is written', async () => {
    archive.hasBackupPassword = async () => false;
    try {
      await openAt(START);
      expect(backups()).toHaveLength(0);
    } finally {
      archive.hasBackupPassword = async () => true;
    }
  });

  test('after six scheduled backups the folder holds five from this installation and nothing else changed', async () => {
    const theirs = 'auto-journal-2026-01-01-20260101T090000Z.gnd';
    folder.files.set(theirs, new Uint8Array([7]));
    for (let week = 0; week < 6; week++) await openAt(START + week * 7 * DAY);
    expect(backups()).toHaveLength(6); // five of ours and theirs
    expect(stored.destination?.written).toHaveLength(5);
    expect(backups().filter((name) => name !== theirs)).toEqual([...(stored.destination?.written ?? [])].sort());
    expect(folder.files.get(theirs)).toEqual(new Uint8Array([7]));
    // Six encrypted exports: 1.3s here, past the 5s default on a slow CI
    // runner (v1.3.0's release run).
  }, 20_000);

  test('a lost folder permission is never asked for: the export screen gets the state and its time', async () => {
    folder.setPermission('prompt');
    await openAt(START);
    expect(backups()).toHaveLength(0);
    expect(folder.asked).not.toContain('request');
    expect(stored.destination?.lastFailure).toEqual({ at: START, kind: 'lost-access' });
    // Still blocked an hour later: it has been waiting since the first time.
    await openAt(START + 60 * 60 * 1000);
    expect(stored.destination?.lastFailure).toEqual({ at: START, kind: 'lost-access' });
    // No failure notice for it: the stale-backup notice does that job.
    expect(toast).not.toHaveBeenCalled();
    // Access back (a click on "Allow again"), and the next check writes it.
    folder.setPermission('granted');
    await openAt(START + 2 * 60 * 60 * 1000);
    expect(backups()).toHaveLength(1);
    expect(stored.destination?.lastFailure).toBeNull();
  });

  test('a failed backup records its time and says so once', async () => {
    options.garble = true;
    await openAt(START);
    expect(backups()).toHaveLength(0);
    expect(stored.destination?.lastFailure).toEqual({ at: START, kind: 'failed' });
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith('Scheduled backup failed', { kind: 'failed' });
    // Retried later, failing again: the time moves, the notice is not repeated.
    await openAt(START + 2 * 60 * 60 * 1000);
    expect(stored.destination?.lastFailure).toEqual({ at: START + 2 * 60 * 60 * 1000, kind: 'failed' });
    expect(toast).toHaveBeenCalledTimes(1);
    options.garble = false;
    await openAt(START + 4 * 60 * 60 * 1000);
    expect(backups()).toHaveLength(1);
    expect(stored.destination?.lastFailure).toBeNull();
  });

  test('a failed backup is not retried within the hour', async () => {
    options.garble = true;
    await openAt(START);
    options.garble = false;
    await openAt(START + 30 * 60 * 1000);
    expect(backups()).toHaveLength(0);
  });

  test('the failure notice waits out quiet hours, as on Android', async () => {
    Object.assign(preferenceState, { quietHoursEnabled: true, quietHoursStart: '22:00', quietHoursEnd: '07:00' });
    options.garble = true;
    const night = new Date(2026, 11, 7, 23).getTime();
    await openAt(night);
    expect(stored.destination?.lastFailure?.kind).toBe('failed');
    expect(toast).not.toHaveBeenCalled();
    expect(preferenceState.heldExportFailureNotice).toBe(true);
    await openAt(new Date(2026, 11, 8, 8).getTime());
    expect(toast).toHaveBeenCalledWith('Scheduled backup failed', { kind: 'failed' });
    expect(preferenceState.heldExportFailureNotice).toBe(false);
  });

  test('with the failure notice off, a failed backup only shows on the export screen', async () => {
    preferenceState.exportFailureNoticeEnabled = false;
    options.garble = true;
    await openAt(START);
    expect(stored.destination?.lastFailure?.kind).toBe('failed');
    expect(toast).not.toHaveBeenCalled();
  });

  test('locking part way stops the backup and leaves nothing; after unlock it runs', async () => {
    vi.setSystemTime(START);
    let release!: () => void;
    let capturing!: () => void;
    const captured = new Promise<void>((resolve) => (capturing = resolve));
    const slow = archive.snapshot;
    archive.snapshot = async () => {
      capturing();
      await new Promise<void>((resolve) => (release = resolve));
      return slow();
    };
    scheduler.startWebBackupScheduler();
    await vi.advanceTimersByTimeAsync(0);
    await captured;
    const locked = scheduler.stopWebBackupScheduler(); // the journal locks
    release();
    await locked;
    expect(backups()).toHaveLength(0);
    archive.snapshot = slow;
    await openAt(START + 2 * 60 * 1000); // unlocked again
    expect(backups()).toHaveLength(1);
  });
});

/** An archive another device wrote, from the same packer, under its own name. */
async function phoneArchive(password = 'the saved backup password') {
  return collect(packArchive({
    journal: { ...emptyArchiveJournal() },
    preferences: portablePreferences(PREFERENCE_DEFAULTS),
    files: [],
    readFile: async () => new Uint8Array()
  }, password));
}
const PHONE = 'auto-phone-journal-2026-12-06-20261206T080000Z.gnd';
const syncOn = () => (stored.sync = { enabled: true, position: { through: 0, tried: [] }, last: null, pickedAt: 1 });

describe('folder sync on the web', () => {
  test('is off until switched on: an archive from another device is left alone', async () => {
    folder.put(PHONE, await phoneArchive(), START - DAY);
    await openAt(START);
    expect(archive.merge).not.toHaveBeenCalled();
    expect(stored.sync).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });

  test("switched on, another device's archive is merged after unlock, before that check's backup, and says so", async () => {
    syncOn();
    folder.put(PHONE, await phoneArchive(), START - DAY);
    const order: string[] = [];
    archive.merge.mockImplementation(async () => void order.push('merge'));
    const snapshot = archive.snapshot;
    archive.snapshot = async () => (order.push('backup'), snapshot());

    await openAt(START);

    expect(order).toEqual(['merge', 'backup']);
    expect(toast).toHaveBeenCalledWith('Merged', { kind: 'folder-sync' });
    expect(stored.sync).toEqual({ enabled: true, position: { through: START - DAY, tried: [PHONE] }, last: { outcome: 'merged', at: START }, pickedAt: 1 });
    // Its own backup, written just after, is never merged back.
    await openAt(START + 8 * DAY);
    expect(archive.merge).toHaveBeenCalledTimes(1);
  });

  test('switching it off while a merge runs stays off', async () => {
    syncOn();
    folder.put(PHONE, await phoneArchive(), START - DAY);
    archive.merge.mockImplementation(async () => void (stored.sync = { ...stored.sync!, enabled: false }));
    await openAt(START);
    expect(stored.sync?.enabled).toBe(false);
    expect(stored.sync?.last?.outcome).toBe('merged');
  });

  test('an archive under another password is reported once and not tried again', async () => {
    syncOn();
    folder.put(PHONE, await phoneArchive('another password'), START - DAY);
    await openAt(START);
    await openAt(START + 2 * DAY);
    expect(toast.mock.calls.filter(([text]) => text === 'Another password')).toHaveLength(1);
    expect(stored.sync?.last).toEqual({ outcome: 'wrong-password', at: START });
    expect(archive.merge).not.toHaveBeenCalled();
  });

  test('without the browser granting the folder, nothing is read, nothing asked, and the position stays', async () => {
    syncOn();
    folder.put(PHONE, await phoneArchive(), START - DAY);
    folder.setPermission('prompt');
    await openAt(START);
    expect(archive.merge).not.toHaveBeenCalled();
    expect(folder.asked).not.toContain('request');
    expect(stored.sync?.position).toEqual({ through: 0, tried: [] });
    folder.setPermission('granted');
    await openAt(START + 2 * 60 * 60 * 1000);
    expect(archive.merge).toHaveBeenCalledTimes(1);
  });

  test('a lock before Merge begins leaves the archive for after unlock', async () => {
    syncOn();
    folder.put(PHONE, await phoneArchive(), START - DAY);
    vi.setSystemTime(START);
    scheduler.startWebBackupScheduler();
    await scheduler.stopWebBackupScheduler(); // locked before the check got anywhere
    await settle();
    expect(archive.merge).not.toHaveBeenCalled();
    await openAt(START + 2 * 60 * 1000);
    expect(archive.merge).toHaveBeenCalledTimes(1);
  });
});

