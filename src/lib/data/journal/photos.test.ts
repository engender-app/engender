import assert from 'node:assert/strict';
import { test } from 'vitest';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { thumbFileName } from '../photos/names.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { markJournalBusy } from '../journal-busy.ts';
import { openJournal } from './journal.ts';
import { sweepOrphanPhotos } from './photos.ts';
import { UUID_PATTERN } from './test-support.ts';

const shot = (full: string, thumb: string) => ({
  full: new Uint8Array([...full].map((c) => c.charCodeAt(0))),
  thumb: new Uint8Array([...thumb].map((c) => c.charCodeAt(0)))
});

async function journalWithFiles() {
  const db = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(db, files);
  await journal.reconcileBuiltIns();
  return { db, files, journal };
}

const anEntry = (journal: ReturnType<typeof openJournal>) =>
  journal.entries.upsertEntry({ epochDay: 20000, mood: 4 });

test('attaching a photo writes both files and one row, and reads back', async () => {
  const { files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);

  const id = await journal.photos.attach({ entryId }, shot('full', 'thumb'));

  assert.match(id, UUID_PATTERN);
  const photos = (await journal.entries.getEntry(entryId))!.photos;
  assert.equal(photos.length, 1);
  assert.equal(photos[0].id, id);
  // The stored name is the opaque uuid.jpg of, not a label and
  // not whatever the picker called the original.
  assert.equal(photos[0].fileName, `${id}.jpg`);
  assert.deepEqual(files.names(), [`${id}-thumb.jpg`, `${id}.jpg`]);
  assert.deepEqual(await files.read(`${id}.jpg`), shot('full', 'thumb').full);
  assert.deepEqual(await files.read(thumbFileName(`${id}.jpg`)), shot('full', 'thumb').thumb);
});

test('an entry carries several photos, oldest first', async () => {
  const { journal } = await journalWithFiles();
  const entryId = await anEntry(journal);

  const first = await journal.photos.attach({ entryId }, shot('a', 'A'));
  const second = await journal.photos.attach({ entryId }, shot('b', 'B'));

  const photos = (await journal.entries.getEntry(entryId))!.photos;
  assert.deepEqual(
    photos.map((p) => p.id),
    [first, second]
  );
});

test('a milestone photo goes through the same table and the same call', async () => {
  const { files, journal } = await journalWithFiles();
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'HRT start', epochDay: 19000 });

  const id = await journal.photos.attach({ milestoneId }, shot('m', 'M'));

  const [milestone] = await journal.milestones.getMilestones();
  assert.equal(milestone.photo?.fileName, `${id}.jpg`);
  assert.deepEqual(files.names(), [`${id}-thumb.jpg`, `${id}.jpg`]);
});

test('an entry photo and a milestone photo land in the one photo table', async () => {
  const { db, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'Voice', epochDay: 19000 });

  await journal.photos.attach({ entryId }, shot('e', 'E'));
  await journal.photos.attach({ milestoneId }, shot('m', 'M'));

  const rows = await db.query<{ entry_id: number | null; milestone_id: number | null }>(
    'SELECT entry_id, milestone_id FROM photo ORDER BY id'
  );
  assert.equal(rows.length, 2, 'one table, not a parallel one for milestones');
  assert.deepEqual(
    rows.map((r) => [r.entry_id != null, r.milestone_id != null]),
    [
      [true, false],
      [false, true]
    ]
  );
});

test('the entry reads its photos back with it', async () => {
  const { journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  const id = await journal.photos.attach({ entryId }, shot('x', 'X'));

  const entry = await journal.entries.getEntry(entryId);
  assert.deepEqual(entry?.photos, [{ id, fileName: `${id}.jpg`, starred: false }]);
});

test('the milestone reads its photo back with it', async () => {
  const { journal } = await journalWithFiles();
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'Voice', epochDay: 19500 });
  const id = await journal.photos.attach({ milestoneId }, shot('y', 'Y'));

  const [milestone] = await journal.milestones.getMilestones();
  assert.deepEqual(milestone.photo, { id, fileName: `${id}.jpg`, starred: false });
});

