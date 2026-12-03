/* This page load's start (crashRecord.ts `startSession`), held where the gate and Today
   both read it. hooks.client.ts begins it first thing; the layout says when the start got
   in. A record is kept until the next start that gets in, so the notice it raises is
   shown on one start only. */
import { startSession, type CrashRecord, type Session } from './crashRecord';

let session: Session | null = null;
let record = $state<CrashRecord | null>(null);
let failedStartsBefore = $state(0);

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

export function beginStart(target: Window, storage: Storage, appVersion: string): void {
  session = startSession(target, storage, { origin: target.location.origin, appVersion, day: today });
  record = session.record;
  failedStartsBefore = session.failedStartsBefore;
}

/** The journal is open and unlocked: this start got in. */
export function arriveInApp(): void {
  session?.arrive();
}

/** Sent, copied or dismissed: the notice goes and the gate stops carrying it. */
export function clearLastCrash(): void {
  record = null;
  session?.forgetFound();
}
