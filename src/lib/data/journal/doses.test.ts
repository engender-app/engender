/* The dose log area: what a dose carries per route, that it is not an Entry, and that its
   regimen episode is resolved from its timestamp every time rather than stored. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { attributeDose } from '../regimenEpisode.ts';
import { epochDayFromLocalDate, epochDayFromTimestamp, startOfDayTimestamp } from '../epochDay.ts';
import { autoLogSlots, mostRecentPassedSlot } from '../doseSchedule.ts';
import { countingDriver, journalWithBuiltIns, UUID_PATTERN } from './test-support.ts';
import { makeDosesArea } from './doses.ts';
import type { Journal } from './journal.ts';

const at = (epochDay: number, hour = 8) => startOfDayTimestamp(epochDay) + hour * 3600000;

async function episode(journal: Journal, startEpochDay: number, drug: string, endEpochDay: number | null = null) {
  return journal.regimen.upsertEpisode({
    drug,
    ester: null,
    dose: 2,
    doseUnit: 'mg',
    route: 'oral',
    interval: 'daily',
    startEpochDay,
    endEpochDay,
    endReason: null
  });
}

test('an injection carries a site and a vehicle, and round-trips both', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.doses.upsertDose({
    timestamp: at(19000, 9),
    route: 'im',
    dose: 4,
    doseUnit: 'mg',
    injectionSite: 'ventrogluteal-left',
    vehicle: 'oil'
  });
  assert.match(id, UUID_PATTERN);

  const [dose] = await journal.doses.getDoses(19000, 19000);
  assert.deepEqual(dose, {
    id,
    timestamp: at(19000, 9),
    route: 'im',
    dose: 4,
    doseUnit: 'mg',
    injectionSite: 'ventrogluteal-left',
    vehicle: 'oil',
    status: 'taken',
    source: 'person',
    scheduled: null,
    drug: null
  });
});

test('a patch carries an application site and no vehicle', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.doses.upsertDose({
    timestamp: at(19000),
    route: 'patch',
    dose: 100,
    doseUnit: 'mcg',
    applicationSite: 'abdomen'
  });

  const [dose] = await journal.doses.getDoses(19000, 19000);
  assert.deepEqual(Object.keys(dose).sort(), [
    'applicationSite',
    'dose',
    'doseUnit',
    'drug',
    'id',
    'route',
    'scheduled',
    'source',
    'status',
    'timestamp'
  ]);
});

test('an oral dose has no site or vehicle field at all, not a null one', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.doses.upsertDose({
    timestamp: at(19000, 7),
    route: 'oral',
    dose: 2,
    doseUnit: 'mg'
  });

  const [dose] = await journal.doses.getDoses(19000, 19000);
  assert.ok(!('injectionSite' in dose));
  assert.ok(!('vehicle' in dose));
  assert.ok(!('applicationSite' in dose));
});

test('a dose event carries no mood, dimension values, tags or note, and writes no entry row', async () => {
  const { journal, db } = await journalWithBuiltIns();
  await journal.doses.upsertDose({ timestamp: at(19000), route: 'sublingual', dose: 2, doseUnit: 'mg' });

  const [dose] = await journal.doses.getDoses(19000, 19000);
  for (const field of ['mood', 'note', 'tags', 'dimensionValues']) {
    assert.ok(!(field in dose), `a dose event must not carry ${field}`);
  }

  const entries = await db.query<{ n: number }>('SELECT COUNT(*) AS n FROM entry');
  assert.equal(entries[0].n, 0, 'a dose is its own record type, not an Entry');
});

test('a dose keeps a real time of day, not just the day it fell on', async () => {
  const { journal } = await journalWithBuiltIns();
  const timestamp = at(19000, 14) + 37 * 60000;
  await journal.doses.upsertDose({ timestamp, route: 'sublingual', dose: 2, doseUnit: 'mg' });

  const [dose] = await journal.doses.getDoses(19000, 19000);
  assert.equal(dose.timestamp, timestamp);
});

test('doses read back oldest first, and the range is inclusive of both days', async () => {
  const { journal } = await journalWithBuiltIns();
  const later = await journal.doses.upsertDose({ timestamp: at(102), route: 'oral', dose: 2, doseUnit: 'mg' });
  const earlier = await journal.doses.upsertDose({ timestamp: at(100), route: 'oral', dose: 2, doseUnit: 'mg' });
  await journal.doses.upsertDose({ timestamp: at(103), route: 'oral', dose: 2, doseUnit: 'mg' });

  const ids = (await journal.doses.getDoses(100, 102)).map((d) => d.id);
  assert.deepEqual(ids, [earlier, later]);
});

test('a dose can be taken, skipped or changed; a changed one keeps the scheduled value beside the actual', async () => {
  const { journal } = await journalWithBuiltIns();
  await journal.doses.upsertDose({ timestamp: at(100), route: 'oral', dose: 2, doseUnit: 'mg', status: 'skipped' });
  await journal.doses.upsertDose({
    timestamp: at(101, 20),
    route: 'sublingual',
    dose: 1,
    doseUnit: 'mg',
    status: 'changed',
    scheduled: { dose: 2, route: 'oral', timestamp: at(101, 8) }
  });

  const [skipped, changed] = await journal.doses.getDoses(100, 101);
  assert.equal(skipped.status, 'skipped');
  assert.equal(skipped.scheduled, null);

  assert.equal(changed.status, 'changed');
  assert.equal(changed.dose, 1);
  assert.equal(changed.route, 'sublingual');
  assert.deepEqual(changed.scheduled, { dose: 2, route: 'oral', timestamp: at(101, 8) });
});

test('a person-logged dose stores no episode or automatic-slot provenance', async () => {
  const { journal, db } = await journalWithBuiltIns();
  await episode(journal, 100, 'estradiol');
  await journal.doses.upsertDose({ timestamp: at(150), route: 'oral', dose: 2, doseUnit: 'mg' });

  const columns = await db.query<{ name: string }>('SELECT name FROM pragma_table_info(?)', ['dose_event']);
  const names = columns.map((c) => c.name);
  assert.ok(
    names.filter((name) => name.includes('episode')).every((name) => name === 'auto_log_episode_uuid'),
    `only automatic provenance may name an episode, got: ${names.join(', ')}`
  );
  const [stored] = await db.query('SELECT auto_log_episode_uuid, auto_log_epoch_day, auto_log_index FROM dose_event');
  assert.deepEqual(stored, { auto_log_episode_uuid: null, auto_log_epoch_day: null, auto_log_index: null });
});

test('a corrective episode with a past start date changes which episode an already-logged dose resolves to', async () => {
  const { journal } = await journalWithBuiltIns();
  const wrongId = await episode(journal, 100, 'estradiol');
  await journal.doses.upsertDose({ timestamp: at(150), route: 'oral', dose: 2, doseUnit: 'mg' });

  const [dose] = await journal.doses.getDoses(150, 150);
  assert.equal(attributeDose(await journal.regimen.getEpisodes(), dose).episode?.drug, 'estradiol');

  // Logged well after the fact: the episode that was really in effect.
  // Correcting the mistaken one's end alongside it is what makes this a
  // real correction rather than two drugs concurrently active -
  // the person is saying "this one was wrong", not "both were true".
  await journal.regimen.endEpisode(wrongId, 139);
  await episode(journal, 140, 'estradiol valerate');

  assert.equal(attributeDose(await journal.regimen.getEpisodes(), dose).episode?.drug, 'estradiol valerate');
});

test('backdating a dose re-resolves its episode instead of keeping the one it was saved under', async () => {
  const { journal } = await journalWithBuiltIns();
  await episode(journal, 100, 'first', 199);
  await episode(journal, 200, 'second');

  const id = await journal.doses.upsertDose({ timestamp: at(250), route: 'oral', dose: 2, doseUnit: 'mg' });
  const episodes = await journal.regimen.getEpisodes();

  const [saved] = await journal.doses.getDoses(250, 250);
  assert.equal(attributeDose(episodes, saved).episode?.drug, 'second');

  await journal.doses.upsertDose({ id, timestamp: at(150), route: 'oral', dose: 2, doseUnit: 'mg' });

  const [backdated] = await journal.doses.getDoses(150, 150);
  assert.equal(backdated.id, id);
  assert.equal(attributeDose(episodes, backdated).episode?.drug, 'first');
  assert.deepEqual(await journal.doses.getDoses(250, 250), []);
});

test('changing a dose from injection to oral drops the site and vehicle it no longer has', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.doses.upsertDose({
    timestamp: at(100),
    route: 'sc',
    dose: 4,
    doseUnit: 'mg',
    injectionSite: 'abdomen-left',
    vehicle: 'aqueous'
  });

  await journal.doses.upsertDose({ id, timestamp: at(100), route: 'oral', dose: 2, doseUnit: 'mg' });

  const [dose] = await journal.doses.getDoses(100, 100);
  assert.equal(dose.route, 'oral');
  assert.ok(!('injectionSite' in dose));
  assert.ok(!('vehicle' in dose));
});

test('an injection row with no vehicle reads back as unknown, not as oil', async () => {
  const { journal, db } = await journalWithBuiltIns();
  // The shape an archive from another build could carry: route says injection,
  // the vehicle column says nothing.
  await db.run(
    `INSERT INTO dose_event (uuid, timestamp, route, dose, dose_unit, status, updated_at)
     VALUES ('imported', ?, 'im', 4, 'mg', 'taken', 0)`,
    [at(100)]
  );

  const [dose] = await journal.doses.getDoses(100, 100);
  assert.equal(dose.route, 'im');
  assert.equal(dose.route === 'im' ? dose.vehicle : 'set', null, 'a missing vehicle must not become oil');
  assert.equal(dose.route === 'im' ? dose.injectionSite : 'set', null);
});

test('updating or deleting an unknown dose id throws rather than silently doing nothing', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(
    journal.doses.upsertDose({ id: 'nope', timestamp: at(100), route: 'oral', dose: 2, doseUnit: 'mg' }),
    /unknown dose event/
  );
});

test('no schedule delete exists: an episode\'s rhythm is edited, and a pause is what suppresses it', async () => {
  const { journal } = await journalWithBuiltIns();
  assert.ok(!('deleteSchedule' in journal.doses), 'no schedule delete operation exists');
});

test('a schedule belongs to an episode, one per episode, and an update replaces it', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await episode(journal, 100, 'estradiol');

  const id = await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 2,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  assert.deepEqual(await journal.doses.getSchedules(), [
    { id, episodeId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 2, doseAmounts: null, autoLogFromEpochDay: null }
  ]);

  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 14 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  const schedules = await journal.doses.getSchedules();
  assert.equal(schedules.length, 1, 'one schedule per episode');
  assert.deepEqual(schedules[0].recurrence, { kind: 'everyNDays', everyNDays: 14 });
});

test('a schedule against an unknown episode is refused', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(
    journal.doses.upsertSchedule({
      episodeId: 'nope',
      recurrence: { kind: 'everyNDays', everyNDays: 1 },
      dosesPerDay: 1,
      doseAmounts: null,
      autoLogFromEpochDay: null
    }),
    /unknown regimen episode/
  );
});

test('a weekday schedule round-trips its weekdays, and switching shape drops the old one\'s', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await episode(journal, 100, 'estradiol');

  const id = await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'weekdays', weekdays: [3, 0] },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  const [schedule] = await journal.doses.getSchedules();
  // Read back sorted, not in write order: the set is what matters, not the
  // order it was typed in.
  assert.deepEqual(schedule, {
    id,
    episodeId,
    recurrence: { kind: 'weekdays', weekdays: [0, 3] },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });

  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 7 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  const [switched] = await journal.doses.getSchedules();
  assert.deepEqual(switched.recurrence, { kind: 'everyNDays', everyNDays: 7 });
});

test('doseAmounts round-trips in cycle order, and is null again once cleared', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await episode(journal, 100, 'estradiol');

  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: [
      { dose: 2, doseUnit: 'mg' },
      { dose: 1, doseUnit: 'mg' }
    ],
    autoLogFromEpochDay: null
  });
  const [withAmounts] = await journal.doses.getSchedules();
  assert.deepEqual(withAmounts.doseAmounts, [
    { dose: 2, doseUnit: 'mg' },
    { dose: 1, doseUnit: 'mg' }
  ]);

  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  const [cleared] = await journal.doses.getSchedules();
  assert.equal(cleared.doseAmounts, null);
});

test('a pause is a dated range on an episode with a planned or accidental reason', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await episode(journal, 100, 'estradiol');

  const planned = await journal.doses.upsertPause({
    episodeId,
    startEpochDay: 110,
    endEpochDay: 120,
    reason: 'planned'
  });
  const running = await journal.doses.upsertPause({
    episodeId,
    startEpochDay: 200,
    endEpochDay: null,
    reason: 'accidental'
  });

  assert.deepEqual(await journal.doses.getPauses(), [
    { id: planned, episodeId, startEpochDay: 110, endEpochDay: 120, reason: 'planned' },
    { id: running, episodeId, startEpochDay: 200, endEpochDay: null, reason: 'accidental' }
  ]);
});

test('a pause can be deleted, and deleting it again changes nothing', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await episode(journal, 100, 'estradiol');
  const id = await journal.doses.upsertPause({ episodeId, startEpochDay: 110, endEpochDay: 120, reason: 'planned' });

  await journal.doses.deletePause(id);
  assert.deepEqual(await journal.doses.getPauses(), []);
  await journal.doses.deletePause(id); // idempotent
});

test('a dose can be deleted, and deleting it again changes nothing', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.doses.upsertDose({ timestamp: at(100), route: 'oral', dose: 2, doseUnit: 'mg' });

  await journal.doses.deleteDose(id);
  assert.deepEqual(await journal.doses.getDoses(100, 100), []);
  await journal.doses.deleteDose(id); // idempotent
});

/* The schedule comparison. The six-step assembly the dose log screen used to do in markup,
   and which the long-journal benchmark used to do a second, drifted way: which episode is
   in effect, its schedule, its pauses, the doses attributed to it, and the
   slots-against-doses comparison over them. */

