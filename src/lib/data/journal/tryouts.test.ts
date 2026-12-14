/* Tryouts. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { thumbFileName } from '../photos/names.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { openJournal } from './journal.ts';
import { sweepOrphanPhotos } from './photos.ts';
import { journalWithBuiltIns, UUID_PATTERN } from './test-support.ts';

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

test('a tryout round-trips its fields, and reads back most recently started first', async () => {
  const { journal } = await journalWithBuiltIns();
  const earlier = await journal.tryouts.upsertTryout({
    kind: 'pronouns',
    label: 'she/her',
    startEpochDay: 100,
    endEpochDay: null
  });
  const later = await journal.tryouts.upsertTryout({
    kind: 'name',
    label: 'Alex',
    startEpochDay: 102,
    endEpochDay: null
  });

  assert.match(later, UUID_PATTERN);
  const tryouts = await journal.tryouts.getTryouts();
  assert.equal(tryouts.length, 2);
  assert.deepEqual(tryouts[0], {
    id: later,
    kind: 'name',
    label: 'Alex',
    description: null,
    startEpochDay: 102,
    endEpochDay: null
  });
  assert.deepEqual(tryouts[1], {
    id: earlier,
    kind: 'pronouns',
    label: 'she/her',
    description: null,
    startEpochDay: 100,
    endEpochDay: null
  });
});

test('several tryouts can overlap, and none of them is assumed current', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.tryouts.upsertTryout({ kind: 'name', label: 'Alex', startEpochDay: 100, endEpochDay: null });
  await journal.tryouts.upsertTryout({ kind: 'pronouns', label: 'she/her', startEpochDay: 100, endEpochDay: null });

  const tryouts = await journal.tryouts.getTryouts();
  assert.equal(tryouts.length, 2);
  for (const field of ['current', 'isCurrent', 'active']) {
    assert.ok(!(field in tryouts[0]), `a tryout must not carry ${field}`);
  }
});

test('blank text is refused before it ever reaches a screen', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(
    journal.tryouts.upsertTryout({ kind: 'name', label: '   ', startEpochDay: 100, endEpochDay: null })
  );
});

test('a tryout updates by id, and closing it out sets an end day', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.tryouts.upsertTryout({ kind: 'name', label: 'Alex', startEpochDay: 100, endEpochDay: null });

  await journal.tryouts.upsertTryout({ id, kind: 'name', label: 'Alexis', startEpochDay: 100, endEpochDay: 150 });

  assert.deepEqual(await journal.tryouts.getTryouts(), [
    { id, kind: 'name', label: 'Alexis', description: null, startEpochDay: 100, endEpochDay: 150 }
  ]);

  await assert.rejects(
    journal.tryouts.upsertTryout({ id: 'nope', kind: 'name', label: 'x', startEpochDay: 1, endEpochDay: null }),
    /unknown tryout/
  );
});

test('deleting a tryout is idempotent and takes its felt-sense history with it', async () => {
  const { journal, db } = await journalWithBuiltIns();
  const id = await journal.tryouts.upsertTryout({ kind: 'name', label: 'Alex', startEpochDay: 100, endEpochDay: null });
  await journal.feltSense.add({ tryoutId: id }, { epochDay: 100, mood: 4 });

  await journal.tryouts.deleteTryout(id);
  await journal.tryouts.deleteTryout(id); // idempotent

  assert.deepEqual(await journal.tryouts.getTryouts(), []);
  const rows = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM felt_sense');
  assert.equal(rows[0].n, 0);
});

test('entries in a tryout\'s date range are read by date overlap, not a stored link', async () => {
  const { journal, db } = await journalWithBuiltIns();
  const id = await journal.tryouts.upsertTryout({ kind: 'name', label: 'Alex', startEpochDay: 100, endEpochDay: 110 });
  await journal.entries.upsertEntry({ epochDay: 90, mood: 3 }); // before
  await journal.entries.upsertEntry({ epochDay: 105, mood: 4 }); // inside
  await journal.entries.upsertEntry({ epochDay: 120, mood: 2 }); // after

  const tryout = (await journal.tryouts.getTryouts()).find((t) => t.id === id)!;
  const inRange = await journal.entries.searchEntries('', [], {
    startEpochDay: tryout.startEpochDay,
    endEpochDay: tryout.endEpochDay
  });

  assert.deepEqual(inRange.map((e) => e.epochDay), [105]);

  const linkColumns = await db.query<{ name: string }>("PRAGMA table_info('entry')");
  assert.ok(
    !linkColumns.some((c) => c.name.includes('tryout')),
    'an entry carries no tryout reference of its own'
  );
});

/* `kind` widens past name/pronoun, and a non-name/pronoun tryout carries a free-text
   description alongside its label. */

