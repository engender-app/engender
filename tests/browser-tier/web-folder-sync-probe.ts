/* Folder sync on the web, on the real platform. An OPFS directory handle stands in for the
   picked folder, as in web-folder-backup-probe.ts.

   First, what the rule rests on: a kept directory handle lists its files, and each file
   says when it was last modified. Then the sync itself, between two journals on the real
   encrypted driver: one stands for a phone whose archive lands in the folder, the other is
   this browser's. */

import { freshOrigin, PROBE_DATA_KEY } from './fresh-origin.ts';
import {
  forgetBackupDestination,
  loadBackupDestination,
  loadFolderSync,
  recordBackupSuccess,
  recordFolderSyncOutcome,
  saveBackupDestination,
  setFolderSyncEnabled
} from '../../src/lib/data/archive/web-backup-destination.ts';
import { runWebFolderBackup, type BackupFolder } from '../../src/lib/data/archive/web-folder-backup.ts';
import { runWebFolderSync } from '../../src/lib/data/archive/web-folder-sync.ts';
import { boot } from '../../src/lib/data/sqlite/boot.ts';
import { createEncryptedWebSqlite } from '../../src/lib/data/sqlite/mc-driver.ts';
import { openJournal } from '../../src/lib/data/journal/journal.ts';
import { opfsPhotoFiles } from '../../src/lib/data/photos/opfs-file-store.ts';
import { encryptedFileStore } from '../../src/lib/data/photos/encrypted-file-store.ts';
import { PREFERENCE_DEFAULTS } from '../../src/lib/data/prefs/catalogue.ts';
import { collect } from '../../src/lib/data/archive/container.ts';
import { openArchive, packArchive } from '../../src/lib/data/archive/pack.ts';
import { portablePreferences } from '../../src/lib/data/archive/payload.ts';
import { blobBytes } from '../../src/lib/data/archive/pick.ts';
import { publish } from '../probe-handshake.mjs';

const PASSWORD = 'the shared backup password';
const PHONE = 'auto-phone-journal-2026-12-04-20261204T080000Z.gnd';

async function device(name: string) {
  const files = encryptedFileStore(opfsPhotoFiles(`${name}-photos`), PROBE_DATA_KEY);
  const { driver, fileOps } = createEncryptedWebSqlite(`${name}.sqlite3`, PROBE_DATA_KEY);
  const booted = await boot({ createDriver: () => driver, fileOps });
  if (booted.phase === 'error') throw booted.error;
  const journal = openJournal(booted.driver, files);
  await journal.reconcileBuiltIns();
  return { driver: booted.driver, journal };
}

const notes = async (journal: Awaited<ReturnType<typeof device>>['journal']) =>
  (await journal.archive.snapshot()).journal.entries.map((entry) => entry.note).sort();

const NAME = 'web-folder-sync-probe';

async function write(folder: FileSystemDirectoryHandle, name: string, bytes: Uint8Array) {
  const writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
  await writable.write(bytes as Uint8Array<ArrayBuffer>);
  await writable.close();
}

