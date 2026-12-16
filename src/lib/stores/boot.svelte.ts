/* Construct the SQLite journal and publish browser boot state to the
   layout and gates (ADR-0017). data/live/ is the UI seam. boot-machine.ts
   owns the sequence and handles platform, first run, unlock, legacy
   storage and newer schemas. This adapter runs effects and returns events
   to the reducer so failures can render a handled state.

   Start with the synchronous preference mirror matching app.html's
   pre-paint attributes, then attach SQLite preferences. Reconcile built-ins
   and fill the vocabulary mirror before the first screen reads it. */

import { boot, migrateJournal } from '../data/sqlite/boot';
import { prewarmJournalWorker, releasePrewarmedJournalWorker } from '../data/sqlite/mc-driver';
import { prewarmArgon2 } from '../crypto/argon2id';
import { forgetLastResults } from '../data/live/lastResults';
import type { SqliteDriver } from '../data/sqlite/driver';
import type { WebSqlite } from '../data/sqlite/driver';
import { deleteNativeDatabase } from '../data/sqlite/native-driver';
import { JOURNAL_DATABASE } from '../data/legacy-journal';
import { isNative, platform } from '../platform';
import { windowCannotKeepJournal } from './journal-window';
import { whenIdle } from '../idle';
import { markJournalBusy } from '../data/journal-busy';
import type { MigrationFileOps } from '../data/sqlite/migration-runner';
import { openJournal, type Journal, type PhotoFileStore } from '../data/journal/journal';
import { purgeExpiredTrash } from '../data/journal/entries';
import { sweepOrphanPhotos } from '../data/journal/photos';
import { shouldSweepOrphans } from '../data/sqlite/orphan-sweep-schedule';
import { attachJournal, journalIsClosing, journalIsOpen, journalSessionEnded } from '../data/live/journal.svelte';
import { sessionDriver } from '../data/live/sessionDriver';
import { bump } from '../data/live/tableVersions.svelte';
import { observeWrites, tablesWrittenBy } from '../data/live/writes';
import { todayEpochDay } from '../data/epochDay';
import { forgetReference, hydrateReference } from '../data/live/reference.svelte';
import type { ListableDirectory } from '../data/photos/opfs-file-store';
import {
  closeActiveDriver,
  createJournalSqlite,
  journalPhotoFiles,
  setActiveDriver
} from './journal-ports';

import {
  addJournalPassphrase,
  setupJournalPassphrase,
  unlockJournalPassphrase,
  unlockJournalPassphraseAndNormalize
} from '../data/journal-passphrase';
import { addJournalPin, removeEveryPinBinding, setupJournalPin, unlockJournalPin, verifyJournalPin } from '../data/journal-pin';
import { addJournalBiometric, setupJournalBiometric, unlockJournalBiometric } from '../data/journal-biometric';
import { BiometricUnavailableError } from '../data/webauthn-prf';
import {
  addDeviceBoundJournal,
  deleteDeviceKeyDatabase,
  DeviceBoundKeyUnavailableError,
  removeDeviceBoundJournal,
  setupDeviceBoundJournal
} from '../data/device-bound-journal';
import { initializeJournal, JournalAlreadyExistsError } from '../data/journal-initialization';
import { authenticateCredentials, changeCredentials, currentCredentials, invalidateCredentialApprovals } from '../data/credential-ownership';
import { protectionChange, verifyCurrentProtection } from '../data/protection-change';
import { readRecoveryWrapText, PENDING_RECOVERY_KEY_FILE } from '../data/recovery-key-file';
import { readKeystoreFile, readKeystoreText, removeKeystoreFile } from '../data/keystore-file';
import { mintRecoveryKeyOwned, openWithRecoveryKeyOwned, verifyRecoveryKey, withoutPendingRecoveryKeyOwned } from '../data/recovery-key';
import { accessModeHasSecret, type JournalAccessMode } from '../data/journal-access-mode';
import { setPhotoFiles } from './photoFiles';
import { localStorageCache, readCachedAccessMode, writeCachedAccessMode } from '../data/prefs/boot-cache';
import { androidResetTargets, clearBrowserMirrors, clearOriginStorage, wipeLocalData } from '../data/reset';
import { nativePhotos } from '../data/photos/native-bridge';
import { nativeDeviceReset } from '../data/native-device-reset-bridge';
import { openPreferences, type Preferences } from '../data/prefs/preferences';
import { migrateLegacyAcknowledgements } from '../data/acknowledgements';
import { foldLegacyReserves } from '../data/homeReserve';
import { activateLanguagePreference, applyCachedBootPreferences, attachPreferences, detachPreferences } from '../data/prefs/store.svelte';
import { beginSessionUnlock, isLocked, markUnlocked } from './lock.svelte';
import { UnlockCancelledError } from '../lock/unlock-attempt';
import { openNativeDataKey, type UnlockRequest } from '../lock/native-key';
import { nativeKeystore } from '../lock/keystore-bridge';
import { offerBiometricRearm } from '../lock/biometric-rearm';
import { demoPreferences, persona } from '../data/demo/persona';
import { getLocale } from '#lib/paraglide/runtime.js';
import { PREFERENCE_DEFAULTS, type PreferenceKey } from '../data/prefs/catalogue';
import { bootGate, isReadyState, type BootState } from './boot-state';
import { journalSession } from './journal-session';
import { forgetJournalContent } from '../lock/forget-content';
import { crossBootFailure, openApp } from '../motion/appOpening';
import { ui } from './ui.svelte';
import { performPlatformEffect, sweepDeviceBoundAfterSecretUnlock } from './boot-platform';
import {
  describeError,
  deviceBoundSetupOutcome,
  initialBoot,
  reduce,
  type BootEffect,
  type BootEvent,
  type BootMachine,
  type DeviceBoundSetupResult
} from './boot-machine';

let machine: BootMachine = initialBoot(readCachedAccessMode());

export const bootState = $state<BootState>({ ...machine.boot });

/** Whether the browser refused to keep this journal's storage, as this boot heard it.
    Home's storage notice reads it. */
export const storageRisk = $state({ persistDenied: false });

/** One event in, the reducer's answer mirrored out, and whatever it asked for
    started. Synchronous but for one case: the event that ends a gate
    publishes itself a frame later, inside a view transition, because the app
    arriving is a movement rather than a swap (#lib/motion/appOpening). */
/** Set while a crossing into or out of a boot failure waits for its view
    transition's commit. */
let failureCrossing = false;
let lastCrossing: Promise<void> = Promise.resolve();

