/* This start's view of the crash record (crashRecord.ts), so the gate and Today read one
   value. `beginStart` runs once per page load from hooks.client.ts: it counts the start,
   keeps the record the last session left, and starts recording this one's. Getting into
   the app forgets both stored values, so a record is kept until the next start that gets
   in, and the notice it raises is a once-only thing. A record written during this session
   stays stored for the next one. */
import {
  countStart,
  forgetCrash,
  forgetFailedStarts,
  readCrash,
  watchForCrashes,
  type CrashRecord
} from './crashRecord';

let record = $state<CrashRecord | null>(null);
let failedStartsBefore = $state(0);
let arrived = false;
let storage: Storage | null = null;
let stored: string | null = null;

export const lastCrash = {
  /** The record the previous session left, until it is sent, copied or dismissed. */
  get record() {
    return record;
  },
  /** How many starts in a row before this one never got into the app. */
  get failedStartsBefore() {
    return failedStartsBefore;
  }
};

/** The local day, YYYY-MM-DD: the date a person would give, not UTC's. */
function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function beginStart(target: Window, from: Storage, appVersion: string): void {
  storage = from;
  failedStartsBefore = countStart(from);
  record = readCrash(from);
  stored = record && JSON.stringify(record);
  watchForCrashes(target, from, { origin: target.location.origin, appVersion, day: today });
}

/* Only the record this start found: one written since then is the next start's. */
function forgetFoundRecord() {
  if (!storage || !stored) return;
  const now = readCrash(storage);
  if (now && JSON.stringify(now) === stored) forgetCrash(storage);
  stored = null;
}

/** The journal is open and unlocked: this start got in. */
export function arriveInApp(): void {
  if (arrived || !storage) return;
  arrived = true;
  forgetFailedStarts(storage);
  forgetFoundRecord();
}

/** Sent, copied or dismissed: the notice goes and the gate stops carrying it. */
export function clearLastCrash(): void {
  record = null;
  forgetFoundRecord();
}
