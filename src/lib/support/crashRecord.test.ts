/* crashRecord.ts: what the web build keeps about an uncaught error until the next start.
   The type and the app's own code locations, never the message. */

import assert from "node:assert/strict";
import { test } from "vitest";
import {
  CRASH_KEY,
  FAILED_STARTS_KEY,
  countStart,
  crashRecordOf,
  forgetCrash,
  readCrash,
  rememberCrash,
  startSession,
  takeNativeCrash,
} from "./crashRecord.ts";
import { clearBrowserMirrors } from "../data/reset.ts";

const ORIGIN = "https://journal.example";
const MARKER = "Dr Kowalska said 42";
const AT = { origin: ORIGIN, appVersion: "1.3.0", day: () => "2026-12-04" };

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}

/** An error whose stack is the one a browser would write, message and all. */
function thrown(name: string, stack: string): Error {
  const error = new Error(MARKER);
  error.name = name;
  error.stack = stack;
  return error;
}

const CHROMIUM = thrown(
  "TypeError",
  `TypeError: ${MARKER}\n  and a second line of it ${ORIGIN}/_app/fake.js:9:9\n` +
    `    at readTile (${ORIGIN}/_app/immutable/chunks/Bx1.js:1:2345)\n` +
    `    at ${ORIGIN}/_app/immutable/nodes/2.js?v=3:4:56\n` +
    `    at chrome-extension://abcdef/content.js:1:1`,
);

const FIREFOX = thrown(
  "RangeError",
  `readTile@${ORIGIN}/_app/immutable/chunks/Bx1.js:1:2345\n@${ORIGIN}/_app/immutable/nodes/2.js:4:56\n`,
);

test("a Chromium stack gives the type and the app frames, in order, without the message", () => {
  assert.deepEqual(crashRecordOf(CHROMIUM, AT), {
    type: "TypeError",
    frames: ["chunks/Bx1.js:1:2345", "nodes/2.js:4:56"],
    appVersion: "1.3.0",
    day: "2026-12-04",
  });
});

test("a Firefox or Safari stack reads the same way", () => {
  assert.deepEqual(crashRecordOf(FIREFOX, AT)?.frames, [
    "chunks/Bx1.js:1:2345",
    "nodes/2.js:4:56",
  ]);
  assert.equal(crashRecordOf(FIREFOX, AT)?.type, "RangeError");
});

test("an error with no frame from the app leaves nothing", () => {
  assert.equal(
    crashRecordOf(
      thrown("Error", `Error: x\n    at chrome-extension://abc/c.js:1:1`),
      AT,
    ),
    null,
  );
  assert.equal(
    crashRecordOf(
      thrown("Error", `Error: x\n    at https://elsewhere.example/a.js:1:1`),
      AT,
    ),
    null,
  );
  assert.equal(crashRecordOf(MARKER, AT), null);
  assert.equal(crashRecordOf(null, AT), null);
});

test("a type name that is not a plain identifier is not kept", () => {
  const odd = thrown(MARKER, `x@${ORIGIN}/_app/a.js:1:1`);
  assert.equal(crashRecordOf(odd, AT)?.type, "Error");
});

test("each uncaught error leaves one record, the newest, and the message never reaches storage", () => {
  const storage = memoryStorage();
  const session = startSession(storage, AT);

  session.note(CHROMIUM);
  assert.equal(readCrash(storage)?.type, "TypeError");
  session.note(FIREFOX);
  assert.equal(
    readCrash(storage)?.type,
    "RangeError",
    "the newest one is kept",
  );
  assert.equal(storage.length, 2, "one record beside the start count");

  for (let index = 0; index < storage.length; index++) {
    const value = storage.getItem(storage.key(index)!) ?? "";
    assert.ok(!value.includes("Kowalska") && !value.includes("42"), value);
  }

  // An extension's error after that leaves the app's record as it was.
  session.note(thrown("Error", "Error: e\n    at moz-extension://x/y.js:1:1"));
  assert.equal(readCrash(storage)?.type, "RangeError");
});

test("a stored value that is not a record reads as none", () => {
  const storage = memoryStorage();
  storage.setItem(CRASH_KEY, '{"type":"x"}');
  assert.equal(readCrash(storage), null);
  storage.setItem(CRASH_KEY, "not json");
  assert.equal(readCrash(storage), null);
});