function dispatch(event: BootEvent): void {
  let step;
  try {
    step = reduce(machine, event);
  } catch (error) {
    /* An event that cannot be taken from where the boot is - a second submit
       landing while the first is already converting, say. The gates make it
       hard to reach, but on the way here it surfaced as "that passphrase is
       not right", which is a lie about somebody's journal. The failure screen
       says what actually happened. */
    step = reduce(machine, { type: 'boot-failed', message: describeError(error) });
  }
  /* Asked of the state the screen is drawn from, not of the machine: this is
     "is a gate on screen right now", and the answer after is "and it is not
     any more", which is the whole of the condition. A gate giving way to
     another gate is not it - a refusal is the same screen changing its mind,
     and it moves on the field's own edge without a transition (stepBlind). */
  const opensApp = bootGate(bootState) !== 'none' && bootGate(step.machine.boot) === 'none';
  /* A boot failing while the route is drawn, or a retry leaving the failure: the layout
     swaps the route for the notice alone and back, and that swap moves. */
  const crossesFailure =
    (bootState.status === 'booting' && step.machine.boot.status === 'error') ||
    (bootState.status === 'error' && step.machine.boot.status !== 'error');
  const previousAccessMode = machine.boot.accessMode;
  machine = step.machine;
  const currentAccessMode = machine.boot.accessMode;
  /* Written only on a real change (or on reaching needs-setup, which must
     clear a stale mode) rather than on every dispatch, since most events
     leave accessMode exactly where it was and a write is a localStorage
     round trip. Passphrase is skipped for a demo build specifically: a
     reviewer can change or clear the demo passphrase from Settings
     (surfaced above as `demo-unlock-failed`, the boot machine's honest
     fallback when that happens), which does not go through this dispatch
     loop, so a cached passphrase mode could out-live the state it was
     cached from and paint a lock screen the next survey would have skipped.
     PIN has no such live-reconfiguration path during demo review, so it
     stays cached. */
  if (currentAccessMode !== previousAccessMode || machine.boot.status === 'needs-setup') {
    const isLockMode = currentAccessMode === 'pin' || (currentAccessMode === 'passphrase' && !machine.demo);
    writeCachedAccessMode(isLockMode ? currentAccessMode : null);
  }
  /* Off `machine` rather than off the step it came from, so a second event
     landing inside the frame this one is capturing cannot be undone by an
     older answer arriving late. */
  const publish = () => Object.assign(bootState, machine.boot);
  if (opensApp) {
    /* Flagged around the whole opening, not just its start: what reads it is
       a surface deciding whether now is a moment it can arrive in
       (ui.svelte.ts). */
    ui.appOpening = true;
    void openApp(publish).finally(() => (ui.appOpening = false));
  } else if (failureCrossing) {
    /* A failure is already crossing, and more events follow it at once: the
       pre-migration check's answer, and a second report of the same failure.
       Publishing one before the browser has photographed the old screen
       puts the notice in the photograph, and starting a second transition
       skips the first; either way the crossing becomes a cut. Its commit
       publishes whatever the machine holds by then, so nothing is lost. */
  } else if (crossesFailure) {
    /* After the previous crossing has finished rather than over it: a retry
       that fails again lands inside the retry's own transition, and a new
       one would skip it to its end state - Today, in one frame. */
    failureCrossing = true;
    lastCrossing = lastCrossing.then(() =>
      crossBootFailure(() => {
        failureCrossing = false;
        publish();
      })
    );
  } else publish();
  /* Started before the publication rather than after it, which is the order
     this always ran in for every event but the one above. Nothing in `run`
     reads `bootState` - the machine holds what an effect needs - so the two
     orders are the same for every effect there is. */
  for (const effect of step.effects) void run(effect);
}

/** A failed boot, with one question asked first on the web: can this window
    open its private file storage at all? The reducer uses the answer only for
    a failure it could not name, so the screen is drawn once with its final
    kind. Native has no such window. */
async function failBoot(event: { type: 'boot-failed'; message: string } | { type: 'journal-open-failed'; error: unknown }): Promise<void> {
  const windowCannotKeep = !isNative() && (await windowCannotKeepJournal());
  dispatch({ ...event, windowCannotKeep });
}

/** Any effect that throws is the boot failing. The sequences this replaced
    each ended in a `.catch(failBoot)`; this is the same net, one layer down,
    and it now covers the post-migration steps too. */
async function run(effect: BootEffect): Promise<void> {
  try {
    await perform(effect);
  } catch (error) {
    if (error instanceof JournalAlreadyExistsError) surveyExistingJournal();
    else await failBoot({ type: 'boot-failed', message: describeError(error) });
  }
}

let started = false;
/* Kept for the reset below, which has to close the database before OPFS
   will let go of the file. Nothing else reaches for it: screens go through
   data/live/, and bootState.journal is the handle for everything else. */
let openDriver: SqliteDriver | null = null;
/* The open journal's data key and its database, for as long as the journal is open - which
   on the web, is until the next lock rather than until the tab closes (journal-session.ts
   says what a lock does and why). */
const session = journalSession<Uint8Array<ArrayBuffer>, SqliteDriver>({
  async suspend() {
    /* The handle boot state published goes first: it holds the driver and
       the photo store, both built over the key. */
    dispatch({ type: 'journal-closed' });
    /* Every step that changes something happens before the first wait. The
       drain of the journal's calls can outlast the lock, which stops
       waiting after its limit or when the person unlocks, and a detach
       that ran after that would take the reopened journal's preferences
       away from it. */
    const drained = journalIsClosing();
    const [detached] = await Promise.allSettled([detachPreferences(), drained]);
    if (detached.status === 'rejected') throw detached.reason;
  },
  open: reopenJournal,
  release: releaseJournal,
  prewarm() {
    prewarmJournalWorker(JOURNAL_DATABASE).catch(() => {});
  }
});

function releaseJournal(retainContent: boolean): void {
  openDriver = null;
  openFileOps = null;
  setActiveDriver(null);
  useJournalFiles(null);
  forgetReference();
  // A read still answering when the lock began may have put content back.
  if (!retainContent) forgetJournalContent();
}

/* What every journal handle is built over, so that one held across a lock
   reaches the reopened database rather than the closed one. */
const journalDriver = sessionDriver(session.connection);

/** The key the open journal is encrypted under, for the two things outside
    this module that need it themselves: the entry-draft mirror
    (data/entryDraftStore.ts), which is journal content living in
    localStorage rather than in the database, and minting a recovery key
    (data/recovery-key.ts), which seals this same key under a written one
    (ADR-0054).

    Awaited rather than read, the way data/live/journal.svelte.ts queues on
    its own gate: a screen renders during boot - the entry editor is one
    route away at first paint, and it mounts a good 70ms before the key
    exists - so a caller reading this synchronously would find nothing and
    conclude there was no draft to restore. While the web journal is locked
    the answer waits for the unlock, so a draft write that was on its way
    when the lock came lands under the same key afterwards. */
export function journalDataKey(): Promise<Uint8Array<ArrayBuffer>> {
  return session.key.next();
}

/** The mid-session lock's half on the web. Closes
    the database and releases the key in a mode a secret reopens; in any
    other - web device-bound and unlocked, which never lock, and Android,
    whose lock path is its own - and before the journal is open, it does
    nothing. */
export function closeJournalForLock(): Promise<void> {
  const native = isNative();
  // A view transition can delay the screen's ready state after the session
  // has opened. Lock the machine's session, regardless of that publication.
  if (!isReadyState(machine.boot) || !accessModeHasSecret(machine.boot.accessMode, native)) return Promise.resolve();
  /* Every lock that draws the gate takes the content copied out of the
     journal at once, Android's included: its database stays open, but the
     held search, the room answers and the waveforms are still not the
     locked screen's to keep. */
  forgetJournalContent();
  if (native) return Promise.resolve();
  /* Before anything waits: a change made from here on was made at the
     locked screen and is refused, not queued for the next unlock. */
  journalSessionEnded();
  forgetReference();
  /* Published now as well as when the lock's turn comes: a lock can wait
     behind a reopen still under way, and the boot machine has to treat the
     next key as an unlock from the moment the gate is drawn. */
  dispatch({ type: 'journal-closed' });
  return session.lock();
}

