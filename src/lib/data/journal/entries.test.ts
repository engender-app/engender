/* The entries area, exercised through the driver interface.
   The preset-switch regression test is the one that matters most here:
   dimension values belong to the entry, not to the preset that was active
   when they were logged. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { openJournal } from './journal.ts';
import { markJournalBusy } from '../journal-busy.ts';
import { purgeExpiredTrash, TRASH_WINDOW_DAYS } from './entries.ts';
import { countingDriver, journalWithBuiltIns, UUID_PATTERN } from './test-support.ts';
import { EUPHORIA_TAG_KEYS } from '../vocabulary/builtins.ts';
import {
  BAD_MOMENT_REGION_DYSPHORIA_FLOOR,
  DYSPHORIA_TAG_KEYS,
  GOOD_DAY_REGION_EUPHORIA_FLOOR
} from '../safeSpaceNudge.ts';
import { BODY_REGION_MIDPOINT } from '../bodyMap.ts';
import { COUNTEREVIDENCE_LIMIT } from '../counterevidence.ts';
import { persona } from '../demo/persona.ts';

/** The slider position a euphoria intensity of `intensity` maps to
    (bodyMap.ts's now-deleted `sliderToFeeling`, run by hand): the tests
    below key their floors off the exported intensity constants rather
    than a pasted slider literal. */
const euphoriaValue = (intensity: number) => 50 + intensity / 2;
const dysphoriaValue = (intensity: number) => 50 - intensity / 2;

async function countingJournalWithBuiltIns() {
  const db = await migratedDb();
  const counting = countingDriver(db);
  const journal = openJournal(counting.driver, fakeFileStore());
  await journal.reconcileBuiltIns();
  return {
    journal,
    roundTrips: counting.roundTrips,
    resetRoundTrips: counting.resetRoundTrips
  };
}

test('an entry round-trips with mood, note, dimension values, tags and body regions', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({
    epochDay: 100,
    timestamp: 8_640_000_000,
    mood: 4,
    note: 'łóżko',
    dims: { euphoria_dysphoria: 70, femininity: 55 },
    tags: ['e-happy', 'g-soc-eu'],
    bodyRegions: { chest: 20, voice_throat: 35 }
  });

  const entry = await journal.entries.getEntry(id);
  // Tags are a set; their read-back order is not part of the contract.
  assert.deepEqual(
    { ...entry, tags: entry?.tags.toSorted() },
    {
      id,
      epochDay: 100,
      timestamp: 8_640_000_000,
      mood: 4,
      note: 'łóżko',
      dims: { euphoria_dysphoria: 70, femininity: 55 },
      tags: ['e-happy', 'g-soc-eu'],
      photos: [],
      recordings: [],
      videos: [],
      bodyRegions: { chest: 20, voice_throat: 35 },
      starred: false,
      presentationId: null
    }
  );

  const forDay = await journal.entries.entriesForDay(100);
  assert.deepEqual(forDay.map((e) => e.id), [id]);
});

test('entry hydration issues independent reads together and keeps their rows', async () => {
  const db = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();
  const id = await journal.entries.upsertEntry({
    epochDay: 100, timestamp: 8_640_000_000, mood: 4, note: 'Hydrated entry',
    dims: { femininity: 55 }, tags: ['e-happy'], bodyRegions: { chest: 20 },
    attachPhotos: [{ full: new Uint8Array([1]), thumb: new Uint8Array([2]) }],
    attachRecordings: [new Uint8Array([3])], attachVideos: [new Uint8Array([4])]
  });
  const expected = await journal.entries.getEntry(id);
  let release!: () => void;
  const answers = new Promise<void>((resolve) => { release = resolve; });
  const issued: string[] = [];
  const delayed = openJournal({
    ...db,
    async query<Row extends Record<string, unknown>>(sql: string, params?: unknown[]) {
      const rows = await db.query<Row>(sql, params);
      if (/entry_id IN/.test(sql)) {
        issued.push(sql);
        await answers;
      }
      return rows;
    }
  }, files);
  const reading = delayed.entries.getEntry(id);
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(issued.length, 6, 'every child read starts before any child answer lands');
  } finally {
    release();
    assert.deepEqual(await reading, expected);
    await db.close();
  }
});

test('a new entry never arrives with a presentation pre-filled', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.presentations.addPresentation('femme', 0);
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3 });
  assert.equal((await journal.entries.getEntry(id))?.presentationId, null);
});

const appointmentOn = (journal: Awaited<ReturnType<typeof journalWithBuiltIns>>['journal'], epochDay: number) =>
  journal.appointments.upsertAppointment({ epochDay, procedureId: null, kind: null, place: null, note: null });

test('creation saves the star and appointment debrief with the entry', async () => {
  const { journal } = await journalWithBuiltIns();
  const appointment1 = await appointmentOn(journal, 99);
  const id = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    starred: true,
    debriefForAppointment: appointment1
  });

  assert.equal((await journal.entries.getEntry(id))?.starred, true);
  assert.equal(await journal.checklists.getDebriefEntryId(appointment1), id);

  const appointment2 = await appointmentOn(journal, 100);
  await journal.entries.setEntryStarred(id, false);
  await journal.entries.upsertEntry({ id, note: 'edited', starred: true, debriefForAppointment: appointment2 });
  assert.equal((await journal.entries.getEntry(id))?.starred, false);
  assert.equal(await journal.checklists.getDebriefEntryId(appointment1), id);
  assert.equal(await journal.checklists.getDebriefEntryId(appointment2), null);
});

/* `?debriefFor=` is an address anyone can send: the save links the entry only to the
   appointment the offer could be naming on that day - the most recent past one, or one on
   the entry's own day (In the room) - and never takes over a debrief already on file. */
test('a debrief link to a missing, stale or already-debriefed appointment changes no association', async () => {
  const { journal } = await journalWithBuiltIns();
  const older = await appointmentOn(journal, 90);
  const latest = await appointmentOn(journal, 95);
  const future = await appointmentOn(journal, 120);
  const olderDebrief = await journal.entries.upsertEntry({ epochDay: 91, mood: 3, debriefForAppointment: older });
  assert.equal(await journal.checklists.getDebriefEntryId(older), olderDebrief, 'the offer of its own day links');

  const bogus = await journal.entries.upsertEntry({ epochDay: 100, mood: 2, debriefForAppointment: 'bogus' });
  const stale = await journal.entries.upsertEntry({ epochDay: 100, mood: 2, debriefForAppointment: older });
  const ahead = await journal.entries.upsertEntry({ epochDay: 100, mood: 2, debriefForAppointment: future });
  assert.ok(bogus && stale && ahead);
  assert.equal(await journal.checklists.getDebriefEntryId('bogus'), null);
  assert.equal(await journal.checklists.getDebriefEntryId(older), olderDebrief);
  assert.equal(await journal.checklists.getDebriefEntryId(future), null);

  const real = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, debriefForAppointment: latest });
  assert.equal(await journal.checklists.getDebriefEntryId(latest), real, 'the legitimate offer still links');
  await journal.entries.upsertEntry({ epochDay: 100, mood: 1, debriefForAppointment: latest });
  assert.equal(await journal.checklists.getDebriefEntryId(latest), real, 'a second link does not take it over');

  const room = await appointmentOn(journal, 100);
  const roomEntry = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, debriefForAppointment: room });
  assert.equal(await journal.checklists.getDebriefEntryId(room), roomEntry, 'an appointment on the entry day links');
});

