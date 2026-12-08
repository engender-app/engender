/* "Back up now" into a folder the person picked, in a browser with the folder picker
   (Chrome and Edge). The web half of native-auto-export.ts, with the same idea of done: the
   archive is written, read back byte for byte, and opened with the saved backup password
   before it counts as a backup. Android does the last two natively (DeliveredBackup.java);
   here both run in the page.

   The folder rule (web-scheduled-backups spec): the app writes only when the browser
   already grants the folder. Nothing here asks for the permission. A click that wants to
   ask does so itself, through askFolderAccess, before it calls this. */

import type { PreferenceValues } from '../prefs/catalogue';
import type { ArchiveSnapshot } from '../journal/archive';
import { ARCHIVE_FILE_EXTENSION } from './container';
import { backupFileName } from './deliver';
import { packArchive, type PackWatch } from './pack';
import { portablePreferences } from './payload';
import { blobBytes } from './pick';

/** The part of a picked folder's handle (FileSystemDirectoryHandle) this uses. Spelled out
    because TypeScript's DOM lib has no permission methods on it yet, and so the Node tier can
    stand in a folder of its own. */
export interface BackupFolder {
  readonly name: string;
  queryPermission(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(descriptor: { mode: 'readwrite' }): Promise<PermissionState>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<BackupFile>;
  removeEntry(name: string): Promise<void>;
  /** What the folder holds. Folder sync lists it; a file's modification time comes from
      its getFile(). */
  values(): AsyncIterable<{ readonly kind: 'file' | 'directory'; readonly name: string }>;
}

interface BackupFile {
  createWritable(): Promise<{
    write(piece: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  getFile(): Promise<File>;
}

export type FolderAccess = 'granted' | 'lost';

const READWRITE = { mode: 'readwrite' } as const;

/** What the browser grants now, with no prompt. A folder that is gone reads as lost too. */
export async function folderAccess(folder: BackupFolder): Promise<FolderAccess> {
  try {
    return (await folder.queryPermission(READWRITE)) === 'granted' ? 'granted' : 'lost';
  } catch {
    return 'lost';
  }
}

/** Asks the browser for the folder again. Only ever from a click: a prompt with no click
    behind it is what the folder rule forbids, and the browser refuses one anyway. */
export async function askFolderAccess(folder: BackupFolder): Promise<FolderAccess> {
  try {
    return (await folder.requestPermission(READWRITE)) === 'granted' ? 'granted' : 'lost';
  } catch {
    return 'lost';
  }
}

interface WebFolderBackupSource {
  snapshot: ArchiveSnapshot;
  /** When the snapshot was taken. The backup's age is the journal's, as on Android. */
  snapshotAt?: number;
  preferences: PreferenceValues;
}

interface WebFolderBackupDeps {
  folder: BackupFolder;
  /** The saved backup password (journal/backupPassword.ts), never the export field's. */
  password: string;
  /** The backups this installation wrote into the folder and verified, oldest first. Only
      these are ever deleted to keep the newest five. */
  written?: readonly string[];
  now?(): number;
  recordBackup(at: number): void;
  watch?: PackWatch;
}

type WebFolderBackupResult =
  | { outcome: 'ok'; writtenAt: number; fileName: string; written: string[] }
  | { outcome: 'lost-access' }
  | { outcome: 'cancelled' }
  | { outcome: 'failed'; reason: string };

/* A permission withdrawn, or the folder itself gone, part way through. */
const LOST_ACCESS = new Set(['NotAllowedError', 'SecurityError', 'NotFoundError']);

export async function runWebFolderBackup(
  source: WebFolderBackupSource,
  deps: WebFolderBackupDeps
): Promise<WebFolderBackupResult> {
  if ((await folderAccess(deps.folder)) !== 'granted') return { outcome: 'lost-access' };

  const writtenAt = deps.now?.() ?? Date.now();
  const fileName = backupFileName(writtenAt);
  let created = false;
  try {
    deps.watch?.signal?.throwIfAborted();
    const body = packArchive(
      {
        journal: source.snapshot.journal,
        preferences: portablePreferences(source.preferences),
        files: source.snapshot.files,
        readFile: source.snapshot.readFile
      },
      deps.password,
      undefined,
      deps.watch
    );
    const { createSHA256 } = await import('hash-wasm');
    const written = await createSHA256();
    const file = await deps.folder.getFileHandle(fileName, { create: true });
    created = true;
    const writable = await file.createWritable();
    let byteLength = 0;
    try {
      for await (const piece of body) {
        written.update(piece);
        await writable.write(piece);
        byteLength += piece.length;
      }
      deps.watch?.signal?.throwIfAborted();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
    await writable.close();

    // Read back: the bytes in the folder are the ones written, and they open.
    const stored = await file.getFile();
    const readBack = await createSHA256();
    for await (const piece of blobBytes(stored)) readBack.update(piece);
    if (stored.size !== byteLength || readBack.digest('hex') !== written.digest('hex')) {
      throw new Error('verification-failed');
    }
    const { verifyArchive } = await import('../journal/restore');
    await verifyArchive(blobBytes(stored), deps.password);

    deps.recordBackup(source.snapshotAt ?? writtenAt);
    const kept = await keepNewest(deps.folder, [...(deps.written ?? []).filter((name) => name !== fileName), fileName]);
    return { outcome: 'ok', writtenAt, fileName, written: kept };
  } catch (error) {
    if (created) await deps.folder.removeEntry(fileName).catch(() => {});
    const name = (error as Error)?.name;
    if (name === 'AbortError') return { outcome: 'cancelled' };
    if (LOST_ACCESS.has(name)) return { outcome: 'lost-access' };
    return { outcome: 'failed', reason: (error as Error)?.message || 'web-folder-backup-failed' };
  }
}

/** How many verified backups of its own the folder keeps, as on Android (BackupRetention.java). */
const KEEP = 5;

/* Android's retention rule: newest first, only names this installation wrote and verified,
   and only automatic archive names (`backup-auto-`, or `auto-` from before the rename). A
   name the folder no longer holds leaves the list; one that cannot be read either way stays, uncounted, since nothing proves it gone. A failure
   here never undoes the backup that was just verified. */
async function keepNewest(folder: BackupFolder, written: string[]): Promise<string[]> {
  const kept = [...written];
  let retained = 0;
  for (let i = kept.length - 1; i >= 0; i--) {
    const name = kept[i];
    if (!/^(backup-)?auto-/.test(name) || !name.endsWith(ARCHIVE_FILE_EXTENSION)) continue;
    try {
      await folder.getFileHandle(name);
    } catch (error) {
      if ((error as Error)?.name === 'NotFoundError') kept.splice(i, 1);
      continue;
    }
    if (++retained <= KEEP) continue;
    try {
      await folder.removeEntry(name);
      kept.splice(i, 1);
    } catch {
      // Left in the list, to be tried again after the next backup.
    }
  }
  return kept;
}