/** A restored document must not render its old journal during recovery.
    `returning` is the window after it, in which the root fades back in: the
    hide is instant (nothing of the old journal may show), the return is not. */
export const browserSession = $state({ recovering: false, returning: false });

/** Registered after the leave-lock watcher, so pageshow applies its policy
    before deciding whether the retained key may reopen the journal. */
export function watchBrowserSession(): () => void {
  if (isNative()) return () => {};
  let generation = 0;
  let suspended: Promise<void> | null = null;
  let incompleteBoot = false;
  const hide = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    generation++;
    browserSession.recovering = true;
    browserSession.returning = false;
    incompleteBoot = !isReadyState(bootState);
    if (!incompleteBoot) {
      suspended = session.suspendForNavigation(!isLocked(bootState.accessMode));
      // An authenticated return observes failure below; a locked return stays closed.
      void suspended.catch(() => {});
    }
  };
  const show = (event: PageTransitionEvent) => {
    if (!event.persisted || !browserSession.recovering) return;
    // An unfinished cold boot cannot reuse workers retired by pagehide.
    if (incompleteBoot) { location.reload(); return; }
    if (isLocked(bootState.accessMode)) {
      // A frame later: a class added in the restore's own task starts no animation.
      const mine = generation;
      requestAnimationFrame(() => { if (mine === generation) { browserSession.returning = true; browserSession.recovering = false; } });
      return;
    }
    const mine = generation;
    const current = () => {
      if (mine !== generation || isLocked(bootState.accessMode)) {
        throw new Error('the retained journal recovery was superseded');
      }
    };
    void (async () => {
      await suspended;
      if (isLocked(bootState.accessMode)) return;
      current();
      await session.resumeAfterNavigation(current);
    })().catch((error) => {
      if (mine === generation && !isLocked(bootState.accessMode)) {
        if (error instanceof ReopenPreparationError) reportReopenPreparationFailure(error, current);
        else void failBoot({ type: 'boot-failed', message: describeError(error) });
      }
    }).finally(() => {
      if (mine === generation) { browserSession.returning = true; browserSession.recovering = false; }
    });
  };
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', show);
  return () => {
    window.removeEventListener('pagehide', hide);
    window.removeEventListener('pageshow', show);
  };
}

/** The three readers' one file store, built over the key, or null while a
    web lock has let go of it. */
function useJournalFiles(files: PhotoFileStore | null): void {
  setPhotoFiles(files);
}

/** The mid-session unlock's half: the gate has derived the key from the access mode's own
    secret, the same derivation a cold start makes, and this opens the journal again under
    it. Does nothing where no lock closed the journal. Rejects if the database will not open
    - most likely because another tab has it now - and the gate says so.

    Through the boot machine's `key-obtained`, like every other key, so the guard put there
    sees this one too: a second key while a reopen is under way starts nothing and waits on
    the first. */
export function reopenJournalAfterUnlock(dataKey: Uint8Array<ArrayBuffer>, current: () => void = () => {}): Promise<void> {
  /* The unlock screen only draws over a ready journal, but its derivation
     can outlast that; a key arriving anywhere else would start a boot. */
  if (machine.boot.status !== 'ready') return Promise.resolve();
  current();
  reopeningCurrent = current;
  dispatch({ type: 'key-obtained', dataKey, accessMode: bootState.accessMode, unlocked: true });
  /* A key the machine refused because the journal is open has nothing to
     wait on; one refused as a second submit waits on the first. */
  return machine.journalReopening ? reopening : Promise.resolve();
}

/* The reopen the machine last asked for, for the unlock screen to wait on.
   Set by the effect synchronously, inside the dispatch above. */
let reopening: Promise<void> = Promise.resolve();
/* Captured by the synchronous reopen effect, before its first wait. */
let reopeningCurrent: () => void = () => {};

/* A private reopen uses the cold boot's compatibility and migration owner
   before reading preferences or vocabulary. Another page may have upgraded
   the journal while this page released its connection. Reconciliation and
   housekeeping remain cold-boot work. */
async function reopenJournal(
  dataKey: Uint8Array<ArrayBuffer>,
  current: () => void,
  own: (driver: SqliteDriver) => void
): Promise<SqliteDriver> {
  const photoFiles = journalPhotoFiles(dataKey);
  const sqlite = createJournalSqlite(dataKey);
  own(sqlite.driver);
  const migrating = markJournalBusy();
  try {
    await migrateJournal(sqlite.driver, sqlite.fileOps);
  } catch (error) {
    migrating(false);
    throw new ReopenPreparationError(error, sqlite.fileOps);
  } finally { migrating(); }
  current();
  const preparing = openJournal(sqlite.driver, photoFiles);
  const preferences = await openPreferences(sqlite.driver, bootCache);
  current();
  /* Reopen reads use the private driver. The shared connection stays
     closed until every preparation step has finished under this lock. */
  await hydrateReference(preparing, current);
  current();
  await moveLegacyAcknowledgements(preferences);
  await attachPreferences(preferences);
  current();
  activateLanguagePreference();
  const journal = attachJournal(openJournal(journalDriver, photoFiles));
  openDriver = sqlite.driver;
  openFileOps = sqlite.fileOps;
  setActiveDriver(sqlite.driver);
  useJournalFiles(photoFiles);
  session.connection.open(sqlite.driver);
  journalIsOpen();
  dispatch({ type: 'journal-reopened', journal });
  return sqlite.driver;
}

/** Carry recovery operations through the session's private-driver disposal.
    The original migration error still reaches the caller after reporting. */
class ReopenPreparationError extends Error {
  readonly fileOps: MigrationFileOps;
  constructor(cause: unknown, fileOps: MigrationFileOps) {
    super('the private journal could not be prepared', { cause });
    this.fileOps = fileOps;
  }
}

function reportReopenPreparationFailure(error: ReopenPreparationError, current: () => void): void {
  current();
  openFileOps = error.fileOps;
  void failBoot({ type: 'journal-open-failed', error: error.cause });
}
/** Kept for the same reason, and for the restore below: putting the
    pre-migration copy back is the one recovery a failed boot can offer, and
    it needs the file ops of the driver that failed. */
let openFileOps: MigrationFileOps | null = null;
const bootCache = localStorageCache();

/** The tile snoozes, letter ids and entries hint older builds kept in plaintext
    localStorage move into the encrypted `acknowledgements` preference on the first unlock.
    Awaits the handle's own write, which rejects on failure, rather than the reactive
    setter, which logs and carries on - the plaintext keys are deleted only after it lands.
    Runs before attach so the projection starts from the merged value. */
async function moveLegacyAcknowledgements(preferences: Preferences): Promise<void> {
  let storage: Storage | null = null;
  try {
    storage = localStorage;
  } catch {
    /* No storage, nothing to move. */
  }
  await migrateLegacyAcknowledgements(storage, preferences.get('acknowledgements'), (next) =>
    preferences.set('acknowledgements', next)
  );
  /* And the screens' held heights, which named the screens. Same order: the keys go only
     once the write has landed. */
  if (!storage) return;
  try {
    const { next, keys } = foldLegacyReserves(storage, preferences.get('layoutReserves'));
    if (keys.length === 0) return;
    await preferences.set('layoutReserves', next);
    for (const key of keys) storage.removeItem(key);
  } catch (error) {
    console.error('Could not move the screen heights into the journal', error);
  }
}

