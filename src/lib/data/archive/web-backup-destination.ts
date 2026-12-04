/* The web build's backup destination: the handle of the folder the person picked, and when
   a verified backup last landed in it.

   IndexedDB, not the journal's `pref` table, because a directory handle can only be kept
   by structured clone, and SQLite stores text. It belongs to this installation and travels
   in no Archive, as Android's destination lives in the plugin's own storage (ADR-0099). The
   handle names a folder and grants nothing by itself: the browser keeps the permission, and
   asks again when it has let it go. A reset deletes the database (boot.svelte.ts). */

import type { BackupFolder } from './web-folder-backup';
import type { SyncPosition } from './web-folder-sync';
import type { FolderSyncOutcome } from './android-auto-export-bridge';

const DATABASE = 'engender-backup-destination';
const STORE = 'destination';
const KEY = 'folder';
const SYNC_KEY = 'folder-sync';

/** Why a backup did not land: it failed, or the browser no longer granted the folder. */
export type BackupFailureKind = 'failed' | 'lost-access';

export interface WebBackupDestination {
  folder: BackupFolder;
  /** When the last verified backup was written into this folder, epoch milliseconds. */
  lastSuccessAt: number | null;
  /** The backups this installation wrote into this folder and verified, oldest first: the
      only files the five-backup retention may delete. */
  written: string[];
  /** The last backup that did not land, and why, until one does. A scheduled backup the
      browser's permission blocked keeps the time it first waited. */
  lastFailure: { at: number; kind: BackupFailureKind } | null;
}

/** Folder sync, this installation's own (ADR-0099): the switch, how far through the folder
    it has got, and how the last archive it tried ended. Kept beside the folder, so no
    Archive carries it; another folder starts from the beginning. */
export interface WebFolderSync {
  enabled: boolean;
  position: SyncPosition;
  last: { outcome: FolderSyncOutcome; at: number } | null;
  /** When the folder the position belongs to was picked, so an outcome that finishes after
      another pick leaves the new folder's position alone. */
  pickedAt: number;
}

const syncOff = (): WebFolderSync => ({ enabled: false, position: { through: 0, tried: [] }, last: null, pickedAt: 0 });

/** Whether this browser has the folder picker at all. Firefox and Safari do not, and the
    export screen shows them no folder block (ADR-0063). */
export function folderPickerAvailable(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window && 'indexedDB' in globalThis;
}

/** The folder picker, from a click. Null when the person backs out. */
export async function pickBackupFolder(): Promise<BackupFolder | null> {
  const browser = window as unknown as {
    showDirectoryPicker(options: { id: string; mode: 'readwrite' }): Promise<BackupFolder>;
  };
  try {
    return await browser.showDirectoryPicker({ id: 'engender-backups', mode: 'readwrite' });
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') return null;
    throw error;
  }
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('could not open the backup destination store'));
  });
}

async function transact<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = use(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = transaction.onerror = () =>
        reject(transaction.error ?? new Error('the backup destination store failed'));
    });
  } finally {
    db.close();
  }
}

export async function loadBackupDestination(): Promise<WebBackupDestination | null> {
  return ((await transact('readonly', (store) => store.get(KEY))) as WebBackupDestination | undefined) ?? null;
}

/** A newly picked folder. Its last backup is its own, so a new folder starts with none, and
    folder sync starts reading it from the beginning, as on Android. */
export async function saveBackupDestination(folder: BackupFolder): Promise<WebBackupDestination> {
  const destination: WebBackupDestination = { folder, lastSuccessAt: null, written: [], lastFailure: null };
  await changeFolderSync((sync) => ({ ...sync, position: syncOff().position, pickedAt: Date.now() }));
  await transact('readwrite', (store) => store.put(destination, KEY));
  return destination;
}

/** Off until the person switches it on. */
export async function loadFolderSync(): Promise<WebFolderSync> {
  const stored = (await transact('readonly', (store) => store.get(SYNC_KEY))) as WebFolderSync | undefined;
  return stored ?? syncOff();
}

/** The switch, changed in place: what a check recorded meanwhile is kept. */
export function setFolderSyncEnabled(enabled: boolean): Promise<WebFolderSync> {
  return changeFolderSync((sync) => ({ ...sync, enabled }));
}

/** How an archive ended. The position moves only if the folder is still the one picked
    when the sync began; the switch is whatever it is now. */
export function recordFolderSyncOutcome(
  pickedAt: number,
  position: SyncPosition,
  last: NonNullable<WebFolderSync['last']>
): Promise<WebFolderSync> {
  return changeFolderSync((sync) => ({ ...sync, last, ...(sync.pickedAt === pickedAt ? { position } : {}) }));
}

/* Read and write in one transaction, so two changes cannot cross. */
function changeFolderSync(change: (sync: WebFolderSync) => WebFolderSync): Promise<WebFolderSync> {
  let next = syncOff();
  return transact('readwrite', (store) => {
    const read = store.get(SYNC_KEY);
    read.onsuccess = () => {
      next = change({ ...syncOff(), ...(read.result as WebFolderSync | undefined) });
      store.put(next, SYNC_KEY);
    };
    return read;
  }).then(() => next);
}

export async function recordBackupSuccess(
  destination: WebBackupDestination,
  at: number,
  written: string[]
): Promise<WebBackupDestination> {
  return put({ ...destination, lastSuccessAt: at, written, lastFailure: null });
}

export async function recordBackupFailure(
  destination: WebBackupDestination,
  kind: BackupFailureKind,
  at: number
): Promise<WebBackupDestination> {
  return put({ ...destination, lastFailure: { at, kind } });
}

async function put(next: WebBackupDestination): Promise<WebBackupDestination> {
  await transact('readwrite', (store) => store.put(next, KEY));
  return next;
}

/** For the reset: the folder goes with the journal. */
export async function forgetBackupDestination(): Promise<void> {
  if (!('indexedDB' in globalThis)) return;
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DATABASE);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('could not delete the backup destination store'));
  });
}
