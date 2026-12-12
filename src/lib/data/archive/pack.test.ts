import assert from 'node:assert/strict';
import v8 from 'node:v8';
import { runInNewContext } from 'node:vm';
import { test } from 'vitest';
import { DecryptionFailedError } from '../../crypto/aesGcm.ts';
import { deriveKey } from '../../crypto/argon2id.ts';
import { PREFERENCE_DEFAULTS, DEVICE_LOCAL_KEYS, PORTABLE_KEYS, type PreferenceValues } from '../prefs/catalogue.ts';
import { openJournal } from '../journal/journal.ts';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import { verifyArchive } from '../journal/restore.ts';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import {
  CHUNK_SIZE,
  CorruptArchiveError,
  UnsupportedArchiveError,
  byteReader,
  collect,
  readArchiveHeader,
  unframeArchive
} from './container.ts';
import { packArchive, openArchive, type ArchiveContents, type KeyDerivation } from './pack.ts';
import { pinnedRows } from '../pinnedRows.ts';
import { portablePreferences, type ArchiveJournal } from './payload.ts';

/* The archive parameters take about a second per derivation by design
   (ADR-0013), and these tests derive a key twice per round trip. The
   format does not care what the parameters are - they travel in the
   header - so the tests use a cheap set and the browser tier packs with
   the real ones. */
const CHEAP_KDF = { memorySize: 256, iterations: 1, parallelism: 1, hashLength: 32 };

const bytes = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));

async function populatedJournal() {
  const db = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();

  const voice = await journal.dimensions.addCustomDimension({ name: 'Voice', low: 'off', high: 'mine', min: 0, max: 10 });
  const entry = await journal.entries.upsertEntry({
    epochDay: 20000,
    mood: 4,
    note: 'zażółć gęślą jaźń',
    dims: { [voice.key]: 7 },
    tags: ['e-happy']
  });
  await journal.photos.attach({ entryId: entry }, { full: bytes('full bytes of a photo'), thumb: bytes('thumb') });
  const milestone = await journal.milestones.upsertMilestone({ name: 'HRT start', epochDay: 19000 });
  await journal.photos.attach({ milestoneId: milestone }, { full: bytes('milestone photo'), thumb: bytes('mt') });
  await journal.labs.upsertResult({ epochDay: 20000, analyte: 'estradiol', value: 412.5, unit: 'pmol/L' });
  await journal.reminders.upsertReminder({
    title: 'injection',
    time: '08:00',
    recurrence: 'DAILY',
    interval: null,
    anchorEpochDay: null,
    epochDay: null,
    enabled: true
  });
  return { journal, files };
}

/** Everything set to something other than its default, so a device-local
    preference that leaked into an archive would be recognisable in it. */
function everyPreferenceSet(): PreferenceValues {
  return {
    ...PREFERENCE_DEFAULTS,
    onboarded: true,
    name: 'Alicja',
    activeScales: ['euphoria_dysphoria', 'femininity', 'masculinity', 'binary_nonbinary', 'agender_gendered'],
    metricKind: 'dimension',
    metricDimension: 'femininity',
    theme: 'dark',
    palette: 'lesbian',
    language: 'pl',
    lastExportFailureNotifiedAt: 1706000000000,
    lockAfter: 'immediately',
    disguise: true,
    allowScreenCapture: true,
    checkInEnabled: true,
    checkInTime: '07:30',
    autoExportEnabled: true,
    autoExportSchedule: 'monthly',
    lastBackupAt: 1_700_000_000_000,
    backupNoticeDismissedAt: 1_700_000_500_000,
    pinnedRows: ['wear', 'effects', 'care'],
    onboardingAreas: ['effects'],
    surfaceOverrides: { 'wear-timer': false },
    acknowledgements: {
      snoozes: { 'ready-letter': 1_800_000_000_000 },
      readLetterIds: ['0b2f6c1e-5d3a-4f7e-9a10-1c2d3e4f5a6b'],
      greetedLetterIds: ['7e9d4c2a-8b1f-4a3c-b5d6-0f1e2d3c4b5a'],
      hasEntries: true
    }
  };
}