/* Where each kind of reset lands, read by resetApp below. */
const RESET_DESTINATION = {
  welcome: '/',
  restore: '/onboarding?restore=1',
  erased: '/onboarding?erased=1'
} as const;

/** The forgotten-PIN escape hatch: wipes what this device holds and comes back up at
    onboarding. Reloads rather than resetting the modules in place - boot() has already run,
    the journal is attached, and unwinding all of that in the browser is a far bigger
    surface than starting the page again.

    `erased` is the same wipe asked for from Settings rather than from a gate: setup's
    welcome then says what happened, since nobody there forgot anything and the result
    cannot be undone. */
export async function resetApp(next: keyof typeof RESET_DESTINATION = 'welcome'): Promise<void> {
  invalidateCredentialApprovals();
  recoveryApproval = null;
  return changeCredentials(() => resetAppOwned(next));
}

async function stopJournalTransfers(): Promise<void> {
  const { stopScheduledBackups } = await import('../data/archive/scheduled-backups');
  await stopScheduledBackups();
  if (!isNative()) return;
  const { nativeAutoExport } = await import('../data/archive/native-auto-export-bridge');
  const { nativeFileDelivery } = await import('../data/archive/native-file-delivery-bridge');
  await nativeAutoExport.abortPendingTransfers();
  await nativeFileDelivery.abortPendingTransfers();
}

async function resetAppOwned(next: keyof typeof RESET_DESTINATION = 'welcome'): Promise<void> {
  await stopJournalTransfers();
  /* The reads' last answers are journal content held in the page (lastResults.ts); a reset
     takes them first. */
  forgetLastResults();
  await wipeLocalData({
    closeDatabase: async () => {
      await releasePrewarmedJournalWorker();
      await openDriver?.close();
    },
    storageRoot: async () => (await navigator.storage.getDirectory()) as ListableDirectory,
    /* Android keeps the journal and the wrapped data key in app-private
       storage rather than in the WebView's, so emptying the OPFS root - all
       the web's reset has to do - reaches neither. Erasing only
       the key would be worse than doing nothing: the ciphertext would stay,
       unopenable, and the next boot would mint a fresh key and meet a
       database it cannot read. The rest of what the phone holds - the
       three preference files, the alarms scheduled off the reminder one,
       and the Keystore alias the backup password is wrapped under - goes
       through the device-reset plugin. The web keeps none of it. */
    ...(isNative()
      ? androidResetTargets({
          deleteDatabase: () => deleteNativeDatabase(JOURNAL_DATABASE),
          deletePhotos: () => nativePhotos.removeDirectory({ directory: 'photos' }),
          eraseKey: () => nativeKeystore.erase(),
          wipeDeviceState: () => nativeDeviceReset.wipe()
        })
      : {}),
    /* And the tab's session storage, where Search holds the query and filters it was
       showing for the way back from an entry: a wiped journal's search turned up in the
       next journal's Search. */
    clearBrowserMirrors: () => {
      clearBrowserMirrors(localStorage);
      clearBrowserMirrors(sessionStorage);
    },
    clearBootCache: () => bootCache.clear()
  });
  /* Biometric mode's credential is the one piece of key material a reset
     cannot take with it: WebAuthn has no delete, and the credential lives on
     the authenticator rather than in anything this app can reach. It is
     harmless once the keystore is gone - its PRF output opens nothing - but
     it does stay in the platform's own credential list until somebody
     removes it there, which is worth knowing rather than assuming away.
     */
  /* The device-bound wrapping key and PIN mode's binding key
     (data/device-secret.ts) both live here. Not covered by the OPFS sweep
     above - it's IndexedDB - and a key left behind after a reset is key
     material outliving the journal it belonged to. Deletes the whole
     database rather than each slot by name, so the reset does not have to
     be kept in step with whatever stores a key here next. Warned rather
     than swallowed: the reset carries on either way, and a reset that could
     not take this is worth seeing in a console. */
  await deleteDeviceKeyDatabase().catch((error) => {
    console.warn('could not remove the browser device keys during the reset', error);
  });
  /* The web build's backup folder (archive/web-backup-destination.ts), also IndexedDB and
     also this installation's: a new journal starts with no folder chosen. */
  await import('../data/archive/web-backup-destination')
    .then(({ forgetBackupDestination }) => forgetBackupDestination())
    .catch((error) => {
      console.warn('could not forget the backup folder during the reset', error);
    });
  /* And PIN mode's binding key where the platform holds it somewhere that sweep cannot
     reach: on Android it is a Keystore alias rather than an IndexedDB row, so nothing above
     this line touches it. Overlaps the sweep on the web deliberately - removing a key twice
     costs nothing, and a reset should not depend on which of the two calls covers which
     store. */
  await removeEveryPinBinding().catch((error) => {
    console.warn('could not remove the PIN binding key during the reset', error);
  });
  /* Last of all, after every step that reads or writes this origin's storage: the
     origin's remaining storage on the web, and the whole WebView store on Android, whose
     leveldb log would otherwise still hold the text of the keys removed above. A failure
     is warned, not fatal: the journal and its keys are already gone. */
  await clearOriginStorage({ localStorage, sessionStorage, indexedDB, caches })
    .then(() => (isNative() ? nativeDeviceReset.clearWebStorage() : undefined))
    .catch((error) => {
      console.warn('could not clear the remaining browser storage during the reset', error);
    });
  // replace(), so back doesn't return to the lock screen of a journal that
  // is no longer there.
  location.replace(RESET_DESTINATION[next]);
}

/** Puts the pre-migration copy back as the live Journal and starts the app
    again on it (ADR-0006).

    Reached two ways. From the migration-failure screen, when a person decides
    to go back: what comes back is the Journal as it was before the update that
    could not finish, and if this build still cannot migrate it, the next boot
    lands on the same screen with the copy still in place. The version of Gender
    Diary the Journal came from is what opens it - the honest limit of an in-app
    rollback, and the screen's copy says so.

    And from the boot below, without asking, when a previous restore was
    interrupted part way through. That is not a decision being made twice: it is
    one that was already made, finishing.

    Reloads rather than carrying on: the driver's connection was on the file
    that has just been replaced (mc-driver.ts), and boot() has already run. */
export async function restorePreviousJournal(): Promise<void> {
  if (!openFileOps) throw new Error('there is no failed boot to recover from');
  await stopJournalTransfers();
  await openFileOps.restorePreMigrationCopy();
  /* Closed before the reload, the way resetApp does it: the restore left the database
     connection gone but the pool still held, and pauseVfs() is what lets go of its access
     handles so the next boot's worker can acquire them (ADR-0020's one connection per
     origin). Caught, because on the web the failed boot has usually closed it already, and
     a closed driver refuses a second close - the restore then ran on a worker of its own
     and let the pool go itself. A refusal here is not the restore failing. */
  await openDriver?.close().catch(() => {});
  await closeActiveDriver();
  location.reload();
}

/** Retries the boot sequence from a failed state. If a session key is already
    held in memory, reconnection attempts using the key directly; otherwise
    it restarts the boot survey. */
