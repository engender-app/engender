/* Backups to a picked folder on the real platform: "Back up now", and the five-backup
   retention the schedule relies on.

   The browser's folder picker is a system dialog no script can drive. The origin private
   file system hands out the same kind of directory handle, so it stands in for a picked
   folder here: the archive is packed from a journal on the real encrypted driver, written
   through the handle's own writable stream, read back and opened, and the handle survives
   a trip through IndexedDB as the export screen keeps it. The permission prompt itself
   cannot be scripted and is checked by hand. */

import { boot } from '../../src/lib/data/sqlite/boot.ts';
import { createEncryptedWebSqlite } from '../../src/lib/data/sqlite/mc-driver.ts';
import { openJournal } from '../../src/lib/data/journal/journal.ts';
import { opfsPhotoFiles } from '../../src/lib/data/photos/opfs-file-store.ts';
import { encryptedFileStore } from '../../src/lib/data/photos/encrypted-file-store.ts';
import { freshOrigin, PROBE_DATA_KEY } from './fresh-origin.ts';
import { PREFERENCE_DEFAULTS } from '../../src/lib/data/prefs/catalogue.ts';
import { openArchive } from '../../src/lib/data/archive/pack.ts';
import { blobBytes } from '../../src/lib/data/archive/pick.ts';
import { folderAccess, runWebFolderBackup, type BackupFolder } from '../../src/lib/data/archive/web-folder-backup.ts';
import {
  forgetBackupDestination,
  loadBackupDestination,
  recordBackupFailure,
  recordBackupSuccess,
  saveBackupDestination
} from '../../src/lib/data/archive/web-backup-destination.ts';
import { publish } from '../probe-handshake.mjs';

const NAME = 'web-folder-backup-probe';
const PASSWORD = 'the saved backup password';

async function run() {
  await freshOrigin();
  await forgetBackupDestination();
  const result: Record<string, unknown> = {};

  const files = encryptedFileStore(opfsPhotoFiles('web-folder-backup-photos'), PROBE_DATA_KEY);
  const { driver, fileOps } = createEncryptedWebSqlite('web-folder-backup.sqlite3', PROBE_DATA_KEY);
  const booted = await boot({ createDriver: () => driver, fileOps });
  if (booted.phase === 'error') throw booted.error;
  const journal = openJournal(booted.driver, files);
  await journal.reconcileBuiltIns();
  const entryId = await journal.entries.upsertEntry({ epochDay: 20000, mood: 4, note: 'w folderze' });
  await journal.photos.attach({ entryId }, { full: new Uint8Array(300_000).fill(9), thumb: new Uint8Array(900).fill(3) });
  await journal.archive.setBackupPassword(PASSWORD);

  const root = await navigator.storage.getDirectory();
  const folder = (await root.getDirectoryHandle('picked-backups', { create: true })) as unknown as BackupFolder;
  result.access = await folderAccess(folder);

  // Kept the way the export screen keeps it, then read back out of IndexedDB.
  await saveBackupDestination(folder);
  const kept = await loadBackupDestination();
  result.keptName = kept?.folder.name ?? null;

  const recorded: number[] = [];
  const password = await journal.archive.readBackupPassword();
  const backup = await runWebFolderBackup(
    { snapshot: await journal.archive.snapshot(), snapshotAt: 1_765_000_000_000, preferences: { ...PREFERENCE_DEFAULTS, name: 'Nina' } },
    { folder: kept!.folder, password: password!, recordBackup: (at) => recorded.push(at) }
  );
  result.backup = backup;
  result.recorded = recorded;
  if (backup.outcome === 'ok') {
    await recordBackupSuccess(kept!, backup.writtenAt, backup.written);
    result.lastSuccessAt = (await loadBackupDestination())?.lastSuccessAt ?? null;
  }

  const names: string[] = [];
  for await (const name of (root as unknown as { keys(): AsyncIterableIterator<string> }).keys()) names.push(name);
  const listed: string[] = [];
  const picked = await root.getDirectoryHandle('picked-backups');
  for await (const name of (picked as unknown as { keys(): AsyncIterableIterator<string> }).keys()) listed.push(name);
  result.listed = listed;

  // The file in the folder opens with the saved password, photo and all.
  const file = await (await picked.getFileHandle(listed[0])).getFile();
  const opened = await openArchive(blobBytes(file), PASSWORD);
  let photos = 0;
  for await (const _ of opened.files) photos += 1;
  result.opened = { entries: opened.payload.journal.entries.length, note: opened.payload.journal.entries[0]?.note, photos };
  result.passwordInPayload = JSON.stringify(opened.payload).includes(PASSWORD);

  /* Six more on the real handle, a week apart, with a file this installation did not write
     already there: five of its own stay, and the other file is untouched. The list and a
     failure go through IndexedDB as the scheduler keeps them. */
  const foreign = 'auto-journal-2026-01-01-20260101T090000Z.gnd';
  const foreignWritable = await (await picked.getFileHandle(foreign, { create: true })).createWritable();
  await foreignWritable.write(new Uint8Array([7, 7, 7]));
  await foreignWritable.close();
  let record = (await loadBackupDestination())!;
  for (let week = 0; week < 6; week++) {
    const next = await runWebFolderBackup(
      { snapshot: await journal.archive.snapshot(), preferences: { ...PREFERENCE_DEFAULTS, name: 'Nina' } },
      {
        folder: record.folder,
        password: password!,
        written: record.written,
        now: () => Date.UTC(2026, 11, 7 + week * 7, 12),
        recordBackup: () => {}
      }
    );
    if (next.outcome !== 'ok') throw new Error(`retention run ${week}: ${next.outcome}`);
    record = await recordBackupSuccess(record, next.writtenAt, next.written);
  }
  record = await recordBackupFailure(record, 'lost-access', 1_765_100_000_000);
  const reread = (await loadBackupDestination())!;
  const afterSix: string[] = [];
  for await (const name of (picked as unknown as { keys(): AsyncIterableIterator<string> }).keys()) afterSix.push(name);
  result.retention = {
    listed: afterSix.sort(),
    written: [...reread.written].sort(),
    foreignBytes: [...new Uint8Array(await (await (await picked.getFileHandle(foreign)).getFile()).arrayBuffer())],
    lastFailure: reread.lastFailure
  };

  await forgetBackupDestination();
  result.afterForget = await loadBackupDestination();
  await booted.driver.close();
  publish(NAME, result);
}

run().catch((err) => publish(NAME, { error: String(err?.stack ?? err) }));
