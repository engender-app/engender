/* Scheduled backups on the web build, in Chrome and Edge. A web app has no background work,
   so "scheduled" means checked: when the app opens after unlock, when it comes back to the
   front, and every quarter hour while it stays open (periodicCheck, Android's foreground
   check too). The layout starts this only on a ready, unlocked journal, so a backup that
   falls due while the journal is locked waits for unlock; locking stops a run part way.

   The folder rule: the app writes only while the browser already grants the folder, and
   only a click may ask for it, so nothing here ever asks. A
   browser that no longer grants it gets the lost-access state recorded with the time it
   first blocked a backup, and the export screen shows it; the stale-backup notice on Today
   does the rest. A backup that fails for any other reason is recorded with its time and
   said once, under the unprompted registry's rules for the export failure notice, quiet
   hours included (failureNotice.ts). On the web the notice is a toast, since the app is
   open whenever this runs. */

import { journal } from '$lib/data/live/journal.svelte';
import { prefs, setPreferenceDurably } from '$lib/data/prefs/store.svelte';
import { toast } from '$lib/stores/toasts.svelte';
import { m } from '$lib/paraglide/messages';
/* Relative, not `$lib`: the Node tier has no alias (auto-export-scheduler.ts says the same). */
import { quietHoursOf } from '../../unprompted/quietHours';
import { periodicCheck } from '../backgroundSchedulers';
import { nextDueAt } from './backup-schedule';
import { exportFailureNoticeStep } from './failureNotice';
import type { PackWatch } from './pack';
import { folderAccess, runWebFolderBackup } from './web-folder-backup';
import {
  loadBackupDestination,
  recordBackupFailure,
  recordBackupSuccess,
  type BackupFailureKind,
  type WebBackupDestination
} from './web-backup-destination';

/** A failed backup is tried again on a later check, but not within the hour. */
const RETRY_AFTER_MS = 60 * 60 * 1000;
const MIN_GAP_MS = 60 * 1000;

let running: AbortController | null = null;
let activeRun: Promise<void> | null = null;
let lastAttemptAt = 0;

const listeners = new Set<() => void>();

/** Called whenever a backup run changes the folder's record, so an open export screen can
    show it without waiting for its own next read. Returns the unsubscribe. */
export function onWebBackupChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type WebBackupResult = Awaited<ReturnType<typeof runWebFolderBackup>>;
/** How far the pack has got and a way to stop it, and the clock, for a test or a check. */
type BackupOptions = { watch?: PackWatch; now?: () => number };

/** One backup into the picked folder, sealed with the saved backup password, and the
    folder's record updated to match. "Back up now" and the schedule both come through here.
    The caller has already checked the folder is granted (and, for a click, asked for it). */
export async function backUpToWebFolder(
  destination: WebBackupDestination,
  options: BackupOptions = {}
): Promise<{ result: WebBackupResult; destination: WebBackupDestination }> {
  const result = await attempt(destination, options).catch(
    (error): WebBackupResult => ({ outcome: 'failed', reason: (error as Error)?.message || 'web-backup-failed' })
  );
  const at = options.now?.() ?? Date.now();
  let next = destination;
  if (result.outcome === 'ok') {
    next = await noted(destination, recordBackupSuccess(destination, result.writtenAt, result.written), {
      lastSuccessAt: result.writtenAt,
      written: result.written,
      lastFailure: null
    });
  } else if (result.outcome === 'failed') {
    next = await noteFailure(destination, 'failed', at);
  } else if (result.outcome === 'lost-access') {
    next = await noteFailure(destination, 'lost-access', at);
  }
  return { result, destination: next };
}

/* A failure, with its time. A blocked backup keeps the time it first waited, so the screen
   can say how long it has been waiting. */
function noteFailure(destination: WebBackupDestination, kind: BackupFailureKind, at: number) {
  if (kind === 'lost-access' && destination.lastFailure?.kind === 'lost-access') return Promise.resolve(destination);
  return noted(destination, recordBackupFailure(destination, kind, at), { lastFailure: { at, kind } });
}

/* The record written, and anyone showing it told. A record that cannot be written leaves
   only the screen's lines behind: a verified backup is in the folder and counted already,
   so it is not a failed backup. */