async function injectableEpisode(journal: Journal, startEpochDay: number, drug: string, endEpochDay: number | null = null) {
  return journal.regimen.upsertEpisode({
    drug,
    ester: null,
    dose: 2,
    doseUnit: 'mg',
    route: 'oral',
    interval: 'daily',
    startEpochDay,
    endEpochDay,
    endReason: null
  });
}

async function takeOral(journal: Journal, epochDay: number, hour = 8) {
  return journal.doses.upsertDose({ timestamp: at(epochDay, hour), route: 'oral', dose: 2, doseUnit: 'mg' });
}

test('the comparison is the active episode’s schedule against the doses attributed to it', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await injectableEpisode(journal, 19000, 'estradiol');
  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  await takeOral(journal, 19001);
  await takeOral(journal, 19002);

  const result = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003 });

  assert.equal(result.reason, null);
  assert.ok(result.reason === null);
  assert.equal(result.activeEpisode.id, episodeId);
  assert.equal(result.schedule.episodeId, episodeId);
  // One slot a day across the whole window, two of them logged.
  assert.equal(result.comparison.rows.length, 4);
  assert.deepEqual(
    result.comparison.rows.map((row) => row.dose !== null),
    [false, true, true, false]
  );
  assert.deepEqual(result.comparison.unmatched, []);
});