export async function retryBoot(): Promise<void> {
  if (openDriver) {
    await openDriver.close().catch(() => {});
    openDriver = null;
    openFileOps = null;
  }
  await closeActiveDriver();
  const heldKey = session.key.current;
  if (heldKey) {
    dispatch({
      type: 'key-obtained',
      dataKey: heldKey,
      accessMode: bootState.accessMode ?? 'device-bound',
      unlocked: true
    });
  } else {
    dispatch({ type: 'started', platform: platform(), demo: __DEMO__ });
  }
}

export function startBoot() {
  if (started) return;
  started = true;
  /* What needs no key starts now, beside the survey and the unlock rather
     than after them: the web's database worker, its
     wasm, which the Journal's driver takes over once the key
     exists, and - where the unlock will derive one - the argon2id worker
     with hash-wasm compiled. Neither is given a secret here. */
  if (!isNative()) prewarmJournalWorker(JOURNAL_DATABASE).catch(() => {});
  if (__DEMO__ || readCachedAccessMode() !== null) prewarmArgon2();
  dispatch({ type: 'started', platform: platform(), demo: __DEMO__ });
}

/** The setup screen's submit (first run). The passphrase the person just
    chose also opens this session: the casual-access gate has nothing left
    to ask on top of it (spec: app lock may grant shorter access while an
    unlocked key is available - a key unlocked by hand is the strong case). */
export async function submitPassphraseSetup(passphrase: string): Promise<void> {
  await finishSetup(() => setupJournalPassphrase(passphrase), 'passphrase');
}

function surveyExistingJournal(): void {
  dispatch({ type: 'setup-stale', platform: platform() });
}

async function finishSetup(create: () => Promise<Uint8Array<ArrayBuffer>>, accessMode: JournalAccessMode): Promise<void> {
  try {
    const dataKey = await create();
    dispatch({ type: 'key-obtained', dataKey, accessMode, unlocked: true });
  } catch (error) {
    if (!(error instanceof JournalAlreadyExistsError)) throw error;
    surveyExistingJournal();
  }
}

/** The unlock screen's submit. Throws DecryptionFailedError back to the
    screen on a wrong passphrase; the screen owns the copy. */
export async function submitPassphraseUnlock(passphrase: string): Promise<void> {
  const current = beginSessionUnlock();
  const dataKey = await unlockJournalPassphraseAndNormalize(passphrase);
  current();
  dispatch({ type: 'key-obtained', dataKey, accessMode: 'passphrase', unlocked: true, secretAuthenticated: true });
}

/** The setup module's PIN choice. The PIN just chosen also opens
    this session, the same way a chosen passphrase does. */
async function submitPinSetup(pin: string): Promise<void> {
  await finishSetup(() => setupJournalPin(pin), 'pin');
}

/** The PIN gate's submit. Throws DecryptionFailedError on a wrong PIN and
    DeviceBindingUnavailableError when this browser has lost the key the PIN
    was bound to; the gate owns both sentences, and they are different
    sentences because only one of them is worth retyping for. */
export async function submitPinUnlock(pin: string, gateCurrent: () => void = () => {}): Promise<void> {
  const sessionCurrent = beginSessionUnlock();
  const current = () => { sessionCurrent(); gateCurrent(); };
  const dataKey = await unlockJournalPin(pin, undefined, current);
  current();
  dispatch({ type: 'key-obtained', dataKey, accessMode: 'pin', unlocked: true, secretAuthenticated: true });
}

/** The setup module's biometric choice. The prompt the platform
    draws is the whole of the interaction, and the secret it releases opens
    this session as well as every later one. Throws BiometricUnavailableError
    at the screen when the authenticator will not answer, which is a
    different sentence from a failed setup. */
async function submitBiometricSetup(): Promise<void> {
  await finishSetup(() => setupJournalBiometric(), 'biometric');
}

/** The biometric gate's submit. There is nothing to retype, so every failure
    is the same one: the authenticator did not release the secret. */
export async function submitBiometricUnlock(): Promise<void> {
  const current = beginSessionUnlock();
  const dataKey = await unlockJournalBiometric();
  current();
  dispatch({ type: 'key-obtained', dataKey, accessMode: 'biometric', unlocked: true, secretAuthenticated: true });
}

/** Whether a recovery unlock happened this page-load, and therefore whether the app owes
    the person a new access mode before it shows them anything (ADR-0054).

    Deliberately not in `BootState`. The machine holds what a boot found and what it
    decided, and this is neither: it is one page-load's worth of UI consequence, the way the
    data key itself is kept out of that state for its own reasons. A reload while it is set
    is not a hole either - the keystore still names the mode the person could not open, so a
    reload lands back at the gate and the written key still works. */
export const recoveryUnlock = $state({ used: false });
let recoveryApproval: { key: WeakRef<Uint8Array<ArrayBuffer>>; current: () => void; identity: string; adopted: boolean } | null = null;

class RecoveryApprovalRequiredError extends Error {
  constructor() { super('a fresh recovery-key check is required for this setup attempt'); }
}

async function protectionIdentity(): Promise<string> {
  const [credential, recovery, pending] = await Promise.all([
    readKeystoreText(), readRecoveryWrapText(), readRecoveryWrapText(PENDING_RECOVERY_KEY_FILE)
  ]);
  return JSON.stringify([
    credential,
    recovery, pending
  ]);
}

/** The recovery-key gate's submit (ADR-0054). Opens the same data key the access mode would
    have opened, so nothing about the journal changes and nothing is re-encrypted.

    The mode dispatched is the one the keystore still names, because that is what is true: a
    recovery key is not an access mode and using it does not make the journal into one. What
    it does set is `recoveryUnlock`, which is what puts the access-mode module in front of
    the app until a secret the person actually has is chosen - without that, the forgotten
    secret would still be the journal's only door and the written key would quietly become
    the daily credential.

    Throws RecoveryKeyMistypedError, RecoveryKeyAbsentError and DecryptionFailedError
    separately, because the gate says three different things (data/recovery-key.ts). */
export async function submitRecoveryKeyUnlock(typed: string): Promise<void> {
  const sessionCurrent = beginSessionUnlock();
  const credentialsCurrent = currentCredentials();
  const current = () => { sessionCurrent(); credentialsCurrent(); };
  const { dataKey, identity } = await authenticateCredentials(async () => {
    current();
    const dataKey = await openWithRecoveryKeyOwned(typed, current);
    try {
      current();
      const identity = await protectionIdentity();
      current();
      return { dataKey, identity };
    } catch (error) {
      dataKey.fill(0);
      throw error;
    }
  });
  current();
  recoveryApproval = { key: new WeakRef(dataKey), current, identity, adopted: false };
  recoveryUnlock.used = true;
  dispatch({ type: 'key-obtained', dataKey, accessMode: bootState.accessMode, unlocked: true });
}

/** The setup module's device-bound choice (ADR-0018, ADR-0041). Whether the platform would
    mint the key is the screen's answer to render, not a boot transition - a refusal leaves
    the module exactly where it was.

    This was `submitSkipSetup`. Device-bound is one of the module's equal choices now rather
    than the way past a wall, and the name was the last place the old framing survived. */