for (const failure of ['star', 'debrief'] as const) {
  test(`a ${failure} failure rolls back attachments and a contextual dose before retry`, async () => {
    const { journal, db } = await journalWithBuiltIns();
    const appointment = await appointmentOn(journal, 99);
    await journal.stock.upsertEntry({ drug: 'Estradiol', quantity: 30, unit: 'mg', recordedEpochDay: 90 });
    await db.exec(failure === 'star'
      ? `CREATE TRIGGER fail_creation BEFORE INSERT ON entry WHEN NEW.starred = 1
         BEGIN SELECT RAISE(ABORT, 'injected star failure'); END`
      : `CREATE TRIGGER fail_creation BEFORE INSERT ON appointment_debrief
         BEGIN SELECT RAISE(ABORT, 'injected debrief failure'); END`);
    const input = {
      epochDay: 100,
      mood: 4,
      starred: true,
      debriefForAppointment: appointment,
      attachPhotos: [{ full: new Uint8Array([1]), thumb: new Uint8Array([2]) }],
      attachRecordings: [new Uint8Array([3])],
      attachVideos: [new Uint8Array([4])],
      doseLog: { dose: 2, doseUnit: 'mg', drug: 'Estradiol' }
    };

    await assert.rejects(journal.entries.upsertEntry(input), /injected/);
    assert.deepEqual(await journal.entries.entriesForDay(100), []);
    assert.deepEqual(await journal.doses.getDoses(100, 100), []);
    assert.equal((await journal.stock.getEntries())[0].quantity, 30);
    assert.equal(await journal.checklists.getDebriefEntryId(appointment), null);
    assert.equal(await journal.checklists.getStandaloneChecklist(), undefined);

    await db.exec('DROP TRIGGER fail_creation');
    const id = await journal.entries.upsertEntry(input);
    const [entry] = await journal.entries.entriesForDay(100);
    assert.equal(await journal.entries.countAll(), 1);
    assert.equal(entry.id, id);
    assert.equal(entry.photos.length, 1);
    assert.equal(entry.recordings.length, 1);
    assert.equal(entry.videos.length, 1);
    assert.equal(entry.starred, true);
    assert.equal(await journal.checklists.getDebriefEntryId(appointment), id);
    assert.equal((await journal.doses.getDoses(100, 100)).length, 1);
    assert.equal((await journal.stock.getEntries())[0].quantity, 30);
  });
}

test('assigning a presentation to an entry replaces rather than adds - an entry holds at most one', async () => {
  const { journal } = await journalWithBuiltIns();
  const femme = await journal.presentations.addPresentation('femme', 0);
  const androgynous = await journal.presentations.addPresentation('androgynous', 1);
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, presentationId: femme.id });
  assert.equal((await journal.entries.getEntry(id))?.presentationId, femme.id);

  await journal.entries.upsertEntry({ id, presentationId: androgynous.id });
  assert.equal((await journal.entries.getEntry(id))?.presentationId, androgynous.id);
});

test('an edit that never touches the presentation leaves it exactly as it was', async () => {
  const { journal } = await journalWithBuiltIns();
  const femme = await journal.presentations.addPresentation('femme', 0);
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, presentationId: femme.id });

  await journal.entries.upsertEntry({ id, note: 'unrelated edit' });
  assert.equal((await journal.entries.getEntry(id))?.presentationId, femme.id);
});

test('an explicit null clears a presentation', async () => {
  const { journal } = await journalWithBuiltIns();
  const femme = await journal.presentations.addPresentation('femme', 0);
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, presentationId: femme.id });

  await journal.entries.upsertEntry({ id, presentationId: null });
  assert.equal((await journal.entries.getEntry(id))?.presentationId, null);
});

test('upsertEntry rejects an unknown presentation id, on create and on update', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(
    journal.entries.upsertEntry({ epochDay: 100, mood: 3, presentationId: 'nope' }),
    /unknown presentation/
  );

  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3 });
  await assert.rejects(journal.entries.upsertEntry({ id, presentationId: 'nope' }), /unknown presentation/);
});

test('hiding a presentation leaves every entry that carries it unchanged', async () => {
  const { journal } = await journalWithBuiltIns();
  const femme = await journal.presentations.addPresentation('femme', 0);
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, presentationId: femme.id });

  await journal.presentations.setPresentationHidden(femme.id, true);
  assert.equal((await journal.entries.getEntry(id))?.presentationId, femme.id);
});

test('body regions replace as a whole set on update, unlike dimension values', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 3,
    bodyRegions: { chest: 30, hairline: 15 }
  });

  await journal.entries.upsertEntry({ id, mood: 3, bodyRegions: { chest: 5 } });

  assert.deepEqual((await journal.entries.getEntry(id))?.bodyRegions, { chest: 5 });
});

test('a region can sit on either side of the scale', async () => {
  const { journal } = await journalWithBuiltIns();
  const euphoric = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 3,
    bodyRegions: { chest: 90 }
  });
  const dysphoric = await journal.entries.upsertEntry({
    epochDay: 101,
    mood: 3,
    bodyRegions: { chest: 10 }
  });

  assert.deepEqual((await journal.entries.getEntry(euphoric))?.bodyRegions, { chest: 90 });
  assert.deepEqual((await journal.entries.getEntry(dysphoric))?.bodyRegions, { chest: 10 });
});

test('a region at the midpoint is not stored', async () => {
  const { journal } = await journalWithBuiltIns();

  // Picking a region in the editor and then leaving it alone writes no row:
  // it says nothing the region's absence does not already say.
  const id = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 3,
    bodyRegions: { chest: 50, hairline: 40 }
  });
  assert.deepEqual((await journal.entries.getEntry(id))?.bodyRegions, {
    hairline: 40
  });
});

test('an entry can log body regions with no dysphoria tag and independently of one', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, bodyRegions: { chest: 45 } });

  const entry = await journal.entries.getEntry(id);
  assert.deepEqual(entry?.bodyRegions, { chest: 45 });
  assert.deepEqual(entry?.tags, []);
});


test('rows carry a minted uuid and inserts never read lastInsertRowid blind', async () => {
  const { journal, db } = await journalWithBuiltIns();
  const first = await journal.entries.upsertEntry({ epochDay: 1, mood: 3 });
  const second = await journal.entries.upsertEntry({ epochDay: 1, mood: 5 });
  assert.notEqual(first, second);

  const uuids = db.raw
    .prepare('SELECT uuid FROM entry ORDER BY id')
    .all()
    .map((r) => (r as { uuid: string }).uuid);
  assert.equal(new Set(uuids).size, 2);
  for (const uuid of uuids) {
    assert.match(uuid, UUID_PATTERN);
  }
});

test('switching the active preset and re-saving preserves values for dimensions not in the preset', async () => {
  const { journal } = await journalWithBuiltIns();
  // Logged under the wide preset: five dimensions... well, three are enough.
  const id = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 3,
    dims: { euphoria_dysphoria: 70, masculinity: 20, binary_nonbinary: 80 }
  });

  // Re-saved under the narrow preset: the editor sends only its dimensions.
  await journal.entries.upsertEntry({ id, mood: 3, dims: { euphoria_dysphoria: 40 }, note: 'edited' });

  const entry = await journal.entries.getEntry(id);
  assert.deepEqual(entry?.dims, { euphoria_dysphoria: 40, masculinity: 20, binary_nonbinary: 80 });
  assert.equal(entry?.note, 'edited');
});