test('an earlier episode’s doses are not compared against the active one’s schedule', async () => {
  /* The reason the screen filters through attributeDose rather than by date:
     handing a whole window's doses to one episode's slots puts the earlier
     episode's doses in `unmatched`, where the wording calls them extras. */
  const { journal } = await journalWithBuiltIns();
  await injectableEpisode(journal, 19000, 'estradiol valerate', 19001);
  const currentId = await injectableEpisode(journal, 19002, 'estradiol');
  await journal.doses.upsertSchedule({
    episodeId: currentId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  await takeOral(journal, 19000);
  await takeOral(journal, 19003);

  const result = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003 });

  assert.ok(result.reason === null);
  assert.equal(result.activeEpisode.id, currentId);
  // Slots from the episode's own start day, not from the window's edge.
  assert.deepEqual(
    result.comparison.rows.map((row) => row.slot.epochDay),
    [19002, 19003]
  );
  assert.deepEqual(result.comparison.unmatched, []);
});

test('only the active episode’s own pauses suppress its slots', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await injectableEpisode(journal, 19000, 'estradiol');
  const otherId = await injectableEpisode(journal, 18000, 'testosterone', 18100);
  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });
  await journal.doses.upsertPause({ episodeId, startEpochDay: 19002, endEpochDay: 19003, reason: 'planned' });
  await journal.doses.upsertPause({ episodeId: otherId, startEpochDay: 19000, endEpochDay: null, reason: 'planned' });

  const result = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003 });

  assert.ok(result.reason === null);
  assert.deepEqual(result.pauses.map((pause) => pause.episodeId), [episodeId]);
  assert.deepEqual(
    result.comparison.rows.map((row) => row.slot.epochDay),
    [19000, 19001]
  );
});

test('two episodes in effect on the last day of the range leave nothing to compare', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await injectableEpisode(journal, 19000, 'estradiol');
  await injectableEpisode(journal, 19000, 'spironolactone');
  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });

  const result = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003 });

  assert.equal(result.reason, 'multipleEpisodes');
});

test('a drug names which of several active episodes the comparison picks', async () => {
  const { journal } = await journalWithBuiltIns();
  const estradiolId = await injectableEpisode(journal, 19000, 'estradiol');
  const spiroId = await injectableEpisode(journal, 19000, 'spironolactone');
  await journal.doses.upsertSchedule({
    episodeId: estradiolId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });

  const estradiolResult = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003, drug: 'estradiol' });
  assert.ok(estradiolResult.reason === null);
  assert.equal(estradiolResult.activeEpisode.id, estradiolId);

  // spironolactone has no schedule of its own, so naming it answers that
  // reason rather than falling through to estradiol's.
  const spiroResult = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003, drug: 'spironolactone' });
  assert.equal(spiroResult.reason, 'noSchedule');
  assert.ok(spiroResult.reason === 'noSchedule');
  assert.equal(spiroResult.activeEpisode.id, spiroId);
});

test('a drug matching no active episode falls back to the ordinary rule', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await injectableEpisode(journal, 19000, 'estradiol');
  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: null,
    autoLogFromEpochDay: null
  });

  const result = await journal.doses.getComparison({
    fromEpochDay: 19000,
    toEpochDay: 19003,
    drug: 'testosterone'
  });

  assert.ok(result.reason === null);
  assert.equal(result.activeEpisode.id, episodeId);
});