test('files are written before the row, so a failed write leaves no row at all', async () => {
  const { db, files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);

  // A crash between the two files: the thumbnail never lands.
  files.failNthWrite(2);

  await assert.rejects(() => journal.photos.attach({ entryId }, shot('f', 'T')), /disk full/);

  const rows = await db.query('SELECT id FROM photo');
  assert.equal(rows.length, 0, 'no row may point at a photo that is not fully on disk');
  assert.deepEqual(files.names().length, 1, 'the full file is left behind for the sweep');
});

test('removing a photo drops the row and both its files', async () => {
  const { db, files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  const id = await journal.photos.attach({ entryId }, shot('r', 'R'));

  await journal.photos.remove(id);

  assert.deepEqual(files.names(), []);
  assert.equal((await db.query('SELECT id FROM photo')).length, 0);
  // Idempotent, like the other deletes in this journal.
  await journal.photos.remove(id);
});

test('deleting an entry leaves its photo files alone - they go with it to trash, not to removeFilesOf', async () => {
  // DeleteEntry moves the entry to trash rather than
  // removing it, so a restore within the window has its files to give back.
  // purgeExpiredTrash (entries.test.ts) is what eventually takes them.
  const { files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  await journal.photos.attach({ entryId }, shot('1', 'a'));
  await journal.photos.attach({ entryId }, shot('2', 'b'));
  const before = files.names();

  await journal.entries.deleteEntry(entryId);

  assert.deepEqual(files.names(), before);
});

test('deleting a milestone takes its photo files and their thumbnails', async () => {
  const { files, journal } = await journalWithFiles();
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'Surgery', epochDay: 19900 });
  await journal.photos.attach({ milestoneId }, shot('s', 'S'));

  await journal.milestones.deleteMilestone(milestoneId);

  assert.deepEqual(files.names(), []);
});

/* The orphan sweep (ADR-0008/0011). It runs on boot, after the database
   opens, and is the only thing that ever deletes a file nobody asked to
   delete - which is what lets attach, remove and import all leave a mess
   behind rather than risk losing a photo. */

test('the sweep reclaims a file no row references', async () => {
  const { db, files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  const kept = await journal.photos.attach({ entryId }, shot('k', 'K'));
  await files.write('99999999-dead-4000-8000-000000000000.jpg', new Uint8Array([9]));

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), [`${kept}-thumb.jpg`, `${kept}.jpg`]);
});

test("the sweep keeps a referenced photo's thumbnail, which no row names", async () => {
  const { db, files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  const id = await journal.photos.attach({ entryId }, shot('t', 'T'));

  await sweepOrphanPhotos(db, files);

  // file_path names only the full photo; the thumbnail is derived, so a
  // sweep that matched on the column alone would delete every thumbnail.
  assert.ok(files.names().includes(thumbFileName(`${id}.jpg`)));
});

test('the sweep reclaims the leftovers of an interrupted attach and an interrupted delete', async () => {
  const { db, files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);

  // Interrupted attach: the full file landed, the thumbnail write failed,
  // so no row was ever inserted.
  files.failNthWrite(2);
  await assert.rejects(() => journal.photos.attach({ entryId }, shot('a', 'A')));
  assert.equal(files.names().length, 1);

  // Interrupted delete: the row is gone but the app died before the files.
  const doomed = await journal.photos.attach({ entryId }, shot('d', 'D'));
  await db.run('DELETE FROM photo WHERE uuid = ?', [doomed]);

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), [], 'neither leftover survives the next boot');
});

test('the sweep leaves a milestone photo alone', async () => {
  const { db, files, journal } = await journalWithFiles();
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'Voice', epochDay: 19000 });
  const id = await journal.photos.attach({ milestoneId }, shot('m', 'M'));

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), [`${id}-thumb.jpg`, `${id}.jpg`]);
});

