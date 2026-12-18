import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PREFERENCE_DEFAULTS } from '../prefs/catalogue.ts';
import type { ArchiveSnapshot } from '../journal/archive.ts';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import { isDue, runNativeAutoExport } from './native-auto-export.ts';
import { nextDueAt } from './backup-schedule.ts';
import { nativeAutoExport } from './native-auto-export-bridge.ts';

vi.mock('#lib/platform.ts', () => ({ isNative: () => true }));
vi.mock('./native-auto-export-bridge.ts', () => ({
  nativeAutoExport: {
    status: vi.fn(),
    pickDestination: vi.fn(),
    configure: vi.fn(),
    beginBackup: vi.fn(),
    appendBackup: vi.fn(),
    abortBackup: vi.fn(),
    finishBackup: vi.fn(),
    setPassword: vi.fn(),
    deriveKey: vi.fn(),
    clearPassword: vi.fn(),
    notifyFailure: vi.fn()
  }
}));

const snapshot: ArchiveSnapshot = {
  journal: emptyArchiveJournal(),
  files: [],
  readFile: async () => {
    throw new Error('no files');
  }
};

describe('runNativeAutoExport', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(nativeAutoExport.status).mockResolvedValue({
      enabled: true,
      schedule: 'weekly',
      destinationUri: 'content://tree/backup',
      destinationLabel: 'backup',
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureReason: null,
      hasPassword: true,
      nextDueAt: null
    });
    vi.mocked(nativeAutoExport.deriveKey).mockResolvedValue({
      key: btoa('01234567890123456789012345678901')
    });
    vi.mocked(nativeAutoExport.beginBackup).mockResolvedValue({ transferId: 'transfer-1' });
    vi.mocked(nativeAutoExport.appendBackup).mockResolvedValue();
    vi.mocked(nativeAutoExport.abortBackup).mockResolvedValue();
    vi.mocked(nativeAutoExport.finishBackup).mockResolvedValue({ writtenAt: 12345 });
    vi.mocked(nativeAutoExport.configure).mockResolvedValue({
      enabled: false,
      schedule: 'weekly',
      destinationUri: null,
      destinationLabel: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureReason: 'destination-revoked',
      hasPassword: true,
      nextDueAt: null
    });
  });

  test('abort frees the native slot while an attachment read remains pending', async () => {
    const stop = new AbortController();
    let reading!: () => void;
    const started = new Promise<void>((resolve) => { reading = resolve; });
    const source: ArchiveSnapshot = {
      journal: emptyArchiveJournal(),
      files: [{ name: 'held.jpg', length: 1 }],
      readFile: async () => { reading(); return new Promise<Uint8Array>(() => {}); }
    };
    const pending = runNativeAutoExport({ snapshot: source, preferences: PREFERENCE_DEFAULTS },
      { watch: { signal: stop.signal }, recordBackup: vi.fn() });
    await started;
    stop.abort();
    expect(await pending).toEqual({ outcome: 'cancelled' });
    expect(nativeAutoExport.abortBackup).toHaveBeenCalledWith({ transferId: 'transfer-1' });
    expect(nativeAutoExport.finishBackup).not.toHaveBeenCalled();
  });

  test('streams bounded pieces before recording a verified backup', async () => {
    let recorded: number | null = null;

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      {
        now: () => 17,
        recordBackup: (at) => {
          recorded = at;
        }
      }
    );

    expect(result).toEqual({ outcome: 'ok', writtenAt: 12345 });
    expect(recorded).toBe(17);
    expect(nativeAutoExport.finishBackup).toHaveBeenCalledTimes(1);
    expect(nativeAutoExport.appendBackup).toHaveBeenCalled();
    const pieces = vi.mocked(nativeAutoExport.appendBackup).mock.calls.map(([piece]) => atob(piece.base64));
    expect(pieces.every((piece) => piece.length > 0 && piece.length <= 1024 * 1024 + 28)).toBe(true);
    expect(nativeAutoExport.finishBackup).toHaveBeenCalledWith({
      transferId: 'transfer-1',
      byteLength: pieces.reduce((size, piece) => size + piece.length, 0),
      sha256: expect.stringMatching(/^[a-f0-9]{64}$/)
    });
    expect(nativeAutoExport.configure).not.toHaveBeenCalled();
    expect(nativeAutoExport.notifyFailure).not.toHaveBeenCalled();
  });

  test('staging is not reported as a verified delivered backup', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockResolvedValue({ writtenAt: null, staged: true });
    const recordBackup = vi.fn();
    expect(await runNativeAutoExport(
      { snapshot, snapshotAt: 11, preferences: PREFERENCE_DEFAULTS },
      { now: () => 17, scheduled: true, recordBackup }
    )).toEqual({ outcome: 'staged' });
    expect(recordBackup).not.toHaveBeenCalled();
    expect(nativeAutoExport.beginBackup).toHaveBeenCalledWith(expect.objectContaining({ snapshotAt: 11, scheduled: true }));
  });

  test('backup age uses snapshot capture while result uses verified delivery', async () => {
    const recordBackup = vi.fn();
    expect(await runNativeAutoExport(
      { snapshot, snapshotAt: 11, preferences: PREFERENCE_DEFAULTS },
      { now: () => 17, recordBackup }
    )).toEqual({ outcome: 'ok', writtenAt: 12345 });
    expect(recordBackup).toHaveBeenCalledWith(11);
  });

  test('a missing verification receipt never stamps backup success', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockResolvedValue({ writtenAt: null });
    const recordBackup = vi.fn();
    expect(await runNativeAutoExport(
      { snapshot, preferences: PREFERENCE_DEFAULTS }, { recordBackup }
    )).toEqual({ outcome: 'failed', reason: 'verification-failed' });
    expect(recordBackup).not.toHaveBeenCalled();
  });

  test('native scheduled delivery owns bounded retry', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockRejectedValue(new Error('destination-full'));
    expect(await runNativeAutoExport(
      { snapshot, preferences: PREFERENCE_DEFAULTS },
      { scheduled: true, recordBackup: vi.fn() }
    )).toEqual({ outcome: 'failed', reason: 'destination-full' });
    expect(nativeAutoExport.finishBackup).toHaveBeenCalledTimes(1);
  });

  test('scheduled backups use a neutral file name, disguised or not', async () => {
    await runNativeAutoExport(
      { snapshot, preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja', disguise: true } },
      { now: () => 17, recordBackup: () => {} }
    );
    expect(nativeAutoExport.beginBackup).toHaveBeenCalledWith({
      snapshotAt: 17,
      scheduled: false,
      fileName: expect.stringMatching(/^backup-auto-\d{4}-\d{2}-\d{2}-19700101T000000Z\.gnd$/)
    });
  });

  test('asks for a new destination and disables schedule when destination access is revoked', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockRejectedValue(new Error('destination-revoked'));

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      {
        now: () => 17,
        recordBackup: () => {
          throw new Error('must not record on failure');
        }
      }
    );

    expect(result).toEqual({ outcome: 'needs-destination' });
    expect(nativeAutoExport.configure).toHaveBeenCalledWith({ enabled: false, schedule: 'weekly' });
  });

  test('returns needs-destination immediately when no destination exists', async () => {
    vi.mocked(nativeAutoExport.status).mockResolvedValue({
      enabled: true,
      schedule: 'monthly',
      destinationUri: null,
      destinationLabel: null,
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureReason: null,
      hasPassword: true,
      nextDueAt: null
    });

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      { recordBackup: () => {} }
    );

    expect(result).toEqual({ outcome: 'needs-destination' });
    expect(nativeAutoExport.finishBackup).not.toHaveBeenCalled();
    expect(nativeAutoExport.configure).toHaveBeenCalledWith({ enabled: false, schedule: 'monthly' });
  });

  test('retries once for transient verification failure', async () => {
    vi.mocked(nativeAutoExport.finishBackup)
      .mockRejectedValueOnce(new Error('verification-failed'))
      .mockResolvedValueOnce({ writtenAt: 12345 });
    let recorded: number | null = null;

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      {
        now: () => 17,
        recordBackup: (at) => {
          recorded = at;
        }
      }
    );

    expect(result).toEqual({ outcome: 'ok', writtenAt: 12345 });
    expect(recorded).toBe(17);
    expect(nativeAutoExport.finishBackup).toHaveBeenCalledTimes(2);
  });

  test('leaves the failure notice to the scheduler, whatever the outcome', async () => {
    /* This used to take a `trigger` argument whose only job was to gate notifyFailure. The
       notice answers to the unprompted registry now - a preference, quiet hours and the
       disguise - which is auto-export-scheduler.ts's business and failureNotice.test.ts's. */
    vi.mocked(nativeAutoExport.finishBackup).mockRejectedValue(new Error('destination-revoked'));

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      {
        now: () => 17,
        recordBackup: () => {
          throw new Error('must not record on failure');
        }
      }
    );

    expect(result).toEqual({ outcome: 'needs-destination' });
    expect(nativeAutoExport.notifyFailure).not.toHaveBeenCalled();
  });

  test('temporarily unavailable destination keeps the schedule for another check', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockRejectedValue(new Error('destination-unavailable'));

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      { recordBackup: () => {} }
    );

    expect(result).toEqual({ outcome: 'failed', reason: 'destination-unavailable' });
    expect(nativeAutoExport.configure).not.toHaveBeenCalled();
  });

  test('destination-full returns failed and does not disable schedule', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockRejectedValue(new Error('destination-full'));

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      { recordBackup: () => {} }
    );

    expect(result).toEqual({ outcome: 'failed', reason: 'destination-full' });
    expect(nativeAutoExport.configure).not.toHaveBeenCalled();
  });

  test('partial-write retries once and then fails if both attempts fail', async () => {
    vi.mocked(nativeAutoExport.finishBackup)
      .mockRejectedValueOnce(new Error('partial-write'))
      .mockRejectedValueOnce(new Error('partial-write'));

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      { recordBackup: () => {} }
    );

    expect(result).toEqual({ outcome: 'failed', reason: 'partial-write' });
    expect(nativeAutoExport.finishBackup).toHaveBeenCalledTimes(2);
  });

  test('interrupted delivery aborts staging and never stamps success', async () => {
    vi.mocked(nativeAutoExport.appendBackup).mockRejectedValueOnce(new Error('bridge interrupted'));
    const recordBackup = vi.fn();
    const result = await runNativeAutoExport(
      { snapshot, preferences: PREFERENCE_DEFAULTS }, { recordBackup }
    );
    expect(result).toEqual({ outcome: 'failed', reason: 'bridge interrupted' });
    expect(nativeAutoExport.finishBackup).not.toHaveBeenCalled();
    expect(nativeAutoExport.abortBackup).toHaveBeenCalledWith({ transferId: 'transfer-1' });
    expect(recordBackup).not.toHaveBeenCalled();
  });

  test('an encoding failure aborts staging without stamping success', async () => {
    const encoder = vi.spyOn(globalThis, 'btoa').mockImplementation(() => { throw new Error('encoding failed'); });
    const recordBackup = vi.fn();
    try {
      const result = await runNativeAutoExport(
        { snapshot, preferences: PREFERENCE_DEFAULTS }, { recordBackup }
      );
      expect(result).toEqual({ outcome: 'failed', reason: 'encoding failed' });
      expect(nativeAutoExport.finishBackup).not.toHaveBeenCalled();
      expect(nativeAutoExport.abortBackup).toHaveBeenCalledWith({ transferId: 'transfer-1' });
      expect(recordBackup).not.toHaveBeenCalled();
    } finally { encoder.mockRestore(); }
  });

  test('derives key through bridge with fresh salt per archive', async () => {
    await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      { recordBackup: () => {} }
    );

    // Once to pack, once more to read the finished archive back (the salt is its own).
    expect(nativeAutoExport.deriveKey).toHaveBeenCalledTimes(2);
    const firstCall = vi.mocked(nativeAutoExport.deriveKey).mock.calls[0][0];
    expect(typeof firstCall.salt).toBe('string');
    expect(firstCall.salt.length).toBeGreaterThan(0);
    expect(firstCall.kdf).toBeDefined();
    expect(firstCall.kdf?.memorySize).toBe(65536);

    await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      { recordBackup: () => {} }
    );

    expect(nativeAutoExport.deriveKey).toHaveBeenCalledTimes(4);
    const secondCall = vi.mocked(nativeAutoExport.deriveKey).mock.calls[2][0];
    expect(secondCall.salt).not.toBe(firstCall.salt);
  });

  test('fails when bridge returns no derived key (no password saved)', async () => {
    vi.mocked(nativeAutoExport.deriveKey).mockResolvedValue({ key: null });

    const result = await runNativeAutoExport(
      {
        snapshot,
        preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' }
      },
      { recordBackup: () => {} }
    );

    expect(result).toEqual({ outcome: 'failed', reason: 'no-password' });
  });
});

