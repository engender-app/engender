/* "Back up now" to a picked folder on the web. A stand-in folder with the browser's
   directory-handle surface, here in Node; the browser tier repeats the write on a real
   OPFS handle (tests/browser-tier/web-folder-backup-probe.ts). */

import { describe, expect, test } from 'vitest';
import { PREFERENCE_DEFAULTS } from '../prefs/catalogue.ts';
import type { ArchiveSnapshot } from '../journal/archive.ts';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import { openArchive } from './pack.ts';
import { folderAccess, runWebFolderBackup, type BackupFolder } from './web-folder-backup.ts';

const PASSWORD = 'the saved backup password';

const snapshot: ArchiveSnapshot = {
  journal: { ...emptyArchiveJournal() },
  files: [],
  readFile: async () => {
    throw new Error('no files');
  }
};

type Permission = 'granted' | 'prompt' | 'denied';

/** A folder in memory, with the permission a browser would answer and the ways a real one
    goes wrong: a write that lands different bytes, and a permission taken away part way. */
function memoryFolder(options: { permission?: Permission; garble?: boolean; revokeOnWrite?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const asked: string[] = [];
  let permission: Permission = options.permission ?? 'granted';
  const folder: BackupFolder = {
    name: 'Backups',
    async queryPermission() {
      asked.push('query');
      return permission;
    },
    async requestPermission() {
      asked.push('request');
      return permission;
    },
    async getFileHandle(name, { create } = {}) {
      if (permission !== 'granted') throw new DOMException('no access', 'NotAllowedError');
      if (!files.has(name) && !create) throw new DOMException('missing', 'NotFoundError');
      return {
        async createWritable() {
          const parts: Uint8Array[] = [];
          return {
            async write(piece: Uint8Array) {
              if (options.revokeOnWrite) {
                permission = 'prompt';
                throw new DOMException('no access', 'NotAllowedError');
              }
              parts.push(piece.slice());
            },
            async close() {
              const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
              let at = 0;
              for (const part of parts) {
                whole.set(part, at);
                at += part.length;
              }
              if (options.garble) whole[whole.length - 1] ^= 0xff;
              files.set(name, whole);
            },
            async abort() {}
          };
        },
        async getFile() {
          return new Blob([files.get(name) as Uint8Array<ArrayBuffer>]);
        }
      };
    },
    async removeEntry(name) {
      files.delete(name);
    }
  };
  return { folder, files, asked };
}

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
    expect(result).toEqual({ outcome: 'ok', writtenAt: 1_700_000_100_000, fileName: expect.stringMatching(named) });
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

describe('folderAccess', () => {
  test('reads the permission the browser already gives, and never asks for one', async () => {
    for (const [permission, access] of [['granted', 'granted'], ['prompt', 'lost'], ['denied', 'lost']] as const) {
      const { folder, asked } = memoryFolder({ permission });
      expect(await folderAccess(folder)).toBe(access);
      expect(asked).toEqual(['query']);
    }
  });
});