test('the sweep is a no-op on an empty journal and an empty store', async () => {
  const { db, files } = await journalWithFiles();
  await sweepOrphanPhotos(db, files);
  assert.deepEqual(files.names(), []);
});

test('the sweep keeps a referenced voice recording, which shares this store', async () => {
  const { db, files, journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  await journal.entries.upsertEntry({ id: entryId, attachRecordings: [new Uint8Array([9])] });
  const recording = (await journal.entries.getEntry(entryId))!.recordings[0];

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), [recording.fileName]);
});

test('the sweep reclaims a voice recording file no row references', async () => {
  const { db, files } = await journalWithFiles();
  await files.write('99999999-dead-4000-8000-000000000000.webm', new Uint8Array([9]));

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), []);
});

/* The sweep's table list is what `referenced` is built from, so `document` missing from it
   is not a leak - it is every stored diagnosis deleted on the next boot. Both halves are
   asserted because only the first one fails if the entry is taken back out. */
test('the sweep keeps a document, which shares this store', async () => {
  const { db, files, journal } = await journalWithFiles();
  const id = await journal.documents.addDocument({ epochDay: 19000, title: 'Diagnosis' }, shot('d', 'D'));
  const stored = (await journal.documents.getDocument(id))!;

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), [thumbFileName(stored.fileName), stored.fileName].sort());
});

test('the sweep reclaims a deleted document’s files', async () => {
  const { db, files, journal } = await journalWithFiles();
  const id = await journal.documents.addDocument({ epochDay: 19000, title: 'Diagnosis' }, shot('d', 'D'));
  // The row gone but the app dead before the files, the same interrupted
  // delete the photo case above stands in for.
  await db.run('DELETE FROM document WHERE uuid = ?', [id]);

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), []);
});

/* A PDF document's two files are not an image's two: the page beside it is drawn by the
   renderer at import and its name is spelled off the `.pdf`, so a blanket filesOf() would
   name the document itself twice and leave the real page unreferenced - which is the sweep
   reclaiming a live row's first page. documentFilesOf() is what tells the two kinds apart,
   and the pair below covers both halves of it: a page that exists is kept, and a PDF the
   renderer could not read has one file and no phantom second name. */
const pdfDocument = (thumb: Uint8Array | null) => ({
  pdfBytes: new Uint8Array([...'%PDF-1.4'].map((c) => c.charCodeAt(0))),
  thumb
});
const drawnPage = new Uint8Array([...'its first page'].map((c) => c.charCodeAt(0)));

test('the sweep keeps a PDF document’s file and the page drawn at import', async () => {
  const { db, files, journal } = await journalWithFiles();
  const id = await journal.documents.addDocument({ epochDay: 19000, title: 'Diagnosis' }, pdfDocument(drawnPage));
  const stored = (await journal.documents.getDocument(id))!;

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names().sort(), [stored.fileName, stored.fileName.replace('.pdf', '-thumb.jpg')].sort());
});

test('the sweep keeps the one file of a PDF that could not be rendered', async () => {
  const { db, files, journal } = await journalWithFiles();
  const id = await journal.documents.addDocument({ epochDay: 19000, title: 'Diagnosis' }, pdfDocument(null));
  const stored = (await journal.documents.getDocument(id))!;

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), [stored.fileName]);
});

test('the sweep reclaims a deleted PDF document’s file and its page', async () => {
  const { db, files, journal } = await journalWithFiles();
  const id = await journal.documents.addDocument({ epochDay: 19000, title: 'Diagnosis' }, pdfDocument(drawnPage));
  await db.run('DELETE FROM document WHERE uuid = ?', [id]);

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), []);
});