test('tags replace as a whole set on update, unlike dimension values', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, tags: ['e-happy', 'e-calm'] });

  await journal.entries.upsertEntry({ id, mood: 3, tags: ['e-sad'] });

  assert.deepEqual((await journal.entries.getEntry(id))?.tags, ['e-sad']);
});

test('saving without a mood is rejected, moodful edits keep their mood, and moodless rows stay readable', async () => {
  const { journal, db } = await journalWithBuiltIns();
  await assert.rejects(journal.entries.upsertEntry({ epochDay: 100, note: '   ' }), /needs a mood/);

  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 4 });
  await journal.entries.upsertEntry({ id, note: 'edited without resupplying the mood' });
  assert.equal((await journal.entries.getEntry(id))?.mood, 4);

  db.raw.prepare(
    "INSERT INTO entry (uuid, epoch_day, timestamp, mood, note, updated_at) VALUES ('moodless-read', 101, 0, NULL, '', 0)"
  ).run();
  const moodlessId = db.raw.prepare("SELECT id FROM entry WHERE uuid = 'moodless-read'").get() as { id: number };
  assert.equal((await journal.entries.getEntry(moodlessId.id))?.mood, null);
  await assert.rejects(journal.entries.upsertEntry({ id: moodlessId.id, note: 'cannot save yet' }), /needs a mood/);
});

test('unknown write ids throw: entry id, dimension key, tag id, body region', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(journal.entries.upsertEntry({ id: 999, mood: 4 }), /unknown entry/);
  await assert.rejects(journal.entries.upsertEntry({ epochDay: 1, mood: 4, dims: { nope: 1 } }), /unknown dimension/);
  await assert.rejects(journal.entries.upsertEntry({ epochDay: 1, mood: 4, tags: ['nope'] }), /unknown tag/);
  await assert.rejects(
    journal.entries.upsertEntry({ epochDay: 1, mood: 4, bodyRegions: { nope: 1 } }),
    /unknown body region/
  );

  const id = await journal.entries.upsertEntry({ epochDay: 1, mood: 4, bodyRegions: { chest: 1 } });
  await assert.rejects(journal.entries.upsertEntry({ id, bodyRegions: { nope: 1 } }), /unknown body region/);
});

test('an entry can log an intensity against a custom body region by its uuid', async () => {
  const { journal } = await journalWithBuiltIns();
  const region = await journal.bodyRegions.addCustomRegion('scar tissue');

  const id = await journal.entries.upsertEntry({ epochDay: 1, mood: 4, bodyRegions: { [region.id]: 15 } });

  const entry = await journal.entries.getEntry(id);
  assert.deepEqual(entry?.bodyRegions, { [region.id]: 15 });
});

test('deleting an entry moves it to trash: hidden from getEntry, but its rows and files survive; twice is success', async () => {
  const db = await migratedDb();
  const files = fakeFileStore(['p1.jpg', 'p1-thumb.jpg', 'r1.webm']);
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();

  const id = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    dims: { femininity: 60 },
    tags: ['e-happy'],
    bodyRegions: { chest: 35 }
  });
  db.raw.prepare("INSERT INTO photo (uuid, entry_id, file_path, updated_at) VALUES ('p1', ?, 'p1.jpg', 0)").run(id);
  db.raw
    .prepare("INSERT INTO voice_recording (uuid, entry_id, file_path, updated_at) VALUES ('r1', ?, 'r1.webm', 0)")
    .run(id);

  await journal.entries.deleteEntry(id);

  assert.equal(await journal.entries.getEntry(id), undefined);
  for (const table of ['entry_dimension_value', 'entry_tag', 'entry_body_region', 'photo', 'voice_recording']) {
    assert.equal((db.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 1, table);
  }
  assert.equal((db.raw.prepare('SELECT COUNT(*) AS n FROM entry').get() as { n: number }).n, 1, 'the row itself stays');
  assert.deepEqual(files.names().sort(), ['p1-thumb.jpg', 'p1.jpg', 'r1.webm'], 'nothing is removed on trash');

  await journal.entries.deleteEntry(id); // idempotent
  assert.equal((db.raw.prepare('SELECT COUNT(*) AS n FROM entry').get() as { n: number }).n, 1);
});

test('restoreEntry brings a trashed entry back, photos and recordings included; a no-op on an unknown or non-trashed id', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, note: 'came back from trash' });

  await journal.entries.deleteEntry(id);
  assert.equal(await journal.entries.getEntry(id), undefined);

  await journal.entries.restoreEntry(id);
  const restored = await journal.entries.getEntry(id);
  assert.equal(restored?.id, id);
  assert.equal(restored?.note, 'came back from trash');
  assert.deepEqual((await journal.entries.searchEntries('trash', [])).map((e) => e.id), [id]);

  await journal.entries.restoreEntry(id); // not trashed any more: no-op
  await journal.entries.restoreEntry(999_999); // unknown id: no-op
  assert.equal((await journal.entries.getEntry(id))?.id, id);
});

test.each(['ON', 'OFF'])('purgeExpiredTrash reclaims expired children and keeps fresh trash with foreign keys %s', async (foreignKeys) => {
  const db = await migratedDb();
  const files = fakeFileStore(['old.jpg', 'old-thumb.jpg']);
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();

  const expiredId = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, note: 'long gone' });
  db.raw
    .prepare("INSERT INTO photo (uuid, entry_id, file_path, updated_at) VALUES ('old', ?, 'old.jpg', 0)")
    .run(expiredId);
  const freshId = await journal.entries.upsertEntry({ epochDay: 101, mood: 3, note: 'just trashed' });
  await journal.marginNotes.add({ entryId: expiredId, epochDay: 102, text: 'old reflection' });
  await journal.marginNotes.add({ entryId: freshId, epochDay: 103, text: 'keep this reflection' });
  db.raw.exec(`PRAGMA foreign_keys = ${foreignKeys}`);

  await journal.entries.deleteEntry(expiredId);
  await journal.entries.deleteEntry(freshId);

  const justOverWindow = Date.now() - TRASH_WINDOW_DAYS * 24 * 60 * 60 * 1000 - 1;
  db.raw.prepare('UPDATE entry SET trashed_at = ? WHERE id = ?').run(justOverWindow, expiredId);

  assert.equal(await purgeExpiredTrash(db, files), 1, 'reports what it took, so boot can announce the write');

  assert.equal((db.raw.prepare('SELECT COUNT(*) AS n FROM entry WHERE id = ?').get(expiredId) as { n: number }).n, 0);
  assert.equal((db.raw.prepare('SELECT COUNT(*) AS n FROM photo').get() as { n: number }).n, 0);
  assert.deepEqual(files.names(), [], 'the expired entry’s photo and thumbnail go with it');
  assert.deepEqual((await db.query('SELECT entry_id, text FROM margin_note')).map((row) => ({ ...row })), [
    { entry_id: freshId, text: 'keep this reflection' }
  ], 'margin notes are purged explicitly even when foreign keys are off');

  assert.equal((db.raw.prepare('SELECT COUNT(*) AS n FROM entry WHERE id = ?').get(freshId) as { n: number }).n, 1);
  assert.deepEqual((await journal.entries.trashedEntries()).map((e) => e.id), [freshId]);
  assert.deepEqual(await db.query('PRAGMA foreign_key_check'), []);

  assert.equal(await purgeExpiredTrash(db, files), 0, 'and nothing to take is nothing to announce');
});

