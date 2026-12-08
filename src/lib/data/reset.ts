/* "I forgot my PIN": the one way back into the app, and it costs the whole journal. There
   is no data-preserving recovery to offer - the PIN only derives the key that wraps the
   data key (ADR-0041), and a forgotten one cannot be brought back - so the honest escape
   hatch is this one, clearly labeled, with the loss stated before it happens.

   It wipes what this installation holds, not what an archive holds: an export made earlier
   still restores everything, and the reset screen says so. Everything is injected so the
   destructive part can be tested against fakes rather than against a real OPFS. */

import { KEYSTORE_FILE } from './keystore-file';
import { DEVICE_BOUND_FILE } from './journal-initialization';
import { PENDING_RECOVERY_KEY_FILE, RECOVERY_KEY_FILE } from './recovery-key-file';
import { BOOT_MIRROR_KEYS } from './prefs/boot-cache.ts';
import { SHELL_CACHE_PREFIX } from '../pwa/shell-assets.ts';
import type { ListableDirectory } from './photos/opfs-file-store.ts';

/* LocalDataTargets stays exported only for its own test. */
export interface LocalDataTargets {
  /** Lets go of the database file; OPFS will not delete a file whose sync
      access handle is still open. */
  closeDatabase: () => Promise<void>;
  /** Everything this installation stores lives under here - the database,
      its pre-migration copy, the photo directory - and everything under it
      goes. Emptied rather than deleted by name, so a reset does not have
      to be kept in step with whatever writes there next. */
  storageRoot: () => Promise<ListableDirectory>;
  /** What a platform holds outside that root, where it holds anything. On
      Android the journal itself is an app-private file and the data key is
      in the platform key store, and the WebView's storage reaches neither.
Absent on the web, where the root is everything. */
  wipePlatformStorage?: () => Promise<void>;
  /** What a platform holds that is not the journal and not in that root
      either: on Android the reminder, auto-export and lock-timing preference
      files, the alarms scheduled off the first of them, and the Keystore
      alias the backup password is wrapped under. Absent on the web, which
      keeps none of it. */
  wipeDeviceState?: () => Promise<void>;
  /** The app's own localStorage keys, minus the boot mirror below. The
      draft one holds the note text, mood, tags and body regions of whatever
      entry the process died on, so it is journal content by any reading. */
  clearBrowserMirrors: () => void;
  clearBootCache: () => void;
}

/** Every key this app keeps in localStorage except the boot mirror, which
    the reset takes last and for its own reason. Swept by prefix rather than
    by name, for the same reason the storage root is emptied rather than
    deleted entry by entry: a reset should not have to be kept in step with
    whatever writes there next. */
export function clearBrowserMirrors(storage: Storage): void {
  const doomed: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (
      key &&
      !(BOOT_MIRROR_KEYS as readonly string[]).includes(key) &&
      (key.startsWith('engender-') || key === 'letter_tile_snooze_until')
    )
      doomed.push(key);
  }
  // Collected first: removing while enumerating by index skips keys.
  for (const key of doomed) storage.removeItem(key);
}

/** What Android keeps in app-private storage for the journal, taken in the order that
    leaves a retryable reset if any step fails: the database, then the photo files sealed
    under the same key, and the key last. A key erased first would leave ciphertext nothing
    can open or clean up. */
export async function wipeAndroidJournalFiles(steps: {
  deleteDatabase: () => Promise<void>;
  deletePhotos: () => Promise<void>;
  eraseKey: () => Promise<void>;
}): Promise<void> {
  await steps.deleteDatabase();
  await steps.deletePhotos();
  await steps.eraseKey();
}

/** The two Android-only targets resetApp hands wipeLocalData, built from
    the native bridges so the wiring can be tested against fakes: the
    journal's own files (database, photos, key, in that order) and the
    device-reset plugin that takes everything else the app left on the
    phone. */
export function androidResetTargets(bridges: {
  deleteDatabase: () => Promise<void>;
  deletePhotos: () => Promise<void>;
  eraseKey: () => Promise<void>;
  wipeDeviceState: () => Promise<void>;
}): Pick<LocalDataTargets, 'wipePlatformStorage' | 'wipeDeviceState'> {
  const { wipeDeviceState, ...journalFiles } = bridges;
  return { wipePlatformStorage: () => wipeAndroidJournalFiles(journalFiles), wipeDeviceState };
}

export async function wipeLocalData(targets: LocalDataTargets): Promise<void> {
  // Web Storage has no flush primitive. Start its cleanup before file deletion.
  targets.clearBrowserMirrors();
  // A worker that is already gone is not a reason to abandon the reset;
  // the delete below will tell us soon enough if the file is still held.
  await targets.closeDatabase().catch((error) => {
    console.warn('could not close the database before resetting; deleting anyway', error);
  });

  // Not caught, unlike the close above: this one is the journal, and a
  // failure here has to stop the reset rather than be worked around.
  await targets.wipePlatformStorage?.();

  /* Before the journal goes rather than after, and uncaught for the same
     reason: a device store that will not clear should leave the journal
     there to try again on, not take it and leave the reminders posting the
     person's own titles on schedule. */
  await targets.wipeDeviceState?.();

  const root = await targets.storageRoot();
  const credentials: string[] = [];
  const credentialFiles = new Set<string>([KEYSTORE_FILE, DEVICE_BOUND_FILE, RECOVERY_KEY_FILE, PENDING_RECOVERY_KEY_FILE]);
  for await (const name of root.keys()) {
    if (credentialFiles.has(name)) credentials.push(name);
    else await root.removeEntry(name, { recursive: true });
  }
  // A failed data deletion must leave every remaining way to open it.
  for (const name of credentials) await root.removeEntry(name, { recursive: true });

  /* Last, and only if the files really went. The mirror is what tells the
     next cold start there is a PIN at all: dropping it while the database
     survived would hand the app back with the journal intact and the lock
     gone, which is the one outcome a reset must not produce. */
  targets.clearBootCache();
}

/** What the origin's storage still holds once the reset's named steps are done: every
    localStorage and sessionStorage key, every IndexedDB database, every Cache Storage
    cache except the service worker's app-shell ones (SHELL_CACHE_PREFIX: code, never user data,
    and an offline reset needs them to land on first-run). The named steps cannot cover what a later build starts writing, and on Android
    the WebView's leveldb keeps the text of keys it has since removed (the boot mirror's
    palette and lock timing sat in its log after a reset), so the whole origin goes, last.
    OPFS was emptied above. A database with an open connection answers `blocked`; that is
    not waited on, because the page is about to reload and the connection goes with it. */
export async function clearOriginStorage(origin: {
  localStorage: Pick<Storage, 'clear'>;
  sessionStorage: Pick<Storage, 'clear'>;
  indexedDB?: Pick<IDBFactory, 'databases' | 'deleteDatabase'>;
  caches?: Pick<CacheStorage, 'keys' | 'delete'>;
}): Promise<void> {
  origin.localStorage.clear();
  origin.sessionStorage.clear();
  const databases = (await origin.indexedDB?.databases?.()) ?? [];
  await Promise.all(
    databases.map(
      ({ name }) =>
        name === undefined
          ? undefined
          : new Promise<void>((resolve) => {
              const request = origin.indexedDB!.deleteDatabase(name);
              request.onsuccess = request.onerror = request.onblocked = () => resolve();
            })
    )
  );
  const names = ((await origin.caches?.keys()) ?? []).filter((name) => !name.startsWith(SHELL_CACHE_PREFIX));
  await Promise.all(names.map((name) => origin.caches!.delete(name)));
}