async function noted(
  destination: WebBackupDestination,
  update: Promise<WebBackupDestination>,
  change: Partial<WebBackupDestination>
): Promise<WebBackupDestination> {
  const next = await update.catch((error) => {
    console.warn('could not note the backup in the folder record', error);
    return { ...destination, ...change };
  });
  for (const listener of listeners) listener();
  return next;
}

async function attempt(
  destination: WebBackupDestination,
  options: BackupOptions
): Promise<WebBackupResult> {
  const password = await journal.archive.readBackupPassword();
  if (password === null) throw new Error('no-password');
  // The backup's age is the journal's at capture, so the time is read before it.
  const snapshotAt = Date.now();
  const snapshot = await journal.archive.snapshot();
  return runWebFolderBackup(
    { snapshot, snapshotAt, preferences: prefs },
    {
      folder: destination.folder,
      password,
      written: destination.written,
      now: options.now,
      watch: options.watch,
      recordBackup: (at) => {
        if (options.watch?.signal?.aborted) return;
        prefs.lastBackupAt = at;
        prefs.backupNoticeDismissed = false;
      }
    }
  );
}

/* Android's notice step, with a toast where Android posts a notification. A failure inside
   quiet hours is held and posted by a later check outside them. Called on every check, so a
   held notice goes out even when no backup is due. */
async function reportFailure(failedNow: boolean, at: number) {
  const step = exportFailureNoticeStep({
    failedNow,
    held: prefs.heldExportFailureNotice,
    enabled: prefs.exportFailureNoticeEnabled,
    quiet: quietHoursOf(prefs),
    at: new Date(at)
  });
  if (step.post) toast(m.notif_export_failure_notice_title(), { kind: 'failed' });
  if (prefs.heldExportFailureNotice !== step.held) await setPreferenceDurably('heldExportFailureNotice', step.held);
}

async function run(owner: AbortController, now: number) {
  try {
    const destination = await loadBackupDestination();
    if (!destination || !(await journal.archive.hasBackupPassword())) {
      await reportFailure(false, now);
      return;
    }
    const failure = destination.lastFailure;
    const due =
      now >= nextDueAt({ schedule: prefs.autoExportSchedule, lastSuccessAt: destination.lastSuccessAt }) &&
      !(failure?.kind === 'failed' && now - failure.at < RETRY_AFTER_MS);
    if (!due) {
      await reportFailure(false, now);
      return;
    }
    if ((await folderAccess(destination.folder)) === 'lost') {
      await noteFailure(destination, 'lost-access', now);
      await reportFailure(false, now);
      return;
    }
    owner.signal.throwIfAborted();
    const { result } = await backUpToWebFolder(destination, { watch: { signal: owner.signal }, now: () => now });
    if (owner.signal.aborted) return;
    // Said once per run of failures: a retry that fails again moves the time, not the notice.
    await reportFailure(result.outcome === 'failed' && failure?.kind !== 'failed', now);
  } catch (error) {
    if (owner.signal.aborted) return;
    console.error('scheduled web backup failed', error);
  } finally {
    if (running === owner) {
      running = null;
      activeRun = null;
    }
  }
}

function maybeRun() {
  if (running) return;
  const now = Date.now();
  if (now - lastAttemptAt < MIN_GAP_MS) return;
  const owner = new AbortController();
  running = owner;
  lastAttemptAt = now;
  activeRun = run(owner, now);
}

const check = periodicCheck(() => maybeRun());

/** The check, now rather than at the next quarter hour: after a click gave the folder back,
    a backup that was waiting for it runs at once. */
export function checkWebBackupNow() {
  lastAttemptAt = 0;
  maybeRun();
}

export function startWebBackupScheduler() {
  lastAttemptAt = 0;
  check.start();
}

/** Settles when the check under way, if any, has finished. */
export function webBackupIdle(): Promise<void> {
  return activeRun ?? Promise.resolve();
}

/** On lock and on reset: no new checks, and a run part way is stopped with nothing left. */
export function stopWebBackupScheduler(): Promise<void> {
  check.stop();
  running?.abort();
  return activeRun ?? Promise.resolve();
}