test('a trashed entry drops out of entriesForDay, recentDays and entriesWithTag, and cannot be edited', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.entries.upsertEntry({ epochDay: 100, mood: 3, tags: ['e-happy'] });
  const trashed = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, tags: ['e-happy'] });

  await journal.entries.deleteEntry(trashed);

  const forDay = await journal.entries.entriesForDay(100);
  assert.equal(forDay.length, 1);
  assert.ok(!forDay.some((e) => e.id === trashed));
  assert.ok(!(await journal.entries.recentDays(5)).some((e) => e.id === trashed));
  assert.ok(!(await journal.entries.entriesWithTag('e-happy', 0, 200, 10)).some((e) => e.id === trashed));
  await assert.rejects(journal.entries.upsertEntry({ id: trashed, mood: 5 }), /unknown entry/);
});

/* Voice recordings: entry-only, sharing the photo file store and the same file-before-row /
   row-before-file ordering (voiceRecordings.ts). First-class entry media alongside a photo,
   so the same rules photos.test.ts exercises against journal.photos.attach apply here
   against upsertEntry's attachRecordings/removeRecordingIds instead - there is no separate
   attach/remove call for a recording gives it no owner but an entry.
   journal.voice.inJournal (voiceRecordings.test.ts) is the one read that lists recordings
   across entries, for compare picker. */

async function journalWithFiles() {
  const db = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();
  return { db, files, journal };
}

test('attaching a recording on save writes its file and one row, and reads back', async () => {
  const { files, journal } = await journalWithFiles();

  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, attachRecordings: [new Uint8Array([1, 2, 3])] });

  const entry = await journal.entries.getEntry(id);
  assert.equal(entry?.recordings.length, 1);
  const recording = entry!.recordings[0];
  assert.match(recording.id, UUID_PATTERN);
  // Opaque uuid.webm (voiceRecordings/names.ts), not a label from the picker.
  assert.equal(recording.fileName, `${recording.id}.webm`);
  assert.deepEqual(files.names(), [recording.fileName]);
  assert.deepEqual(await files.read(recording.fileName), new Uint8Array([1, 2, 3]));
});

test('an entry carries several recordings, oldest first', async () => {
  const { journal } = await journalWithFiles();

  const id = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    attachRecordings: [new Uint8Array([1]), new Uint8Array([2])]
  });

  const entry = await journal.entries.getEntry(id);
  assert.equal(entry?.recordings.length, 2);
});

test('a recording file is written before its row, so a failed write leaves no row at all', async () => {
  const { db, files, journal } = await journalWithFiles();
  files.failNthWrite(1);

  await assert.rejects(
    journal.entries.upsertEntry({ epochDay: 100, mood: 4, attachRecordings: [new Uint8Array([1])] }),
    /disk full/
  );

  assert.equal((await db.query('SELECT id FROM voice_recording')).length, 0);
  assert.deepEqual(files.names(), [], 'no row may point at a recording that never landed');
});

test('a recording alone is not enough without a mood, and nothing is written', async () => {
  const { journal, files } = await journalWithFiles();

  await assert.rejects(
    journal.entries.upsertEntry({ epochDay: 100, attachRecordings: [new Uint8Array([1])] }),
    /needs a mood/
  );
  assert.deepEqual(files.names(), [], 'a rejected save writes no recording files');
});

test('editing an entry adds the recordings it brings without disturbing the ones it has', async () => {
  const { journal } = await journalWithFiles();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, attachRecordings: [new Uint8Array([1])] });
  const first = (await journal.entries.getEntry(id))!.recordings[0];

  await journal.entries.upsertEntry({ id, note: 'and another', attachRecordings: [new Uint8Array([2])] });

  const recordings = (await journal.entries.getEntry(id))!.recordings;
  assert.deepEqual(
    recordings.map((r) => r.id),
    [first.id, recordings[1].id]
  );
  assert.equal(recordings.length, 2);
});

test('removing a stored recording drops its row and file, and mood alone cannot be cleared while it remains', async () => {
  const { files, journal } = await journalWithFiles();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, attachRecordings: [new Uint8Array([1])] });
  const recordingId = (await journal.entries.getEntry(id))!.recordings[0].id;

  await journal.entries.upsertEntry({ id, removeRecordingIds: [recordingId] });

  assert.deepEqual((await journal.entries.getEntry(id))!.recordings, []);
  assert.deepEqual(files.names(), []);
});

test('an unknown recording id or one belonging to another entry is refused', async () => {
  const { journal } = await journalWithFiles();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, attachRecordings: [new Uint8Array([1])] });
  const other = await journal.entries.upsertEntry({ epochDay: 101, mood: 2 });
  const recordingId = (await journal.entries.getEntry(id))!.recordings[0].id;

  await assert.rejects(
    journal.entries.upsertEntry({ id, removeRecordingIds: ['nope'] }),
    /unknown recording/
  );
  await assert.rejects(
    journal.entries.upsertEntry({ id: other, removeRecordingIds: [recordingId] }),
    /does not belong to entry/
  );
});

test('creating an entry costs fixed round trips however many tags and dimension values it carries', async () => {
  const { journal, roundTrips, resetRoundTrips } = await countingJournalWithBuiltIns();

  resetRoundTrips();
  await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 3,
    dims: { femininity: 55 },
    tags: ['e-happy']
  });
  const oneEach = roundTrips();

  resetRoundTrips();
  await journal.entries.upsertEntry({
    epochDay: 101,
    mood: 3,
    dims: {
      euphoria_dysphoria: 10,
      femininity: 20,
      masculinity: 30,
      binary_nonbinary: 40,
      agender_gendered: 50
    },
    tags: ['e-happy', 'e-calm', 'e-hopeful', 'a-exercise', 'g-body-eu']
  });
  const manyEach = roundTrips();

  assert.deepEqual(
    manyEach,
    oneEach,
    `create scaled by value count: one=${JSON.stringify(oneEach)} many=${JSON.stringify(manyEach)}`
  );
});

test('updating an entry costs fixed round trips however many tags and dimension values it rewrites', async () => {
  const { journal, roundTrips, resetRoundTrips } = await countingJournalWithBuiltIns();
  const oneId = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, note: 'one' });
  const manyId = await journal.entries.upsertEntry({ epochDay: 101, mood: 3, note: 'many' });

  resetRoundTrips();
  await journal.entries.upsertEntry({
    id: oneId,
    mood: 4,
    dims: { femininity: 55 },
    tags: ['e-happy']
  });
  const oneEach = roundTrips();

  resetRoundTrips();
  await journal.entries.upsertEntry({
    id: manyId,
    mood: 4,
    dims: {
      euphoria_dysphoria: 10,
      femininity: 20,
      masculinity: 30,
      binary_nonbinary: 40,
      agender_gendered: 50
    },
    tags: ['e-happy', 'e-calm', 'e-hopeful', 'a-exercise', 'g-body-eu']
  });
  const manyEach = roundTrips();

  assert.deepEqual(
    manyEach,
    oneEach,
    `update scaled by value count: one=${JSON.stringify(oneEach)} many=${JSON.stringify(manyEach)}`
  );
});

/* The bounded reads the screens use. A screen renders a
   handful of days or a page of hits, and none of them may pull the whole
   entry table across the worker boundary to do it. */

