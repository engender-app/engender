/* Folder sync on the web build, in Chrome and Edge (ADR-0099 as revised by ticket
   web-scheduled-backups/05). Android's rule, in the browser: among the archives in the
   picked folder that this installation did not write, the newest one modified after the
   last one tried is opened with the saved backup password and merged through the import
   screen's own Merge (merge-archive.ts, as Android's folder-sync.ts). FolderArchives.java holds the same rule
   for Android; the two are kept in step by hand.

   The folder rule holds: this reads the folder only while the browser already grants it,
   and never asks. */

import { ARCHIVE_FILE_EXTENSION, LEGACY_ARCHIVE_FILE_EXTENSION } from './container';
import { mergeArchive } from './merge-archive';
import type { FolderSyncOutcome } from './android-auto-export-bridge';
import type { RestoreContents } from '../journal/restore';
import { blobBytes } from './pick';
import { folderAccess, type BackupFolder } from './web-folder-backup';

/** How far through the folder sync has got: the modification time of the last archive
    tried, and the names already tried at that time, so a twin written in the same
    millisecond is still taken next time. */
export interface SyncPosition {
  through: number;
  tried: string[];
}

export const NO_POSITION: SyncPosition = Object.freeze({ through: 0, tried: [] }) as SyncPosition;

interface WebFolderSyncDeps {
  /** The backups this installation wrote into the folder: never merged back. */
  own: readonly string[];
  position: SyncPosition;
  /** The saved backup password (journal/backupPassword.ts). */
  password: string;
  /** Archive Merge, the import screen's own (journal.archive.merge). */
  merge(contents: RestoreContents): Promise<void>;
  /** Stops the sync before Merge begins. Once Merge has begun it finishes. */
  signal?: AbortSignal;
}

export type WebFolderSyncResult =
  | { outcome: 'none' }
  | { outcome: 'lost-access' }
  | { outcome: FolderSyncOutcome; name: string; modifiedAt: number; position: SyncPosition };

const isArchiveName = (name: string) =>
  name.endsWith(ARCHIVE_FILE_EXTENSION) || name.endsWith(LEGACY_ARCHIVE_FILE_EXTENSION);

/* A permission withdrawn, or the folder gone, while it was being listed or read. */
const LOST_ACCESS = new Set(['NotAllowedError', 'SecurityError', 'NotFoundError']);

interface Candidate {
  name: string;
  modifiedAt: number;
  file: File;
}

/* FolderArchives.newest: archives only, not empty, not this installation's own, not older
   than the position, and not one already tried at it. */
async function newest(folder: BackupFolder, own: readonly string[], position: SyncPosition): Promise<Candidate | null> {
  let found: Candidate | null = null;
  for await (const entry of folder.values()) {
    if (entry.kind !== 'file' || !isArchiveName(entry.name) || own.includes(entry.name)) continue;
    const file = await (await folder.getFileHandle(entry.name)).getFile();
    if (file.size <= 0) continue;
    const at = file.lastModified;
    if (at < position.through) continue;
    if (at === position.through && position.tried.includes(entry.name)) continue;
    if (!found || at > found.modifiedAt) found = { name: entry.name, modifiedAt: at, file };
  }
  return found;
}

/* FolderArchives.after: where the position goes once an archive ends. Running out of space
   leaves it where it was, so the same archive is tried again; every other outcome moves
   past it, so an archive that would not open is reported once. */
function positionAfter(before: SyncPosition, modifiedAt: number, name: string, outcome: FolderSyncOutcome): SyncPosition {
  if (outcome === 'no-space') return before;
  const through = Math.max(modifiedAt, before.through);
  const tried = through === before.through ? [...before.tried] : [];
  if (through === modifiedAt) tried.push(name);
  return { through, tried: tried.sort() };
}

export async function runWebFolderSync(folder: BackupFolder, deps: WebFolderSyncDeps): Promise<WebFolderSyncResult> {
  if ((await folderAccess(folder)) !== 'granted') return { outcome: 'lost-access' };
  deps.signal?.throwIfAborted();
  let candidate: Candidate | null;
  try {
    candidate = await newest(folder, deps.own, deps.position);
  } catch (error) {
    if (LOST_ACCESS.has((error as Error)?.name)) return { outcome: 'lost-access' };
    throw error;
  }
  if (!candidate) return { outcome: 'none' };
  deps.signal?.throwIfAborted();

  const outcome = await mergeArchive(blobBytes(candidate.file), deps.password, deps);
  // A read the browser stopped part way is the folder's state, not the archive's: not moved past.
  if (outcome === 'failed' && (await folderAccess(folder)) !== 'granted') return { outcome: 'lost-access' };
  return {
    outcome,
    name: candidate.name,
    modifiedAt: candidate.modifiedAt,
    position: positionAfter(deps.position, candidate.modifiedAt, candidate.name, outcome)
  };
}