test('a tryout can be any of the widened kinds, each with its own free-text description', async () => {
  const { journal } = await journalWithBuiltIns();

  for (const kind of ['name', 'pronouns', 'style', 'makeup'] as const) {
    const id = await journal.tryouts.upsertTryout({
      kind,
      label: `trying ${kind}`,
      description: kind === 'name' ? null : `notes about the ${kind}`,
      startEpochDay: 100,
      endEpochDay: null
    });
    const [tryout] = (await journal.tryouts.getTryouts()).filter((t) => t.id === id);
    assert.equal(tryout.kind, kind);
    assert.equal(tryout.description, kind === 'name' ? null : `notes about the ${kind}`);
  }
});

test('cut tryout kinds are refused by the write path', async () => {
  const { journal } = await journalWithBuiltIns();
  for (const kind of ['garment', 'presentation_step']) {
    await assert.rejects(
      journal.tryouts.upsertTryout({ kind: kind as 'name', label: kind, startEpochDay: 100, endEpochDay: null }),
      /invalid tryout kind/
    );
  }
  assert.deepEqual(await journal.tryouts.getTryouts(), []);
});

/* The person's own types, beside the four built-in kinds. */

test('an own type is added, renamed and hidden, and a tryout can be filed under it', async () => {
  const { journal } = await journalWithBuiltIns();
  const voice = await journal.tryouts.addType('  Voice ');
  assert.match(voice.id, UUID_PATTERN);
  assert.deepEqual(voice, { id: voice.id, name: 'Voice', hidden: false, tryoutCount: 0 });

  const id = await journal.tryouts.upsertTryout({ kind: voice.id, label: 'lower pitch', startEpochDay: 100, endEpochDay: null });
  assert.equal((await journal.tryouts.getTryouts())[0].kind, voice.id);

  await journal.tryouts.renameType(voice.id, 'Speaking voice');
  await journal.tryouts.setTypeHidden(voice.id, true);
  assert.deepEqual(await journal.tryouts.getTypes(), [{ id: voice.id, name: 'Speaking voice', hidden: true, tryoutCount: 1 }]);

  // Hidden takes a type out of the picker, not off the tryouts already under it.
  await journal.tryouts.upsertTryout({ id, kind: voice.id, label: 'lower pitch', startEpochDay: 100, endEpochDay: 120 });
  assert.equal((await journal.tryouts.getTryouts())[0].endEpochDay, 120);
});

test('adding a type with a name already on the list gives back that type, shown again', async () => {
  const { journal } = await journalWithBuiltIns();
  const voice = await journal.tryouts.addType('Voice');
  await journal.tryouts.setTypeHidden(voice.id, true);

  const again = await journal.tryouts.addType('voice');
  assert.equal(again.id, voice.id);
  assert.deepEqual(await journal.tryouts.getTypes(), [{ id: voice.id, name: 'Voice', hidden: false, tryoutCount: 0 }]);
});

test('a blank type name is refused, on add and on rename', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(journal.tryouts.addType('   '), /a tryout type needs a name/);
  const voice = await journal.tryouts.addType('Voice');
  await assert.rejects(journal.tryouts.renameType(voice.id, ' '), /a tryout type needs a name/);
  await assert.rejects(journal.tryouts.renameType('nope', 'Hair'), /tryout type: nope/);
});