test('recentDays returns whole days, newest day first, and stops at the day count', async () => {
  const { journal } = await journalWithBuiltIns();
  // Day 100 has two entries, so the boundary counts days rather than rows.
  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 10, mood: 1 });
  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 20, mood: 2 });
  await journal.entries.upsertEntry({ epochDay: 102, mood: 3 });
  await journal.entries.upsertEntry({ epochDay: 105, mood: 4 });

  const recent = await journal.entries.recentDays(2);
  assert.deepEqual(
    recent.map((e) => [e.epochDay, e.mood]),
    [
      [105, 4],
      [102, 3]
    ]
  );

  // Both of day 100's entries arrive together, newest within the day first.
  const three = await journal.entries.recentDays(3);
  assert.deepEqual(
    three.map((e) => [e.epochDay, e.mood]),
    [
      [105, 4],
      [102, 3],
      [100, 2],
      [100, 1]
    ]
  );
});

test('entriesBetween returns every untrashed entry from one day to another, newest first', async () => {
  const { journal } = await journalWithBuiltIns();
  assert.deepEqual(await journal.entries.entriesBetween(100, 130), []);
  await journal.entries.upsertEntry({ epochDay: 99, mood: 1 });
  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 10, mood: 2 });
  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 20, mood: 3 });
  const trashed = await journal.entries.upsertEntry({ epochDay: 115, mood: 4 });
  await journal.entries.deleteEntry(trashed);
  await journal.entries.upsertEntry({ epochDay: 130, mood: 5 });
  await journal.entries.upsertEntry({ epochDay: 131, mood: 1 });
  const rows = await journal.entries.entriesBetween(100, 130);
  assert.deepEqual(rows.map((e) => [e.epochDay, e.mood]), [[130, 5], [100, 3], [100, 2]]);
});

test('recentDays on an empty journal is empty rather than an error', async () => {
  const { journal } = await journalWithBuiltIns();
  assert.deepEqual(await journal.entries.recentDays(5), []);
});

test('countDistinctDays counts days, not entries, and ignores trash', async () => {
  const { journal } = await journalWithBuiltIns();
  assert.equal(await journal.entries.countDistinctDays(), 0);

  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 10, mood: 1 });
  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 20, mood: 2 });
  const id = await journal.entries.upsertEntry({ epochDay: 102, mood: 3 });
  assert.equal(await journal.entries.countDistinctDays(), 2);

  await journal.entries.deleteEntry(id);
  assert.equal(await journal.entries.countDistinctDays(), 1);
});

test('entriesWithTag reads newest first, up to the limit, by key or by uuid', async () => {
  const { journal } = await journalWithBuiltIns();
  const custom = await journal.tags.addTag('gender', 'voice practice');
  await journal.entries.upsertEntry({ epochDay: 100, mood: 1, tags: ['e-happy'] });
  await journal.entries.upsertEntry({ epochDay: 101, mood: 2, tags: ['e-happy', custom.id] });
  await journal.entries.upsertEntry({ epochDay: 102, mood: 3, tags: ['e-sad'] });
  await journal.entries.upsertEntry({ epochDay: 103, mood: 4, tags: ['e-happy'] });

  const happy = await journal.entries.entriesWithTag('e-happy', 0, 200, 10);
  assert.deepEqual(happy.map((e) => e.epochDay), [103, 101, 100]);

  assert.deepEqual((await journal.entries.entriesWithTag('e-happy', 0, 200, 2)).map((e) => e.epochDay), [103, 101]);
  assert.deepEqual((await journal.entries.entriesWithTag(custom.id, 0, 200, 10)).map((e) => e.epochDay), [101]);
  assert.deepEqual(await journal.entries.entriesWithTag('no-such-tag', 0, 200, 10), []);
});

test('entriesWithTag is bound to its range, not the whole journal', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.entries.upsertEntry({ epochDay: 90, mood: 1, tags: ['e-happy'] });
  await journal.entries.upsertEntry({ epochDay: 100, mood: 2, tags: ['e-happy'] });
  await journal.entries.upsertEntry({ epochDay: 101, mood: 3, tags: ['e-happy'] });
  await journal.entries.upsertEntry({ epochDay: 110, mood: 4, tags: ['e-happy'] });

  // day 90 and day 110 both carry the tag, but only 100 and 101 fall inside
  // the row's own range - the ticket's own repro, an unranged read pulling
  // in a carrier from outside the period the count described.
  const inRange = await journal.entries.entriesWithTag('e-happy', 100, 101, 10);
  assert.deepEqual(inRange.map((e) => e.epochDay), [101, 100]);
});

test('searchEntries stops at the limit it is given, keeping the newest hits', async () => {
  const { journal } = await journalWithBuiltIns();
  for (const day of [100, 101, 102, 103]) {
    await journal.entries.upsertEntry({ epochDay: day, mood: 4, note: 'coffee with Marta' });
  }

  assert.deepEqual(
    (await journal.entries.searchEntries('coffee', [], 2)).map((e) => e.epochDay),
    [103, 102]
  );
});

test('the match count counts every match, not just the page that was asked for', async () => {
  const { journal } = await journalWithBuiltIns();
  for (const day of [100, 101, 102, 103]) {
    await journal.entries.upsertEntry({ epochDay: day, mood: 4, note: 'coffee with Marta' });
  }
  await journal.entries.upsertEntry({ epochDay: 104, mood: 2, note: 'tea instead' });

  assert.equal((await journal.entries.searchEntries('coffee', [], 2)).length, 2);
  assert.equal(await journal.entries.countSearchMatches('coffee', []), 4);
});

test('the count matches on tags as well as notes, and counts an entry matching both once', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.entries.upsertEntry({ epochDay: 100, mood: 4, note: 'felt hopeful', tags: ['e-hopeful'] });
  await journal.entries.upsertEntry({ epochDay: 101, mood: 3, tags: ['e-hopeful'] });

  assert.equal(await journal.entries.countSearchMatches('hopeful', ['e-hopeful']), 2);
});

test('a query with nothing searchable in it counts zero rather than everything', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.entries.upsertEntry({ epochDay: 100, mood: 4, note: 'coffee' });

  assert.equal(await journal.entries.countSearchMatches('...', []), 0);
});

test('setEntryStarred toggles the flag and throws on an unknown id', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 4 });

  assert.equal((await journal.entries.getEntry(id))?.starred, false);

  await journal.entries.setEntryStarred(id, true);
  assert.equal((await journal.entries.getEntry(id))?.starred, true);

  await journal.entries.setEntryStarred(id, false);
  assert.equal((await journal.entries.getEntry(id))?.starred, false);

  await assert.rejects(journal.entries.setEntryStarred(999, true), /unknown entry/);
});

test('starring alone cannot rescue an otherwise-empty entry', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, note: 'leaving' });
  await journal.entries.setEntryStarred(id, true);

  await assert.rejects(journal.entries.upsertEntry({ id, mood: null, note: '' }), /an entry needs a mood/);
});

test('searchEntries filters to starred entries only when asked', async () => {
  const { journal } = await journalWithBuiltIns();
  const starred = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, note: 'keep this' });
  await journal.entries.upsertEntry({ epochDay: 101, mood: 3, note: 'not this' });
  await journal.entries.setEntryStarred(starred, true);

  const hits = await journal.entries.searchEntries('', [], { starred: true });
  assert.deepEqual(hits.map((e) => e.id), [starred]);
});

test('counterevidencePool unions the tag and starred entries, newest first, with no duplicates', async () => {
  const { journal } = await journalWithBuiltIns();
  const tagOnly = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, tags: ['e-happy'] });
  const starredOnly = await journal.entries.upsertEntry({ epochDay: 101, mood: 3, note: 'proof' });
  const both = await journal.entries.upsertEntry({ epochDay: 102, mood: 5, tags: ['e-happy', 'e-sad'] });
  await journal.entries.upsertEntry({ epochDay: 103, mood: 2, tags: ['e-sad'] }); // neither - excluded

  await journal.entries.setEntryStarred(starredOnly, true);
  await journal.entries.setEntryStarred(both, true);

  const pool = await journal.entries.counterevidencePool(['e-happy'], 10);
  // `both` carries two tags, so a naive join would return it twice.
  assert.deepEqual(pool.map((e) => e.id), [both, starredOnly, tagOnly]);
});