test('mood cannot be cleared from an entry even with a photo still on it', async () => {
  const { journal } = await journalWithFiles();
  // Mood is required unconditionally now: a photo does not
  // exempt an entry from carrying one, so clearing it is rejected even
  // though the photo remains.
  const entryId = await journal.entries.upsertEntry({ epochDay: 20001, mood: 3 });
  await journal.photos.attach({ entryId }, shot('p', 'P'));

  await assert.rejects(journal.entries.upsertEntry({ id: entryId, mood: null }), /needs a mood/);

  const entry = await journal.entries.getEntry(entryId);
  assert.equal(entry?.mood, 3);
  assert.equal(entry?.photos.length, 1);
});

/* One query for the Progress screen (ADR-0008): entry photos and
   milestone photos are rows in the same table, so the screen that shows
   every photo in the journal chronologically is a query, not a union
   assembled in JavaScript. */

test('every photo in the journal comes back dated, oldest first, naming its milestone', async () => {
  const { journal } = await journalWithFiles();
  const entryId = await journal.entries.upsertEntry({ epochDay: 20100, mood: 4 });
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'HRT start', epochDay: 20000 });

  const second = await journal.photos.attach({ entryId }, shot('e2', 't2'));
  const first = await journal.photos.attach({ milestoneId }, shot('m1', 't1'));

  assert.deepEqual(await journal.photos.inJournal(), [
    { id: first, fileName: `${first}.jpg`, starred: false, epochDay: 20000, milestoneName: 'HRT start' },
    { id: second, fileName: `${second}.jpg`, starred: false, epochDay: 20100, milestoneName: null }
  ]);
});

test('starred photos hide trashed entries, return on restore, and keep milestones', async () => {
  const { db, journal } = await journalWithFiles();
  try {
    const entryId = await anEntry(journal);
    const milestoneId = await journal.milestones.upsertMilestone({ name: 'Voice', epochDay: 19000 });
    const entryPhoto = await journal.photos.attach({ entryId }, shot('entry', 'thumb'));
    const milestonePhoto = await journal.photos.attach({ milestoneId }, shot('milestone', 'thumb'));
    await journal.photos.attach({ entryId }, shot('unstarred', 'thumb'));
    await journal.photos.setStarred(entryPhoto, true);
    await journal.photos.setStarred(milestonePhoto, true);

    const starredIds = async () => (await journal.photos.inJournal()).filter((photo) => photo.starred).map((photo) => photo.id);
    assert.deepEqual(await starredIds(), [milestonePhoto, entryPhoto]);
    await journal.entries.deleteEntry(entryId);
    assert.deepEqual(await starredIds(), [milestonePhoto]);
    await journal.entries.restoreEntry(entryId);
    assert.deepEqual(await starredIds(), [milestonePhoto, entryPhoto]);
  } finally {
    await db.close();
  }
});

test('an override takes precedence over the owner day in inJournal', async () => {
  const { journal } = await journalWithFiles();
  const entryId = await journal.entries.upsertEntry({ epochDay: 20100, mood: 4 });
  const id = await journal.photos.attach({ entryId }, shot('e', 't'));
  await journal.photos.setStarred(id, true);

  await journal.photos.setEpochDayOverride(id, 19000);

  assert.equal((await journal.photos.inJournal())[0].epochDay, 19000);

  await journal.photos.setEpochDayOverride(id, null);

  assert.equal((await journal.photos.inJournal())[0].epochDay, 20100, 'clearing the override reverts to the inherited day');
});

test('setEpochDayOverride throws on an unknown id, the same way setStarred does', async () => {
  const { journal } = await journalWithFiles();
  await assert.rejects(journal.photos.setEpochDayOverride('no-such-id', 19000), /unknown photo/);
});

test('attach sets the override directly when the normalized photo carries one (the import prompt path)', async () => {
  const { journal } = await journalWithFiles();
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'Shoebox print', epochDay: 20000 });

  const id = await journal.photos.attach({ milestoneId }, { ...shot('old', 'print'), epochDayOverride: 7000 });

  assert.equal((await journal.photos.inJournal())[0].epochDay, 7000);
  assert.equal((await journal.photos.inJournal())[0].id, id);
});