test('a type is deleted only while no tryout is filed under it', async () => {
  const { journal } = await journalWithBuiltIns();
  const voice = await journal.tryouts.addType('Voice');
  const id = await journal.tryouts.upsertTryout({ kind: voice.id, label: 'lower pitch', startEpochDay: 100, endEpochDay: null });

  await assert.rejects(journal.tryouts.deleteType(voice.id), /tryout type in use/);
  assert.equal((await journal.tryouts.getTypes()).length, 1);

  await journal.tryouts.deleteTryout(id);
  await journal.tryouts.deleteType(voice.id);
  assert.deepEqual(await journal.tryouts.getTypes(), []);
});

test('a kind that is neither a built-in word nor an own type is refused', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(
    journal.tryouts.upsertTryout({ kind: '00000000-0000-4000-8000-000000000000', label: 'x', startEpochDay: 100, endEpochDay: null }),
    /invalid tryout kind/
  );
});

test('a blank description is stored as null, the same as an absent one', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.tryouts.upsertTryout({
    kind: 'style',
    label: 'layered look',
    description: '   ',
    startEpochDay: 100,
    endEpochDay: null
  });

  const [tryout] = await journal.tryouts.getTryouts();
  assert.equal(tryout.id, id);
  assert.equal(tryout.description, null);
});

/* Photos, through the same pipeline procedures.ts's recovery photos use. */

test('a tryout photo round-trips through the same pipeline procedures use, oldest first', async () => {
  const { files, journal } = await journalWithFiles();
  const id = await journal.tryouts.upsertTryout({ kind: 'style', label: 'layered look', startEpochDay: 100, endEpochDay: null });

  const first = await journal.tryouts.addPhoto(id, 100, shot('a', 'A'));
  const second = await journal.tryouts.addPhoto(id, 110, shot('b', 'B'));

  const photos = await journal.tryouts.getPhotos(id);
  assert.deepEqual(
    photos.map((p) => p.id),
    [first, second]
  );
  assert.equal(photos[0].fileName, `${first}.jpg`);
  // files.names() sorts by name, not insertion order, so compared as a set.
  assert.deepEqual(
    files.names(),
    [`${first}-thumb.jpg`, `${first}.jpg`, `${second}-thumb.jpg`, `${second}.jpg`].sort()
  );
  assert.deepEqual(await files.read(`${first}.jpg`), shot('a', 'A').full);
});

test('addPhoto throws on an unknown tryout, before any file lands', async () => {
  const { files, journal } = await journalWithFiles();
  await assert.rejects(journal.tryouts.addPhoto('nope', 100, shot('x', 'X')));
  assert.deepEqual(files.names(), []);
});

test('removing a tryout photo drops the row and both its files, idempotently', async () => {
  const { files, journal } = await journalWithFiles();
  const id = await journal.tryouts.upsertTryout({ kind: 'style', label: 'layered look', startEpochDay: 100, endEpochDay: null });
  const photoId = await journal.tryouts.addPhoto(id, 100, shot('r', 'R'));

  await journal.tryouts.deletePhoto(photoId);
  await journal.tryouts.deletePhoto(photoId); // idempotent

  assert.deepEqual(files.names(), []);
  assert.deepEqual(await journal.tryouts.getPhotos(id), []);
});

test('deleting a tryout takes its photo files and their thumbnails with it, alongside its felt-sense history', async () => {
  const { db, files, journal } = await journalWithFiles();
  const id = await journal.tryouts.upsertTryout({ kind: 'style', label: 'layered look', startEpochDay: 100, endEpochDay: null });
  await journal.feltSense.add({ tryoutId: id }, { epochDay: 100, mood: 3 });
  await journal.tryouts.addPhoto(id, 100, shot('d', 'D'));

  await journal.tryouts.deleteTryout(id);
  await journal.tryouts.deleteTryout(id); // idempotent

  assert.deepEqual(files.names(), []);
  const rows = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM tryout_photo');
  assert.equal(rows[0].n, 0);
});