async function submitDeviceBoundSetup(options?: { authRequired?: boolean }): Promise<DeviceBoundSetupResult> {
  if (isNative()) {
    const authRequired = options?.authRequired ?? true;
    const result = await initializeJournal(() => openNativeDataKey(
      nativeKeystore,
      {
        title: '',
        subtitle: '',
        cancel: '',
        deviceCredential: false
      },
      { authRequired, create: true }
    ));
    const outcome = deviceBoundSetupOutcome(result);
    /* The one place a refusal is not dispatched: this is an offer on the
       setup module, and turning it down leaves the module exactly where it
       was with an answer for the screen. */
    if (result.kind !== 'key') return outcome;
    const accessMode = authRequired ? 'device-bound' : 'unlocked';
    dispatch({ type: 'key-obtained', dataKey: result.dataKey, accessMode, unlocked: true });
    return outcome;
  }

  try {
    await finishSetup(() => setupDeviceBoundJournal(), 'device-bound');
    return 'ok';
  } catch (error) {
    if (error instanceof DeviceBoundKeyUnavailableError) return 'device-bound-unavailable';
    throw error;
  }
}

export type AccessModeSetupResult = DeviceBoundSetupResult | 'biometric-unavailable' | 'setup-failed';

/** The setup module's whole submit path, wherever it is offered. JournalGate
    and onboarding's own lock step both hand a chosen mode here
    rather than each keeping its own copy of which submit call a mode maps
    to and which failure is which - the four submits above stay what an
    *unlock* screen calls directly, since only setup branches on the mode at
    all. */
export async function submitAccessModeSetup(
  chosen: NonNullable<JournalAccessMode>,
  secret: string
): Promise<AccessModeSetupResult> {
  try {
    if (chosen === 'device-bound') return await submitDeviceBoundSetup({ authRequired: true });
    if (chosen === 'unlocked') return await submitDeviceBoundSetup({ authRequired: !isNative() });
    if (chosen === 'pin') await submitPinSetup(secret);
    else if (chosen === 'biometric') await submitBiometricSetup();
    else await submitPassphraseSetup(secret);
    return 'ok';
  } catch (error) {
    if (error instanceof JournalAlreadyExistsError) {
      surveyExistingJournal();
      return 'ok';
    }
    console.error('setting up the access mode failed', error);
    return error instanceof BiometricUnavailableError ? 'biometric-unavailable' : 'setup-failed';
  }
}

type ProtectionPrompt = Pick<UnlockRequest, 'title' | 'subtitle' | 'cancel'>;

/** Capture ownership before showing the current-protection prompt. */
function prepareProtectionChange<T>(
  prompt: ProtectionPrompt,
  current: () => void,
  mutate: (key: Uint8Array<ArrayBuffer>, current: () => void) => Promise<T>
) {
  const key = session.key.current;
  const mode = machine.boot.accessMode;
  const driver = session.driver;
  const sessionCurrent = beginSessionUnlock();
  const owned = () => {
    current();
    sessionCurrent();
    if (key === null || session.key.current !== key || session.driver !== driver || recoveryUnlock.used || machine.boot.accessMode !== mode ||
        !isReadyState(machine.boot) || isLocked(mode)) throw new UnlockCancelledError();
  };
  owned();
  return protectionChange({
    current: owned,
    readCredential: async () => {
      const metadata = await readKeystoreFile();
      const secretMode = mode === 'pin' || mode === 'passphrase' || mode === 'biometric';
      if (secretMode ? metadata?.secretSource !== mode : metadata !== null) throw new UnlockCancelledError();
      return protectionIdentity();
    },
    authenticate: (secret, check) => verifyCurrentProtection(mode, isNative(), key!, secret, check, {
      pin: (pin, check) => verifyJournalPin(pin, check),
      passphrase: unlockJournalPassphrase,
      biometric: unlockJournalBiometric,
      recovery: secret => verifyRecoveryKey(secret, check),
      androidBiometric: async () => (await nativeKeystore.confirm({ ...prompt, deviceCredential: false })).outcome,
      androidScreenLock: async () => (await nativeKeystore.confirm({ ...prompt, deviceCredential: true })).outcome
    }),
    mutate: check => mutate(key!, check)
  });
}

export function prepareRecoveryKeyChange(prompt: ProtectionPrompt, current: () => void) {
  return prepareProtectionChange(prompt, current, (key, check) => mintRecoveryKeyOwned(key, check));
}

export function prepareAccessModeChange(
  target: Exclude<JournalAccessMode, null>, secret: string,
  prompt: ProtectionPrompt, current: () => void
) {
  return prepareProtectionChange(prompt, current, (_key, check) => changeAccessModeOwned(target, secret, check));
}

/** Changing access mode with the journal already open. The data key is in memory, so every
    direction is a rewrap of the same key: the journal is never re-encrypted and the change
    is instant whatever the journal's size.

    Write-then-clear, in that order, because the order is the crash safety. A new keystore
    lands before the old material goes, and chooseJournalAccessMode prefers a secret
    keystore over leftover device-bound material - so an interruption anywhere in here
    leaves a journal that still opens, under one mode or the other, never neither. */
export async function changeAccessModeAfterRecovery(
  target: Exclude<JournalAccessMode, null>, secret: string,
  current: () => void, typedRecoveryKey = ''
): Promise<void> {
  const key = session.key.current;
  const proof = recoveryApproval;
  const driver = session.driver;
  const sessionCurrent = beginSessionUnlock();
  const owned = () => {
    current();
    sessionCurrent();
    if (key === null || session.key.current !== key || session.driver !== driver || !recoveryUnlock.used ||
        !isReadyState(machine.boot) || isLocked(machine.boot.accessMode)) throw new UnlockCancelledError();
  };
  owned();
  return protectionChange({
    current: owned,
    readCredential: protectionIdentity,
    authenticate: async (_secret, check) => {
      if (typedRecoveryKey !== '') {
        const opened = await verifyRecoveryKey(typedRecoveryKey, check);
        try {
          check();
          if (!opened.every((byte, index) => byte === key![index]) || opened.length !== key!.length) throw new UnlockCancelledError();
        } finally { opened.fill(0); }
      } else {
        if (proof === null || proof !== recoveryApproval || proof.key.deref() !== key) throw new RecoveryApprovalRequiredError();
        proof.current();
        if (proof.identity !== await protectionIdentity()) throw new RecoveryApprovalRequiredError();
        proof.current();
      }
    },
    mutate: check => {
      recoveryApproval = null;
      return changeAccessModeOwned(target, secret, check);
    }
  })();
}

async function changeAccessModeOwned(target: Exclude<JournalAccessMode, null>, secret: string, current: () => void): Promise<void> {
  current();
  return withoutPendingRecoveryKeyOwned((doNotRestorePending) =>
    changeAccessModeWithoutPending(target, secret, current, doNotRestorePending));
}

