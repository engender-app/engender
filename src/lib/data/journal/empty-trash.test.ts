/* Empty Trash: purgeEntries deletes forever the entries named, only those still in Trash,
   with every row and file of them, and nothing else. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { bytes } from './golden-archive-fixture.ts';
import { openJournal } from './journal.ts';

async function setup() {
  const driver = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(driver, files);
  const withPhoto = async (epochDay: number, note: string) => {
    const id = await journal.entries.upsertEntry({ epochDay, mood: 3, note });
    await journal.photos.attach({ entryId: id }, { full: bytes(`full ${note}`), thumb: bytes(`thumb ${note}`) });
    return id;
  };
  const kept = await withPhoto(20_000, 'kept in the journal');
  const trashedA = await withPhoto(20_001, 'trashed A');
  const trashedB = await withPhoto(20_002, 'trashed B');
  await journal.entries.deleteEntry(trashedA);
  await journal.entries.deleteEntry(trashedB);
  return { driver, files, journal, kept, trashedA, trashedB };
}

const ids = async (driver: Awaited<ReturnType<typeof migratedDb>>) =>
  (await driver.query<{ id: number }>('SELECT id FROM entry ORDER BY id')).map((row) => row.id);

test('Empty Trash deletes every entry named, files included, and counts them', async () => {
  const { driver, files, journal, kept, trashedA, trashedB } = await setup();
  const before = files.names().length;
  assert.equal(await journal.entries.purgeEntries([trashedA, trashedB]), 2);
  assert.deepEqual(await ids(driver), [kept]);
  assert.deepEqual(await journal.entries.trashedEntries(), []);
  assert.ok(files.names().length < before, 'the photo files of the purged entries went too');
  assert.equal((await driver.query('SELECT 1 FROM photo')).length, 1, 'only the kept entry still has a photo');
});

test('Empty Trash never takes an entry that is not in Trash', async () => {
  const { driver, journal, kept, trashedA, trashedB } = await setup();
  assert.equal(await journal.entries.purgeEntries([kept, trashedA]), 1, 'the live entry is passed in and not counted');
  assert.deepEqual(await ids(driver), [kept, trashedB]);
});

test('Empty Trash leaves an entry restored since the list was read', async () => {
  const { driver, journal, kept, trashedA, trashedB } = await setup();
  await journal.entries.restoreEntry(trashedA);
  assert.equal(await journal.entries.purgeEntries([trashedA, trashedB]), 1);
  assert.deepEqual(await ids(driver), [kept, trashedA]);
});

test('Empty Trash leaves an entry trashed after the list was read', async () => {
  const { driver, journal, kept, trashedA, trashedB } = await setup();
  await journal.entries.deleteEntry(kept);
  assert.equal(await journal.entries.purgeEntries([trashedA, trashedB]), 2);
  assert.deepEqual(await ids(driver), [kept], 'the entry trashed later is still in Trash');
  assert.equal((await journal.entries.trashedEntries()).length, 1);
});

test('Empty Trash with nothing named writes nothing', async () => {
  const { driver, journal, kept, trashedA, trashedB } = await setup();
  assert.equal(await journal.entries.purgeEntries([]), 0);
  assert.deepEqual(await ids(driver), [kept, trashedA, trashedB]);
});