test('no episode in effect on the last day of the range leaves nothing to compare', async () => {
  const { journal } = await journalWithBuiltIns();
  await injectableEpisode(journal, 19000, 'estradiol', 19001);

  const result = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003 });

  assert.equal(result.reason, 'noEpisode');
});

test('an episode with no schedule says so, and names the episode the notice is about', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await injectableEpisode(journal, 19000, 'estradiol');

  const result = await journal.doses.getComparison({ fromEpochDay: 19000, toEpochDay: 19003 });

  assert.equal(result.reason, 'noSchedule');
  assert.ok(result.reason === 'noSchedule');
  assert.equal(result.activeEpisode.id, episodeId);
  assert.equal(result.activeEpisode.drug, 'estradiol');
});

test('countConsumingDosesByDrug counts non-skipped doses per drug value in each range', async () => {
  const { journal } = await journalWithBuiltIns();
  await episode(journal, 100, 'estradiol');

  // Two named 'estradiol', one named 'spironolactone', one naming nothing,
  // one skipped and one outside every range.
  await journal.doses.upsertDose({ timestamp: at(100), route: 'oral', dose: 2, doseUnit: 'mg', drug: 'estradiol' });
  await journal.doses.upsertDose({ timestamp: at(105), route: 'oral', dose: 2, doseUnit: 'mg', drug: 'estradiol' });
  await journal.doses.upsertDose({
    timestamp: at(105),
    route: 'oral',
    dose: 1,
    doseUnit: 'mg',
    drug: 'spironolactone'
  });
  await journal.doses.upsertDose({ timestamp: at(107), route: 'oral', dose: 2, doseUnit: 'mg' });
  await journal.doses.upsertDose({
    timestamp: at(106),
    route: 'oral',
    dose: 2,
    doseUnit: 'mg',
    drug: 'estradiol',
    status: 'skipped'
  });
  await journal.doses.upsertDose({ timestamp: at(200), route: 'oral', dose: 2, doseUnit: 'mg', drug: 'estradiol' });

  const counts = await journal.doses.countConsumingDosesByDrug([
    { fromEpochDay: 100, toEpochDay: 104 },
    { fromEpochDay: 105, toEpochDay: 110 }
  ]);

  const byDrug = new Map(counts.map((row) => [row.drug, row.countsByRange]));
  assert.deepEqual(byDrug.get('estradiol'), [1, 1], 'the skipped one is not counted');
  assert.deepEqual(byDrug.get('spironolactone'), [0, 1]);
  assert.deepEqual(byDrug.get(null), [0, 1], 'a dose naming no drug keeps its own key');
  // The dose on day 200 falls in no range and contributes nothing.
  assert.equal(
    counts.reduce((total, row) => total + row.countsByRange.reduce((a, b) => a + b, 0), 0),
    4
  );
});

test('countConsumingDosesByDrug agrees with counting getDoses in JS', async () => {
  const { journal } = await journalWithBuiltIns();
  await episode(journal, 100, 'estradiol');
  for (const day of [100, 101, 103, 108, 109, 130]) {
    await journal.doses.upsertDose({
      timestamp: at(day),
      route: 'oral',
      dose: 2,
      doseUnit: 'mg',
      drug: day % 2 === 0 ? 'estradiol' : null,
      status: day === 103 ? 'skipped' : 'taken'
    });
  }

  const ranges = [
    { fromEpochDay: 100, toEpochDay: 105 },
    { fromEpochDay: 106, toEpochDay: 140 }
  ];
  const counts = await journal.doses.countConsumingDosesByDrug(ranges);

  for (const [index, range] of ranges.entries()) {
    const doses = (await journal.doses.getDoses(range.fromEpochDay, range.toEpochDay)).filter(
      (dose) => dose.status !== 'skipped'
    );
    for (const row of counts) {
      const inJs = doses.filter((dose) => (dose.drug ?? null) === row.drug).length;
      assert.equal(row.countsByRange[index], inJs, `drug ${row.drug} in range ${index}`);
    }
  }
});

test('countConsumingDosesByDrug answers nothing for no ranges, and zeroes for an empty log', async () => {
  const { journal } = await journalWithBuiltIns();
  assert.deepEqual(await journal.doses.countConsumingDosesByDrug([]), []);
  assert.deepEqual(await journal.doses.countConsumingDosesByDrug([{ fromEpochDay: 1, toEpochDay: 9 }]), []);
});

test('countConsumingDosesByDrug refuses overlapping ranges and backwards ones', async () => {
  const { journal } = await journalWithBuiltIns();
  await assert.rejects(
    () =>
      journal.doses.countConsumingDosesByDrug([
        { fromEpochDay: 100, toEpochDay: 110 },
        { fromEpochDay: 105, toEpochDay: 120 }
      ]),
    /ranges overlap at day 105/
  );
  await assert.rejects(
    () => journal.doses.countConsumingDosesByDrug([{ fromEpochDay: 110, toEpochDay: 100 }]),
    /runs backwards/
  );
});

/* Auto-logging. The slot walk itself is doseSchedule.test.ts's; what these cover is the
   area around it - which schedules it visits, what the rows it writes say, and that running
   it again writes nothing. */

async function autoLogging(
  journal: Journal,
  {
    startEpochDay,
    fromEpochDay,
    endEpochDay = null,
    route = 'oral',
    everyNDays = 1
  }: {
    startEpochDay: number;
    fromEpochDay: number | null;
    endEpochDay?: number | null;
    route?: string;
    everyNDays?: number;
  }
): Promise<string> {
  const episodeId = await journal.regimen.upsertEpisode({
    drug: 'estradiol',
    ester: null,
    dose: 2,
    doseUnit: 'mg',
    route,
    interval: 'daily',
    startEpochDay,
    endEpochDay,
    endReason: null
  });
  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays },
    dosesPerDay: 1,
    doseAmounts: [{ dose: 3, doseUnit: 'mg' }],
    autoLogFromEpochDay: fromEpochDay
  });
  return episodeId;
}

test('an auto-logged dose is taken, carries the schedule as its source, and takes the slot amount', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19098 });

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 2);

  const doses = await journal.doses.getDoses(19000, 19100);
  assert.deepEqual(
    doses.map((dose) => [dose.status, dose.source, dose.dose, dose.doseUnit, dose.route]),
    [
      ['taken', 'schedule', 3, 'mg', 'oral'],
      ['taken', 'schedule', 3, 'mg', 'oral']
    ]
  );
});