test('a journal with no photos yields an empty list, not a broken join', async () => {
  const { journal } = await journalWithFiles();
  await journal.entries.upsertEntry({ epochDay: 20100, mood: 4 });
  assert.deepEqual(await journal.photos.inJournal(), []);
});

test("a trashed entry's photo drops out of inJournal; a milestone's is unaffected", async () => {
  const { journal } = await journalWithFiles();
  const entryId = await journal.entries.upsertEntry({ epochDay: 20100, mood: 4 });
  const milestoneId = await journal.milestones.upsertMilestone({ name: 'HRT start', epochDay: 20000 });
  const entryPhoto = await journal.photos.attach({ entryId }, shot('e2', 't2'));
  const milestonePhoto = await journal.photos.attach({ milestoneId }, shot('m1', 't1'));

  await journal.entries.deleteEntry(entryId);

  const ids = (await journal.photos.inJournal()).map((p) => p.id);
  assert.deepEqual(ids, [milestonePhoto]);
  assert.ok(!ids.includes(entryPhoto));
});

/* Saving an entry is one action (PRD F1), and a photo on its own is enough
   content for one. So the photos picked in the editor
   arrive with the save rather than in a second call after it - otherwise a
   photo-only entry is rejected as empty on the way to being given its
   photo. */

test('a photo alone is not enough without a mood, and nothing is written', async () => {
  const { journal, files } = await journalWithFiles();

  await assert.rejects(
    journal.entries.upsertEntry({ epochDay: 20100, attachPhotos: [shot('one', 't1')] }),
    /needs a mood/
  );
  assert.deepEqual(files.names(), [], 'a rejected save writes no photo files');
});

test('an entry with nothing at all is still rejected, photos included in the count', async () => {
  const { journal, files } = await journalWithFiles();
  await assert.rejects(journal.entries.upsertEntry({ epochDay: 20100, attachPhotos: [] }), /needs a mood/);
  assert.deepEqual(files.names(), [], 'a rejected save writes no files');
});

test('editing an entry adds the photos it brings without disturbing the ones it has', async () => {
  const { journal } = await journalWithFiles();
  const id = await journal.entries.upsertEntry({ epochDay: 20100, mood: 3, attachPhotos: [shot('first', 't1')] });
  const first = (await journal.entries.getEntry(id))!.photos[0];

  await journal.entries.upsertEntry({ id, note: 'and another', attachPhotos: [shot('second', 't2')] });

  const photos = (await journal.entries.getEntry(id))!.photos;
  assert.deepEqual(photos.map((p) => p.id), [first.id, photos[1].id]);
  assert.equal(photos.length, 2);
});