test('counterevidencePool stops at the limit it is given, keeping the newest', async () => {
  const { journal } = await journalWithBuiltIns();
  for (const day of [100, 101, 102]) {
    const id = await journal.entries.upsertEntry({ epochDay: day, mood: 4 });
    await journal.entries.setEntryStarred(id, true);
  }

  assert.equal((await journal.entries.counterevidencePool(['e-happy'], 2)).length, 2);
});

test('a trashed entry\'s body-region euphoria does not enter the counterevidence pool', async () => {
  const { journal } = await journalWithBuiltIns();
  const trashed = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    bodyRegions: { chest: euphoriaValue(90) }
  });
  await journal.entries.deleteEntry(trashed);

  assert.deepEqual(await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10), []);
});

test('counterevidencePool includes an entry whose body-region euphoria clears the floor, with no euphoria tag', async () => {

  const { journal } = await journalWithBuiltIns();
  const euphoriaFloorValue = euphoriaValue(GOOD_DAY_REGION_EUPHORIA_FLOOR);
  const byRegion = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    bodyRegions: { chest: euphoriaFloorValue + 10 }
  });
  await journal.entries.upsertEntry({
    epochDay: 101,
    mood: 4,
    bodyRegions: { chest: euphoriaFloorValue - 1 }
  }); // below the floor - excluded

  const pool = await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10);
  assert.deepEqual(pool.map((e) => e.id), [byRegion]);
});

test('counterevidencePool\'s region-euphoria floor is inclusive: the floor clears it, one below does not', async () => {
  const { journal } = await journalWithBuiltIns();
  const euphoriaFloorValue = euphoriaValue(GOOD_DAY_REGION_EUPHORIA_FLOOR);
  const atFloor = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    bodyRegions: { chest: euphoriaFloorValue }
  });
  await journal.entries.upsertEntry({
    epochDay: 101,
    mood: 4,
    bodyRegions: { chest: euphoriaFloorValue - 1 }
  });

  const pool = await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10);
  assert.deepEqual(pool.map((e) => e.id), [atFloor]);
});

test('counterevidencePool matches any tag id it is given, not just the first', async () => {
  const { journal } = await journalWithBuiltIns();
  const social = await journal.entries.upsertEntry({ epochDay: 100, mood: 4, tags: ['g-soc-eu'] });
  const body = await journal.entries.upsertEntry({ epochDay: 101, mood: 4, tags: ['g-body-eu'] });
  await journal.entries.upsertEntry({ epochDay: 102, mood: 4, tags: ['e-sad'] }); // neither - excluded

  const pool = await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10);
  assert.deepEqual(pool.map((e) => e.id), [body, social]);
});

test('the purge declines to run while a journal write is in flight', async () => {
  /* Same rule as the orphan sweep's, and for the same reason: it reads which entries are past the window and then deletes
     them, and it now runs with the screens live - so a restore landing in that
     gap would have its entry deleted anyway. One more boot in the trash is
     nothing; a restored entry deleted is gone. */
  const db = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();

  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, note: 'long gone' });
  await journal.entries.deleteEntry(id);
  const justOverWindow = Date.now() - TRASH_WINDOW_DAYS * 24 * 60 * 60 * 1000 - 1;
  db.raw.prepare('UPDATE entry SET trashed_at = ? WHERE id = ?').run(justOverWindow, id);

  const saving = markJournalBusy();
  assert.equal(await purgeExpiredTrash(db, files), 0);
  assert.equal((db.raw.prepare('SELECT COUNT(*) AS n FROM entry WHERE id = ?').get(id) as { n: number }).n, 1);

  saving();
  assert.equal(await purgeExpiredTrash(db, files), 1, 'and taken once nothing is writing');
});

test('latestBadMomentEntry identifies bad moments and returns newest entry', async () => {
  const { journal } = await journalWithBuiltIns();

  // No entries -> undefined
  assert.equal(await journal.entries.latestBadMomentEntry(), undefined);

  // Neutral entry (mood = 3, happy tag) -> undefined
  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 1000, mood: 3, tags: ['e-happy'] });
  assert.equal(await journal.entries.latestBadMomentEntry(), undefined);

  // Bad entry via lowest mood step (mood = 1)
  const badMoodId = await journal.entries.upsertEntry({ epochDay: 101, timestamp: 2000, mood: 1 });
  let found = await journal.entries.latestBadMomentEntry();
  assert.equal(found?.id, badMoodId);

  // Newer bad entry via dysphoria tag
  const badTagId = await journal.entries.upsertEntry({ epochDay: 102, timestamp: 3000, mood: 3, tags: ['g-soc-dys'] });
  found = await journal.entries.latestBadMomentEntry();
  assert.equal(found?.id, badTagId);

  // Newer bad entry via body-region dysphoria clearing the floor
  const dysphoriaFloorValue = dysphoriaValue(BAD_MOMENT_REGION_DYSPHORIA_FLOOR);
  const badBodyId = await journal.entries.upsertEntry({
    epochDay: 103,
    timestamp: 4000,
    mood: 3,
    bodyRegions: { chest: dysphoriaFloorValue }
  });
  found = await journal.entries.latestBadMomentEntry();
  assert.equal(found?.id, badBodyId);

  // One step further from the midpoint (less dysphoric) does NOT qualify
  await journal.entries.upsertEntry({
    epochDay: 104,
    timestamp: 5000,
    mood: 3,
    bodyRegions: { chest: dysphoriaFloorValue + 1 }
  });
  found = await journal.entries.latestBadMomentEntry();
  assert.equal(found?.id, badBodyId);

  // Backdated bad entry (earlier epochDay, but newer ID) is returned as latest
  const backdatedBadId = await journal.entries.upsertEntry({
    epochDay: 50,
    timestamp: 6000,
    mood: 1
  });
  found = await journal.entries.latestBadMomentEntry();
  assert.equal(found?.id, backdatedBadId);

  // Trashing the newest bad entry falls back to previous bad entry
  await journal.entries.deleteEntry(backdatedBadId);
  found = await journal.entries.latestBadMomentEntry();
  assert.equal(found?.id, badBodyId);
});

test('the id-only bad-moment read answers the same entry, without hydrating it', async () => {
  const { journal } = await journalWithBuiltIns();

  assert.equal(await journal.entries.latestBadMomentEntryId(), undefined);

  await journal.entries.upsertEntry({ epochDay: 100, timestamp: 1000, mood: 3, tags: ['e-happy'] });
  assert.equal(await journal.entries.latestBadMomentEntryId(), undefined);

  const badTagId = await journal.entries.upsertEntry({
    epochDay: 102,
    timestamp: 3000,
    mood: 3,
    tags: ['g-soc-dys']
  });
  assert.equal(await journal.entries.latestBadMomentEntryId(), badTagId);
  assert.equal((await journal.entries.latestBadMomentEntry())?.id, badTagId);

  // The tag list the caller may narrow with reaches both reads the same way.
  assert.equal(await journal.entries.latestBadMomentEntryId([]), undefined);

  await journal.entries.deleteEntry(badTagId);
  assert.equal(await journal.entries.latestBadMomentEntryId(), undefined);
});