test('a repeated ten-year auto-log pass hydrates only a deleted slot window', async () => {
  const { db, journal } = await journalWithBuiltIns();
  const from = 19000;
  const today = from + 3652;
  await autoLogging(journal, { startEpochDay: from, fromEpochDay: from });
  await db.run(
    `WITH RECURSIVE days(day) AS (VALUES (?) UNION ALL SELECT day + 1 FROM days WHERE day < ?)
     INSERT INTO dose_event (uuid, timestamp, route, dose, dose_unit, status, drug, source, updated_at)
     SELECT 'auto-log-history-' || printf('%d', day), ? + (day - ?) * 86400000, 'oral', 3, 'mg',
            'taken', 'estradiol', 'schedule', 1 FROM days`,
    [from, today - 1, at(from, 12), from]
  );
  const reads: { sql: string; parameters: number; rows: number }[] = [];
  const doses = makeDosesArea({
    ...db,
    async query<Row extends Record<string, unknown>>(sql: string, params?: unknown[]) {
      const rows = await db.query<Row>(sql, params);
      if (sql.includes('dose_event')) reads.push({ sql, parameters: params?.length ?? 0, rows: rows.length });
      return rows;
    }
  }, journal.regimen);
  for (let pass = 0; pass < 2; pass++) {
    reads.length = 0;
    await db.readSnapshot(async () => {});
    assert.equal(await doses.autoLogDueDoses(today, []), 0);
    assert.ok(reads.length <= 5);
    assert.ok(reads.every((read) => read.parameters <= 999));
    assert.equal(reads.reduce((count, read) => count + read.rows, 0), 1);
  }
  await db.run('DELETE FROM dose_event WHERE uuid = ?', [`auto-log-history-${from + 42}`]);
  reads.length = 0;
  assert.equal(await doses.autoLogDueDoses(today, []), 1);
  assert.equal(reads.filter((read) => read.sql.includes('dose_unit')).reduce((count, read) => count + read.rows, 0), 0);
  assert.equal(reads.reduce((count, read) => count + read.rows, 0), 2);
  assert.equal(await doses.autoLogDueDoses(today, []), 0);
});

// Sweeps every recurrence and pause shape: about 2 s locally, 5 s on a CI runner.
test('indexed auto-log candidates preserve pairing, attribution, pauses and amount cycles', { timeout: 20_000 }, async () => {
  for (const recurrence of [
    ...[1, 2, 3, 7, 13].map((everyNDays) => ({ kind: 'everyNDays' as const, everyNDays })),
    ...[[1], [1, 4], [0, 2, 5]].map((weekdays) => ({ kind: 'weekdays' as const, weekdays }))
  ]) for (const dosesPerDay of [1, 3]) for (const overlap of ['none', 'different', 'same']) {
    const { db, journal } = await journalWithBuiltIns();
    const episodeId = await episode(journal, 19000, ' estradiol ');
    if (overlap !== 'none') await episode(journal, 19014, overlap === 'same' ? 'estradiol' : 'testosterone', 19034);
    await journal.doses.upsertSchedule({
      episodeId, recurrence, dosesPerDay,
      doseAmounts: [{ dose: 2, doseUnit: 'mg' }, { dose: 3, doseUnit: 'mg' }],
      autoLogFromEpochDay: 19004
    });
    await journal.doses.upsertPause({ episodeId, startEpochDay: 19021, endEpochDay: 19024, reason: 'planned' });
    let random = dosesPerDay;
    const next = () => { random = (random * 1664525 + 1013904223) >>> 0; return random; };
    await db.transaction(async (scope) => {
      for (let i = 0; i < 75; i++) await scope.run(
        `INSERT INTO dose_event (uuid, timestamp, drug, status, route, dose, dose_unit, updated_at)
         VALUES (?, ?, ?, ?, 'oral', 2, 'mg', 1)`,
        [`candidate-${i}`, at(19000 + next() % 63, next() % 24),
          [null, '', 'estradiol', '  estradiol  ', '\u00a0estradiol\u00a0', 'testosterone', 'other'][next() % 7],
          ['taken', 'skipped', 'changed'][next() % 3]]
      );
    });
    const episodes = await journal.regimen.getEpisodes();
    const [schedule] = await journal.doses.getSchedules();
    const ownDoses = (await journal.doses.getDoses(18990, 19070))
      .filter((dose) => attributeDose(episodes, dose).episode?.id === episodeId);
    const expected = autoLogSlots(schedule, 19000, ownDoses, await journal.doses.getPauses(), 19060);
    assert.equal(await journal.doses.autoLogDueDoses(19060, []), expected.length, JSON.stringify({ recurrence, dosesPerDay, overlap }));
    const written = (await journal.doses.getDoses(19000, 19060)).filter((dose) => dose.source === 'schedule');
    assert.deepEqual(written.map((dose) => [dose.timestamp, dose.dose, dose.doseUnit]),
      expected.map(({ slot, timestamp }) => [timestamp, slot.amount!.dose, slot.amount!.doseUnit]));
    await db.close();
  }
});

test('the auto-log pass writes nothing twice: the doses it wrote fill the slots it would write again', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19098 });

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 2);
  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 0);
  assert.equal((await journal.doses.getDoses(19000, 19100)).length, 2);
});

test('the auto-log pass leaves a schedule with the switch off alone', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: null });

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 0);
  assert.deepEqual(await journal.doses.getDoses(19000, 19100), []);
});

test('the auto-log pass stops at the day the episode ended', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19090, endEpochDay: 19092 });

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 3);
  const doses = await journal.doses.getDoses(19000, 19100);
  assert.deepEqual(doses.map((dose) => epochDayFromTimestamp(dose.timestamp)), [19090, 19091, 19092]);
});

test('the auto-log pass writes nothing for an episode whose route it cannot read', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19098, route: 'domięśniowo' });

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 0);
});

