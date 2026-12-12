/* Driver contract checks shared by Node's SQLite driver and Android's
   SQLCipher bridge (ADR-0017). Keep the suite framework-free so the
   WebView can run the same assertions. Cover platform-dependent FTS5,
   window functions, folding, change counts, rollback and preference
   storage. Pure journal rules stay in the Node suite. */

import { foldText } from '../fold.ts';
import type { SqliteDriver } from '../sqlite/driver.ts';
import { openPreferences } from '../prefs/preferences.ts';
import { LATEST_SCHEMA_VERSION } from '../sqlite/schema-version.ts';
import { thumbFileName } from '../photos/names.ts';
import type { Journal } from './journal.ts';
import { openJournal } from './journal.ts';
import { observeWrites } from '../live/writes.ts';
import type { PhotoFileStore } from '../photos/photo-file-store.ts';
import { sweepOrphanPhotos } from './photos.ts';
import { purgeExpiredTrash } from './entries.ts';
import { journalIsBusy } from '../journal-busy.ts';
import { boot } from '../sqlite/boot.ts';
import { noopFileOps } from '../sqlite/test-support/noop-file-ops.ts';
import { restoreArchive } from './restore.ts';
import { answerTotal, starredPhotosAsked } from '../searchAnswer.ts';
import type { EntrySearchFilters } from './entries.ts';

interface ContractCheck {
  name: string;
  ok: boolean;
  /** What went wrong, or what the value was when it was right. */
  detail: string;
}

const show = (value: unknown): string => JSON.stringify(value);

/** Collects checks without throwing, so one failure does not hide the rest -
    a phone run is expensive enough that it should report everything it found. */
function recorder() {
  const checks: ContractCheck[] = [];

  function check(name: string, ok: boolean, detail: string) {
    checks.push({ name, ok, detail });
  }

  return {
    checks,
    equal(name: string, actual: unknown, expected: unknown) {
      const ok = show(actual) === show(expected);
      check(name, ok, ok ? show(actual) : `expected ${show(expected)}, got ${show(actual)}`);
    },
    /** Runs `body`, recording a thrown error as a failed check rather than
        letting it end the run. */
    async section(name: string, body: () => Promise<void>) {
      try {
        await body();
      } catch (error) {
        check(name, false, String((error as Error)?.stack ?? error));
      }
    }
  };
}

/**
 * Runs the contract against an already-migrated driver.
 *
 * The caller supplies the journal's file store because the two tiers hold
 * photos differently and this suite is not about photos.
 */
