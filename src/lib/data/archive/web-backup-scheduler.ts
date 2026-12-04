/* Scheduled backups on the web build, in Chrome and Edge. A web app has no background work,
   so "scheduled" means checked: when the app opens after unlock, when it comes back to the
   front, and every quarter hour while it stays open (periodicCheck, Android's foreground
   check too). The layout starts this only on a ready, unlocked journal, so a backup that
   falls due while the journal is locked waits for unlock; locking stops a run part way.

   The folder rule (web-scheduled-backups spec): nothing here ever asks for the folder. A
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

/** One backup into the picked folder, sealed with the saved backup password, and the
    folder's record updated to match. "Back up now" and the schedule both come through here.
    The caller has already checked the folder is granted (and, for a click, asked for it). */
export async function backUpToWebFolder(
  destination: WebBackupDestination,
  options: { watch?: PackWatch; now?: () => number } = {}
): Promise<{ result: WebBackupResult; destination: WebBackupDestination }> {
  const result = await attempt(destination, options).catch(
    (error): WebBackupResult => ({ outcome: 'failed', reason: (error as Error)?.message || 'web-backup-failed' })
  );
  let next = destination;
  /* The verified backup is in the folder and counted already; failing to note it in the
     record only leaves the screen's lines behind, so it is not a failed backup. */
  const noted = (update: Promise<WebBackupDestination>, fallback: WebBackupDestination) =>
    update.catch((error) => {
      console.warn('could not note the backup in the folder record', error);
      return fallback;
    });
  const at = options.now?.() ?? Date.now();
  if (result.outcome === 'ok') {
    next = await noted(recordBackupSuccess(destination, result.writtenAt, result.written), {
      ...destination,
      lastSuccessAt: result.writtenAt,
      written: result.written,
      lastFailure: null
    });
  } else if (result.outcome === 'failed') {
    next = await noted(recordBackupFailure(destination, 'failed', at), { ...destination, lastFailure: { at, kind: 'failed' } });
  } else if (result.outcome === 'lost-access' && destination.lastFailure?.kind !== 'lost-access') {
    next = await noted(recordBackupFailure(destination, 'lost-access', at), {
      ...destination,
      lastFailure: { at, kind: 'lost-access' }
    });
  }
  if (next !== destination) for (const listener of listeners) listener();
  return { result, destination: next };
}

async function attempt(
  destination: WebBackupDestination,
  options: { watch?: PackWatch; now?: () => number }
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
      if (failure?.kind !== 'lost-access') {
        await recordBackupFailure(destination, 'lost-access', now);
        for (const listener of listeners) listener();
      }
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