test('the sweep leaves a referenced tryout photo alone and reclaims an orphaned one', async () => {
  const { db, files, journal } = await journalWithFiles();
  const id = await journal.tryouts.upsertTryout({ kind: 'style', label: 'layered look', startEpochDay: 100, endEpochDay: null });
  const kept = await journal.tryouts.addPhoto(id, 100, shot('k', 'K'));
  await files.write('99999999-dead-4000-8000-000000000000.jpg', new Uint8Array([9]));

  await sweepOrphanPhotos(db, files);

  assert.deepEqual(files.names(), [`${kept}-thumb.jpg`, `${kept}.jpg`]);
  assert.ok(files.names().includes(thumbFileName(`${kept}.jpg`)));
});

/* Adopt a tryout permanently. */

test('adoptTryout closes the tryout and optionally creates a timeline milestone, writing no reading onto it', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.tryouts.upsertTryout({ kind: 'name', label: 'Alicja', startEpochDay: 100, endEpochDay: null });
  await journal.feltSense.add({ tryoutId: id }, { epochDay: 100, mood: 4, note: 'felt great' });
  await journal.feltSense.add({ tryoutId: id }, { epochDay: 110, mood: 5, note: 'amazing' });
  await journal.feltSense.add({ tryoutId: id }, { epochDay: 120, mood: 5, note: 'affirming' });

  const res = await journal.tryouts.adoptTryout(id, {
    endEpochDay: 130,
    createMilestone: true,
    milestoneTitle: 'Adopted Alicja',
    milestoneEpochDay: 130
  });

  assert.equal(res.tryoutId, id);
  assert.ok(res.milestoneId);

  // Tryout is closed
  const [tryout] = (await journal.tryouts.getTryouts()).filter((t) => t.id === id);
  assert.equal(tryout.endEpochDay, 130);

  // Milestone was created
  const milestones = await journal.milestones.getMilestones();
  const created = milestones.find((m) => m.id === res.milestoneId);
  assert.ok(created);
  assert.equal(created?.name, 'Adopted Alicja');
  assert.equal(created?.epochDay, 130);
  assert.equal(created?.tryoutId, id);
  assert.equal(created?.tryoutLabel, 'Alicja');

  // A milestone holds no felt-sense readings:
  // the tryout keeps its three and nothing else is written.
  assert.equal((await journal.feltSense.forTryout(id)).length, 3);
  assert.equal((await journal.feltSense.byTryout()).size, 1);
});

test('deleting an adopted tryout unlinks its milestone rather than orphaning the reference', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.tryouts.upsertTryout({ kind: 'name', label: 'Alicja', startEpochDay: 100, endEpochDay: null });

  const res = await journal.tryouts.adoptTryout(id, {
    endEpochDay: 130,
    createMilestone: true,
    milestoneTitle: 'Adopted Alicja',
    milestoneEpochDay: 130
  });

  await journal.tryouts.deleteTryout(id);

  const milestones = await journal.milestones.getMilestones();
  const preserved = milestones.find((m) => m.id === res.milestoneId);
  assert.ok(preserved, 'milestone is preserved on the timeline');
  assert.equal(preserved.tryoutId, null, 'the tryout link is cleared');
  assert.equal(preserved.tryoutLabel, null);
});

test('adoptTryout without creating a milestone closes the tryout only', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.tryouts.upsertTryout({ kind: 'pronouns', label: 'she/her', startEpochDay: 100, endEpochDay: null });

  const res = await journal.tryouts.adoptTryout(id, {
    endEpochDay: 125,
    createMilestone: false
  });

  assert.equal(res.tryoutId, id);
  assert.equal(res.milestoneId, undefined);

  const [tryout] = (await journal.tryouts.getTryouts()).filter((t) => t.id === id);
  assert.equal(tryout.endEpochDay, 125);

  const milestones = await journal.milestones.getMilestones();
  assert.equal(milestones.length, 0);
});

test('adoptTryout throws on unknown tryout', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(journal.tryouts.adoptTryout('non-existent'), /unknown tryout/);
});
