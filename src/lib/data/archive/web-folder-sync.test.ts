/* Folder sync on the web (web-folder-sync.ts): the browser's half of ADR-0099. A memory
   folder stands in for the picked one, as in web-folder-backup.test.ts; the browser tier
   repeats it on a real OPFS handle. Two journals that share a history stand for two
   devices, as in folder-sync.test.ts. "Android wrote it" is an archive from the same
   packer under a name this installation never wrote, which is all that tells another
   installation's archive apart. */

import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import { PREFERENCE_DEFAULTS } from '../prefs/catalogue.ts';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { everySectionDevice } from '../journal/golden-archive-fixture.ts';
import { openJournal, type Journal } from '../journal/journal.ts';
import type { SqliteDriver } from '../sqlite/driver.ts';
import { collect } from './container.ts';
import { packArchive } from './pack.ts';
import { portablePreferences } from './payload.ts';
import { memoryFolder } from './test-support/memory-folder.ts';
import { runWebFolderBackup } from './web-folder-backup.ts';
import { NO_POSITION, runWebFolderSync, type SyncPosition } from './web-folder-sync.ts';

const PASSWORD = 'the shared backup password';
const PHONE = 'auto-phone-journal-2026-12-04-20261204T080000Z.gnd';

interface Device { driver: SqliteDriver; journal: Journal }

/** A device's backup as bytes: the same packer Android's auto-export and the web's use. */
async function backupOf(device: Device, password = PASSWORD, journalOverride?: object): Promise<Uint8Array> {
  const snapshot = await device.journal.archive.snapshot();
  return collect(packArchive({
    journal: (journalOverride ?? snapshot.journal) as typeof snapshot.journal,
    preferences: portablePreferences(PREFERENCE_DEFAULTS),
    files: snapshot.files,
    readFile: snapshot.readFile
  }, password));
}

async function twoDevices(): Promise<{ a: Device; b: Device }> {
  const a = await everySectionDevice();
  const driver = await migratedDb();
  const journal = openJournal(driver, fakeFileStore());
  await journal.reconcileBuiltIns();
  const snapshot = await a.journal.archive.snapshot();
  await journal.archive.replace({
    journal: JSON.parse(JSON.stringify(snapshot.journal)),
    files: (async function* () {
      for (const { name } of snapshot.files) yield { name, bytes: await snapshot.readFile(name) };
    })()
  });
  return { a, b: { driver, journal } };
}

const entries = async (driver: SqliteDriver) =>
  driver.query<{ uuid: string; note: string }>('SELECT uuid, note FROM entry ORDER BY rowid');

const edit = (device: Device, uuid: string, note: string, at: number) =>
  device.driver.run('UPDATE entry SET note = ?, updated_at = ? WHERE uuid = ?', [note, at, uuid]);

function syncInto(device: Device, folder: ReturnType<typeof memoryFolder>, own: readonly string[], position: SyncPosition, signal?: AbortSignal) {
  return runWebFolderSync(folder.folder, {
    own,
    position,
    password: PASSWORD,
    merge: (contents) => device.journal.archive.merge(contents),
    signal
  });
}

