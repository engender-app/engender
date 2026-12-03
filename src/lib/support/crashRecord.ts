/* What the web build keeps about an uncaught error until the next start
   (docs/adr/draft-crash-location-outside-the-journal.md). The journal may be locked when
   the error happens, so the record lives in localStorage beside it rather than in it, and
   holds only what cannot quote the journal: the error's type and the app's own code
   locations. Never the message, and never a rejection's reason: either can carry entry
   text. Imports nothing, so it can run first thing in hooks.client.ts. */

/** One error, the newest. */
export interface CrashRecord {
  /** The error's class name, such as TypeError. */
  type: string;
  /** Where in the app's own code it happened, `/path:line:column`, innermost first. */
  frames: string[];
  appVersion: string;
  /** The local day it happened, YYYY-MM-DD. */
  day: string;
}

/* Under the `engender-` prefix, so a reset and "Delete everything" sweep both
   (reset.ts clearBrowserMirrors). */
export const CRASH_KEY = 'engender-last-crash';
export const FAILED_STARTS_KEY = 'engender-failed-starts';

const MAX_FRAMES = 12;
const IDENTIFIER = /^[A-Za-z_$][\w$]{0,63}$/;

interface Where {
  origin: string;
  appVersion: string;
  day: () => string;
}

/** The record an uncaught error or rejection leaves, or null when none of its frames is
    the app's own: a browser extension's error, or a reason that is not an error. */
export function crashRecordOf(thrown: unknown, where: Where): CrashRecord | null {
  if (typeof thrown !== 'object' || thrown === null) return null;
  const { name, stack } = thrown as { name?: unknown; stack?: unknown };
  if (typeof stack !== 'string') return null;
  let lines = stack.split('\n');
  /* V8 opens the stack with "Name: message", and a message can run over several lines,
     so everything before the first "    at" line is the message and goes unread. Firefox
     and Safari write frames only. */
  const firstFrame = lines.findIndex((line) => /^\s+at /.test(line));
  if (firstFrame > 0) lines = lines.slice(firstFrame);
  const frames: string[] = [];
  for (const line of lines) {
    const url = /(\S+?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!url) continue;
    const address = url[1].replace(/^.*?(?=[a-z][\w+.-]*:\/\/)/i, '');
    if (!address.startsWith(where.origin + '/')) continue;
    const path = address.slice(where.origin.length).replace(/[?#].*$/, '');
    frames.push(`${path}:${url[2]}:${url[3]}`);
    if (frames.length === MAX_FRAMES) break;
  }
  if (!frames.length) return null;
  return {
    type: typeof name === 'string' && IDENTIFIER.test(name) ? name : 'Error',
    frames,
    appVersion: where.appVersion,
    day: where.day()
  };
}

export function rememberCrash(storage: Storage, record: CrashRecord): void {
  try {
    storage.setItem(CRASH_KEY, JSON.stringify(record));
  } catch {
    // A full or refused storage loses the record, which is all it can lose.
  }
}

/** The stored record, or null when there is none or what is stored is not one. */
export function readCrash(storage: Storage): CrashRecord | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(CRASH_KEY) ?? 'null');
    if (typeof value !== 'object' || value === null) return null;
    const { type, frames, appVersion, day } = value as Record<string, unknown>;
    if (typeof type !== 'string' || typeof appVersion !== 'string' || typeof day !== 'string') return null;
    if (!Array.isArray(frames) || !frames.every((frame) => typeof frame === 'string')) return null;
    return { type, frames, appVersion, day };
  } catch {
    return null;
  }
}

export function forgetCrash(storage: Storage): void {
  try {
    storage.removeItem(CRASH_KEY);
  } catch {
    // Nothing to do: the next start reads it again and offers it again.
  }
}

/** Counts this start, and answers how many starts in a row before it never got into the
    app. Getting in sets it back to nothing (`forgetFailedStarts`). */
export function countStart(storage: Storage): number {
  try {
    const before = Math.max(0, Number.parseInt(storage.getItem(FAILED_STARTS_KEY) ?? '0', 10) || 0);
    storage.setItem(FAILED_STARTS_KEY, String(before + 1));
    return before;
  } catch {
    return 0;
  }
}

export function forgetFailedStarts(storage: Storage): void {
  try {
    storage.removeItem(FAILED_STARTS_KEY);
  } catch {
    // The count then runs on, and the gate offers a report it did not need to.
  }
}

/** Records every uncaught error and unhandled rejection that reaches `target`, keeping the
    newest. Returns the way to stop. */
export function watchForCrashes(target: EventTarget, storage: Storage, where: Where): () => void {
  const record = (thrown: unknown) => {
    const crash = crashRecordOf(thrown, where);
    if (crash) rememberCrash(storage, crash);
  };
  const onError = (event: Event) => record((event as ErrorEvent).error);
  const onRejection = (event: Event) => record((event as PromiseRejectionEvent).reason);
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}

/** One start: counted, holding the record the last session left, recording its own. */
export interface Session {
  readonly failedStartsBefore: number;
  /** The record this start found, if any. Stays readable after `arrive`. */
  readonly record: CrashRecord | null;
  /** The journal is open and unlocked: the count ends, and the found record is forgotten. */
  arrive(): void;
  /** Sent, copied or dismissed: the found record is forgotten. */
  forgetFound(): void;
}

export function startSession(target: EventTarget, storage: Storage, where: Where): Session {
  const failedStartsBefore = countStart(storage);
  const record = readCrash(storage);
  let found = record && JSON.stringify(record);
  watchForCrashes(target, storage, where);
  /* Only the record this start found: one written since then is the next start's. */
  const forgetFound = () => {
    const now = found && readCrash(storage);
    if (now && JSON.stringify(now) === found) forgetCrash(storage);
    found = null;
  };
  let arrived = false;
  return {
    failedStartsBefore,
    record,
    arrive() {
      if (arrived) return;
      arrived = true;
      forgetFailedStarts(storage);
      forgetFound();
    },
    forgetFound
  };
}