test('an auto-logged injection carries no site: where it went is the person\'s own to say', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19099, route: 'domięśniowo' });

  assert.equal(await journal.doses.autoLogDueDoses(19100, [{ value: 'im', label: 'Domięśniowo' }]), 1);
  const [written] = await journal.doses.getDoses(19000, 19100);
  assert.equal(written.route, 'im');
  assert.equal(written.source, 'schedule');
  assert.equal('injectionSite' in written ? written.injectionSite : 'missing', null);
  assert.equal('vehicle' in written ? written.vehicle : 'missing', null);
});

test('a dose the person logged by hand keeps its slot, and the pass fills the rest', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19097 });
  await journal.doses.upsertDose({ timestamp: at(19098, 7), route: 'oral', dose: 9, doseUnit: 'mg' });

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 2);
  const doses = await journal.doses.getDoses(19000, 19100);
  assert.deepEqual(
    doses.map((dose) => [epochDayFromTimestamp(dose.timestamp), dose.source, dose.dose]),
    [
      [19097, 'schedule', 3],
      [19098, 'person', 9],
      [19099, 'schedule', 3]
    ]
  );
});

test('a paused day is not auto-logged: a break somebody declared is not a dose they took', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19097 });
  await journal.doses.upsertPause({ episodeId, startEpochDay: 19098, endEpochDay: 19098, reason: 'planned' });

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 2);
  const doses = await journal.doses.getDoses(19000, 19100);
  assert.deepEqual(doses.map((dose) => epochDayFromTimestamp(dose.timestamp)), [19097, 19099]);
});

test('marking an auto-logged dose skipped keeps it saying where it came from', async () => {
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19099 });
  await journal.doses.autoLogDueDoses(19100, []);

  const [written] = await journal.doses.getDoses(19000, 19100);
  await journal.doses.upsertDose({
    id: written.id,
    timestamp: written.timestamp,
    route: 'oral',
    dose: written.dose,
    doseUnit: written.doseUnit,
    status: 'skipped',
    source: 'schedule'
  });

  const [flipped] = await journal.doses.getDoses(19000, 19100);
  assert.equal(flipped.status, 'skipped');
  assert.equal(flipped.source, 'schedule');
});

test('a schedule round-trips the day auto-logging went on, and null again once it is off', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19050 });
  assert.equal((await journal.doses.getSchedules())[0].autoLogFromEpochDay, 19050);

  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 1 },
    dosesPerDay: 1,
    doseAmounts: [{ dose: 3, doseUnit: 'mg' }],
    autoLogFromEpochDay: null
  });
  assert.equal((await journal.doses.getSchedules())[0].autoLogFromEpochDay, null);
});

test('an auto-logged dose names its episode\'s drug, so two regimens at once stay told apart', async () => {
  /* A dose logged by hand can leave `drug` null because the person was on
     one screen for one drug. This one is written unattended, and
     attribution has nothing else to go on. */
  const { journal } = await journalWithBuiltIns();
  await autoLogging(journal, { startEpochDay: 19000, fromEpochDay: 19099 });
  await episode(journal, 19000, 'spironolactone');

  assert.equal(await journal.doses.autoLogDueDoses(19100, []), 1);
  const [written] = await journal.doses.getDoses(19000, 19100);
  assert.equal(written.drug, 'estradiol');
  assert.equal(attributeDose(await journal.regimen.getEpisodes(), written).episode?.drug, 'estradiol');
});

test('getDoseById returns a dose by its UUID, or null when unknown or deleted', async () => {
  const { journal } = await journalWithBuiltIns();
  const id = await journal.doses.upsertDose({
    timestamp: at(19000, 8),
    route: 'oral',
    dose: 2,
    doseUnit: 'mg'
  });

  const found = await journal.doses.getDoseById(id);
  assert.ok(found);
  assert.equal(found.id, id);
  assert.equal(found.dose, 2);

  assert.equal(await journal.doses.getDoseById('00000000-0000-0000-0000-000000000000'), null);

  await journal.doses.deleteDose(id);
  assert.equal(await journal.doses.getDoseById(id), null);
});

test('hasDosesBefore checks whether doses predate a given epoch day', async () => {
  const { journal } = await journalWithBuiltIns();
  assert.equal(await journal.doses.hasDosesBefore(19000), false);

  await journal.doses.upsertDose({
    timestamp: at(19000, 8),
    route: 'oral',
    dose: 2,
    doseUnit: 'mg'
  });

  assert.equal(await journal.doses.hasDosesBefore(19000), false);
  assert.equal(await journal.doses.hasDosesBefore(19001), true);
  assert.equal(await journal.doses.hasDosesBefore(19100), true);
});

test('older dose reachability across the 90-day window boundary without duplicates', async () => {
  const { journal } = await journalWithBuiltIns();
  const today = 19180;
  // Recent dose within 90-day window [19090, 19180]
  const recentId = await journal.doses.upsertDose({
    timestamp: at(19150, 8),
    route: 'oral',
    dose: 2,
    doseUnit: 'mg'
  });
  // Dose exactly on boundary
  const boundaryId = await journal.doses.upsertDose({
    timestamp: at(19090, 8),
    route: 'oral',
    dose: 2,
    doseUnit: 'mg'
  });
  // Historical dose 150 days ago (outside 90-day window)
  const olderId = await journal.doses.upsertDose({
    timestamp: at(19030, 8),
    route: 'oral',
    dose: 2,
    doseUnit: 'mg'
  });

  // Initial 90-day window includes recent and boundary, but not older
  const initial = await journal.doses.getDoses(today - 90, today);
  const initialIds = initial.map((d) => d.id);
  assert.ok(initialIds.includes(recentId));
  assert.ok(initialIds.includes(boundaryId));
  assert.ok(!initialIds.includes(olderId));

  // Direct lookup finds the older dose
  const olderDose = await journal.doses.getDoseById(olderId);
  assert.ok(olderDose);
  assert.equal(olderDose.id, olderId);

  // hasDosesBefore detects the older dose
  assert.equal(await journal.doses.hasDosesBefore(today - 90), true);

  // Moving earlier by 90 days (180-day window) reveals older dose without duplicates
  const expanded = await journal.doses.getDoses(today - 180, today);
  const expandedIds = expanded.map((d) => d.id);
  assert.ok(expandedIds.includes(recentId));
  assert.ok(expandedIds.includes(boundaryId));
  assert.ok(expandedIds.includes(olderId));
  // Verify no duplicates
  assert.equal(new Set(expandedIds).size, expandedIds.length);
  assert.equal(expandedIds.length, 3);

  // No doses exist before day 19030
  assert.equal(await journal.doses.hasDosesBefore(today - 180), false);
});