test('setStarred toggles a photo and throws on an unknown id', async () => {
  const { journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  const id = await journal.photos.attach({ entryId }, shot('x', 'X'));

  assert.equal((await journal.entries.getEntry(entryId))?.photos[0].starred, false);

  await journal.photos.setStarred(id, true);
  assert.equal((await journal.entries.getEntry(entryId))?.photos[0].starred, true);

  await journal.photos.setStarred(id, false);
  assert.equal((await journal.entries.getEntry(entryId))?.photos[0].starred, false);

  await assert.rejects(journal.photos.setStarred('no-such-id', true), /unknown photo/);
});

test('setStarredMany stars and unstars a selection at once, and an unknown id changes none of it', async () => {
  const { journal } = await journalWithFiles();
  const entryId = await anEntry(journal);
  const a = await journal.photos.attach({ entryId }, shot('a', 'A'));
  const b = await journal.photos.attach({ entryId }, shot('b', 'B'));
  const starred = async () => (await journal.entries.getEntry(entryId))!.photos.map((p) => p.starred);

  await journal.photos.setStarredMany([a, b], true);
  assert.deepEqual(await starred(), [true, true]);

  await assert.rejects(journal.photos.setStarredMany([a, 'no-such-id'], false), /unknown photo/);
  assert.deepEqual(await starred(), [true, true], 'nothing changed when one id was unknown');

  await journal.photos.setStarredMany([a, b, a], false);
  assert.deepEqual(await starred(), [false, false]);
});

test('the sweep declines to run while a journal write is in flight', async () => {
  /* Its precondition, enforced moved it off boot's critical path (photos.ts): it reads the
     rows and then lists the files, so a photo attached across that gap would look like an
     orphan and lose its bytes. What it does not reclaim, the next boot does. */
  const { db, files } = await journalWithFiles();
  await files.write('99999999-dead-4000-8000-000000000000.webm', new Uint8Array([9]));

  const saving = markJournalBusy();
  await sweepOrphanPhotos(db, files);
  assert.deepEqual(files.names(), ['99999999-dead-4000-8000-000000000000.webm'], 'the orphan is left where it is');

  saving();
  await sweepOrphanPhotos(db, files);
  assert.deepEqual(files.names(), [], 'and reclaimed once nothing is writing');
});

test('a write starting mid-sweep stops it where it stands', async () => {
  const { db, files } = await journalWithFiles();
  for (const name of ['a.webm', 'b.webm', 'c.webm']) await files.write(name, new Uint8Array([9]));

  // A save that begins while the sweep is partway through its listing: the
  // first orphan is already gone, the rest are the next boot's to reclaim.
  const watched = {
    ...files,
    async remove(name: string) {
      const done = markJournalBusy();
      await files.remove(name);
      done();
    }
  };

  await sweepOrphanPhotos(db, watched);

  assert.equal(files.names().length, 2, 'one removed, then the sweep gave way');
});

/* Photos added from the Photos screen have no editor behind them: they go on
   the day the person names, onto that day's last entry, or onto an entry made
   to hold them. */

test('photos added to a day with entries go on its last entry', async () => {
  const { journal } = await journalWithFiles();
  await journal.entries.upsertEntry({ epochDay: 19000, mood: 2, timestamp: 1000 });
  const later = await journal.entries.upsertEntry({ epochDay: 19000, mood: 4, timestamp: 2000 });

  const { entryId, photoIds } = await journal.entries.addPhotosToDay(19000, [shot('a', 'A'), shot('b', 'B')]);

  assert.equal(entryId, later);
  const entries = await journal.entries.entriesForDay(19000);
  assert.deepEqual(entries.map((e) => e.photos.length), [0, 2]);
  const dated = await journal.photos.inJournal();
  assert.deepEqual(dated.map((p) => p.epochDay), [19000, 19000]);
  assert.deepEqual(dated.map((p) => p.id), photoIds);
});

test('photos added to an empty day make an entry that holds only them', async () => {
  const { files, journal } = await journalWithFiles();

  const { entryId } = await journal.entries.addPhotosToDay(15000, [shot('old', 'OLD')]);

  const entries = await journal.entries.entriesForDay(15000);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, entryId);
  assert.equal(entries[0].mood, null);
  assert.equal(entries[0].photos.length, 1);
  assert.equal(files.names().length, 2);
  const [dated] = await journal.photos.inJournal();
  assert.equal(dated.epochDay, 15000);
});

test('a trashed entry is not given photos, and adding none writes nothing', async () => {
  const { files, journal } = await journalWithFiles();
  const trashed = await journal.entries.upsertEntry({ epochDay: 15000, mood: 3 });
  await journal.entries.deleteEntry(trashed);

  await assert.rejects(journal.entries.addPhotosToDay(15000, []), /no photos/);
  assert.equal((await journal.entries.entriesForDay(15000)).length, 0);

  const { entryId } = await journal.entries.addPhotosToDay(15000, [shot('x', 'X')]);
  assert.notEqual(entryId, trashed);
  assert.equal(files.names().length, 2);
});