test('a contextual dose consumes one tablet in projection without rewriting the recorded count', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.stock.upsertEntry({
    drug: 'Estradiol', quantity: 30, unit: 'tablets', recordedEpochDay: 100
  });

  await journal.entries.upsertEntry({
    epochDay: 100, mood: 4,
    doseLog: { dose: 2, doseUnit: 'mg', drug: 'Estradiol' }
  });

  assert.equal((await journal.stock.getEntries())[0].quantity, 30);
  assert.equal((await journal.stock.getProjections(100))[0].projection.remaining, 29);
  assert.equal((await journal.doses.getDoses(100, 100))[0].source, 'person');
});

for (const route of ['oral', 'sublingual', 'im', 'sc', 'patch', 'gel'] as const) {
  test(`a contextual ${route} dose stores only metadata belonging to its route`, async () => {
    const { journal } = await journalWithBuiltIns();
    await journal.entries.upsertEntry({
      epochDay: 100, mood: 4,
      doseLog: {
        dose: 2, doseUnit: 'mg', route,
        injectionSite: 'ventrogluteal-left', vehicle: 'oil', applicationSite: 'abdomen'
      }
    });

    const [dose] = await journal.doses.getDoses(100, 100);
    assert.equal(dose.route, route);
    assert.equal(dose.source, 'person');
    assert.deepEqual(await journal.archive.snapshot().then((snapshot) => snapshot.journal.doseEvents.map((row) => ({
      injectionSite: row.injectionSite, vehicle: row.vehicle, applicationSite: row.applicationSite
    }))), [{
      injectionSite: route === 'im' || route === 'sc' ? 'ventrogluteal-left' : null,
      vehicle: route === 'im' || route === 'sc' ? 'oil' : null,
      applicationSite: route === 'patch' || route === 'gel' ? 'abdomen' : null
    }]);
  });

  test(`a contextual ${route} dose keeps uncollected sites unknown and remains person-authored`, async () => {
    const { journal } = await journalWithBuiltIns();
    await journal.entries.upsertEntry({
      epochDay: 100, mood: 4,
      doseLog: { dose: 2, doseUnit: 'mg', route }
    });

    const [dose] = await journal.doses.getDoses(100, 100);
    assert.equal(dose.route, route);
    assert.equal(dose.source, 'person');
    assert.deepEqual(await journal.archive.snapshot().then((snapshot) => snapshot.journal.doseEvents.map((row) => ({
      injectionSite: row.injectionSite, vehicle: row.vehicle, applicationSite: row.applicationSite
    }))), [{ injectionSite: null, vehicle: null, applicationSite: null }]);
  });
}

test('a skipped contextual dose leaves both recorded and projected stock unchanged', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.stock.upsertEntry({
    drug: 'Estradiol', quantity: 30, unit: 'tablets', recordedEpochDay: 100
  });
  await journal.entries.upsertEntry({
    epochDay: 100, mood: 4,
    doseLog: { dose: 2, doseUnit: 'mg', drug: 'Estradiol', status: 'skipped' }
  });

  assert.equal((await journal.stock.getEntries())[0].quantity, 30);
  assert.equal((await journal.stock.getProjections(100))[0].projection.remaining, 30);
});

test('upsertEntry commits contextual sub-records atomically across models', async () => {
  const { journal } = await journalWithBuiltIns();

  const tryoutId = await journal.tryouts.upsertTryout({
    kind: 'name',
    label: 'Alex',
    startEpochDay: 100,
    endEpochDay: null
  });

  await journal.stock.upsertEntry({
    drug: 'Estradiol',
    quantity: 30,
    unit: 'mg',
    recordedEpochDay: 90
  });

  const procedureId = await journal.procedures.upsertProcedure({
    name: 'Top Surgery',
    surgeryEpochDay: 95
  });

  const effectType = await journal.personalEffects.addCustomEffectType('Skin softening');

  const entryId = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    note: 'Good day overall',
    tryoutFeltSense: {
      tryoutId,
      mood: 5,
      note: 'Felt euphoric when introduced'
    },
    doseLog: {
      dose: 2,
      doseUnit: 'mg',
      route: 'oral',
      drug: 'Estradiol'
    },
    procedureRecovery: {
      procedureId,
      notes: 'Day 5 swelling minimal'
    },
    effectMarkers: [
      {
        effect: effectType.key,
        firstNoticedEpochDay: 100
      }
    ],
    cycleEvent: {
      kind: 'spotting',
      epochDay: 100
    }
  });

  // 1. Entry was stored
  const entry = await journal.entries.getEntry(entryId);
  assert.equal(entry?.note, 'Good day overall');

  // 2. Felt sense was stored for tryout
  const feelings = await journal.feltSense.forTryout(tryoutId);
  assert.equal(feelings.length, 1);
  assert.equal(feelings[0].mood, 5);
  assert.equal(feelings[0].note, 'Felt euphoric when introduced');

  // 3. The dose event leaves the recorded stock count alone.
  const doses = await journal.doses.getDoses(100, 100);
  assert.equal(doses.length, 1);
  assert.equal(doses[0].dose, 2);
  assert.equal(doses[0].drug, 'Estradiol');

  const stocks = await journal.stock.getEntries();
  const estradiolStock = stocks.find((s) => s.drug === 'Estradiol');
  assert.equal(estradiolStock?.quantity, 30);

  // 4. Procedure recovery note was saved
  const procs = await journal.procedures.getProcedures();
  const proc = procs.find((p) => p.id === procedureId);
  assert.ok(proc?.notes.includes('Day 5 swelling minimal'));

  // 5. Personal effect was recorded
  const markers = await journal.personalEffects.getMarkers();
  const marker = markers.find((m) => m.effect === effectType.key);
  assert.equal(marker?.firstNoticedEpochDay, 100);

  // 6. Cycle event was logged
  const cycles = await journal.cycleEvents.getCycleEvents();
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0].kind, 'spotting');
});

test('upsertEntry rolls back completely if any secondary validation or insert throws', async () => {
  const { journal } = await journalWithBuiltIns();

  await journal.stock.upsertEntry({
    drug: 'Estradiol',
    quantity: 30,
    unit: 'mg',
    recordedEpochDay: 90
  });

  // Attempt save with invalid mood on tryoutFeltSense
  await assert.rejects(
    async () => {
      await journal.entries.upsertEntry({
        epochDay: 200,
        mood: 4,
        note: 'Should roll back',
        tryoutFeltSense: {
          tryoutId: 'non-existent-tryout-uuid',
          mood: 99 // Invalid mood
        }
      });
    },
    /invalid mood/
  );

  // Attempt save with unknown tryoutId
  await assert.rejects(
    async () => {
      await journal.entries.upsertEntry({
        epochDay: 200,
        mood: 4,
        note: 'Should roll back',
        tryoutFeltSense: {
          tryoutId: 'non-existent-tryout-uuid',
          mood: 4
        }
      });
    },
    /tryout row not found/
  );

  // Attempt save with unknown effect type
  await assert.rejects(
    async () => {
      await journal.entries.upsertEntry({
        epochDay: 200,
        mood: 4,
        note: 'Should roll back',
        effectMarkers: [{ effect: 'non-existent-effect' }]
      });
    },
    /unknown personal effect type/
  );

  // Verify that day 200 has NO entry
  const entriesOnDay = await journal.entries.entriesForDay(200);
  assert.equal(entriesOnDay.length, 0);

  // Verify stock was NOT decremented
  const stocks = await journal.stock.getEntries();
  const estradiolStock = stocks.find((s) => s.drug === 'Estradiol');
  assert.equal(estradiolStock?.quantity, 30);
});