test('schedule hydration stays three reads as schedules and their children grow', async () => {
  const { journal, db } = await journalWithBuiltIns();
  const expected = [];
  for (let index = 0; index < 5; index++) {
    const input: Parameters<Journal['doses']['upsertSchedule']>[0] = {
      episodeId: await episode(journal, 100 + index, `drug-${index}`),
      recurrence: index % 2 === 0
        ? { kind: 'weekdays', weekdays: [0, 3, 6] }
        : { kind: 'everyNDays', everyNDays: 7 },
      dosesPerDay: index + 1,
      doseAmounts: index === 0 ? null : [
        { dose: 2, doseUnit: 'mg' },
        { dose: 1, doseUnit: 'mg' },
        { dose: 2, doseUnit: 'mg' }
      ],
      autoLogFromEpochDay: index === 0 ? null : 100 + index
    };
    expected.push({ id: await journal.doses.upsertSchedule(input), ...input });
  }
  const counted = countingDriver(db);
  const doses = makeDosesArea(counted.driver, journal.regimen);
  assert.deepEqual(await doses.getSchedules(), expected);
  assert.equal(counted.roundTrips().query, 3, 'schedule children are batched, never read per schedule');
});

/* A dose taken a day late. The probe's own case: a weekly IM injection anchored on Monday
   28 September 2026, the dose logged on Tuesday 29. */

const MONDAY = epochDayFromLocalDate(new Date(2026, 8, 28));

async function weeklyInjection(journal: Journal, fromEpochDay: number | null = MONDAY) {
  const episodeId = await journal.regimen.upsertEpisode({
    drug: 'estradiol valerate',
    ester: 'valerate',
    dose: 5,
    doseUnit: 'mg',
    route: 'im',
    interval: 'weekly',
    startEpochDay: MONDAY,
    endEpochDay: null,
    endReason: null
  });
  await journal.doses.upsertSchedule({
    episodeId,
    recurrence: { kind: 'everyNDays', everyNDays: 7 },
    dosesPerDay: 1,
    doseAmounts: [{ dose: 5, doseUnit: 'mg' }],
    autoLogFromEpochDay: fromEpochDay
  });
}

const lateDose = (journal: Journal, epochDay: number) =>
  journal.doses.upsertDose({ timestamp: at(epochDay, 19), route: 'im', dose: 5, doseUnit: 'mg', injectionSite: 'thigh-left', vehicle: 'oil' });

test('the auto-log pass writes nothing for a Monday slot whose dose was logged on Tuesday', async () => {
  const { journal } = await journalWithBuiltIns();
  await weeklyInjection(journal);
  await lateDose(journal, MONDAY + 1);

  assert.equal(await journal.doses.autoLogDueDoses(MONDAY + 2, []), 0);
  assert.equal((await journal.doses.getDoses(MONDAY - 7, MONDAY + 7)).length, 1);
});

test('the auto-log pass sees a late dose logged today, before yesterday’s slot is written', async () => {
  const { journal } = await journalWithBuiltIns();
  await weeklyInjection(journal);
  await lateDose(journal, MONDAY + 1);

  assert.equal(await journal.doses.autoLogDueDoses(MONDAY + 1, []), 0);
});

test('a dose past the tolerance still leaves the auto-log pass its slot to write', async () => {
  const { journal } = await journalWithBuiltIns();
  await weeklyInjection(journal);
  await lateDose(journal, MONDAY + 4);

  assert.equal(await journal.doses.autoLogDueDoses(MONDAY + 5, []), 1);
});

test('the comparison counts a slot taken when its dose came a day late, and calls the dose no extra', async () => {
  const { journal } = await journalWithBuiltIns();
  await weeklyInjection(journal, null);
  await lateDose(journal, MONDAY + 1);

  /* The agenda's own window on Wednesday: the week behind, up to yesterday. */
  const comparison = await journal.doses.getComparison({ fromEpochDay: MONDAY - 5, toEpochDay: MONDAY + 1 });
  assert.equal(comparison.reason, null);
  if (comparison.reason !== null) return;
  assert.equal(mostRecentPassedSlot(comparison.comparison, MONDAY + 2), null);
  assert.deepEqual(comparison.comparison.unmatched, []);
});

test('a dose inside the range that was late for a slot before it is not read as an extra', async () => {
  const { journal } = await journalWithBuiltIns();
  await weeklyInjection(journal, null);
  await lateDose(journal, MONDAY + 1);

  const comparison = await journal.doses.getComparison({ fromEpochDay: MONDAY + 1, toEpochDay: MONDAY + 3 });
  assert.equal(comparison.reason, null);
  if (comparison.reason !== null) return;
  assert.deepEqual(comparison.comparison.rows, []);
  assert.deepEqual(comparison.comparison.unmatched, []);
});

test('the comparison still reports a dose with no slot in reach as unmatched', async () => {
  const { journal } = await journalWithBuiltIns();
  await weeklyInjection(journal, null);
  await lateDose(journal, MONDAY);
  await lateDose(journal, MONDAY + 3);

  const comparison = await journal.doses.getComparison({ fromEpochDay: MONDAY, toEpochDay: MONDAY + 6 });
  assert.equal(comparison.reason, null);
  if (comparison.reason !== null) return;
  assert.equal(comparison.comparison.unmatched.length, 1);
});

test('on the day a late dose is logged, the agenda’s week behind already counts its slot taken', async () => {
  const { journal } = await journalWithBuiltIns();
  await weeklyInjection(journal, null);
  await lateDose(journal, MONDAY + 1);

  /* Tuesday's window ends on Monday; the dose that filled Monday is Tuesday's. */
  const comparison = await journal.doses.getComparison({ fromEpochDay: MONDAY - 6, toEpochDay: MONDAY });
  assert.equal(comparison.reason, null);
  if (comparison.reason !== null) return;
  assert.equal(mostRecentPassedSlot(comparison.comparison, MONDAY + 1), null);
});


