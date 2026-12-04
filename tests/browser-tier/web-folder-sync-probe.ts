/* Folder sync on the web, on the real platform. An OPFS directory handle stands in for the
   picked folder, as in web-folder-backup-probe.ts.

   First, what the rule rests on: a kept directory handle lists its files, and each file
   says when it was last modified. */

import { freshOrigin } from './fresh-origin.ts';
import { forgetBackupDestination, loadBackupDestination, saveBackupDestination } from '../../src/lib/data/archive/web-backup-destination.ts';
import type { BackupFolder } from '../../src/lib/data/archive/web-folder-backup.ts';
import { publish } from '../probe-handshake.mjs';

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
  publish(NAME, result);
}

run().catch((err) => publish(NAME, { error: String(err?.stack ?? err) }));
