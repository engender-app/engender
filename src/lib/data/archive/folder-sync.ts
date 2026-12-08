/* After unlock, merge another device's newer archive from the backup folder via the same
   journal.archive.merge as manual import (ADR-0098), through merge-archive.ts. On Android FolderArchives.java picks
   the file, skipping this device's exports and files already tried, and the key is derived
   in the plugin so the saved password stays there. The web build picks its file in
   web-folder-sync.ts and comes through the same mergeArchive, so both have one Merge path. */

import { platform } from '../../platform';
import { spaceShortage } from '../spaceShortage';
import type { KeyDerivation } from './pack';
import type { RestoreContents } from '../journal/restore';
import { mergeArchive } from './merge-archive';
import { nativeAutoExport, type AutoExportStatus, type FolderSyncOutcome } from './native-auto-export-bridge';

export interface FolderSyncDeps {
  /** Archive Merge, the import screen's own (journal.archive.merge). */
  merge(contents: RestoreContents): Promise<void>;
  /** The staged copy's bytes. On Android a fetch from the local server. */
  read(path: string): AsyncIterable<Uint8Array>;
  /** Stops the sync before it writes. Once Merge has begun it finishes:
      Merge has no rollback part way through. */
  signal?: AbortSignal;
}

export type FolderSyncResult =
  | { outcome: 'none' }
  | { outcome: FolderSyncOutcome; modifiedAt: number };

const fromBase64 = (text: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const BASE64_CHUNK = 0x8000;
const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  }
  return btoa(binary);
};

const savedPassword: KeyDerivation = async (salt, kdf) => {
  const { key } = await nativeAutoExport.deriveKey({ salt: toBase64(salt), kdf });
  if (!key) throw new Error('no-password');
  return fromBase64(key);
};

/* Backups an older build sealed from the password exactly as saved. */
const savedPasswordAsSaved: KeyDerivation = async (salt, kdf) => {
  const { key } = await nativeAutoExport.deriveKey({ salt: toBase64(salt), kdf, raw: true });
  if (!key) throw new Error('no-password');
  return fromBase64(key);
};

/** Whether this device would look in the folder at all. */
export function folderSyncReady(status: Pick<AutoExportStatus, 'folderSync' | 'destinationUri' | 'hasPassword'>): boolean {
  return !!status.folderSync && !!status.destinationUri && status.hasPassword;
}

export async function runFolderSync(status: AutoExportStatus, deps: FolderSyncDeps): Promise<FolderSyncResult> {
  if (platform() !== 'android' || !folderSyncReady(status)) return { outcome: 'none' };
  deps.signal?.throwIfAborted();
  let staged: Awaited<ReturnType<typeof nativeAutoExport.stageFolderArchive>>;
  try {
    staged = await nativeAutoExport.stageFolderArchive();
  } catch (error) {
    /* Copying the archive out of the folder can fill the device before Merge starts
       (finding 2), and that used to reach only the console. Nothing was staged, so there is
       no position to keep: the outcome is recorded for the settings line, at 0. */
    if (spaceShortage(error) !== 'device') throw error;
    console.error('folder sync could not copy an archive', error);
    await nativeAutoExport.finishFolderArchive({ modifiedAt: 0, outcome: 'no-space' })
      .catch((failure: unknown) => console.error('folder sync could not record its outcome', failure));
    return { outcome: 'no-space', modifiedAt: 0 };
  }
  if (!staged.path || staged.modifiedAt == null) return { outcome: 'none' };
  const modifiedAt = staged.modifiedAt;

  let outcome: FolderSyncOutcome | 'cancelled' = 'cancelled';
  try {
    outcome = await mergeArchive(deps.read(staged.path), savedPassword, deps, savedPasswordAsSaved);
    return { outcome, modifiedAt };
  } finally {
    await nativeAutoExport.finishFolderArchive({ modifiedAt, outcome })
      .catch((error: unknown) => console.error('folder sync could not record its outcome', error));
  }
}

/** A staged file as byte pieces, fetched from Capacitor's local server
    rather than through the bridge, which turns bytes into a JSON string
    (native-file-store.ts). */
export async function* localFileBytes(url: string): AsyncGenerator<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error('folder-archive-unreadable');
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}