test('actual amounts reject -2 mg, zero and non-finite inserts and updates without writing', async () => {
  const { journal, db } = await journalWithBuiltIns();
  const input = { timestamp: at(19000), route: 'oral' as const, dose: 0.25, doseUnit: 'mg' };
  const id = await journal.doses.upsertDose(input);
  const counted = countingDriver(db);
  const doses = makeDosesArea(counted.driver, journal.regimen);
  for (const status of [undefined, 'taken', 'changed'] as const) {
    for (const dose of [-2, 0, NaN, Infinity, -Infinity]) {
      for (const existingId of [undefined, id]) {
        await assert.rejects(doses.upsertDose({ ...input, id: existingId, status, dose }),
          /actual dose amount must be finite and positive/);
      }
    }
  }
  assert.equal(counted.roundTrips().run, 0);
  assert.equal((await journal.doses.getDoses(19000, 19000)).length, 1);
  assert.equal((await journal.doses.getDoseById(id))?.dose, 0.25);
});

test('no dose writer stores a negative amount, so every backup restores', async () => {
  const { journal } = await journalWithBuiltIns();
  const base = { timestamp: at(19000), route: 'oral' as const, doseUnit: 'mg' };
  await assert.rejects(journal.doses.upsertDose({ ...base, dose: -2, status: 'skipped' }), /not negative/);
  await assert.rejects(journal.doses.upsertDose({
    ...base, dose: 2, status: 'changed', scheduled: { dose: -1, route: 'oral', timestamp: at(19000) }
  }), /not negative/);
  const episodeId = await episode(journal, 19000, 'negative amounts');
  await assert.rejects(journal.doses.upsertSchedule({
    episodeId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 1,
    doseAmounts: [{ dose: -2, doseUnit: 'mg' }], autoLogFromEpochDay: null
  }), /not negative/);
  assert.equal((await journal.doses.getDoses(19000, 19000)).length, 0);
  assert.equal((await journal.doses.getSchedules()).length, 0);
});

test('no dose writer stores an amount past what a number holds exactly', async () => {
  const { journal } = await journalWithBuiltIns();
  const base = { timestamp: at(19000), route: 'oral' as const, doseUnit: 'mg' };
  for (const dose of [1e21, 1e308, 9999999999999999999]) {
    await assert.rejects(journal.doses.upsertDose({ ...base, dose, status: 'taken' }), RangeError);
    await assert.rejects(journal.doses.upsertDose({ ...base, dose: 2, status: 'changed', scheduled: { dose, route: 'oral', timestamp: at(19000) } }), RangeError);
  }
  assert.equal((await journal.doses.getDoses(19000, 19000)).length, 0);
});

test('fractional changed doses preserve actual route/site and scheduled values', async () => {
  const { journal } = await journalWithBuiltIns();
  const input = {
    timestamp: at(19000, 9), route: 'sc' as const, dose: 0.125, doseUnit: 'mg',
    injectionSite: 'thigh-left' as const, vehicle: 'oil' as const, status: 'changed' as const,
    scheduled: { dose: 2, route: 'oral' as const, timestamp: at(19000, 8) }
  };
  const id = await journal.doses.upsertDose(input);
  assert.deepEqual(await journal.doses.getDoseById(id), { ...input, id, source: 'person', drug: null });
  await journal.doses.upsertDose({ ...input, id, dose: 0.25 });
  assert.equal((await journal.doses.getDoseById(id))?.dose, 0.25);
});

test('skipped expected amounts and historical non-positive actual rows remain unchanged on read', async () => {
  const { journal, db } = await journalWithBuiltIns();
  for (const dose of [0, 2]) {
    const id = await journal.doses.upsertDose({ timestamp: at(19000), route: 'oral', dose, doseUnit: 'mg', status: 'skipped' });
    assert.equal((await journal.doses.getDoseById(id))?.dose, dose);
  }
  const id = await journal.doses.upsertDose({ timestamp: at(19000), route: 'oral', dose: 2, doseUnit: 'mg' });
  await db.run('UPDATE dose_event SET dose = -2 WHERE uuid = ?', [id]);
  assert.equal((await journal.doses.getDoseById(id))?.dose, -2);
  assert.equal((await journal.doses.getDoses(19000, 19000)).find((dose) => dose.id === id)?.dose, -2);
});

test('invalid saved schedule amounts do not roll back valid due doses or rewrite schedules', async () => {
  for (const invalid of [-2, 0, Infinity]) {
    const { journal, db } = await journalWithBuiltIns();
    const mixed = await episode(journal, 19000, 'mixed amounts');
    const valid = await episode(journal, 19000, 'valid amounts');
    // The writer refuses these now; an older version stored them, so plant one directly.
    for (const [episodeId, amounts] of [[mixed, [0.5, 0.125]], [valid, [0.25]]] as const) {
      await journal.doses.upsertSchedule({
        episodeId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 1,
        doseAmounts: amounts.map((dose) => ({ dose, doseUnit: 'mg' })), autoLogFromEpochDay: 19000
      });
    }
    await db.run('UPDATE dose_schedule_dose_amount SET dose = ? WHERE dose = 0.5', [invalid]);
    const schedules = await journal.doses.getSchedules();
    assert.equal(await journal.doses.autoLogDueDoses(19002, []), 3);
    const doses = await journal.doses.getDoses(19000, 19002);
    assert.deepEqual(doses.map((dose) => dose.dose).sort(), [0.125, 0.25, 0.25]);
    assert.deepEqual(doses.filter((dose) => dose.drug === 'mixed amounts').map((dose) => dose.autoLogSlot?.epochDay), [19001]);
    assert.ok(doses.every((dose) => dose.status === 'taken' && dose.source === 'schedule'));
    assert.equal(await journal.doses.autoLogDueDoses(19002, []), 0);
    assert.deepEqual(await journal.doses.getSchedules(), schedules);
  }
});

test('a schedule cannot be saved with more doses a day than a restore accepts', async () => {
  const { journal } = await journalWithBuiltIns();
  const episodeId = await episode(journal, 100, 'estradiol');
  const input = (dosesPerDay: number) => ({
    episodeId, recurrence: { kind: 'everyNDays' as const, everyNDays: 1 }, dosesPerDay, doseAmounts: null, autoLogFromEpochDay: null
  });
  for (const bad of [25, 0, 1.5]) await assert.rejects(journal.doses.upsertSchedule(input(bad)), /doses a day/);
  await journal.doses.upsertSchedule(input(24));
  assert.equal((await journal.doses.getSchedules())[0].dosesPerDay, 24);
});