describe('runWebFolderSync', () => {
  test("an archive an Android phone wrote is merged, and the folder's position moves past it", async () => {
    const { a, b } = await twoDevices();
    const [first] = await entries(a.driver);
    await edit(a, first.uuid, 'written on the phone', Date.now() + 60_000);
    const folder = memoryFolder();
    folder.put(PHONE, await backupOf(a), 5000);

    const result = await syncInto(b, folder, [], NO_POSITION);

    assert.deepEqual(result, { outcome: 'merged', name: PHONE, modifiedAt: 5000, position: { through: 5000, tried: [PHONE] } });
    assert.equal((await entries(b.driver))[0].note, 'written on the phone');
  });

  test('an archive this installation wrote is never merged, and the folder is left as it was', async () => {
    const { a, b } = await twoDevices();
    const [first] = await entries(a.driver);
    await edit(b, first.uuid, 'only here', Date.now() + 60_000);
    const before = await entries(b.driver);
    const folder = memoryFolder();
    const own = 'auto-laptop-journal-2026-12-04-20261204T090000Z.gnd';
    folder.put(own, await backupOf(a), 9000);
    const merge = vi.fn();

    const result = await runWebFolderSync(folder.folder, { own: [own], position: NO_POSITION, password: PASSWORD, merge });

    assert.deepEqual(result, { outcome: 'none' });
    assert.equal(merge.mock.calls.length, 0);
    assert.deepEqual(await entries(b.driver), before);
    assert.deepEqual([...folder.files.keys()], [own]);
  });

  test('only the newest archive modified after the last one tried is taken; folders, other files and empty ones are passed over', async () => {
    const { a, b } = await twoDevices();
    const folder = memoryFolder();
    const bytes = await backupOf(a);
    folder.put('auto-phone-journal-2026-11-01-20261101T080000Z.gnd', bytes, 1000);
    folder.put('auto-phone-journal-2026-11-08-20261108T080000Z.ttbackup', bytes, 3000);
    folder.put('auto-phone-journal-2026-11-15-20261115T080000Z.gnd', new Uint8Array(0), 8000);
    folder.put('notes.txt', new Uint8Array([1]), 9000);
    folder.addSubfolder('older.gnd');

    const result = await syncInto(b, folder, [], NO_POSITION);
    assert.equal(result.outcome, 'merged');
    assert.equal(result.outcome === 'merged' && result.name, 'auto-phone-journal-2026-11-08-20261108T080000Z.ttbackup');

    // Nothing newer since: nothing to do, and an older file is never reached back for.
    const position = result.outcome === 'merged' ? result.position : NO_POSITION;
    assert.deepEqual(await syncInto(b, folder, [], position), { outcome: 'none' });
  });

  test('two archives at the same millisecond are both merged, one each time', async () => {
    const { a, b } = await twoDevices();
    const folder = memoryFolder();
    const bytes = await backupOf(a);
    folder.put('auto-one.gnd', bytes, 4000);
    folder.put('auto-two.gnd', bytes, 4000);

    const first = await syncInto(b, folder, [], NO_POSITION);
    assert.equal(first.outcome, 'merged');
    const second = await syncInto(b, folder, [], first.outcome === 'merged' ? first.position : NO_POSITION);
    assert.equal(second.outcome, 'merged');
    assert.notEqual(first.outcome === 'merged' && first.name, second.outcome === 'merged' && second.name);
    assert.deepEqual(second.outcome === 'merged' && second.position, { through: 4000, tried: ['auto-one.gnd', 'auto-two.gnd'].sort() });
  });

  test('another password, a damaged file and one from a newer app are each reported once, and tried again only when a newer file arrives', async () => {
    const { a, b } = await twoDevices();
    const before = await entries(b.driver);
    const snapshot = await a.journal.archive.snapshot();
    const good = await backupOf(a);
    /* Cut short, as a copy that stopped part way leaves it. AES-GCM cannot tell a damaged
       body from a wrong key (failure.ts), so it may read as either; what counts is that it
       is not merged and is reported once. */
    const damaged = good.slice(0, Math.floor(good.length / 2));
    const cases = [
      ['wrong-password', ['wrong-password'], await backupOf(a, 'another password')],
      ['damaged', ['corrupt', 'wrong-password'], damaged],
      ['newer-version', ['newer-version'], await backupOf(a, PASSWORD, { ...snapshot.journal, futureArea: [] })]
    ] as const;

    for (const [kind, outcomes, bytes] of cases) {
      const folder = memoryFolder();
      folder.put(PHONE, bytes, 6000);
      const first = await syncInto(b, folder, [], NO_POSITION);
      assert.ok((outcomes as readonly string[]).includes(first.outcome), `${kind}: ${first.outcome}`);
      assert.deepEqual(first.outcome !== 'none' && 'position' in first && first.position, { through: 6000, tried: [PHONE] });

      const position = (first as { position: SyncPosition }).position;
      assert.deepEqual(await syncInto(b, folder, [], position), { outcome: 'none' }, `${kind} is not tried twice`);

      // The phone writes the same file again, later: it is newer, so it is tried.
      folder.put(PHONE, good, 7000);
      assert.equal((await syncInto(b, folder, [], position)).outcome, 'merged', `${kind}, then a good one`);
    }
    assert.deepEqual((await entries(b.driver)).map((row) => row.uuid), before.map((row) => row.uuid));
  });

  test('a lock before Merge begins leaves the archive to be tried again', async () => {
    const { a, b } = await twoDevices();
    const folder = memoryFolder();
    folder.put(PHONE, await backupOf(a), 5000);
    const stop = new AbortController();
    stop.abort();
    const merge = vi.fn();

    await assert.rejects(
      runWebFolderSync(folder.folder, { own: [], position: NO_POSITION, password: PASSWORD, merge, signal: stop.signal }),
      { name: 'AbortError' }
    );
    assert.equal(merge.mock.calls.length, 0);
    assert.equal((await syncInto(b, folder, [], NO_POSITION)).outcome, 'merged');
  });

  test('a Merge that runs out of space is reported as such, and the position stays for the next try', async () => {
    const { a } = await twoDevices();
    const folder = memoryFolder();
    folder.put(PHONE, await backupOf(a), 5000);
    const merge = vi.fn(async () => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    const result = await runWebFolderSync(folder.folder, { own: [], position: NO_POSITION, password: PASSWORD, merge });

    assert.deepEqual(result, { outcome: 'no-space', name: PHONE, modifiedAt: 5000, position: NO_POSITION });
  });

  test('without the browser granting the folder nothing is read and nothing is asked', async () => {
    const folder = memoryFolder({ permission: 'prompt' });
    folder.put(PHONE, new Uint8Array([1, 2, 3]), 5000);
    const merge = vi.fn();

    const result = await runWebFolderSync(folder.folder, { own: [], position: NO_POSITION, password: PASSWORD, merge });

    assert.deepEqual(result, { outcome: 'lost-access' });
    assert.equal(merge.mock.calls.length, 0);
    assert.ok(!folder.asked.includes('request'));
  });

  test('two devices editing different entries apart both keep their changes after one round each way', async () => {
    const { a, b } = await twoDevices();
    const [first, second] = await entries(a.driver);
    await edit(a, first.uuid, 'edited on the laptop', Date.now() + 60_000);
    await edit(b, second.uuid, 'edited in the other browser', Date.now() + 60_000);
    const shared = memoryFolder();
    const preferences = { ...PREFERENCE_DEFAULTS, name: 'Nina' };
    const backUp = async (device: Device, written: string[], at: number) => {
      const result = await runWebFolderBackup(
        { snapshot: await device.journal.archive.snapshot(), preferences },
        { folder: shared.folder, password: PASSWORD, written, now: () => at, recordBackup: () => {} }
      );
      assert.equal(result.outcome, 'ok');
      return result.outcome === 'ok' ? result.written : [];
    };

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 4, 9));
      const aWrote = await backUp(a, [], Date.UTC(2026, 11, 4, 9));
      vi.setSystemTime(Date.UTC(2026, 11, 4, 10));
      const intoB = await syncInto(b, shared, [], NO_POSITION);
      assert.equal(intoB.outcome, 'merged');
      const bWrote = await backUp(b, [], Date.UTC(2026, 11, 4, 10));

      // A takes B's backup, never its own.
      vi.setSystemTime(Date.UTC(2026, 11, 4, 11));
      const intoA = await syncInto(a, shared, aWrote, NO_POSITION);
      assert.equal(intoA.outcome === 'merged' && intoA.name, bWrote[0]);
    } finally {
      vi.useRealTimers();
    }

    for (const device of [a, b]) {
      const notes = new Map((await entries(device.driver)).map((row) => [row.uuid, row.note]));
      assert.equal(notes.get(first.uuid), 'edited on the laptop');
      assert.equal(notes.get(second.uuid), 'edited in the other browser');
    }
  });
});