test('next due time and due checks use schedule windows and required prerequisites', () => {
  const weekly = {
    enabled: true,
    destinationUri: 'content://tree/backup',
    hasPassword: true,
    schedule: 'weekly' as const,
    lastSuccessAt: 1_000
  };
  const weeklyDueAt = nextDueAt(weekly);
  expect(weeklyDueAt).toBe(1_000 + 7 * 24 * 60 * 60 * 1000);
  expect(isDue(weekly, weeklyDueAt - 1)).toBe(false);
  expect(isDue(weekly, weeklyDueAt)).toBe(true);

  const monthly = { ...weekly, schedule: 'monthly' as const, lastSuccessAt: null };
  expect(nextDueAt(monthly)).toBe(30 * 24 * 60 * 60 * 1000);
  expect(isDue({ ...monthly, destinationUri: null }, Number.MAX_SAFE_INTEGER)).toBe(false);
  expect(isDue({ ...monthly, hasPassword: false }, Number.MAX_SAFE_INTEGER)).toBe(false);
});

/* "Back up now" on the export screen runs this, and it used to swap one word on a disabled
   button for however long packing a decade of photos takes. */
describe('runNativeAutoExport progress and cancellation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(nativeAutoExport.status).mockResolvedValue({
      enabled: true,
      schedule: 'weekly',
      destinationUri: 'content://tree/backup',
      destinationLabel: 'backup',
      lastSuccessAt: null,
      lastFailureAt: null,
      lastFailureReason: null,
      hasPassword: true,
      nextDueAt: null
    });
    vi.mocked(nativeAutoExport.deriveKey).mockResolvedValue({
      key: btoa('01234567890123456789012345678901')
    });
    vi.mocked(nativeAutoExport.beginBackup).mockResolvedValue({ transferId: 'transfer-1' });
    vi.mocked(nativeAutoExport.appendBackup).mockResolvedValue();
    vi.mocked(nativeAutoExport.abortBackup).mockResolvedValue();
    vi.mocked(nativeAutoExport.finishBackup).mockResolvedValue({ writtenAt: 12345 });
  });

  test('reports how much of the archive has been packed', async () => {
    const reports: { done: number; total: number }[] = [];

    const result = await runNativeAutoExport(
      { snapshot, preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' } },
      { recordBackup: () => {}, watch: { onProgress: (done, total) => reports.push({ done, total }) } }
    );

    expect(result.outcome).toBe('ok');
    expect(reports.length).toBeGreaterThan(0);
    expect(reports[reports.length - 1].done).toBe(reports[0].total);
  });

  test('a cancelled run writes nothing and stamps nothing', async () => {
    const stop = new AbortController();
    stop.abort();
    let recorded: number | null = null;

    const result = await runNativeAutoExport(
      { snapshot, preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' } },
      { recordBackup: (at) => (recorded = at), watch: { signal: stop.signal } }
    );

    /* Cancelling is safe here for the same reason it is on the manual
       export: nothing has been written to the journal or to the folder, so
       it means trying again. Its own outcome rather than
       'failed', so the screen can stay quiet about it instead of saying
       the backup broke. */
    expect(result.outcome).toBe('cancelled');
    expect(nativeAutoExport.finishBackup).not.toHaveBeenCalled();
    expect(recorded).toBe(null);
  });
  test('cancelling after delivery starts discards staging and stamps nothing', async () => {
    const stop = new AbortController();
    const recordBackup = vi.fn();
    vi.mocked(nativeAutoExport.appendBackup).mockImplementationOnce(async () => { stop.abort(); });
    const result = await runNativeAutoExport(
      { snapshot, preferences: PREFERENCE_DEFAULTS },
      { recordBackup, watch: { signal: stop.signal } }
    );
    expect(result.outcome).toBe('cancelled');
    expect(nativeAutoExport.abortBackup).toHaveBeenCalledWith({ transferId: 'transfer-1' });
    expect(nativeAutoExport.finishBackup).not.toHaveBeenCalled();
    expect(recordBackup).not.toHaveBeenCalled();
  });

  /* A journal with photos, so the read-back crosses chunk boundaries and drains files. */
  const photoSnapshot = (sizes: number[]): ArchiveSnapshot => ({
    journal: emptyArchiveJournal(),
    files: sizes.map((length, i) => ({ name: `photo-${i}.jpg`, length })),
    readFile: async (name) => {
      const length = sizes[Number(/photo-(\d+)/.exec(name)![1])];
      const bytes = new Uint8Array(length);
      for (let i = 0; i < length; i++) bytes[i] = (i * 31 + length) & 0xff;
      return bytes;
    }
  });

  test('a delivered backup that opened while it was packed stamps last verified once', async () => {
    const recordBackup = vi.fn();
    const recordVerified = vi.fn();
    const result = await runNativeAutoExport(
      { snapshot: photoSnapshot([700_000, 1_800_000, 5]), snapshotAt: 11, preferences: PREFERENCE_DEFAULTS },
      { now: () => 17, scheduled: true, recordBackup, recordVerified }
    );
    expect(result).toEqual({ outcome: 'ok', writtenAt: 12345 });
    expect(recordBackup).toHaveBeenCalledWith(11);
    expect(recordVerified).toHaveBeenCalledTimes(1);
    expect(recordVerified).toHaveBeenCalledWith(expect.any(Number));
  });

  test('an archive that does not open fails the backup and is never delivered or stamped', async () => {
    // The packing key and the reading key differ, as a bad derivation would make them.
    vi.mocked(nativeAutoExport.deriveKey)
      .mockResolvedValueOnce({ key: btoa('01234567890123456789012345678901') })
      .mockResolvedValue({ key: btoa('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345') });
    const recordBackup = vi.fn();
    const recordVerified = vi.fn();
    const result = await runNativeAutoExport(
      { snapshot: photoSnapshot([300_000]), preferences: PREFERENCE_DEFAULTS },
      { scheduled: true, recordBackup, recordVerified }
    );
    expect(result).toEqual({ outcome: 'failed', reason: 'verification-failed' });
    expect(nativeAutoExport.finishBackup).not.toHaveBeenCalled();
    expect(recordBackup).not.toHaveBeenCalled();
    expect(recordVerified).not.toHaveBeenCalled();
  });

  test('native refusing the bytes leaves last verified alone', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockRejectedValue(new Error('verification-failed'));
    const recordVerified = vi.fn();
    const result = await runNativeAutoExport(
      { snapshot, preferences: PREFERENCE_DEFAULTS },
      { scheduled: true, recordBackup: vi.fn(), recordVerified }
    );
    expect(result.outcome).toBe('failed');
    expect(recordVerified).not.toHaveBeenCalled();
  });

  test('a staged backup is not stamped verified', async () => {
    vi.mocked(nativeAutoExport.finishBackup).mockResolvedValue({ writtenAt: null, staged: true });
    const recordVerified = vi.fn();
    expect(await runNativeAutoExport(
      { snapshot, preferences: PREFERENCE_DEFAULTS },
      { scheduled: true, recordBackup: vi.fn(), recordVerified }
    )).toEqual({ outcome: 'staged' });
    expect(recordVerified).not.toHaveBeenCalled();
  });

  test('a pack stopped part way is cancelled, with nothing stamped and no stray rejection', async () => {
    const stray: unknown[] = [];
    const noted = (reason: unknown) => stray.push(reason);
    process.on('unhandledRejection', noted);
    try {
      const stop = new AbortController();
      const recordVerified = vi.fn();
      vi.mocked(nativeAutoExport.appendBackup).mockImplementationOnce(async () => { stop.abort(); });
      const result = await runNativeAutoExport(
        { snapshot: photoSnapshot([900_000]), preferences: PREFERENCE_DEFAULTS },
        { recordBackup: vi.fn(), recordVerified, watch: { signal: stop.signal } }
      );
      expect(result.outcome).toBe('cancelled');
      expect(recordVerified).not.toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(stray).toEqual([]);
    } finally {
      process.off('unhandledRejection', noted);
    }
  });

  test('a wrong key stops the run early instead of sending the whole archive first', async () => {
    const sizes = [4_000_000, 4_000_000, 4_000_000];
    await runNativeAutoExport(
      { snapshot: photoSnapshot(sizes), preferences: PREFERENCE_DEFAULTS },
      { recordBackup: vi.fn() }
    );
    const whole = vi.mocked(nativeAutoExport.appendBackup).mock.calls.length;
    vi.mocked(nativeAutoExport.appendBackup).mockClear();
    vi.mocked(nativeAutoExport.deriveKey)
      .mockResolvedValueOnce({ key: btoa('01234567890123456789012345678901') })
      .mockResolvedValue({ key: btoa('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345') });
    const result = await runNativeAutoExport(
      { snapshot: photoSnapshot(sizes), preferences: PREFERENCE_DEFAULTS },
      { scheduled: true, recordBackup: vi.fn() }
    );
    expect(result).toEqual({ outcome: 'failed', reason: 'verification-failed' });
    expect(vi.mocked(nativeAutoExport.appendBackup).mock.calls.length).toBeLessThan(whole);
  });

  test('an archive that opens but would not restore is delivered and recorded, never stamped', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refused: ArchiveSnapshot = {
      ...photoSnapshot([300_000]),
      journal: { ...emptyArchiveJournal(), notASection: [] } as unknown as ArchiveSnapshot['journal']
    };
    const recordBackup = vi.fn();
    const recordVerified = vi.fn();
    const result = await runNativeAutoExport(
      { snapshot: refused, snapshotAt: 11, preferences: PREFERENCE_DEFAULTS },
      { now: () => 17, scheduled: true, recordBackup, recordVerified }
    );
    expect(result).toEqual({ outcome: 'ok', writtenAt: 12345 });
    expect(nativeAutoExport.finishBackup).toHaveBeenCalledTimes(1);
    expect(recordBackup).toHaveBeenCalledWith(11);
    expect(recordVerified).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('would not restore'), expect.anything());
    warn.mockRestore();
  });

});