async function contentsOf(preferences = everyPreferenceSet()): Promise<{ contents: ArchiveContents; files: ReturnType<typeof fakeFileStore> }> {
  const { journal, files } = await populatedJournal();
  const snapshot = await journal.archive.snapshot();
  return {
    files,
    contents: {
      journal: snapshot.journal,
      preferences: portablePreferences(preferences),
      files: snapshot.files,
      readFile: snapshot.readFile
    }
  };
}

const pack = (contents: ArchiveContents, password = 'correct horse') =>
  collect(packArchive(contents, password, CHEAP_KDF));

async function* oneShot(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

async function unpack(archive: Uint8Array, password = 'correct horse') {
  const opened = await openArchive(oneShot(archive), password);
  const files = [];
  for await (const file of opened.files) files.push(file);
  return { payload: opened.payload, files };
}

test('round-trips the journal, its photos and its portable preferences', async () => {
  const { contents } = await contentsOf();

  const { payload, files } = await unpack(await pack(contents));

  assert.deepEqual(payload.journal, contents.journal);
  assert.deepEqual(payload.files, contents.files);
  assert.deepEqual(payload.preferences, portablePreferences(everyPreferenceSet()));

  assert.deepEqual(
    files.map((f) => f.name),
    contents.files.map((f) => f.name)
  );
  for (const file of files) {
    assert.deepEqual(file.bytes, await contents.readFile(file.name));
  }
});

test('the journal that comes back out holds what went in', async () => {
  const { contents } = await contentsOf();

  const { payload } = await unpack(await pack(contents));

  const entry = payload.journal.entries[0];
  assert.equal(entry.note, 'zażółć gęślą jaźń');
  assert.equal(entry.mood, 4);
  assert.deepEqual(entry.tags, ['e-happy']);
  assert.equal(entry.photos.length, 1);
  assert.equal(payload.journal.milestones[0].name, 'HRT start');
  assert.equal(payload.journal.labResults[0].analyte, 'estradiol');
  assert.equal(payload.journal.reminders[0].title, 'injection');
  assert.ok(payload.journal.dimensions.some((d) => d.name === 'Voice'));
});

test('a lab result survives the encrypted archive and restores into another journal', async () => {
  const { contents } = await contentsOf();
  const opened = await openArchive(oneShot(await pack(contents)), 'correct horse');
  const target = openJournal(await migratedDb(), fakeFileStore());

  await target.archive.replace({ journal: opened.payload.journal, files: opened.files });

  const [result] = await target.labs.getResults('estradiol');
  assert.deepEqual(
    {
      epochDay: result.epochDay,
      analyte: result.analyte,
      value: result.value,
      unit: result.unit,
      note: result.note
    },
    { epochDay: 20000, analyte: 'estradiol', value: 412.5, unit: 'pmol/L', note: '' }
  );
});

/* The floor added sits on the two fields that choose a password, never on the one that
   opens an archive: an archive made before that floor existed has to keep opening. */
test('an archive made with a password under the floor still opens', async () => {
  const { contents } = await contentsOf();

  const { payload } = await unpack(await pack(contents, 'four'), 'four');

  assert.deepEqual(payload.journal, contents.journal);
});

test('the front page somebody arranged survives an archive, in their order', async () => {
  /* The claim is not that two keys are present - `payload.test.ts` covers
     the allowlist. It is that a restore lands somebody back on the front
     page they built: the same rows, in the same order. So the round trip is asserted through the
     resolution the screen itself calls, over the preferences as the archive
     hands them back.

     The pins deliberately disagree with the onboarding answer travelling
     beside them - three rows against one - so an import that dropped the
     arrangement and fell back to the default would come back as
     `effects` alone rather than as a passing test. */
  const { contents } = await contentsOf();

  const { payload } = await unpack(await pack(contents));
  const restored = payload.preferences;
  const reading = { todayEpochDay: 20_000, lastWrites: {}, states: {}, forward: {} };

  assert.deepEqual(
    pinnedRows(restored, reading).map((row) => row.spec.key),
    ['wear', 'effects', 'care']
  );
});

test('a wrong password is rejected cleanly, and says only that', async () => {
  const { contents } = await contentsOf();
  const archive = await pack(contents);

  await assert.rejects(unpack(archive, 'Correct Horse'), (error: Error) => {
    assert.ok(error instanceof DecryptionFailedError);
    assert.equal(error.message, 'wrong password');
    return true;
  });
});

test('no device-local preference travels, in the archive or in its plaintext', async () => {
  const { contents } = await contentsOf();
  const archive = await pack(contents);

  const { payload } = await unpack(archive);
  assert.deepEqual(Object.keys(payload.preferences).sort(), [...PORTABLE_KEYS].sort());

  /* Not just "the keys look right": no device-local key is named anywhere
     in the decrypted body, wherever an export path might have put it, and
     the PIN hash - the value whose presence in a file would matter most -
     is in neither the plaintext nor the archive's own bytes. Searching for
     the other nine values would prove less than it looks: seven of them
     are booleans, and "true" appears in an archive for a dozen honest
     reasons. */
  const plaintext = new TextDecoder().decode(await decryptedBody(archive));
  for (const key of DEVICE_LOCAL_KEYS) {
    assert.ok(!plaintext.includes(`"${key}"`), `${key} is in the archive`);
  }

  const deviceLocal = String(everyPreferenceSet().lastExportFailureNotifiedAt!);
  assert.ok(!plaintext.includes(deviceLocal), 'a device-local value is in the archive');
  assert.ok(
    !new TextDecoder('latin1').decode(archive).includes(deviceLocal),
    "a device-local value is in the archive's bytes"
  );
});

/** The decrypted body, read the way openArchive reads it. */
async function decryptedBody(archive: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const reader = byteReader(oneShot(archive));
  const { header, headerBytes } = await readArchiveHeader(reader);
  const key = await deriveKey('correct horse', header.salt, header.kdf);
  return collect(unframeArchive(reader, header, headerBytes, key));
}

test('a truncated archive is a damaged file rather than importing part of it', async () => {
  const { contents } = await contentsOf();
  const archive = await pack(contents);

  // A real archive, really cut short - photos and all.
  await assert.rejects(
    unpack(archive.subarray(0, archive.length - 40)),
    (error: Error) => error instanceof DecryptionFailedError || error instanceof CorruptArchiveError
  );
});

test('an archive with a byte flipped in its body is a damaged file', async () => {
  const { contents } = await contentsOf();
  const archive = await pack(contents);
  const corrupted = new Uint8Array(archive);
  corrupted[corrupted.length - 100] ^= 0xff;

  await assert.rejects(unpack(corrupted), CorruptArchiveError);
});

test('an archive from a newer format version is refused before the password is used', async () => {
  const { contents } = await contentsOf();
  const archive = new Uint8Array(await pack(contents));
  new DataView(archive.buffer).setUint16(6, 99);

  await assert.rejects(unpack(archive, 'anything at all'), UnsupportedArchiveError);
});

test('a file that is not an archive is refused', async () => {
  await assert.rejects(unpack(bytes('PK a zip file, or a photo, or anything else')), UnsupportedArchiveError);
});

/* The backup health drill: proves an archive still opens
   without ever handing it a driver or a file store to write into. Every
   case below reuses the same refusals openArchive/unpack already prove -
   the drill's whole point is that it is the restore path with the write
   step removed, not a second way to fail. */
test('verifying a sound archive succeeds and reports nothing to write', async () => {
  const { contents } = await contentsOf();
  const archive = await pack(contents);

  await assert.doesNotReject(verifyArchive(oneShot(archive), 'correct horse'));
});

test('verifying rejects a wrong password, the same as opening it would', async () => {
  const { contents } = await contentsOf();
  const archive = await pack(contents);

  await assert.rejects(verifyArchive(oneShot(archive), 'Correct Horse'), DecryptionFailedError);
});

test('verifying notices a corrupt second chunk that opening alone never reads', async () => {
  // A photo just over one chunk (container.ts's CHUNK_SIZE) so the body
  // spans two chunks: the payload JSON is small enough that decoding it
  // pulls only the first chunk, leaving the second's tag unchecked until
  // something reads past it. Opening alone hands back a lazy generator over
  // the files (pack.ts's OpenedArchive doc) and stops there - the drill has
  // to drain it, which is the property this test is really about.
  const length = CHUNK_SIZE + 4096;
  const contents: ArchiveContents = {
    journal: EMPTY_JOURNAL,
    preferences: portablePreferences(PREFERENCE_DEFAULTS),
    files: [{ name: 'big.jpg', length }],
    async readFile() {
      return new Uint8Array(length).fill(7);
    }
  };
  const archive = await pack(contents);
  const corrupted = new Uint8Array(archive);
  corrupted[corrupted.length - 100] ^= 0xff;

  await assert.doesNotReject(openArchive(oneShot(corrupted), 'correct horse'));
  await assert.rejects(verifyArchive(oneShot(corrupted), 'correct horse'), CorruptArchiveError);
});

test('verifying a truncated archive fails rather than passing on a silently short one', async () => {
  const { contents } = await contentsOf();
  const archive = await pack(contents);

  await assert.rejects(
    verifyArchive(oneShot(archive.subarray(0, archive.length - 40)), 'correct horse'),
    (error: Error) => error instanceof DecryptionFailedError || error instanceof CorruptArchiveError
  );
});

test('an oversized final frame rejects a restore before replacing journal rows', async () => {
  const { journal: live } = await populatedJournal();
  const before = await live.archive.snapshot();
  const length = CHUNK_SIZE + 4096;
  const archive = await pack({
    journal: EMPTY_JOURNAL,
    preferences: portablePreferences(PREFERENCE_DEFAULTS),
    files: [{ name: 'big.jpg', length }],
    async readFile() {
      return new Uint8Array(length);
    }
  });
  const oversized = new Uint8Array(archive.length + 8 * 1024 * 1024);
  oversized.set(archive);
  const { payload, files } = await openArchive(oneShot(oversized), 'correct horse');

  await assert.rejects(live.archive.replace({ journal: payload.journal, files }), CorruptArchiveError);
  assert.deepEqual((await live.archive.snapshot()).journal, before.journal);
});

test('verifying an archive from a newer format version is refused before the password is used', async () => {
  const { contents } = await contentsOf();
  const archive = new Uint8Array(await pack(contents));
  new DataView(archive.buffer).setUint16(6, 99);

  await assert.rejects(verifyArchive(oneShot(archive), 'anything at all'), UnsupportedArchiveError);
});

test('verifying an archive whose journal shape is unreadable fails before anything else runs', async () => {
  const { contents } = await contentsOf();
  const broken = { ...contents, journal: { ...contents.journal, entries: 'not an array' as never } };
  const archive = await pack(broken);

  await assert.rejects(verifyArchive(oneShot(archive), 'correct horse'), CorruptArchiveError);
});

test('verifying a different archive leaves a live journal exactly as it was', async () => {
  const { journal: live } = await populatedJournal();
  const before = await live.archive.snapshot();

  const { contents } = await contentsOf();
  const archive = await pack(contents);

  await verifyArchive(oneShot(archive), 'correct horse');
  await assert.rejects(verifyArchive(oneShot(archive), 'wrong password entirely'));

  const oversized = new Uint8Array(archive.length + 8 * 1024 * 1024);
  oversized.set(archive);
  await assert.rejects(verifyArchive(oneShot(oversized), 'correct horse'), CorruptArchiveError);

  assert.deepEqual((await live.archive.snapshot()).journal, before.journal);
});

/* Peak memory is the reason the format is chunked at all (ADR-0007), so
   these two check the property rather than the shape: nothing may read the
   photo set into memory to pack it, and nothing may hold more than a chunk
   of what it has already packed. A fixture big enough to matter, with the
   bytes generated on demand so the fixture itself is not what fills the
   heap. */
const BIG_FILE = 2 * 1024 * 1024;
const BIG_FILE_COUNT = 32;

const EMPTY_JOURNAL: ArchiveJournal = emptyArchiveJournal();

function bigContents(): { contents: ArchiveContents; reads: string[] } {
  const reads: string[] = [];
  const files = Array.from({ length: BIG_FILE_COUNT }, (_, i) => ({ name: `photo-${i}.jpg`, length: BIG_FILE }));
  return {
    reads,
    contents: {
      journal: EMPTY_JOURNAL,
      preferences: portablePreferences(PREFERENCE_DEFAULTS),
      files,
      async readFile(name) {
        reads.push(name);
        return new Uint8Array(BIG_FILE).fill(name.length);
      }
    }
  };
}

/* Bytes held in ArrayBuffers, which is where a Uint8Array's contents live
   - not in the V8 heap that heapUsed reports, which stays flat however
   much of the archive is being held.

   Collecting first is what makes the number mean "retained" rather than
   "allocated since the last collection": a perfectly streaming pack still
   allocates every chunk it hands over, and without a collection those
   dead buffers read exactly like an implementation holding onto them.

   It is also why the two tests that measure come before the ones that
   merely allocate a lot: a big buffer left over from an earlier test that
   dies during a measured one is collected inside the measurement, and
   what it frees hides what the measured code is holding. */
v8.setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

function bytesHeld(): number {
  collectGarbage();
  return process.memoryUsage().arrayBuffers;
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

test('peak memory stays bounded while packing a large photo set', async () => {
  const { contents } = bigContents();
  const archiveLength = BIG_FILE * BIG_FILE_COUNT;

  const before = bytesHeld();
  let peak = 0;
  let packed = 0;
  for await (const piece of packArchive(contents, 'correct horse', CHEAP_KDF)) {
    packed += piece.length;
    peak = Math.max(peak, bytesHeld() - before);
  }

  assert.ok(packed > archiveLength, 'the fixture is the size it claims to be');
  // Generous: holding the archive would be 64 MB, and holding it twice -
  // what single-shot encryption costs - would be 128 MB.
  assert.ok(peak < archiveLength / 4, `held ${megabytes(peak)} packing ${megabytes(archiveLength)}`);
});

test('unpacking hands photos over one at a time', async () => {
  const { contents } = bigContents();
  const archive = await pack(contents);

  const opened = await openArchive(oneShot(archive), 'correct horse');
  const before = bytesHeld();
  let peak = 0;
  let count = 0;
  for await (const file of opened.files) {
    count += 1;
    assert.equal(file.bytes.length, BIG_FILE);
    peak = Math.max(peak, bytesHeld() - before);
  }

  assert.equal(count, BIG_FILE_COUNT);
  // The archive itself is held by this test, so the baseline is taken
  // after it is packed: what is measured is what unpacking adds to it.
  assert.ok(peak < archive.length / 4, `held ${megabytes(peak)} unpacking ${megabytes(archive.length)}`);
});

test('packing reads photos as it needs them, not all of them up front', async () => {
  const { contents, reads } = bigContents();

  const packing = packArchive(contents, 'correct horse', CHEAP_KDF);
  // The header and two chunks: two megabytes of a sixty-four megabyte
  // archive. Reading the photo set to get this far is exactly the thing
  // the format exists to avoid.
  for (let i = 0; i < 3; i++) await packing.next();

  assert.ok(reads.length <= 2, `read ${reads.length} photos to produce two chunks`);
  await packing.return(undefined);
});

test('packArchive accepts a custom KeyDerivation function', async () => {
  const { contents } = await contentsOf();
  let derivationCalled = false;
  const customDerive = async (salt: Uint8Array<ArrayBuffer>, kdf: typeof CHEAP_KDF) => {
    derivationCalled = true;
    return deriveKey('custom-derivation-pass', salt, kdf);
  };

  const archive = await collect(packArchive(contents, customDerive, CHEAP_KDF));
  assert.ok(derivationCalled, 'custom KeyDerivation was invoked');

  const opened = await openArchive(oneShot(archive), 'custom-derivation-pass');
  assert.equal(opened.payload.preferences.name, 'Alicja');
});

/* An export is the one operation in the app that can hold somebody for minutes, and until
   this it reported nothing. The unit is body bytes rather than photos: the count is settled
   before the first chunk is encrypted (ADR-0007), and it covers a journal whose photos are
   all thumbnails as honestly as one that is mostly JPEG. */
test('packArchive reports how much of the body has been packed', async () => {
  const { contents } = await contentsOf();
  const reports: { done: number; total: number }[] = [];

  await collect(
    packArchive(contents, 'correct horse', CHEAP_KDF, {
      onProgress: (done, total) => reports.push({ done, total })
    })
  );

  assert.ok(reports.length > 0, 'the pack reported at least once');
  const total = reports[0].total;
  assert.ok(total > 0, 'the total is known before the first report');
  assert.ok(
    reports.every((report) => report.total === total),
    'the total does not move once packing has started'
  );
  const dones = reports.map((report) => report.done);
  assert.deepEqual(dones, [...dones].sort((a, b) => a - b), 'progress only goes forwards');
  assert.equal(dones[dones.length - 1], total, 'the last report is the whole body');
});

test('packArchive stops when its caller aborts', async () => {
  const { contents } = await contentsOf();
  const stop = new AbortController();
  let packed = 0;

  const packing = packArchive(contents, 'correct horse', CHEAP_KDF, {
    signal: stop.signal,
    onProgress: () => {
      packed += 1;
      if (packed === 1) stop.abort();
    }
  });

  await assert.rejects(collect(packing), (error: unknown) => (error as Error).name === 'AbortError');
});

test('packArchive refuses to start once its signal is already aborted', async () => {
  const { contents } = await contentsOf();
  const stop = new AbortController();
  stop.abort();

  await assert.rejects(
    collect(packArchive(contents, 'correct horse', CHEAP_KDF, { signal: stop.signal })),
    (error: unknown) => (error as Error).name === 'AbortError'
  );
});

const ARCHIVE_NFC = 'zażółćab'.normalize('NFC');
const ARCHIVE_NFD = ARCHIVE_NFC.normalize('NFD');

test('an archive exported with an NFC password opens with the NFD spelling, and the reverse', async () => {
  const { contents } = await contentsOf();

  const fromNfc = await unpack(await pack(contents, ARCHIVE_NFC), ARCHIVE_NFD);
  assert.deepEqual(fromNfc.payload.journal, contents.journal);
  const fromNfd = await unpack(await pack(contents, ARCHIVE_NFD), ARCHIVE_NFC);
  assert.deepEqual(fromNfd.payload.journal, contents.journal);
});

test('an archive made by an older build from an NFD password opens with that NFD password', async () => {
  const { contents } = await contentsOf();
  // The older build derived from the typed string as it was.
  const legacy = await collect(
    packArchive(contents, (salt, kdf) => deriveKey(ARCHIVE_NFD, salt, kdf), CHEAP_KDF)
  );

  const { payload, files } = await unpack(legacy, ARCHIVE_NFD);
  assert.deepEqual(payload.journal, contents.journal);
  assert.equal(files.length, contents.files.length);
  // Still a wrong password for anything else.
  await assert.rejects(unpack(legacy, 'zażółćxx'), DecryptionFailedError);
});

test('a derivation that has an as-saved twin is retried with it after a refusal', async () => {
  const { contents } = await contentsOf();
  const sealed = await collect(packArchive(contents, async () => new Uint8Array(32).fill(3) as Uint8Array<ArrayBuffer>, CHEAP_KDF));
  const wrong: KeyDerivation = async () => new Uint8Array(32).fill(4) as Uint8Array<ArrayBuffer>;
  const right: KeyDerivation = async () => new Uint8Array(32).fill(3) as Uint8Array<ArrayBuffer>;

  await assert.rejects(openArchive(oneShot(sealed), wrong), DecryptionFailedError);
  const opened = await openArchive(oneShot(sealed), wrong, right);
  assert.deepEqual(opened.payload.journal, contents.journal);
});
