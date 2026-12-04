/* This page load's start (crashRecord.ts), held where the gate and Today both read it.
   hooks.client.ts begins it first thing and the layout says when the start got in. A
   record is kept until the next start that gets in, so the notice it raises is shown on
   one start only.

   Only the two listeners are here: they hold on to whatever is thrown until crashRecord.ts
   arrives, which keeps the stack reading out of the first load without missing an error
   during boot. That module reads the stored record before it notes anything over it.

   On Android the app's own process can die too (NativeCrash.java). Its record comes over
   the bridge after the web one and is shown in its place, and it is forgotten on the same
   events. */
import type { CrashRecord, Session } from './crashRecord';
import { isAndroid } from '$lib/platform';

let session: Session | null = null;
let record = $state<CrashRecord | null>(null);
let failedStartsBefore = $state(0);
const early: unknown[] = [];
let arrived = false;
let cleared = false;
let unloaded = false;
let forgetNative: (() => void) | null = null;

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
  const take = (thrown: unknown) => {
    if (session) session.note(thrown);
    else if (!unloaded) early.push(thrown);
  };
  target.addEventListener('error', (event) => take(event.error));
  target.addEventListener('unhandledrejection', (event) => take(event.reason));
  void import('./crashRecord').then(({ startSession }) => {
    session = startSession(storage, { origin: target.location.origin, appVersion, day: today });
    for (const thrown of early.splice(0)) session.note(thrown);
    failedStartsBefore = session.failedStartsBefore;
    if (!cleared) record = session.record;
    if (cleared) session.forgetFound();
    if (arrived) session.arrive();
    if (isAndroid()) void readNativeCrash();
  }).catch(() => {
    /* The chunk did not load (offline on a stale deploy): nothing is recorded or counted
       this start, and what was held goes rather than piling up. */
    unloaded = true;
    early.length = 0;
  });
}

async function readNativeCrash(): Promise<void> {
  const [{ takeNativeCrash }, { nativeCrash }] = await Promise.all([
    import('./crashRecord'),
    import('./native-crash-bridge')
  ]);
  const native = await takeNativeCrash(nativeCrash);
  if (!native) return;
  forgetNative = native.forget;
  if (!cleared) record = native.record;
  if (cleared || arrived) native.forget();
}

/** The journal is open and unlocked: this start got in. */
export function arriveInApp(): void {
  arrived = true;
  session?.arrive();
  forgetNative?.();
}

/** Sent, copied or dismissed: the notice goes and the gate stops carrying it. */
export function clearLastCrash(): void {
  cleared = true;
  record = null;
  session?.forgetFound();
  forgetNative?.();
}
