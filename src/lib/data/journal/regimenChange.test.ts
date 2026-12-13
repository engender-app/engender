/* Changing the dose of a running regimen is one write: the running episode ends the day
   before the chosen day, and a new one opens on it carrying every field, the schedule and
   its reminders. Nothing is written when the change is not saved, and an undo puts the
   single episode back. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { startOfDayTimestamp, todayEpochDay } from '../epochDay.ts';
import { readCare } from '../careReads.ts';
import { doseAutoSource } from '../autoSource.ts';
import { attributeDrug, continuousSince } from '../regimenEpisode.ts';
import { journalWithBuiltIns } from './test-support.ts';
import { captureDelete } from './undoableDelete.ts';
import { openJournal } from './journal.ts';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import type { Journal } from './journal.ts';

const today = todayEpochDay();

async function runningWeekly(journal: Journal) {
  const id = await journal.regimen.upsertEpisode({
    drug: 'Estradiol valerate',
    drugClass: 'hrt',
    ester: 'valerate',
    dose: 4,
    doseUnit: 'mg',
    route: 'im',
    interval: 'weekly',
    startEpochDay: today - 60,
    endEpochDay: null,
    endReason: null
  });
  await journal.doses.upsertSchedule({
    episodeId: id,
    recurrence: { kind: 'weekdays', weekdays: [1, 4] },
    dosesPerDay: 2,
    doseAmounts: [
      { dose: 4, doseUnit: 'mg' },
      { dose: 2, doseUnit: 'mg' }
    ],
    autoLogFromEpochDay: today - 20,
    reminderTimes: ['08:00', '20:00']
  });
  return id;
}

const change = (journal: Journal, fromEpisodeId: string, startEpochDay: number, dose = 6) =>
  journal.regimen.changeDose({
    fromEpisodeId,
    episode: {
      drug: 'Estradiol valerate',
      drugClass: 'hrt',
      ester: 'valerate',
      dose,
      doseUnit: 'mg',
      route: 'im',
      interval: 'weekly',
      startEpochDay,
      endEpochDay: null,
      endReason: null
    }
  });

test('the old episode ends the day before and the new one starts on the chosen day', async () => {
  const { journal } = await journalWithBuiltIns();
  const oldId = await runningWeekly(journal);
  const newId = await change(journal, oldId, today - 3);

  const [first, second] = await journal.regimen.getEpisodes();
  assert.equal(first.id, oldId);
  assert.equal(second.id, newId);
  assert.equal(first.endEpochDay, today - 4);
  assert.equal(first.endReason, null);
  assert.equal(second.startEpochDay, today - 3);
  assert.equal(second.endEpochDay, null);
  assert.equal(second.dose, 6);
  assert.equal(first.dose, 4);
  assert.equal(continuousSince(await journal.regimen.getEpisodes(), second), today - 60);
  assert.equal(attributeDrug([first, second], { drug: null, timestamp: Date.now() }).ambiguous, false);
});

test('the new episode carries the schedule and its reminders', async () => {
  const { journal } = await journalWithBuiltIns();
  const oldId = await runningWeekly(journal);
  const newId = await change(journal, oldId, today - 3);

  const schedules = await journal.doses.getSchedules();
  const old = schedules.find((s) => s.episodeId === oldId)!;
  const next = schedules.find((s) => s.episodeId === newId)!;
  assert.deepEqual(next.recurrence, old.recurrence);
  assert.equal(next.dosesPerDay, 2);
  assert.deepEqual(next.doseAmounts, [
    { dose: 6, doseUnit: 'mg' },
    { dose: 2, doseUnit: 'mg' }
  ]);
  assert.equal(next.autoLogFromEpochDay, today - 3);

  const reminders = await journal.reminders.getReminders();
  const times = (id: string) => reminders.filter((r) => r.autoSource === doseAutoSource(id)).map((r) => r.time).sort();
  assert.deepEqual(times(newId), ['08:00', '08:00', '20:00', '20:00']);
  assert.deepEqual(times(oldId), []);
});

test('a change that cannot be made writes nothing', async () => {
  const { journal } = await journalWithBuiltIns();
  const oldId = await runningWeekly(journal);
  const before = await journal.regimen.getEpisodes();

  await assert.rejects(() => change(journal, oldId, today - 60), 'the first day of the episode leaves it no day');
  await assert.rejects(() => change(journal, oldId, today - 61));
  await assert.rejects(() => change(journal, 'no-such-episode', today));
  assert.deepEqual(await journal.regimen.getEpisodes(), before);
});

test('an episode that already ended before the chosen day leaves a gap and is refused', async () => {
  const { journal } = await journalWithBuiltIns();
  const oldId = await runningWeekly(journal);
  await journal.regimen.endEpisode(oldId, today - 10);
  await assert.rejects(() => change(journal, oldId, today - 3));
});

test('an episode with a planned end day is not a running one and is refused untouched', async () => {
  const { journal } = await journalWithBuiltIns();
  const oldId = await runningWeekly(journal);
  await journal.regimen.endEpisode(oldId, today + 10);
  const before = await journal.regimen.getEpisodes();
  await assert.rejects(() => change(journal, oldId, today - 3));
  assert.deepEqual(await journal.regimen.getEpisodes(), before);
});

test('undo puts the single running episode back, schedule and reminders as they were', async () => {
  const driver = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(driver, files);
  const oldId = await runningWeekly(journal);
  const episodes = await journal.regimen.getEpisodes();
  const schedules = await journal.doses.getSchedules();
  const reminders = await journal.reminders.getReminders();

  const deletion = await captureDelete(driver, files, openJournal, (j) => change(j, oldId, today - 3));
  assert.equal((await journal.regimen.getEpisodes()).length, 2);
  await deletion.undo();

  assert.deepEqual(await journal.regimen.getEpisodes(), episodes);
  assert.deepEqual(await journal.doses.getSchedules(), schedules);
  assert.deepEqual(await journal.reminders.getReminders(), reminders);
});

test('stock, next dose and Care read the two episodes as one course', async () => {
  const { journal } = await journalWithBuiltIns();
  const oldId = await journal.regimen.upsertEpisode({
    drug: 'estradiol', ester: null, dose: 2, doseUnit: 'mg', route: 'oral', interval: 'daily',
    startEpochDay: today - 30, endEpochDay: null, endReason: null
  });
  await journal.doses.upsertSchedule({
    episodeId: oldId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 1,
    doseAmounts: null, autoLogFromEpochDay: null
  });
  await journal.stock.upsertEntry({ drug: 'estradiol', quantity: 30, unit: 'pills', recordedEpochDay: today - 10 });
  // Four days taken before the change, one after it; none of them names its drug.
  for (const day of [today - 6, today - 5, today - 4, today - 3, today - 1]) {
    await journal.doses.upsertDose({ timestamp: startOfDayTimestamp(day), route: 'oral', dose: 2, doseUnit: 'mg' });
  }
  const newId = await journal.regimen.changeDose({
    fromEpisodeId: oldId,
    episode: {
      drug: 'estradiol', ester: null, dose: 3, doseUnit: 'mg', route: 'oral', interval: 'daily',
      startEpochDay: today - 2, endEpochDay: null, endReason: null
    }
  });

  const care = await readCare(journal, today);
  assert.equal(care.lanes.length, 1, 'one lane for the one drug');
  assert.equal(care.lanes[0].episode.id, newId);
  assert.equal(care.lanes[0].takingSinceEpochDay, today - 30);
  assert.equal(care.lanes[0].lastDoseEpochDay, today - 1);
  assert.equal(care.lanes[0].nextDoseEpochDay, today, 'the new episode carries the schedule, so today is still expected');
  assert.equal(care.stockExcludedDoses, 0, 'no dose is left unattributed by the change');
  // Every dose is in the stock count, from either side of the change.
  assert.equal(care.stock.find((row) => row.entry.drug === 'estradiol')!.projection.remaining, 25);
  assert.equal(care.lanes[0].doseTotals[0].total, 10);
});

test('a drug whose dose changed keeps its lane where the course began', async () => {
  const { journal } = await journalWithBuiltIns();
  const first = await journal.regimen.upsertEpisode({
    drug: 'estradiol', ester: null, dose: 2, doseUnit: 'mg', route: 'oral', interval: 'daily',
    startEpochDay: today - 30, endEpochDay: null, endReason: null
  });
  await journal.regimen.upsertEpisode({
    drug: 'progesterone', ester: null, dose: 100, doseUnit: 'mg', route: 'oral', interval: 'daily',
    startEpochDay: today - 10, endEpochDay: null, endReason: null
  });
  await journal.regimen.changeDose({
    fromEpisodeId: first,
    episode: {
      drug: 'estradiol', ester: null, dose: 3, doseUnit: 'mg', route: 'oral', interval: 'daily',
      startEpochDay: today - 1, endEpochDay: null, endReason: null
    }
  });
  const care = await readCare(journal, today);
  assert.deepEqual(care.lanes.map((lane) => lane.episode.drug), ['estradiol', 'progesterone']);
});

test('a backdated change keeps doses already auto-logged and writes no second dose for those days', async () => {
  const { journal } = await journalWithBuiltIns();
  const words = [{ value: 'im' as const, label: 'im' }];
  const oldId = await journal.regimen.upsertEpisode({
    drug: 'estradiol', ester: null, dose: 4, doseUnit: 'mg', route: 'im', interval: 'daily',
    startEpochDay: today - 30, endEpochDay: null, endReason: null
  });
  await journal.doses.upsertSchedule({
    episodeId: oldId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 1,
    doseAmounts: [{ dose: 4, doseUnit: 'mg' }], autoLogFromEpochDay: today - 10
  });
  assert.equal(await journal.doses.autoLogDueDoses(today, words), 10);

  const newId = await journal.regimen.changeDose({
    fromEpisodeId: oldId,
    episode: {
      drug: 'estradiol', ester: null, dose: 6, doseUnit: 'mg', route: 'im', interval: 'daily',
      startEpochDay: today - 3, endEpochDay: null, endReason: null
    }
  });
  assert.equal(await journal.doses.autoLogDueDoses(today, words), 0, 'every past day already has its dose');

  const doses = await journal.doses.getDoses(today - 10, today);
  const perDay = new Map<number, number[]>();
  for (const dose of doses) {
    const day = Math.floor((dose.timestamp - startOfDayTimestamp(today - 10)) / 86_400_000) + today - 10;
    perDay.set(day, [...(perDay.get(day) ?? []), dose.dose]);
  }
  for (const [day, amounts] of perDay) assert.deepEqual(amounts, [4], `day ${day - today}: one dose, at the amount it was logged at`);
  assert.equal(perDay.size, 10);
  // From here on the new episode's schedule writes at the new dose.
  assert.equal(await journal.doses.autoLogDueDoses(today + 1, words), 1);
  const [tomorrow] = (await journal.doses.getDoses(today, today)).filter((d) => d.autoLogSlot?.episodeId === newId);
  assert.equal(tomorrow.dose, 6);
});

test('undoing a backdated change gives the auto-logged doses back to the old episode', async () => {
  const driver = await migratedDb();
  const files = fakeFileStore();
  const journal = openJournal(driver, files);
  const words = [{ value: 'im' as const, label: 'im' }];
  const oldId = await journal.regimen.upsertEpisode({
    drug: 'estradiol', ester: null, dose: 4, doseUnit: 'mg', route: 'im', interval: 'daily',
    startEpochDay: today - 30, endEpochDay: null, endReason: null
  });
  await journal.doses.upsertSchedule({
    episodeId: oldId, recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 1,
    doseAmounts: [{ dose: 4, doseUnit: 'mg' }], autoLogFromEpochDay: today - 5
  });
  await journal.doses.autoLogDueDoses(today, words);
  const before = await journal.doses.getDoses(today - 5, today);
  const deletion = await captureDelete(driver, files, openJournal, (j) => change(j, oldId, today - 3));
  await deletion.undo();
  assert.deepEqual(await journal.doses.getDoses(today - 5, today), before);
});