async function changeAccessModeWithoutPending(
  target: Exclude<JournalAccessMode, null>, secret: string,
  current: () => void, doNotRestorePending: () => void
): Promise<void> {
  current();
  const sessionDataKey = session.key.current;
  if (sessionDataKey === null) throw new Error('there is no open journal key to wrap');

  if (target === 'device-bound' || target === 'unlocked') {
    if (isNative()) {
      const authRequired = target === 'device-bound';
      const hexKey = Array.from(sessionDataKey)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      current();
      const wrapped = await nativeKeystore.wrap({ hexKey, authRequired }).catch((error) => {
        // Rejection can follow native publication. Only an explicit
        // noDeviceCredential outcome guarantees nothing changed.
        doNotRestorePending();
        throw error;
      });
      if (wrapped.outcome === 'noDeviceCredential') {
        throw new Error('device has no lock screen credentials');
      }
      // Native wrap policy has changed; removal may publish a tombstone
      // before deleting its legacy OPFS copy, then throw during cleanup.
      doNotRestorePending();
      await removeKeystoreFile();
      dispatch({ type: 'access-mode-changed', accessMode: target });
      recoveryUnlock.used = false;
      await removeEveryPinBinding().catch((error) => {
        console.warn('could not remove the PIN binding key after moving to ' + target + ' mode', error);
      });
      return;
    }

    await addDeviceBoundJournal(sessionDataKey, current);
    /* The removal is awaited before the change is reported, and a failure is
       allowed to throw. Reporting first would have said "changed" while the
       keystore was still on disk, and chooseJournalAccessMode prefers a
       keystore - so the next boot would have asked for the old secret again,
       with a toast in the person's memory saying it had moved. Failing here
       leaves the old mode working and the screen able to say so. */
    doNotRestorePending();
    await removeKeystoreFile();
    dispatch({ type: 'access-mode-changed', accessMode: 'device-bound' });
    recoveryUnlock.used = false;
    await removeEveryPinBinding().catch((error) => {
      console.warn('could not remove the PIN binding key after moving to device-bound mode', error);
    });
    return;
  }

  if (target === 'pin') await addJournalPin(sessionDataKey, secret, undefined, current, doNotRestorePending);
  else if (target === 'biometric') await addJournalBiometric(sessionDataKey, undefined, current, doNotRestorePending);
  else await addJournalPassphrase(sessionDataKey, secret, current, doNotRestorePending);
  doNotRestorePending();
  // The published secret is already the authority, even if old-binding
  // cleanup fails. A retry must authenticate that protection, not reuse
  // the former web device-bound exception. Failure still reports incomplete.
  try {
    if (isNative()) await nativeKeystore.erase();
    else await removeDeviceBoundJournal();
  } catch (error) {
    dispatch({ type: 'access-mode-changed', accessMode: target });
    throw error;
  }
  dispatch({ type: 'access-mode-changed', accessMode: target });
  /* Cleared after the wrap landed rather than before it: the module is in
     front of the app precisely until there is a secret the person has, and
     clearing this on the way in would drop them into the journal on a
     rewrap that then failed. */
  recoveryUnlock.used = false;

  /* PIN mode keeps its own binding key, so only a move *away* from it clears
     one. Everything else here is the previous mode's leftovers. */
  if (target !== 'pin') {
    await removeEveryPinBinding().catch((error) => {
      console.warn('could not remove the PIN binding key after changing access mode', error);
    });
  }
}

/** The Android gate's submit, and the first run's own call. Asks Keystore for
    the data key and either opens the Journal under it or leaves the gate
    something to say.

    The prompt copy arrives from the component rather than being read here:
    Android draws the dialog, so its words are UI copy and belong in the
    catalogue with the rest of it. */
/** Set when the unlock went through the screen lock because a fingerprint was enrolled; the
    offer to turn the sensor back on is raised once the journal is open. */
let biometricRearmOffered = false;

export async function openAndroidJournal(request: UnlockRequest): Promise<void> {
  const current = beginSessionUnlock();
  let result;
  try {
    result = await openNativeDataKey(nativeKeystore, request);
  } catch (error) {
    current();
    /* The bridge itself failed - no plugin, no keystore, a platform that
       threw. Not a refusal with a way forward, so it goes to the boot error
       screen rather than being dressed up as one. */
    dispatch({ type: 'boot-failed', message: describeError(error) });
    return;
  }

  current();
  if (result.kind === 'key' && result.biometricsChanged) biometricRearmOffered = true;
  dispatch({ type: 'android-key-answered', result });
}

/** The effects that need a rune, an open journal or a driver this module is
    holding. Everything else is the platform's side of the boot and lives in
    boot-platform.ts. */
async function perform(effect: BootEffect): Promise<void> {
  switch (effect.type) {
    case 'apply-cached-preferences':
      applyCachedBootPreferences(bootCache.read());
      return;

    case 'discard-erased-journal-mirrors':
      // No journal credentials or legacy data remain to own these caches.
      clearBrowserMirrors(localStorage);
      clearBrowserMirrors(sessionStorage);
      bootCache.clear();
      applyCachedBootPreferences(PREFERENCE_DEFAULTS);
      return;

    case 'mark-unlocked':
      markUnlocked();
      if (biometricRearmOffered) {
        biometricRearmOffered = false;
        offerBiometricRearm();
      }
      return;

    /* Not thrown into run()'s net: a reopen that fails is the unlock
       screen's sentence to say, with the journal still locked, not a boot
       failure. */
    case 'reopen-journal': {
      const current = reopeningCurrent;
      reopeningCurrent = () => {};
      reopening = session.unlock(effect.dataKey, current).catch((error) => {
        if (error instanceof ReopenPreparationError) {
          reportReopenPreparationFailure(error, current);
          throw error.cause;
        }
        throw error;
      });
      await reopening.catch(() => {});
      dispatch({ type: 'journal-reopen-ended' });
      return;
    }

    case 'open-journal':
      await openAndBoot(effect.dataKey, effect.sweepDeviceBound);
      return;

    case 'restore-previous-journal':
      await restorePreviousJournal();
      return;

    /* Whether the failure screen can offer a way back. Asked of the disk
       rather than assumed from the failure: a copy is there only if this boot
       or an earlier one got as far as taking one, and a driver too broken to
       answer is a driver that cannot restore either. Said in the log when
       that happens: on Android this check was refused by a closed session
       for every failed migration, and the silence hid it. */
    case 'check-pre-migration-copy': {
      const askedFor = machine.boot;
      const usable =
        openFileOps === null
          ? false
          : await Promise.resolve(openFileOps.preMigrationCopyIsUsable()).catch((error) => {
              console.warn('could not ask whether the pre-migration copy is usable; not offering the restore', error);
              return false;
            });
      /* Dropped unless the failure that asked is still the one on screen: a "Try opening
         again" pressed while the check was running has moved the boot on - dispatched then,
         it was an invalid transition that failed the retry's own boot - or has failed again
         with a check of its own coming, which answers for that failure. */
      if (machine.boot !== askedFor) return;
      dispatch({ type: 'pre-migration-copy-checked', usable });
      return;
    }

    case 'warn-persist-denied':
      // Recorded rather than said: this was a toast,
      // and on a first visit it covered the Welcome screen's two buttons
      // for four seconds. Home reads the flag and draws a notice that asks
      // for the one thing a person can do about it (storageNoticeShows).
      storageRisk.persistDenied = true;
      return;

    default:
      await performPlatformEffect(effect, dispatch);
  }
}

/** Everything both platforms do once they have a data key: the journal is
    constructed over a driver, boot() runs its sequence, and how it ended goes
    back to the reducer as an event. */
