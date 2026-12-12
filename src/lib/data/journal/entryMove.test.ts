/* Moving a saved entry to another day and time (v140 journal 03): the one write that
   changes where an entry sits, and everything that reads it afterwards. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { openJournal } from './journal.ts';
import { journalWithBuiltIns } from './test-support.ts';
import { timestampAtLocalTime, todayEpochDay } from '../epochDay.ts';

const bytes = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));

const FROM = 20_000;
const TO = 19_990;

async function entryWithMedia() {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.entries.upsertEntry({
    epochDay: FROM,
    timestamp: timestampAtLocalTime(FROM, '09:15'),
    mood: 4,
    note: 'a quiet orchard walk',
    attachRecordings: [bytes('a recording')],
    attachVideos: [bytes('a video note')]
  });
  const own = await journal.photos.attach({ entryId: id }, { full: bytes('full-1'), thumb: bytes('t1') });
  const inherits = await journal.photos.attach({ entryId: id }, { full: bytes('full-2'), thumb: bytes('t2') });
  await journal.photos.setEpochDayOverride(own, FROM - 3);
  return { journal, id, own, inherits };
}

test('a moved entry shows on its new day and not the old one, in every read of it', async () => {
  const { journal, id } = await entryWithMedia();
  const timestamp = timestampAtLocalTime(TO, '21:40');

  await journal.entries.moveEntry(id, { epochDay: TO, timestamp });

  assert.deepEqual((await journal.entries.entriesForDay(FROM)).map((e) => e.id), []);
  const there = await journal.entries.entriesForDay(TO);
  assert.deepEqual(there.map((e) => [e.id, e.epochDay, e.timestamp]), [[id, TO, timestamp]]);
  assert.deepEqual((await journal.entries.entriesBetween(FROM, FROM)).map((e) => e.id), []);
  assert.deepEqual((await journal.entries.entriesBetween(TO, TO)).map((e) => e.id), [id]);
  assert.deepEqual((await journal.entries.recentDays(10)).map((e) => e.epochDay), [TO]);
  const hit = await journal.entries.searchEntries('orchard', []);
  assert.deepEqual(hit.map((e) => [e.id, e.epochDay]), [[id, TO]]);
  assert.deepEqual((await journal.entries.searchEntries('orchard', [], { startEpochDay: FROM, endEpochDay: FROM })).map((e) => e.id), []);
});

test('its media travel with it, and a photo that carries its own day keeps that day', async () => {
  const { journal, id, own, inherits } = await entryWithMedia();

  await journal.entries.moveEntry(id, { epochDay: TO, timestamp: timestampAtLocalTime(TO, '08:00') });

  const moved = (await journal.entries.getEntry(id))!;
  assert.equal(moved.photos.length, 2);
  assert.equal(moved.recordings.length, 1);
  assert.equal(moved.videos.length, 1);
  const days = new Map((await journal.photos.inJournal()).map((p) => [p.id, p.epochDay]));
  assert.equal(days.get(inherits), TO, 'a photo with no day of its own follows the entry');
  assert.equal(days.get(own), FROM - 3, 'a photo dated by the person stays where they put it');
});

test('a margin note keeps the day the person looked back', async () => {
  const { journal, id } = await entryWithMedia();
  await journal.marginNotes.add({ entryId: id, epochDay: FROM + 5, text: 'looking back' });

  await journal.entries.moveEntry(id, { epochDay: TO, timestamp: timestampAtLocalTime(TO, '08:00') });

  const notes = (await journal.marginNotes.forEntries([id])).get(id) ?? [];
  assert.deepEqual(notes.map((n) => n.epochDay), [FROM + 5]);
});

test('moving back puts the day and time exactly as they were', async () => {
  const { journal, id } = await entryWithMedia();
  const before = (await journal.entries.getEntry(id))!;

  await journal.entries.moveEntry(id, { epochDay: TO, timestamp: timestampAtLocalTime(TO, '08:00') });
  await journal.entries.moveEntry(id, { epochDay: before.epochDay, timestamp: before.timestamp });

  const after = (await journal.entries.getEntry(id))!;
  assert.deepEqual([after.epochDay, after.timestamp], [before.epochDay, before.timestamp]);
  assert.deepEqual((await journal.entries.entriesForDay(FROM)).map((e) => e.id), [id]);
});

test('there are no future days, and a missing or trashed entry cannot be moved', async () => {
  const { journal, id } = await entryWithMedia();
  const tomorrow = todayEpochDay() + 1;

  await assert.rejects(
    journal.entries.moveEntry(id, { epochDay: tomorrow, timestamp: timestampAtLocalTime(tomorrow, '09:00') }),
    /future/
  );
  assert.equal((await journal.entries.getEntry(id))!.epochDay, FROM);
  await assert.rejects(journal.entries.moveEntry(999, { epochDay: TO, timestamp: 1 }), /unknown entry/);
  await journal.entries.deleteEntry(id);
  await assert.rejects(journal.entries.moveEntry(id, { epochDay: TO, timestamp: 1 }), /unknown entry/);
});

test('an archive round trip keeps the changed day and time', async () => {
  const { journal, id } = await entryWithMedia();
  const timestamp = timestampAtLocalTime(TO, '21:40');
  await journal.entries.moveEntry(id, { epochDay: TO, timestamp });

  const snapshot = await journal.archive.snapshot();
  const target = openJournal(await migratedDb(), fakeFileStore());
  await target.reconcileBuiltIns();
  await target.archive.replace({ journal: snapshot.journal, files: (async function* () {})() });

  const [restored] = await target.entries.entriesForDay(TO);
  assert.deepEqual([restored.epochDay, restored.timestamp, restored.note], [TO, timestamp, 'a quiet orchard walk']);
  assert.deepEqual(await target.entries.entriesForDay(FROM), []);
});
