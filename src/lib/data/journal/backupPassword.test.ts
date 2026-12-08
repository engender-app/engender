/* The web build's backup password (draft ADR web-backup-password): a device-local row in
   the journal's own `pref` table, outside the preference catalogue, so it is readable only
   through the open journal. */

import assert from 'node:assert/strict';
import { test } from 'vitest';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { openJournal } from './journal.ts';
import { collect } from '../archive/container.ts';
import { openArchive, packArchive } from '../archive/pack.ts';
import { portablePreferences } from '../archive/payload.ts';
import { openPreferences, type BootPreferences } from '../prefs/preferences.ts';

const SAVED = 'a long backup password nobody else knows';

async function* oneShot(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

test('the backup password is saved, matched and read back through the journal', async () => {
  const db = await migratedDb();
  const archive = openJournal(db, fakeFileStore()).archive;
  assert.equal(await archive.hasBackupPassword(), false);
  assert.equal(await archive.readBackupPassword(), null);

  await archive.setBackupPassword(SAVED);
  assert.equal(await archive.hasBackupPassword(), true);
  assert.equal(await archive.backupPasswordMatches(SAVED), true);
  assert.equal(await archive.backupPasswordMatches('something else'), false);
  assert.equal(await archive.readBackupPassword(), SAVED);
  await db.close();
});

test('the backup password is in no Archive, not in the boot mirror and not among the preferences', async () => {
  const db = await migratedDb();
  const files = fakeFileStore();
  const archive = openJournal(db, files).archive;
  await archive.setBackupPassword(SAVED);

  const mirrored: BootPreferences[] = [];
  const preferences = await openPreferences(db, { read: () => ({}), write: (boot) => mirrored.push(boot), clear() {} });
  await preferences.set('name', 'Alicja');
  assert.ok(mirrored.length > 0);
  for (const boot of mirrored) assert.ok(!JSON.stringify(boot).includes(SAVED));
  // The preference projection screens read, which stays in memory across a lock.
  assert.ok(!JSON.stringify(preferences.all()).includes(SAVED));

  const snapshot = await archive.snapshot();
  const packed = await collect(
    packArchive({ ...snapshot, preferences: portablePreferences(preferences.all()) }, 'archive password')
  );
  assert.ok(!new TextDecoder('latin1').decode(packed).includes(SAVED));
  const { payload, files: photos } = await openArchive(oneShot(packed), 'archive password');
  for await (const _ of photos) { /* drained */ }
  assert.ok(!JSON.stringify(payload).includes(SAVED));
  await db.close();
});

test('the backup password belongs to this installation and survives a Replace', async () => {
  const db = await migratedDb();
  const archive = openJournal(db, fakeFileStore()).archive;
  await archive.setBackupPassword(SAVED);
  const snapshot = await archive.snapshot();
  await archive.replace({ journal: snapshot.journal, preferences: null, files: (async function* () {})() });
  assert.equal(await archive.readBackupPassword(), SAVED);
  await db.close();
});

test('with the journal closed, as a lock leaves it, the backup password cannot be read', async () => {
  const db = await migratedDb();
  const archive = openJournal(db, fakeFileStore()).archive;
  await archive.setBackupPassword(SAVED);
  await db.close();
  await assert.rejects(archive.readBackupPassword());
});

test('a typed backup password matches its saved text in either Unicode spelling, and a new one is saved as NFC', async () => {
  const nfc = 'zażółćab backup'.normalize('NFC');
  const nfd = nfc.normalize('NFD');
  const db = await migratedDb();
  const archive = openJournal(db, fakeFileStore()).archive;

  await archive.setBackupPassword(nfd);
  assert.equal(await archive.readBackupPassword(), nfc);
  assert.equal(await archive.backupPasswordMatches(nfd), true);
  assert.equal(await archive.backupPasswordMatches(nfc), true);

  // One saved before normalization stays as saved, and still matches both ways.
  await db.run("UPDATE pref SET value = ? WHERE key = 'webBackupPassword'", [JSON.stringify(nfd)]);
  assert.equal(await archive.readBackupPassword(), nfd);
  assert.equal(await archive.backupPasswordMatches(nfc), true);
  await db.close();
});