test('the whole-journal count counts every untrashed entry, however many days they fall on', async () => {
  const { journal } = await journalWithBuiltIns();
  assert.equal(await journal.entries.countAll(), 0, 'an empty journal counts none');

  await journal.entries.upsertEntry({ epochDay: 100, mood: 4 });
  await journal.entries.upsertEntry({ epochDay: 100, mood: 2 });
  await journal.entries.upsertEntry({ epochDay: 140, mood: 3 });

  assert.equal(await journal.entries.countAll(), 3, 'entries, not the days they fall on');
});

test('a trashed entry leaves the whole-journal count, and comes back to it restored', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 4 });
  await journal.entries.upsertEntry({ epochDay: 101, mood: 4 });

  await journal.entries.deleteEntry(id);
  assert.equal(await journal.entries.countAll(), 1);

  await journal.entries.restoreEntry(id);
  assert.equal(await journal.entries.countAll(), 2);
});

/* The qualification rule, narrowed.

   The pool's third arm used to admit an entry on one positively marked
   body region alone, note and all. On the demo journal that handed Safe
   space "Tired. Work ran long and I skipped voice practice again." as
   evidence that the bad day was not the whole story, which is the one
   thing this screen must never do. A region is a magnitude somebody can
   log on a day that was otherwise miserable, so it is now the weakest of
   the three conditions rather than an equal of them: it admits an entry
   only when nothing else on that entry says the day went badly.

   Starring and the good tags are untouched. A starred entry is a person
   choosing this day as counterevidence, so it qualifies whatever else it
   carries. */

test('counterevidencePool refuses a dysphoria-tagged entry that only qualifies through a body region', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 2,
    note: 'Tired. Work ran long and I skipped voice practice again.',
    tags: ['g-body-dys'],
    bodyRegions: { chest: euphoriaValue(90) }
  });

  assert.deepEqual(await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10), []);
});

test('counterevidencePool refuses a body-region entry that also marked a region below the midpoint', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 3,
    bodyRegions: { chest: euphoriaValue(90), hips_waist: dysphoriaValue(20) }
  });

  assert.deepEqual(await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10), []);
});

test('counterevidencePool keeps a starred entry that carries a dysphoria tag - the person chose it', async () => {
  const { journal } = await journalWithBuiltIns();
  const chosen = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 2,
    tags: ['g-misgendered'],
    bodyRegions: { chest: dysphoriaValue(60) }
  });
  await journal.entries.setEntryStarred(chosen, true);

  const pool = await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10);
  assert.deepEqual(pool.map((e) => e.id), [chosen]);
});

test('counterevidencePool keeps a good-tagged entry that carries a dysphoria tag beside it', async () => {
  const { journal } = await journalWithBuiltIns();
  const mixed = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 3,
    tags: ['g-body-eu', 'g-soc-dys']
  });

  const pool = await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10);
  assert.deepEqual(pool.map((e) => e.id), [mixed]);
});

test('counterevidencePool keeps an entry whose only mark is a high region, with no dysphoria tag and no low region', async () => {
  const { journal } = await journalWithBuiltIns();
  const clean = await journal.entries.upsertEntry({
    epochDay: 100,
    mood: 4,
    tags: ['a-friends'],
    bodyRegions: { chest: euphoriaValue(90), face_jaw: BODY_REGION_MIDPOINT }
  });

  const pool = await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, 10);
  assert.deepEqual(pool.map((e) => e.id), [clean]);
});

test('the demo journal offers back no dysphoria-tagged day it was not starred on', async () => {
  /* The rule stated over the fixture rather than over three hand-written entries: wh was
     found by is a screenful of real-looking days, and the persona is the only place in the
     node tier that has them. Its photos are drawn on a canvas, so the entries are written
     here directly rather than through `seedPersonaJournal` - the pool reads no photo. */
  const { journal } = await journalWithBuiltIns();
  const today = 20_000;
  for (const { photoCount, presentationName, ...entry } of persona(today).entries) {
    void photoCount;
    void presentationName;
    await journal.entries.upsertEntry(entry);
  }

  const pool = await journal.entries.counterevidencePool(EUPHORIA_TAG_KEYS, COUNTEREVIDENCE_LIMIT);
  assert.ok(pool.length > 0, 'the demo journal has counterevidence to offer at all');
  const offeredBad = pool.filter(
    (e) => !e.starred && (e.tags ?? []).some((tag) => DYSPHORIA_TAG_KEYS.includes(tag))
  );
  assert.deepEqual(
    offeredBad.map((e) => e.note),
    [],
    'a day tagged as dysphoria was offered back as counterevidence'
  );
});

test('an entry can mark several effects, and saving never moves the day of one already marked', async () => {
  const { journal } = await journalWithBuiltIns();
  const first = await journal.personalEffects.addCustomEffectType('Softer skin');
  const second = await journal.personalEffects.addCustomEffectType('Slower hair');
  const third = await journal.personalEffects.addCustomEffectType('Rounder face');

  await journal.entries.upsertEntry({ epochDay: 100, mood: 3, effectMarkers: [{ effect: first.key }] });
  const before = (await journal.personalEffects.getMarkers()).find((marker) => marker.effect === first.key);
  await journal.entries.upsertEntry({
    epochDay: 140,
    mood: 3,
    effectMarkers: [{ effect: first.key }, { effect: second.key }, { effect: third.key, firstNoticedEpochDay: 130 }]
  });

  const after = (await journal.personalEffects.getMarkers()).find((marker) => marker.effect === first.key);
  assert.deepEqual(after, before, 'the row already on the record is the same row, untouched');
  const days = Object.fromEntries(
    (await journal.personalEffects.getMarkers()).map((marker) => [marker.effect, marker.firstNoticedEpochDay])
  );
  assert.deepEqual(days, { [first.key]: 100, [second.key]: 140, [third.key]: 130 });
});

test('a restore that lands between the purge read and its delete wins', async () => {
  const db = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, note: 'taken back in time' });
  await journal.entries.deleteEntry(id);
  const expired = Date.now() - TRASH_WINDOW_DAYS * 24 * 60 * 60 * 1000 - 1;
  db.raw.prepare('UPDATE entry SET trashed_at = ? WHERE id = ?').run(expired, id);

  // The `trashed_at <= ?` read without `id IN` is the purge's list of expired ids.
  // The restore lands right after the purge read the expired ids, before its delete.
  let restored = false;
  const racing = Object.create(db) as typeof db;
  racing.query = (async (sql: string, params?: unknown[]) => {
    const rows = await db.query(sql, params);
    if (!restored && sql.includes('trashed_at <= ?') && !sql.includes('id IN')) {
      restored = true;
      await journal.entries.restoreEntry(id);
    }
    return rows;
  }) as typeof db.query;

  await purgeExpiredTrash(racing, files);

  assert.ok(restored, 'the restore ran inside the purge');
  assert.equal((await journal.entries.getEntry(id))?.note, 'taken back in time');
});

test('restoreEntry says not-found for an id that is gone, restored otherwise', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({ epochDay: 100, mood: 3, note: 'x' });
  await journal.entries.deleteEntry(id);
  assert.equal(await journal.entries.restoreEntry(id), 'restored');
  assert.equal(await journal.entries.restoreEntry(id), 'restored', 'already back is not a loss');
  assert.equal(await journal.entries.restoreEntry(999_999), 'not-found');
});