test("forgetting the record removes it", () => {
  const storage = memoryStorage();
  rememberCrash(storage, crashRecordOf(CHROMIUM, AT)!);
  forgetCrash(storage);
  assert.equal(readCrash(storage), null);
});

test("each start counts the starts before it that never got into the app", () => {
  const storage = memoryStorage();
  assert.equal(countStart(storage), 0);
  assert.equal(countStart(storage), 1);
  assert.equal(countStart(storage), 2);
  storage.removeItem(FAILED_STARTS_KEY);
  assert.equal(countStart(storage), 0);
});

test("a reset takes the record and the count with the rest of the app keys", () => {
  const storage = memoryStorage();
  rememberCrash(storage, crashRecordOf(CHROMIUM, AT)!);
  countStart(storage);
  clearBrowserMirrors(storage);
  assert.equal(storage.length, 0);
});

test("two starts in a row that never got in are what the third counts, and getting in sets it back", () => {
  const storage = memoryStorage();
  assert.equal(startSession(storage, AT).failedStartsBefore, 0);
  assert.equal(startSession(storage, AT).failedStartsBefore, 1);
  const third = startSession(storage, AT);
  assert.equal(third.failedStartsBefore, 2);
  third.arrive();
  assert.equal(startSession(storage, AT).failedStartsBefore, 0);
});

test("a start keeps the record it found until it gets in, and a newer one survives for the next", () => {
  const storage = memoryStorage();
  rememberCrash(storage, crashRecordOf(CHROMIUM, AT)!);

  const found = startSession(storage, AT);
  assert.equal(found.record?.type, "TypeError");
  found.arrive();
  assert.equal(readCrash(storage), null, "getting in forgets it");
  assert.equal(found.record?.type, "TypeError", "this start still shows it");

  rememberCrash(storage, crashRecordOf(CHROMIUM, AT)!);
  const next = startSession(storage, AT);
  next.note(FIREFOX);
  next.arrive();
  assert.equal(
    readCrash(storage)?.type,
    "RangeError",
    "the crash during this session is the next start’s",
  );
  next.forgetFound();
  assert.equal(readCrash(storage)?.type, "RangeError");
});

test("Android's record is taken if it has a record's shape, and forgotten once", async () => {
  const record = {
    type: "java.lang.IllegalStateException",
    frames: ["at a.b.c(SourceFile:12)"],
    appVersion: "1.3.0",
    day: "2026-12-04",
  };
  let forgets = 0;
  const store = (value: unknown, fails = false) => ({
    read: () =>
      fails
        ? Promise.reject(new Error("no bridge"))
        : Promise.resolve({ record: value }),
    forget: async () => void forgets++,
  });

  assert.equal(await takeNativeCrash(store(null)), null);
  assert.equal(await takeNativeCrash(store({ type: "x" })), null);
  assert.equal(await takeNativeCrash(store(record, true)), null);

  const taken = await takeNativeCrash(store(record));
  assert.deepEqual(taken?.record, record);
  taken?.forget();
  taken?.forget();
  assert.equal(forgets, 1);
});

test("a start shows Android's record unless already cleared, and forgets it when it gets in", async () => {
  const native = {
    type: "java.lang.IllegalStateException",
    frames: ["at a.b.c(SourceFile:12)"],
    appVersion: "1.3.0",
    day: "2026-12-04",
  };
  const store = () => {
    const state = { forgets: 0 };
    return {
      state,
      read: async () => ({ record: native }),
      forget: async () => void state.forgets++,
    };
  };

  const shown: unknown[] = [];
  const waiting = store();
  const before = startSession(memoryStorage(), AT);
  await before.adoptNative((record) => shown.push(record), waiting);
  assert.deepEqual(shown, [native]);
  assert.equal(waiting.state.forgets, 0);
  before.arrive();
  assert.equal(waiting.state.forgets, 1);

  const late = store();
  const arrived = startSession(memoryStorage(), AT);
  arrived.arrive();
  await arrived.adoptNative((record) => shown.push(record), late);
  assert.equal(
    shown.length,
    2,
    "a start that got in before the read still shows it once",
  );
  assert.equal(late.state.forgets, 1);

  const gone = store();
  const cleared = startSession(memoryStorage(), AT);
  cleared.forgetFound();
  await cleared.adoptNative((record) => shown.push(record), gone);
  assert.equal(shown.length, 2, "a cleared notice is not brought back");
  assert.equal(gone.state.forgets, 1);
});