export async function runJournalContract(
  driver: SqliteDriver,
  files: PhotoFileStore
): Promise<ContractCheck[]> {
  const r = recorder();
  const journal: Journal = openJournal(driver, files);
  await journal.reconcileBuiltIns();

  await r.section('migrations', async () => {
    r.equal('the database is migrated to the current schema', await driver.getUserVersion(), LATEST_SCHEMA_VERSION);
  });

  /* ADR-0002 and ADR-0017: the journal turns "changed nothing" into a throw
     on an unknown id, so a driver that reports changes loosely would make
     unknown-id writes succeed silently. */
  await r.section('run() reports changes', async () => {
    const uuid = 'contract-run-row';
    const insert = await driver.run(
      'INSERT INTO entry (uuid, epoch_day, timestamp, updated_at) VALUES (?, 1, 1000, 1000)',
      [uuid]
    );
    const [row] = await driver.query<{ id: number }>('SELECT id FROM entry WHERE uuid = ?', [uuid]);
    const update = await driver.run('UPDATE entry SET updated_at = 2000 WHERE uuid = ?', [uuid]);
    const miss = await driver.run("UPDATE entry SET updated_at = 2000 WHERE uuid = 'no-such-row'");

    r.equal('an insert reports one change', insert.changes, 1);
    r.equal('lastInsertRowid is the row just inserted', insert.lastInsertRowid, row?.id);
    r.equal('a matching update reports one change', update.changes, 1);
    r.equal('an update that matches nothing reports no changes', miss.changes, 0);

    await driver.run('DELETE FROM entry WHERE uuid = ?', [uuid]);
  });

  await r.section('transactions roll back', async () => {
    const before = await countEntries(driver);
    try {
      await driver.transaction(async (driver) => {
        await driver.run(
          "INSERT INTO entry (uuid, epoch_day, timestamp, updated_at) VALUES ('contract-rollback', 2, 1, 1)"
        );
        throw new Error('deliberate');
      });
    } catch {
      // expected; what matters is what the database kept
    }
    r.equal('a failed transaction leaves nothing behind', await countEntries(driver), before);
  });

  await r.section('transaction ownership', async () => {
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    let captured!: SqliteDriver;
    const failed = driver.transaction(async (scope) => {
      captured = scope;
      entered();
      await held;
      await scope.run("INSERT INTO pref VALUES ('contract-owned', 'rollback')");
      throw new Error('deliberate ownership rollback');
    }).then(() => '', (error) => String(error.message));
    await started;
    let saved = false;
    const outside = driver.run("INSERT INTO pref VALUES ('contract-outside', 'committed')")
      .then(() => { saved = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    r.equal('an outside write waits for transaction rollback', saved, false);
    release();
    r.equal('the transaction reports its own rollback', await failed, 'deliberate ownership rollback');
    await outside;
    r.equal('the outside write survives another transaction rollback',
      await driver.query("SELECT key FROM pref WHERE key IN ('contract-owned', 'contract-outside') ORDER BY key"),
      [{ key: 'contract-outside' }]);
    await driver.run("DELETE FROM pref WHERE key IN ('contract-owned', 'contract-outside')");
    r.equal('the transaction callback receives a scoped driver', captured !== undefined && captured !== driver, true);
    if (captured) {
      const expired = await captured.query('SELECT 1').then(() => false, (error) => error.message.includes('scope has expired'));
      r.equal('a rolled-back transaction scope cannot query later', expired, true);
    }
  });

  await r.section('a hair-removal save survives a failed Merge', async () => {
    const first = await journal.entries.upsertEntry({ epochDay: 29000, mood: 3, note: 'merge first' });
    const last = await journal.entries.upsertEntry({ epochDay: 29001, mood: 3, note: 'merge last' });
    const snapshot = await journal.archive.snapshot();
    await driver.run('DELETE FROM entry WHERE id IN (?, ?)', [first, last]);
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const held = new Promise<void>((resolve) => { release = resolve; });
    const restoring = restoreArchive({
      ...driver,
      transaction: (work) => driver.transaction(async (scope) => {
        entered();
        await held;
        await work(scope);
        throw new Error('deliberate Merge rollback');
      })
    }, files, 'merge', {
      journal: snapshot.journal, files: (async function* () {})()
    }).then(() => '', (error) => String(error.message));
    await started;
    const saving = journal.hairRemoval.upsertSession({
      epochDay: 29003, area: 'chin', method: 'laser', painRating: 2
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    r.equal('the Merge reports its own rollback', await restoring, 'deliberate Merge rollback');
    const sessionId = await saving;
    r.equal('a fulfilled hair-removal save survives the failed Merge rollback',
      await driver.query('SELECT uuid FROM hair_removal_session WHERE uuid = ?', [sessionId]), [{ uuid: sessionId }]);
    r.equal('the failed Merge leaves no imported entry rows',
      await driver.query('SELECT id FROM entry WHERE epoch_day IN (29000, 29001)'), []);
    await journal.hairRemoval.deleteSession(sessionId);
  });

  await r.section('transaction scope lifetime', async () => {
    let captured!: SqliteDriver;
    await driver.transaction(async (scope) => {
      captured = scope;
      r.equal('public nested transactions reject', await scope.transaction(() => {})
        .then(() => false, (error) => error.message.includes('nested transactions')), true);
      r.equal('transaction scopes cannot close their connection', await scope.close()
        .then(() => false, (error) => error.message.includes('cannot close')), true);
      await scope.query('SELECT 1');
    });
    r.equal('a committed transaction scope cannot write later', await captured.run("DELETE FROM pref WHERE key = 'contract-unused'")
      .then(() => false, (error) => error.message.includes('scope has expired')), true);
    let reader!: import('../sqlite/driver.ts').SqliteReader;
    await driver.readSnapshot(async (scope) => { reader = scope; });
    r.equal('a snapshot reader cannot query later', await reader.query('SELECT 1')
      .then(() => false, (error) => error.message.includes('scope has expired')), true);
  });

  await r.section('photo removal rollback', async () => {
    const entryId = await journal.entries.upsertEntry({ epochDay: 20500, mood: 3 });
    const photoId = await journal.photos.attach({ entryId }, {
      full: new Uint8Array([1, 2]), thumb: new Uint8Array([3])
    });
    const [photo] = (await journal.entries.getEntry(entryId))!.photos;
    const refusing = openJournal({
      ...driver,
      transaction: (work) => driver.transaction(async (scope) => {
        await work(scope);
        throw new Error('deliberate photo commit failure');
      })
    }, files);
    r.equal('photo removal reports a failed row commit', await refusing.photos.remove(photoId)
      .then(() => false, (error) => error.message === 'deliberate photo commit failure'), true);
    r.equal('a photo rollback keeps its row', (await journal.entries.getEntry(entryId))!.photos.map((row) => row.id), [photoId]);
    r.equal('a photo rollback keeps full bytes', [...(await files.read(photo.fileName!)) ?? []], [1, 2]);
    r.equal('a photo rollback keeps thumbnail bytes', [...(await files.read(thumbFileName(photo.fileName!))) ?? []], [3]);
    await journal.photos.remove(photoId);
    await journal.entries.deleteEntry(entryId);
  });

  for (const rollback of [false, true]) {
    await r.section(`scoped attachment cleanup after ${rollback ? 'rollback' : 'commit'}`, async () => {
      const entryId = await journal.entries.upsertEntry({
        epochDay: 20501, mood: 3,
        attachPhotos: [
          { full: new Uint8Array([4]), thumb: new Uint8Array([5]) },
          { full: new Uint8Array([6]), thumb: new Uint8Array([7]) }
        ]
      });
      const photos = (await journal.entries.getEntry(entryId))!.photos;
      const names = photos.flatMap((photo) => [photo.fileName!, thumbFileName(photo.fileName!)]);
      const writing = driver.transaction(async (scope) => {
        // Only the worker seed joins area writes into an already owned transaction.
        const joined: SqliteDriver = { ...scope, transaction: async (work) => work(joined) };
        await openJournal(joined, files).entries.upsertEntry({ id: entryId, removePhotoIds: [photos[0].id] });
        await openJournal(scope, files).photos.remove(photos[1].id);
        r.equal('scoped attachment cleanup keeps bytes before outer commit',
          await Promise.all(names.map(async (name) => await files.read(name) !== null)), [true, true, true, true]);
        if (rollback) throw new Error('deliberate outer rollback');
      }).then(() => false, (error) => {
        if (error.message !== 'deliberate outer rollback') throw error;
        return true;
      });
      r.equal('the outer attachment transaction reports its outcome', await writing, rollback);
      r.equal('outer rollback preserves attachment rows; commit deletes them',
        (await journal.entries.getEntry(entryId))!.photos.map((photo) => photo.id), rollback ? photos.map((photo) => photo.id) : []);
      r.equal('outer rollback preserves attachment bytes; commit deletes them',
        await Promise.all(names.map(async (name) => await files.read(name) !== null)), [rollback, rollback, rollback, rollback]);
      if (rollback) for (const photo of photos) await journal.photos.remove(photo.id);
      await journal.entries.deleteEntry(entryId);
    });
  }

  /* The reason the fold exists (ADR-0005): ł has no Unicode decomposition,
     so neither NFD folding nor FTS5's remove_diacritics reaches it, and the
     app has to fold on both sides of the index. A native build that tokenized
     differently would show up here and nowhere else. */
  await r.section('folded search', async () => {
    const notes = [
      'spałem w łóżko',
      'zażółć gęślą jaźń',
      'ćwiczenia rano',
      'Müller kupił bilet',
      'naïve idea'
    ];
    const ids: number[] = [];
    for (const [i, note] of notes.entries()) {
      ids.push(await journal.entries.upsertEntry({ epochDay: 500 + i, mood: 3, note }));
    }
    const found = async (query: string) =>
      (await journal.entries.searchEntries(query, [])).map((e) => e.note);

    r.equal("'lozko' finds 'spałem w łóżko'", await found('lozko'), ['spałem w łóżko']);
    r.equal("'zazolc' finds 'zażółć gęślą jaźń'", await found('zazolc'), ['zażółć gęślą jaźń']);
    r.equal("'cwiczenia' finds 'ćwiczenia rano'", await found('cwiczenia'), ['ćwiczenia rano']);
    r.equal("the accented form finds it too ('ŁÓŻKO')", await found('ŁÓŻKO'), ['spałem w łóżko']);
    r.equal("'gęślą' finds its own note", await found('gęślą'), ['zażółć gęślą jaźń']);
    r.equal('a prefix finds the word it starts', await found('cwicz'), ['ćwiczenia rano']);

    /* The half of ADR-0005 the fold does not do. ü and ï are outside
       foldText, so they reach the index intact and unicode61 folds them
       there - and the query has to arrive as one token for the same thing to
       happen on its side. Both directions are asked, because a build whose
       tokenizer folded differently would answer one and not the other, and
       that asymmetry is exactly what a new SQLite build can change. */
    r.equal("'muller' finds 'Müller kupił bilet'", await found('muller'), ['Müller kupił bilet']);
    r.equal('the accented spelling finds it too', await found('Müller'), ['Müller kupił bilet']);
    r.equal("'naive' finds 'naïve idea'", await found('naive'), ['naïve idea']);
    r.equal("'naïve' as typed finds it too", await found('naïve'), ['naïve idea']);
    r.equal("'kupil' finds it by the app's fold, in the same note", await found('kupil'), [
      'Müller kupił bilet'
    ]);

    // Edits and deletes have to leave the index, which is migration v3's
    // contentless_delete - a build without it fails here.
    await journal.entries.upsertEntry({ id: ids[0], note: 'ćwiczenia rano' });
    r.equal('an edited note stops being findable by its old text', await found('lozko'), []);
    await journal.entries.deleteEntry(ids[1]);
    r.equal('a deleted entry stops being findable', await found('zazolc'), []);

    /* Against the entries that actually have note text rather than against a
       number written here: a literal would be asserting that the database was
       empty when the suite started, which is a precondition nothing gives it
       and which would fail as a search bug the first time it was not true.
       Trashed rows are excluded from `noted`: deleteEntry
       leaves the row and its note in place but drops it from the index the
       same way it drops it from every other read, so ids[1] above widens
       the two counts apart unless trash is left out of both sides. */
    const [indexed] = await driver.query<{ n: number }>('SELECT COUNT(*) AS n FROM entry_fts');
    const [noted] = await driver.query<{ n: number }>(
      "SELECT COUNT(*) AS n FROM entry WHERE note IS NOT NULL AND note != '' AND trashed_at IS NULL"
    );
    r.equal('the index holds one row per entry that has note text', indexed.n, noted.n);

    for (const id of ids) await journal.entries.deleteEntry(id).catch(() => {});
  });

  /* The filters /search builds narrow the FTS read on the driver itself:
     the tag and mood lists bind as IN (...) parameters, which a native
     driver could bind differently than node:sqlite. */
  await r.section('the search filters narrow to the one entry inside all of them', async () => {
    const group = await journal.tags.addGroup('search-filter-contract-test');
    const tag = await journal.tags.addTag(group.key, 'therapy');
    const day = 20100;
    const matchId = await journal.entries.upsertEntry({
      epochDay: day,
      mood: 4,
      note: 'a good therapy session',
      tags: [tag.id]
    });
    const wrongMoodId = await journal.entries.upsertEntry({
      epochDay: day,
      mood: 2,
      note: 'a good therapy session',
      tags: [tag.id]
    });
    const outsideRangeId = await journal.entries.upsertEntry({
      epochDay: day - 100,
      mood: 4,
      note: 'a good therapy session',
      tags: [tag.id]
    });

    const queryText = 'session';
    const filters = {
      tagIds: [tag.id],
      moods: [4],
      startEpochDay: day - 1,
      endEpochDay: day + 1,
      hasNote: true,
      hasPhoto: false
    };

    const adHocHits = (await journal.entries.searchEntries(queryText, [], filters)).map((e) => e.id);
    const adHocTotal = await journal.entries.countSearchMatches(queryText, [], filters);
    r.equal('the ad hoc filters narrow to the one entry inside all of them', adHocHits, [matchId]);
    r.equal('and the total counts the same one', adHocTotal, 1);

    for (const id of [matchId, wrongMoodId, outsideRangeId]) await journal.entries.deleteEntry(id).catch(() => {});
  });

  /* Mode, body region and one scale's range, each alone and each with text, through the
     same two reads /search makes. The region and scale halves are EXISTS subqueries over
     their own tables, and the scale's range binds two numbers, so they belong on every
     driver rather than in a Node-only test. */
  await r.section('mode, body region and a scale range narrow the search, alone and with text', async () => {
    const femme = await journal.presentations.addPresentation('filterprobe femme', 0);
    const work = await journal.presentations.addPresentation('filterprobe work', 1);
    const day = 20400;
    const a = await journal.entries.upsertEntry({
      epochDay: day, mood: 4, note: 'filterprobe walk', presentationId: femme.id,
      bodyRegions: { chest: 70 }, dims: { femininity: 80 }
    });
    const b = await journal.entries.upsertEntry({
      epochDay: day, mood: 3, note: 'filterprobe walk', presentationId: work.id,
      bodyRegions: { hips_waist: 20 }, dims: { femininity: 30 }
    });
    const c = await journal.entries.upsertEntry({
      epochDay: day, mood: 3, note: 'filterprobe other', presentationId: femme.id,
      bodyRegions: { chest: 30, hips_waist: 60 }, dims: { femininity: 75 }
    });
    const d = await journal.entries.upsertEntry({ epochDay: day, mood: 3, note: 'filterprobe bare' });

    const ask = async (query: string, filters: EntrySearchFilters) => {
      const hits = (await journal.entries.searchEntries(query, [], filters)).map((e) => e.id).sort((x, y) => x - y);
      const total = await journal.entries.countSearchMatches(query, [], filters);
      return { hits, total };
    };
    const ids = (...list: number[]) => ({ hits: [...list].sort((x, y) => x - y), total: list.length });
    const inDay = { startEpochDay: day, endEpochDay: day };

    r.equal('a mode alone finds its entries', await ask('', { ...inDay, presentationIds: [femme.id] }), ids(a, c));
    r.equal('two modes find either', await ask('', { ...inDay, presentationIds: [femme.id, work.id] }), ids(a, b, c));
    r.equal('a mode with text', await ask('walk', { presentationIds: [femme.id] }), ids(a));
    r.equal('a body region alone finds every entry with a reading there', await ask('', { ...inDay, bodyRegions: ['chest'] }), ids(a, c));
    r.equal('a body region with text', await ask('walk', { bodyRegions: ['hips_waist'] }), ids(b));
    r.equal('a scale range alone, ends included', await ask('', { ...inDay, scale: { key: 'femininity', min: 75, max: 80 } }), ids(a, c));
    r.equal('a scale range with text', await ask('walk', { scale: { key: 'femininity', min: 0, max: 50 } }), ids(b));
    r.equal('an entry without that scale is outside every range', await ask('filterprobe', { scale: { key: 'femininity', min: 0, max: 100 } }), ids(a, b, c));
    r.equal('all three with text narrow to one', await ask('filterprobe', {
      presentationIds: [femme.id], bodyRegions: ['hips_waist'], scale: { key: 'femininity', min: 70, max: 100 }
    }), ids(c));
    r.equal('and nothing when they disagree', await ask('filterprobe', { presentationIds: [work.id], bodyRegions: ['chest'] }), ids());

    for (const id of [a, b, c, d]) await journal.entries.deleteEntry(id).catch(() => {});
    await journal.presentations.setPresentationHidden(femme.id, true).catch(() => {});
    await journal.presentations.setPresentationHidden(work.id, true).catch(() => {});
  });

  /* Has recording and has video sit beside has note and has photo, and the sort flips the
     order of the one list. Each is a clause or an ORDER BY of the same statement the screen
     reads, so it belongs on every driver. */
  await r.section('recording and video filters and the oldest-first sort change the search as named', async () => {
    const day = 20500;
    const withRecording = await journal.entries.upsertEntry({
      epochDay: day, mood: 3, note: 'sortprobe walk', attachRecordings: [new Uint8Array([1, 2, 3])]
    });
    const withVideo = await journal.entries.upsertEntry({
      epochDay: day + 1, mood: 3, note: 'sortprobe walk', attachVideos: [new Uint8Array([4, 5, 6])]
    });
    const plain = await journal.entries.upsertEntry({ epochDay: day + 2, mood: 3, note: 'sortprobe walk' });

    const ask = async (filters: EntrySearchFilters) => ({
      ids: (await journal.entries.searchEntries('sortprobe', [], filters)).map((e) => e.id),
      total: await journal.entries.countSearchMatches('sortprobe', [], filters)
    });
    r.equal('has recording finds only the entry with one', await ask({ hasRecording: true }), { ids: [withRecording], total: 1 });
    r.equal('has video finds only the entry with one', await ask({ hasVideo: true }), { ids: [withVideo], total: 1 });
    r.equal('both together find nothing here', await ask({ hasRecording: true, hasVideo: true }), { ids: [], total: 0 });
    r.equal('newest first is the default', (await ask({})).ids, [plain, withVideo, withRecording]);
    r.equal('oldest first reverses the same entries', await ask({ oldestFirst: true }), {
      ids: [withRecording, withVideo, plain], total: 3
    });
    r.equal('oldest first keeps a filter', (await ask({ oldestFirst: true, hasVideo: true })).ids, [withVideo]);
    r.equal(
      'a limit under oldest first cuts from the oldest end',
      (await journal.entries.searchEntries('sortprobe', [], { oldestFirst: true }, 2)).map((e) => e.id),
      [withRecording, withVideo]
    );

    for (const id of [withRecording, withVideo, plain]) await journal.entries.deleteEntry(id).catch(() => {});
  });

  /* Starred on /search brings every starred photo beside the starred
     entries and counts it in the total, through the same helpers the
     screen calls. */
  await r.section('Starred answers with starred entries, every starred photo and one total', async () => {
    const group = await journal.tags.addGroup('search-starred-photo-test');
    const tag = await journal.tags.addTag(group.key, 'voice');
    const plainId = await journal.entries.upsertEntry({ epochDay: 20300, mood: 4, tags: [tag.id] });
    const starredId = await journal.entries.upsertEntry({ epochDay: 20300, mood: 4, tags: [tag.id], starred: true });
    const ownerId = await journal.entries.upsertEntry({ epochDay: 20301, mood: 3, note: 'photo owner' });
    const photoId = await journal.photos.attach({ entryId: ownerId }, {
      full: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]),
      thumb: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 6, 5, 4])
    });
    await journal.photos.setStarred(photoId, true);

    async function answer(queryText: string, filters: EntrySearchFilters) {
      const hits = (await journal.entries.searchEntries(queryText, [], filters)).map((e) => e.id);
      const total = await journal.entries.countSearchMatches(queryText, [], filters);
      const photos = (await starredPhotosAsked(journal.photoLibrary, filters)).map((p) => p.id);
      return { hits, photos, total: answerTotal(total, 0, photos.length) };
    }

    const filters: EntrySearchFilters = { tagIds: [tag.id], starred: true };
    const adHoc = await answer('', filters);
    r.equal('the ad hoc search finds the starred entry', adHoc.hits, [starredId]);
    r.equal('and the starred photo, counted in its total', [adHoc.photos.includes(photoId), adHoc.total], [true, 1 + adHoc.photos.length]);
    r.equal('and no photos when Starred is off', (await starredPhotosAsked(journal.photoLibrary, { tagIds: [tag.id] })).length, 0);

    await journal.photos.remove(photoId).catch(() => {});
    for (const id of [starredId, ownerId, plainId]) await journal.entries.deleteEntry(id).catch(() => {});
  });

  /* A margin note's independence from its entry: adding, editing and deleting one leaves the entry's own note
     untouched, on the driver rather than assumed from the two tables being
     separate in the schema - a trigger, a cascade or a shared-connection
     quirk on either tier could still smuggle a write across. */
  await r.section("a margin note never touches the entry's own note", async () => {
    const entryId = await journal.entries.upsertEntry({
      epochDay: 20200,
      mood: 3,
      note: 'written on the day, byte for byte'
    });
    const originalNote = (await journal.entries.getEntry(entryId))?.note;

    const noteId = await journal.marginNotes.add({ entryId, epochDay: 20201, text: 'a first thought' });
    r.equal('adding a margin note leaves the entry note unchanged', (await journal.entries.getEntry(entryId))?.note, originalNote);

    await journal.marginNotes.edit(noteId, 'a corrected thought');
    r.equal('editing a margin note leaves the entry note unchanged', (await journal.entries.getEntry(entryId))?.note, originalNote);

    await journal.marginNotes.remove(noteId);
    r.equal('deleting a margin note leaves the entry note unchanged', (await journal.entries.getEntry(entryId))?.note, originalNote);

    await journal.entries.deleteEntry(entryId).catch(() => {});
  });

  /* The fold is shared code, so this cannot differ between tiers - but a
     platform that mangled the source encoding would show up here rather than
     as a confusing search miss above. */
  await r.section('the fold itself', async () => {
    r.equal('foldText strips Polish letterforms', foldText('Zażółć Gęślą Jaźń ŁÓŻKO'), 'zazolc gesla jazn lozko');
  });

  /* Window functions, which ADR-0012's aggregates lean on in three places: `daySpread`'s
     FIRST_VALUE/LAST_VALUE over a named WINDOW clause below, and `recap`'s ROW_NUMBER and
     NTILE. A build compiled with SQLITE_OMIT_WINDOWFUNC fails here and nowhere else.

     It used to be the streak's gaps-and-islands query, which deleted; the day spread was
     picked to replace it because the WINDOW clause is the syntax an omitted-window-function
     build refuses earliest. */
  await r.section('window functions', async () => {
    const spreadDay = 1000;
    for (const mood of [2, 5, 3]) {
      await journal.entries.upsertEntry({ epochDay: spreadDay, mood, note: `mood ${mood}` });
    }
    const [spread] = await journal.stats.daySpread('mood', spreadDay, spreadDay);
    r.equal('a day spread reports its ends through a WINDOW clause', [spread?.low, spread?.high], [2, 5]);
    r.equal('and the first and last value logged on the day', [spread?.first, spread?.last], [2, 3]);
  });

  await r.section('entries round-trip', async () => {
    const id = await journal.entries.upsertEntry({ epochDay: 2000, mood: 4, note: 'a note' });
    const entry = await journal.entries.getEntry(id);
    r.equal('an entry reads back as it was written', [entry?.mood, entry?.note], [4, 'a note']);
  });

  await r.section('photo store and orphan sweep', async () => {
    const full = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const thumb = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7]);

    const entryId = await journal.entries.upsertEntry({ epochDay: 2111, mood: 3, note: 'photo owner' });
    const photoId = await journal.photos.attach({ entryId }, { full, thumb });
    const entry = await journal.entries.getEntry(entryId);
    const fileName = entry?.photos[0]?.fileName ?? null;

    r.equal('the attached photo is listed on its owner', entry?.photos.map((p) => p.id), [photoId]);
    r.equal('an attached photo has a stored file name', fileName == null, false);
    if (fileName == null) return;

    r.equal('the full photo has a size for archive packing', await files.size(fileName), full.length);
    r.equal(
      'the thumbnail has a size for archive packing',
      await files.size(thumbFileName(fileName)),
      thumb.length
    );

    await files.write('orphan-photo.jpg', new Uint8Array([1, 2, 3]));
    await files.write('orphan-photo-thumb.jpg', new Uint8Array([4, 5, 6]));
    await sweepOrphanPhotos(driver, files);

    r.equal('the sweep keeps referenced photo files', await files.read(fileName).then((v) => v != null), true);
    r.equal('the sweep removes orphan files', await files.read('orphan-photo.jpg').then((v) => v == null), true);
    r.equal('the sweep removes orphan thumbnails', await files.read('orphan-photo-thumb.jpg').then((v) => v == null), true);
  });

  /* Preferences live in SQLite and the boot cache mirrors them. Asked here because the pref
     table is the first thing the app reads on a phone, and a driver that mangled the round
     trip would surface as a device that quietly forgot its theme. */
  await r.section('preferences', async () => {
    const preferences = await openPreferences(driver);
    await preferences.set('theme', 'dark');
    const reopened = await openPreferences(driver);
    r.equal('a preference survives a reopen', reopened.get('theme'), 'dark');
    r.equal('a table with rows in it is not an empty first run', reopened.openedEmpty(), false);
  });

  await r.section('automatic dose logging', async () => {
    const { startOfDayTimestamp } = await import('../epochDay.ts');
    const firstDay = 19000;
    const episodeId = await journal.regimen.upsertEpisode({
      drug: 'contract auto-log drug', ester: null, dose: 2, doseUnit: 'mg',
      route: 'oral', interval: 'daily', startEpochDay: firstDay,
      endEpochDay: null, endReason: null
    });
    await journal.doses.upsertSchedule({
      episodeId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 2,
      doseAmounts: [{ dose: 2, doseUnit: 'mg' }, { dose: 3, doseUnit: 'mg' }],
      autoLogFromEpochDay: firstDay
    });
    await journal.doses.upsertDose({
      timestamp: startOfDayTimestamp(firstDay) + 8 * 3600000,
      route: 'oral', dose: 2, doseUnit: 'mg', status: 'taken',
      drug: 'contract auto-log drug'
    });
    r.equal('automatic logging fills empty and partially filled days',
      await journal.doses.autoLogDueDoses(firstDay + 3, []), 5);
    r.equal('an unchanged automatic logging pass writes nothing',
      await journal.doses.autoLogDueDoses(firstDay + 3, []), 0);
    const doses = await journal.doses.getDoses(firstDay, firstDay + 2);
    r.equal('automatic logging leaves two doses on each expected day', doses.length, 6);
    const old = doses.find((dose) => dose.source === 'schedule');
    if (!old) throw new Error('No automatic dose was written');
    await journal.doses.deleteDose(old.id);
    r.equal('automatic logging recreates a deleted historical dose',
      await journal.doses.autoLogDueDoses(firstDay + 3, []), 1);
    r.equal('historical replay is idempotent',
      await journal.doses.autoLogDueDoses(firstDay + 3, []), 0);
  });

  await r.section('dose backfill ownership', async () => {
    const baseline = await journal.archive.snapshot();
    const baselineFiles = await Promise.all(baseline.files.map(async (file) => ({
      name: file.name, bytes: await baseline.readFile(file.name)
    })));
    const { startOfDayTimestamp } = await import('../epochDay.ts');
    for (const winner of ['manual', 'replace', 'backfill'] as const) {
      await journal.discardEverything();
      const empty = await journal.archive.snapshot();
      let read!: () => void;
      let resume!: () => void;
      const started = new Promise<void>((resolve) => { read = resolve; });
      const held = new Promise<void>((resolve) => { resume = resolve; });
      const paused: SqliteDriver = {
        ...driver,
        async query<Row extends Record<string, unknown>>(sql: string, params?: unknown[]) {
          const rows = await driver.query<Row>(sql, params);
          if (sql.includes('windows.day AS slot_day')) { read(); await held; }
          return rows;
        }
      };
      const publicJournal = observeWrites(openJournal(paused, files), () => {});
      const episodeId = await publicJournal.regimen.upsertEpisode({
        drug: 'backfill contract drug', ester: null, dose: 2, doseUnit: 'mg',
        route: 'oral', interval: 'daily', startEpochDay: 20000,
        endEpochDay: null, endReason: null
      });
      await publicJournal.doses.upsertSchedule({
        episodeId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 1,
        doseAmounts: [{ dose: 2, doseUnit: 'mg' }], autoLogFromEpochDay: 20000
      });
      await publicJournal.stock.upsertEntry({ drug: 'backfill contract drug', quantity: 10,
        unit: 'tablets', recordedEpochDay: 20000 });
      const first = publicJournal.doses.autoLogDueDoses(20001, []);
      await started;
      let second: Promise<number> | undefined;
      if (winner === 'manual') await publicJournal.doses.upsertDose({
        timestamp: startOfDayTimestamp(20000) + 12 * 3600000,
        route: 'oral', dose: 2, doseUnit: 'mg', drug: 'backfill contract drug'
      });
      else if (winner === 'replace') await publicJournal.archive.replace({
        journal: empty.journal, files: (async function* () {})()
      });
      else second = publicJournal.doses.autoLogDueDoses(20001, []);
      resume();
      const counts = await Promise.all(second ? [first, second] : [first]);
      r.equal(`${winner} winner controls backfill count`, counts.reduce((a, b) => a + b, 0),
        winner === 'backfill' ? 1 : 0);
      const doses = await publicJournal.doses.getDoses(20000, 20001);
      r.equal(`${winner} winner leaves expected dose history`, doses.map((dose) => dose.source),
        winner === 'replace' ? [] : [winner === 'manual' ? 'person' : 'schedule']);
      r.equal(`${winner} retry writes nothing`, await publicJournal.doses.autoLogDueDoses(20001, []), 0);
      if (winner !== 'replace') r.equal(`${winner} stock is consumed once`,
        (await publicJournal.stock.getProjections(20001))[0].projection.remaining, 9);
    }
    await journal.archive.replace({
      journal: baseline.journal, files: (async function* () {
        for (const file of baselineFiles) yield file;
      })()
    });
  });

  r.checks.push(...await runBootHousekeepingContract(driver, files));
  return r.checks;
}