async function run() {
  await freshOrigin();
  await forgetBackupDestination();
  const result: Record<string, unknown> = {};

  const root = await navigator.storage.getDirectory();
  const picked = await root.getDirectoryHandle('synced-folder', { create: true });
  await write(picked, 'first.gnd', new Uint8Array([1, 2, 3]));
  await new Promise((resolve) => setTimeout(resolve, 30));
  await write(picked, 'second.gnd', new Uint8Array([4, 5]));
  await picked.getDirectoryHandle('a-subfolder', { create: true });

  // Kept as the export screen keeps it, then listed through the kept handle.
  await saveBackupDestination(picked as unknown as BackupFolder);
  const kept = (await loadBackupDestination())!.folder as unknown as FileSystemDirectoryHandle;
  const listing: { name: string; kind: string; size?: number; lastModified?: number }[] = [];
  for await (const handle of (kept as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    if (handle.kind !== 'file') {
      listing.push({ name: handle.name, kind: handle.kind });
      continue;
    }
    const file = await (handle as FileSystemFileHandle).getFile();
    listing.push({ name: handle.name, kind: handle.kind, size: file.size, lastModified: file.lastModified });
  }
  result.listing = listing.sort((a, b) => a.name.localeCompare(b.name));
  result.now = Date.now();
  await forgetBackupDestination();

  /* The sync. The phone's journal has an entry this browser's lacks; its archive comes from
     the same packer and lands under a name this browser never wrote. */
  const phone = await device('sync-phone');
  const browser = await device('sync-browser');
  await phone.journal.entries.upsertEntry({ epochDay: 20000, mood: 4, note: 'z telefonu' });
  await browser.journal.entries.upsertEntry({ epochDay: 20001, mood: 3, note: 'z przeglądarki' });
  await browser.journal.archive.setBackupPassword(PASSWORD);
  const shared = await root.getDirectoryHandle('shared-folder', { create: true });
  const snapshot = await phone.journal.archive.snapshot();
  await write(shared, PHONE, await collect(packArchive({
    journal: snapshot.journal,
    preferences: portablePreferences(PREFERENCE_DEFAULTS),
    files: snapshot.files,
    readFile: snapshot.readFile
  }, PASSWORD)));

  result.syncDefault = await loadFolderSync();
  let destination = await saveBackupDestination(shared as unknown as BackupFolder);
  await setFolderSyncEnabled(true);

  // This browser's own backup lands in the folder first; it is never merged back.
  const own = await runWebFolderBackup(
    { snapshot: await browser.journal.archive.snapshot(), preferences: { ...PREFERENCE_DEFAULTS, name: 'Nina' } },
    { folder: destination.folder, password: PASSWORD, recordBackup: () => {} }
  );
  if (own.outcome !== 'ok') throw new Error(`own backup: ${own.outcome}`);
  destination = await recordBackupSuccess(destination, own.writtenAt, own.written);

  const syncOnce = async () => {
    const kept = (await loadBackupDestination())!;
    const sync = await loadFolderSync();
    const outcome = await runWebFolderSync(kept.folder, {
      own: kept.written,
      position: sync.position,
      password: (await browser.journal.archive.readBackupPassword())!,
      merge: (contents) => browser.journal.archive.merge(contents)
    });
    if (outcome.outcome !== 'none' && outcome.outcome !== 'lost-access')
      await recordFolderSyncOutcome(sync.pickedAt, outcome.position, { outcome: outcome.outcome, at: Date.now() });
    return outcome;
  };
  const first = await syncOnce();
  result.firstSync = { outcome: first.outcome, name: 'name' in first ? first.name : null };
  result.notesAfter = await notes(browser.journal);
  result.secondSync = (await syncOnce()).outcome;
  result.syncKept = await loadFolderSync();

  // What a backup written now carries: nothing of folder sync.
  const after = await runWebFolderBackup(
    { snapshot: await browser.journal.archive.snapshot(), preferences: { ...PREFERENCE_DEFAULTS, name: 'Nina' } },
    { folder: destination.folder, password: PASSWORD, written: destination.written, recordBackup: () => {} }
  );
  if (after.outcome !== 'ok') throw new Error(`second backup: ${after.outcome}`);
  const opened = await openArchive(blobBytes(await (await shared.getFileHandle(after.fileName)).getFile()), PASSWORD);
  const payloadText = JSON.stringify(opened.payload);
  result.syncInArchive = /folder-?sync|folderSync|"tried"|"through"/i.test(payloadText) || payloadText.includes(PHONE);

  // Another folder starts the position over and keeps the switch.
  const other = await root.getDirectoryHandle('another-folder', { create: true });
  await saveBackupDestination(other as unknown as BackupFolder);
  result.afterNewFolder = await loadFolderSync();
  // A sync of the old folder that ends after the pick, with the switch turned off meanwhile.
  await setFolderSyncEnabled(false);
  await recordFolderSyncOutcome(result.syncKept ? (result.syncKept as { pickedAt: number }).pickedAt : 0, { through: 999, tried: ['late.gnd'] }, { outcome: 'merged', at: 1 });
  result.afterLateOutcome = await loadFolderSync();

  await forgetBackupDestination();
  result.afterForget = await loadFolderSync();
  await phone.driver.close();
  await browser.driver.close();
  publish(NAME, result);
}

run().catch((err) => publish(NAME, { error: String(err?.stack ?? err) }));
