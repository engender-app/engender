/* What the web build keeps about an uncaught error until the next start
   (docs/adr/draft-crash-location-outside-the-journal.md). The journal may be locked when
   the error happens, so the record lives in localStorage beside it rather than in it, and
   holds only what cannot quote the journal: the error's type and the app's own code
   locations. Never the message, and never a rejection's reason: either can carry entry
   text. Imported on demand by lastCrash.svelte.ts, so none of this is in the first load. */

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
export const CRASH_KEY = "engender-last-crash";
export const FAILED_STARTS_KEY = "engender-failed-starts";

const MAX_FRAMES = 12;
const IDENTIFIER = /^[A-Za-z_$][\w$]{0,63}$/;

interface Where {
  origin: string;
  appVersion: string;
  day: () => string;
}

/** The record an uncaught error or rejection leaves, or null when none of its frames is
    the app's own: a browser extension's error, or a reason that is not an error. */
export function crashRecordOf(
  thrown: unknown,
  where: Where,
): CrashRecord | null {
  if (typeof thrown !== "object" || thrown === null) return null;
  const { name, stack } = thrown as { name?: unknown; stack?: unknown };
  if (typeof stack !== "string") return null;
  let lines = stack.split("\n");
  /* V8 opens the stack with "Name: message", and a message can run over several lines,
     so everything before the first "    at" line is the message and goes unread. Firefox
     and Safari write frames only. */
  const firstFrame = lines.findIndex((line) => /^\s+at /.test(line));
  if (firstFrame > 0) lines = lines.slice(firstFrame);
  const frames: string[] = [];
  for (const line of lines) {
    const url = /(\S+?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!url) continue;
    const address = url[1].replace(/^.*?(?=[a-z][\w+.-]*:\/\/)/i, "");
    if (!address.startsWith(where.origin + "/")) continue;
    /* Every built chunk sits under /_app/immutable/; without it a frame fits one line of
       the report on a phone. source-maps.mjs puts it back. */
    const path = address
      .slice(where.origin.length)
      .replace(/[?#].*$/, "")
      .replace(/^\/_app\/immutable\//, "");
    frames.push(`${path}:${url[2]}:${url[3]}`);
    if (frames.length === MAX_FRAMES) break;
  }
  if (!frames.length) return null;
  return {
    type: typeof name === "string" && IDENTIFIER.test(name) ? name : "Error",
    frames,
    appVersion: where.appVersion,
    day: where.day(),
  };
}

export function rememberCrash(storage: Storage, record: CrashRecord): void {
  try {
    storage.setItem(CRASH_KEY, JSON.stringify(record));
  } catch {
    // A full or refused storage loses the record, which is all it can lose.
  }
}

/** A stored value, from localStorage or Android's record (NativeCrash.java), if it has a
    record's shape. */
export function asCrashRecord(value: unknown): CrashRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, frames, appVersion, day } = value as Record<string, unknown>;
  if (
    typeof type !== "string" ||
    typeof appVersion !== "string" ||
    typeof day !== "string"
  )
    return null;
  if (
    !Array.isArray(frames) ||
    !frames.every((frame) => typeof frame === "string")
  )
    return null;
  return { type, frames, appVersion, day };
}

/** The stored record, or null when there is none or what is stored is not one. */
export function readCrash(storage: Storage): CrashRecord | null {
  try {
    return asCrashRecord(JSON.parse(storage.getItem(CRASH_KEY) ?? "null"));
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
    const before = Math.max(
      0,
      Number.parseInt(storage.getItem(FAILED_STARTS_KEY) ?? "0", 10) || 0,
    );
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

/** One start: counted, holding the record the last session left, noting its own. */
export interface Session {
  readonly failedStartsBefore: number;
  /** The record this start found, if any. Stays readable after `arrive`. */
  readonly record: CrashRecord | null;
  /** An uncaught error or a rejection's reason: kept as the newest record if it has a
      frame from the app. */
  note(thrown: unknown): void;
  /** The journal is open and unlocked: the count ends, and the found record is forgotten. */
  arrive(): void;
  /** Sent, copied or dismissed: the found record is forgotten. */
  forgetFound(): void;
  /** Android's own record, if its process left one: handed to `show` in place of the web
      one unless the notice was already cleared, and forgotten on the same events. The
      bridge is loaded here rather than by the caller, to keep its import out of the first
      load; tests pass a store. */
  adoptNative(
    show: (record: CrashRecord) => void,
    store?: NativeCrashStore,
  ): Promise<void>;
}

/** Counts this start and reads what the last one left, before anything is noted over it. */
export function startSession(storage: Storage, where: Where): Session {
  const failedStartsBefore = countStart(storage);
  const record = readCrash(storage);
  let found = record && JSON.stringify(record);
  /* Only the record this start found: one written since then is the next start's. */
  let forgetNative: (() => void) | null = null;
  const forgetFound = () => {
    const now = found && readCrash(storage);
    if (now && JSON.stringify(now) === found) forgetCrash(storage);
    found = null;
    forgetNative?.();
  };
  let arrived = false;
  let cleared = false;
  return {
    failedStartsBefore,
    record,
    note(thrown) {
      const crash = crashRecordOf(thrown, where);
      if (crash) rememberCrash(storage, crash);
    },
    arrive() {
      if (arrived) return;
      arrived = true;
      forgetFailedStarts(storage);
      forgetFound();
    },
    forgetFound() {
      cleared = true;
      forgetFound();
    },
    async adoptNative(show, store) {
      /* A bridge chunk that does not load (a stale deploy) leaves nothing to show, rather than
         a rejection this session would record as a crash of its own. */
      const source =
        store ??
        (await import("../android/native-crash-bridge").catch(() => null))
          ?.nativeCrash;
      if (!source) return;
      const native = await takeNativeCrash(source);
      if (!native) return;
      forgetNative = native.forget;
      if (!cleared) show(native.record);
      if (cleared || arrived) native.forget();
    },
  };
}

/** Where Android keeps the record its own process left (android/native-crash-bridge.ts). */
export interface NativeCrashStore {
  read(): Promise<{ record: unknown }>;
  forget(): Promise<void>;
}

/** Android's record, if there is one, and a way to forget it once. It is shown in place of
    a web record: the process that wrote it ended after anything the page noted. */
export async function takeNativeCrash(
  store: NativeCrashStore,
): Promise<{ record: CrashRecord; forget(): void } | null> {
  const found = await store.read().catch(() => ({ record: null }));
  const record = asCrashRecord(found.record);
  if (!record) return null;
  let forgotten = false;
  return {
    record,
    forget() {
      if (forgotten) return;
      forgotten = true;
      void store.forget().catch(() => {});
    },
  };
}