/** The same Replace/boot contention fixture runs over Node, native files
    and OPFS. Restore the caller's rows afterwards so contract markers stay. */
export async function runBootHousekeepingContract(driver: SqliteDriver, files: PhotoFileStore): Promise<ContractCheck[]> {
  const r = recorder();
  const baseJournal = openJournal(driver, files);
  await baseJournal.reconcileBuiltIns();
  const baseline = await baseJournal.archive.snapshot();
  const baselineFiles = await Promise.all(baseline.files.map(async (file) => ({
    name: file.name, bytes: await baseline.readFile(file.name)
  })));
  let resume = () => {};
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  let hold = false;
  const contended: SqliteDriver = {
    ...driver,
    async transaction(work) {
      if (hold) await gate;
      return driver.transaction(work);
    }
  };
  const journal = observeWrites(openJournal(contended, files), () => {});
  let reconciliation: Promise<unknown> | undefined;
  try {
    const kept = await journal.entries.upsertEntry({ epochDay: 31000, mood: 4 });
    const expired = await journal.entries.upsertEntry({ epochDay: 31001, mood: 4 });
    const photo = { full: new Uint8Array([1, 3, 5]), thumb: new Uint8Array([2, 4]) };
    await journal.photos.attach({ entryId: kept }, photo);
    await journal.photos.attach({ entryId: expired }, photo);
    const [keptRow] = await driver.query<{ uuid: string }>('SELECT uuid FROM entry WHERE id = ?', [kept]);
    const [expiredRow] = await driver.query<{ uuid: string }>('SELECT uuid FROM entry WHERE id = ?', [expired]);
    const incoming = await journal.archive.snapshot();
    const incomingFiles = await Promise.all(incoming.files.map(async (file) => ({
      name: file.name, bytes: await incoming.readFile(file.name)
    })));
    const oldOnly = await journal.entries.upsertEntry({ epochDay: 31002, mood: 4 });
    await journal.photos.attach({ entryId: oldOnly }, photo);
    await journal.archive.replace({ journal: incoming.journal, files: (async function* () {
      for (const file of incomingFiles) yield file;
    })() });
    await driver.run('UPDATE entry SET trashed_at = ? WHERE uuid = ?', [Date.now() - 31 * 86400000, expiredRow.uuid]);
    /* Trash travels with its files: the expired entry's row still owns them, so the archive
       carries them and only the purge below removes them. They are the old media boot
       housekeeping must clear. */
    const [expiredPhoto] = await driver.query<{ file_path: string }>(
      'SELECT p.file_path FROM photo p JOIN entry e ON e.id = p.entry_id WHERE e.uuid = ?', [expiredRow.uuid]
    );
    const orphans = [expiredPhoto.file_path, thumbFileName(expiredPhoto.file_path)];
    const restored = await journal.archive.snapshot();
    const carried = new Set(restored.files.map((file) => file.name));
    r.equal('Replace leaves proven old media for boot housekeeping',
      (await files.list()).filter((name) => orphans.includes(name)).length === 2 && orphans.every((name) => carried.has(name)), true);

    hold = true;
    reconciliation = journal.stock.reconcileRunOutReminders(31003);
    r.equal('the stock reconciliation admits the contending write', journalIsBusy(), true);
    let start = () => {};
    let purged = 0;
    const result = await boot({
      createDriver: () => contended,
      fileOps: noopFileOps(),
      purgeExpiredTrash: async (opened) => { purged = await purgeExpiredTrash(opened, files); },
      sweepOrphanPhotos: (opened) => sweepOrphanPhotos(opened, files),
      scheduleHousekeeping: (run) => { start = run; }
    });
    if (result.phase !== 'ready') throw result.error;
    start();
    hold = false;
    resume();
    await reconciliation;
    await result.housekeeping;
    r.equal('first eligible boot purges the expired Replace entry', purged >= 1, true);
    r.equal('expired Replace row is removed from SQLite',
      await driver.query('SELECT uuid FROM entry WHERE uuid = ?', [expiredRow.uuid]), []);
    r.equal('first eligible boot removes every proven Replace orphan',
      await Promise.all(orphans.map((name) => files.read(name).then((bytes) => bytes === null))),
      orphans.map(() => true));
    const [keptFile] = await driver.query<{ file_path: string }>(
      'SELECT p.file_path FROM photo p JOIN entry e ON e.id = p.entry_id WHERE e.uuid = ?', [keptRow.uuid]
    );
    r.equal('boot preserves committed full photo bytes', [...(await files.read(keptFile.file_path))!], [...photo.full]);
    r.equal('boot preserves committed thumbnail bytes', [...(await files.read(thumbFileName(keptFile.file_path)))!], [...photo.thumb]);
  } catch (error) {
    r.equal('Replace boot housekeeping contract completes', String(error), 'no failure');
  } finally {
    hold = false;
    resume();
    await reconciliation;
    await baseJournal.archive.replace({ journal: baseline.journal, files: (async function* () {
      for (const file of baselineFiles) yield file;
    })() });
  }
  return r.checks;
}

async function countEntries(driver: SqliteDriver): Promise<number> {
  const [row] = await driver.query<{ n: number }>('SELECT COUNT(*) AS n FROM entry');
  return row.n;
}