async function openAndBoot(dataKey: Uint8Array<ArrayBuffer>, sweepDeviceBound = false): Promise<void> {
  // Effects start synchronously at dispatch, before another leave can run.
  const current = !isNative() && accessModeHasSecret(machine.boot.accessMode, false)
    ? beginSessionUnlock() : () => {};
  try {
    if (sweepDeviceBound) {
      try {
        await sweepDeviceBoundAfterSecretUnlock(current);
      } catch (error) {
        if (error instanceof UnlockCancelledError) throw error;
        console.warn('could not remove the leftover device-bound key; the next boot will retry', error);
      }
    }
    await prepareJournal(dataKey, current);
  } catch (error) {
    if (!(error instanceof UnlockCancelledError)) throw error;
    // The boot machine refuses another open until this cleanup returns to
    // the credential gate. Migrations have settled; no newer session exists.
    try {
      await detachPreferences();
    } finally {
      try { await openDriver?.close(); }
      finally { releaseJournal(false); }
    }
    recoveryUnlock.used = false;
    dispatch({ type: 'journal-open-cancelled' });
  }
}

async function prepareJournal(dataKey: Uint8Array<ArrayBuffer>, current: () => void): Promise<void> {
  if (openDriver) {
    await openDriver.close().catch(() => {});
    openDriver = null;
    openFileOps = null;
  }
  await closeActiveDriver();
  current();

  const photoFiles = journalPhotoFiles(dataKey);

  let activeSqlite: WebSqlite | null = null;
  let journal: Journal | null = null;
  let personaPrepared = false;
  let housekeeping: (() => void) | undefined;

  const result = await boot({
    createDriver: () => {
      activeSqlite = createJournalSqlite(dataKey);
      openDriver = activeSqlite.driver;
      openFileOps = activeSqlite.fileOps;
      // Cold-boot work owns its driver privately until authentication is
      // checked again. No key or journal gate opens during preparation.
      journal = observeWrites(openJournal(activeSqlite.driver, photoFiles), bump);
      return activeSqlite.driver;
    },
    prepareDatabase: __DEMO__ ? async (driver, fileOps) => {
      if (activeSqlite!.prepareDemoPersona) {
        personaPrepared = await activeSqlite!.prepareDemoPersona(persona(todayEpochDay(), getLocale()));
      } else {
        await migrateJournal(driver, fileOps);
      }
    } : undefined,
    fileOps: {
      preMigrationCopyIsUsable: () => activeSqlite!.fileOps.preMigrationCopyIsUsable(),
      copyDatabaseFile: () => activeSqlite!.fileOps.copyDatabaseFile(),
      restorePreMigrationCopy: () => activeSqlite!.fileOps.restorePreMigrationCopy(),
      cleanupPreMigrationCopy: () => activeSqlite!.fileOps.cleanupPreMigrationCopy()
    },
    requestPersistentStorage: () =>
      activeSqlite?.requestPersistentStorage
        ? activeSqlite.requestPersistentStorage()
        : Promise.resolve(true),
    // Step 3: built-ins reconcile by key - not seed-if-empty, so a journal
    // can never end up short of one (ADR-0002; Replace calls the
    // same operation before an import applies). Skipped when the journal
    // already holds this build's catalogue, which is one header read instead
    // of a transaction and a module fetch (builtInsStamp.ts).
    // Then the mirror is filled from what that left behind (ADR-0004).
    loadReferenceData: async () => {
      current();
      await journal!.reconcileBuiltIns({ unlessCurrent: true });
      await hydrateReference(journal!, current);
    },
    /* Step 4: after the database is open and migrated, so the rows it compares against are
       the current ones (ADR-0008), and behind an idle callback - nothing on screen reads
       what either pass produces, and both grow with the journal.

       Which is also why the purge announces itself: it now runs with the screens already
       live, so a Trash list somebody is looking at would otherwise keep showing entries the
       purge has taken. It announces deleteEntry's own tables, asked of writes.ts rather
       than listed again here, because that is the delete this is finishing. The sweep needs
       no announcement - it only ever removes files no row references. */
    purgeExpiredTrash: async (opened) => {
      const reclaimed = await purgeExpiredTrash(opened, photoFiles);
      if (reclaimed > 0) bump(tablesWrittenBy('entries', 'deleteEntry'));
    },
    sweepOrphanPhotos: (opened) => sweepOrphanPhotos(opened, photoFiles),
    shouldSweepOrphans,
    /* The standing instruction, carried out. Through the journal rather than the driver,
       unlike the two passes above: this one is an ordinary area operation, so it takes the
       write guard and the write recorder on the way like every other write does. It
       announces what it wrote for the same reason the purge does - the dose log and Today
       are live while this runs. */
    autoLogDueDoses: async () => {
      const { ROUTE_OPTIONS } = await import('../data/vocabulary/doseLabels');
      await journal!.doses.autoLogDueDoses(todayEpochDay(), ROUTE_OPTIONS);
    },
    // A cancelled cold boot must not leave work queued over its closed driver.
    scheduleHousekeeping: (run) => { housekeeping = run; }
  });

  if (result.phase === 'error') {
    await closeActiveDriver();
    await failBoot({ type: 'journal-open-failed', error: result.error });
    return;
  }

  current();

  // Off the path the reads below take: whenever the browser
  // answers, a refusal still reaches the toast - it just no longer holds up
  // journal-opened to do it.
  result.persistRequest.then((denied) => {
    if (denied) dispatch({ type: 'persist-request-denied' });
  });

  const preferences = await openPreferences(result.driver, bootCache);
  /* The demo persona (Nina, onboarded, her active preset, 150 days of
     entries) is what makes the demo build land on a populated Home rather
     than on onboarding. Gated on the preference table being empty rather
     than on the journal being empty, so the demo bar's "first run" jump -
     which empties the journal on purpose - is not undone by the next
     reload. Dropped whole from a production build. */
  if (__DEMO__ && preferences.openedEmpty()) {
    /* The worker prepared the persona before reference hydration. Android and
       older web canvases keep clear-first, preferences-last journal writes. */
    if (!personaPrepared) {
      const { clearJournal, seedPersonaJournal } = await import('../data/demo/journal-seed');
      await clearJournal(journal!);
      await seedPersonaJournal(journal!, todayEpochDay(), getLocale());
    }
    /* The hosted demo opens with every area filled, as its Start over does
       (controls.ts). Before the preferences, so an interrupted seed is
       cleared and redone on the next boot. One transaction, because its
       ~1500 writes took three seconds committed one at a time; outside the
       observed journal, since no live query is attached yet. */
    if (__PUBLIC_DEMO__) {
      const [{ inOneTransaction }, { seedFullFixture }] = await Promise.all([
        import('../data/demo/journal-seed'),
        import('../data/demo/fullFixture')
      ]);
      await inOneTransaction(result.driver, photoFiles, (seeding) =>
        seedFullFixture(seeding, todayEpochDay(), getLocale()));
    }
    for (const [key, value] of Object.entries(demoPreferences()) as [PreferenceKey, never][]) {
      await preferences.set(key, value);
    }
  }
  await moveLegacyAcknowledgements(preferences);
  await attachPreferences(preferences);
  current();
  activateLanguagePreference();

  // Publish after the last ownership check, so queued reads and draft
  // writes cannot obtain a session superseded while boot was preparing it.
  journal = attachJournal(openJournal(journalDriver, photoFiles));
  if (recoveryApproval !== null) {
    if (recoveryApproval.adopted || recoveryApproval.key.deref() !== dataKey) recoveryApproval = null;
    else recoveryApproval.adopted = true;
  }
  session.adopt(dataKey, result.driver);
  setActiveDriver(result.driver);
  useJournalFiles(photoFiles);
  journalIsOpen();

  dispatch({ type: 'journal-opened', journal: journal! });
  if (housekeeping) whenIdle(housekeeping);
}
