/* "Back up now" to a picked folder on the web. A stand-in folder with the browser's
   directory-handle surface, here in Node; the browser tier repeats the write on a real
   OPFS handle (tests/browser-tier/web-folder-backup-probe.ts). */

import { describe, expect, test } from 'vitest';
import { PREFERENCE_DEFAULTS } from '../prefs/catalogue.ts';
import type { ArchiveSnapshot } from '../journal/archive.ts';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import { openArchive } from './pack.ts';
import { folderAccess, runWebFolderBackup } from './web-folder-backup.ts';
import { memoryFolder } from './test-support/memory-folder.ts';

const PASSWORD = 'the saved backup password';

const snapshot: ArchiveSnapshot = {
  journal: { ...emptyArchiveJournal() },
  files: [],
  readFile: async () => {
    throw new Error('no files');
  }
};

async function* oneShot(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

const source = { snapshot, snapshotAt: 1_700_000_000_000, preferences: { ...PREFERENCE_DEFAULTS, name: 'Alicja' } };

describe('runWebFolderBackup', () => {
  test('writes an archive the saved password opens, and records the backup', async () => {
    const { folder, files, asked } = memoryFolder();
    const recorded: number[] = [];
    const result = await runWebFolderBackup(source, {
      folder,
      password: PASSWORD,
      now: () => 1_700_000_100_000,
      recordBackup: (at) => recorded.push(at)
    });

    // Named as Android names its backups: export name, then the time it was written.
    const named = /^auto-alicja-journal-\d{4}-\d{2}-\d{2}-20231114T221500Z\.gnd$/;
    expect(result).toEqual({
      outcome: 'ok',
      writtenAt: 1_700_000_100_000,
      fileName: expect.stringMatching(named),
      written: [expect.stringMatching(named)]
    });
    expect([...files.keys()]).toEqual([expect.stringMatching(named)]);
    const opened = await openArchive(oneShot(files.values().next().value!), PASSWORD);
    expect(opened.payload.preferences.name).toBe('Alicja');
    // Backup age describes the captured journal, as on Android.
    expect(recorded).toEqual([source.snapshotAt]);
    expect(asked).not.toContain('request');
  });

  test('without the browser granting the folder it writes nothing and never asks', async () => {
    for (const permission of ['prompt', 'denied'] as const) {
      const { folder, files, asked } = memoryFolder({ permission });
      const recorded: number[] = [];
      const result = await runWebFolderBackup(source, { folder, password: PASSWORD, recordBackup: (at) => recorded.push(at) });
      expect(result).toEqual({ outcome: 'lost-access' });
      expect(files.size).toBe(0);
      expect(recorded).toEqual([]);
      expect(asked).toEqual(['query']);
    }
  });

  test('a permission taken away part way is the lost-access state, with nothing left behind', async () => {
    const { folder, files } = memoryFolder({ revokeOnWrite: true });
    const result = await runWebFolderBackup(source, { folder, password: PASSWORD, recordBackup: () => {} });
    expect(result).toEqual({ outcome: 'lost-access' });
    expect(files.size).toBe(0);
  });

  test('a file that does not read back as written is removed and not counted as a backup', async () => {
    const { folder, files } = memoryFolder({ garble: true });
    const recorded: number[] = [];
    const result = await runWebFolderBackup(source, { folder, password: PASSWORD, recordBackup: (at) => recorded.push(at) });
    expect(result.outcome).toBe('failed');
    expect(files.size).toBe(0);
    expect(recorded).toEqual([]);
  });

  test('stopping it is an answer, with nothing left in the folder', async () => {
    const { folder, files } = memoryFolder();
    const stop = new AbortController();
    stop.abort();
    const result = await runWebFolderBackup(source, {
      folder,
      password: PASSWORD,
      recordBackup: () => {},
      watch: { signal: stop.signal }
    });
    expect(result).toEqual({ outcome: 'cancelled' });
    expect(files.size).toBe(0);
  });
});

describe('keeping five backups', () => {
  test('after six backups the folder holds the five newest this installation wrote, and nothing else is touched', async () => {
    const { folder, files } = memoryFolder();
    // Another device's backup and a file of the person's own, both already in the folder.
    const theirs = 'auto-journal-2026-01-01-20260101T090000Z.gnd';
    const mine = 'holiday-photos.gnd';
    files.set(theirs, new Uint8Array([1, 2, 3]));
    files.set(mine, new Uint8Array([4, 5, 6]));

    let written: string[] = [];
    const names: string[] = [];
    for (let day = 0; day < 6; day++) {
      const result = await runWebFolderBackup(source, {
        folder,
        password: PASSWORD,
        written,
        now: () => Date.UTC(2026, 11, 1 + day * 7, 12),
        recordBackup: () => {}
      });
      if (result.outcome !== 'ok') throw new Error(result.outcome);
      names.push(result.fileName);
      written = result.written;
    }

    expect(written).toEqual(names.slice(1));
    expect([...files.keys()].sort()).toEqual([...names.slice(1), theirs, mine].sort());
    expect(files.get(theirs)).toEqual(new Uint8Array([1, 2, 3]));
    expect(files.get(mine)).toEqual(new Uint8Array([4, 5, 6]));
  });

  test('a backup the person deleted by hand leaves the list rather than being counted', async () => {
    const { folder, files } = memoryFolder();
    const gone = 'auto-alicja-journal-2026-11-01-20261101T120000Z.gnd';
    const result = await runWebFolderBackup(source, {
      folder,
      password: PASSWORD,
      written: [gone],
      now: () => Date.UTC(2026, 11, 1, 12),
      recordBackup: () => {}
    });
    if (result.outcome !== 'ok') throw new Error(result.outcome);
    expect(result.written).toEqual([result.fileName]);
    expect([...files.keys()]).toEqual([result.fileName]);
  });
});

describe('folderAccess', () => {
  test('reads the permission the browser already gives, and never asks for one', async () => {
    for (const [permission, access] of [['granted', 'granted'], ['prompt', 'lost'], ['denied', 'lost']] as const) {
      const { folder, asked } = memoryFolder({ permission });
      expect(await folderAccess(folder)).toBe(access);
      expect(asked).toEqual(['query']);
    }
  });
});
