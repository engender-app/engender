import { test } from 'vitest';
import assert from 'node:assert/strict';
import { doseDays, DOSE_DAYS_REACH, type DoseDayKind } from './doseDays';
import { startOfDayTimestamp } from './epochDay';
import type { DoseEvent, DosePause, DoseSchedule, RegimenEpisode } from './types';

const TODAY = 20000;

function episode(overrides: Partial<RegimenEpisode> = {}): RegimenEpisode {
  return {
    id: 'ep-1',
    drug: 'estradiol',
    drugClass: 'hrt',
    ester: null,
    dose: 4,
    doseUnit: 'mg',
    route: 'im',
    interval: 'weekly',
    startEpochDay: TODAY - 100,
    endEpochDay: null,
    endReason: null,
    ...overrides
  };
}

function dose(epochDay: number, overrides: Partial<DoseEvent> = {}): DoseEvent {
  return {
    id: `d-${epochDay}`,
    timestamp: startOfDayTimestamp(epochDay) + 9 * 3600000,
    dose: 4,
    doseUnit: 'mg',
    route: 'im',
    injectionSite: null,
    vehicle: null,
    status: 'taken',
    scheduled: null,
    drug: 'estradiol',
    ...overrides
  } as DoseEvent;
}

function schedule(overrides: Partial<DoseSchedule> = {}): DoseSchedule {
  return {
    id: 's-1',
    episodeId: 'ep-1',
    recurrence: { kind: 'everyNDays', everyNDays: 7 },
    dosesPerDay: 1,
    doseAmounts: null,
    ...overrides
  } as DoseSchedule;
}

/** The window's kinds keyed by distance from today, leaving out days with none. */
function kinds(days: ReturnType<typeof doseDays>): Record<number, DoseDayKind> {
  const out: Record<number, DoseDayKind> = {};
  for (const day of days.days) if (day.kind !== null) out[day.epochDay - TODAY] = day.kind;
  return out;
}

const everyDay = schedule({ recurrence: { kind: 'everyNDays', everyNDays: 1 } });
const pausesNone: DosePause[] = [];

test('the window is a week either side of today, one entry per day', () => {
  const days = doseDays(episode(), [episode()], null, [], pausesNone, TODAY, null, null);
  assert.equal(DOSE_DAYS_REACH, 7);
  assert.deepEqual(days.days.map((d) => d.epochDay - TODAY), [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7]);
});

test('a weekly schedule: last week logged, today next', () => {
  const ep = episode({ startEpochDay: TODAY - 14 });
  const days = doseDays(ep, [ep], schedule(), [dose(TODAY - 7)], pausesNone, TODAY, TODAY, null);
  assert.deepEqual(kinds(days), { [-7]: 'logged', 0: 'next' });
  assert.deepEqual(days.passedDays, []);
});

test('a daily schedule with two passed days that have nothing logged', () => {
  const ep = episode({ startEpochDay: TODAY - 30 });
  const logged = [-7, -6, -5, -4, -3].map((back) => dose(TODAY + back));
  const days = doseDays(ep, [ep], { ...everyDay }, logged, pausesNone, TODAY, TODAY, null);
  assert.deepEqual(kinds(days), { [-7]: 'logged', [-6]: 'logged', [-5]: 'logged', [-4]: 'logged', [-3]: 'logged', [-2]: 'passed', [-1]: 'passed', 0: 'next' });
  assert.deepEqual(days.passedDays, [TODAY - 2, TODAY - 1]);
});

test('a dose logged a day early fills its slot, so the slot day is not passed', () => {
  const ep = episode({ startEpochDay: TODAY - 20 });
  // Slots every 7 days from the episode start: TODAY - 20, -13, -6, +1.
  const days = doseDays(ep, [ep], schedule(), [dose(TODAY - 14), dose(TODAY - 7)], pausesNone, TODAY, TODAY + 1, null);
  assert.deepEqual(kinds(days), { [-7]: 'logged', 1: 'next' });
  assert.deepEqual(days.passedDays, []);
});

test('an unscheduled regimen still marks the days it was taken', () => {
  const ep = episode();
  const days = doseDays(ep, [ep], null, [dose(TODAY - 3), dose(TODAY)], pausesNone, TODAY, null, null);
  assert.deepEqual(kinds(days), { [-3]: 'logged', 0: 'logged' });
});

test('a skipped dose is not a logged day', () => {
  const ep = episode();
  const days = doseDays(ep, [ep], null, [dose(TODAY - 3, { status: 'skipped' })], pausesNone, TODAY, null, null);
  assert.deepEqual(kinds(days), {});
});

test('another drug’s doses do not mark this regimen', () => {
  const ep = episode();
  const other = episode({ id: 'ep-2', drug: 'sertraline', route: 'oral' });
  const days = doseDays(ep, [ep, other], null, [dose(TODAY - 2, { drug: 'sertraline', route: 'oral' })], pausesNone, TODAY, null, null);
  assert.deepEqual(kinds(days), {});
});

test('paused days are neither passed nor expected', () => {
  const ep = episode({ startEpochDay: TODAY - 30 });
  const pauses: DosePause[] = [{ id: 'p', episodeId: 'ep-1', startEpochDay: TODAY - 3, endEpochDay: TODAY - 1 } as DosePause];
  const days = doseDays(ep, [ep], { ...everyDay }, [-7, -6, -5, -4].map((back) => dose(TODAY + back)), pauses, TODAY, TODAY, null);
  assert.deepEqual(kinds(days), { [-7]: 'logged', [-6]: 'logged', [-5]: 'logged', [-4]: 'logged', 0: 'next' });
  assert.deepEqual(days.passedDays, []);
});

test('a next dose beyond the window draws no next day', () => {
  const ep = episode({ startEpochDay: TODAY - 20 });
  const monthly = schedule({ recurrence: { kind: 'everyNDays', everyNDays: 28 } });
  const days = doseDays(ep, [ep], monthly, [dose(TODAY - 20)], pausesNone, TODAY, TODAY + 8, null);
  assert.deepEqual(kinds(days), {});
});

test('a last dose before the window and a next dose after it are each said at its edge', () => {
  // A 12-weekly injection: nothing in the fifteen days, both doses outside them.
  const ep = episode({ startEpochDay: TODAY - 200 });
  const days = doseDays(ep, [ep], null, [dose(TODAY - 40)], pausesNone, TODAY, TODAY + 44, TODAY - 40);
  assert.deepEqual(kinds(days), {});
  assert.deepEqual(days.beyond, { earlier: true, later: true });
});

test('a dose inside the window needs no edge', () => {
  const ep = episode({ startEpochDay: TODAY - 20 });
  const days = doseDays(ep, [ep], schedule(), [dose(TODAY - 7)], pausesNone, TODAY, TODAY, TODAY - 7);
  assert.deepEqual(days.beyond, { earlier: false, later: false });
});

test('a regimen with nothing logged yet has no earlier edge', () => {
  const ep = episode({ startEpochDay: TODAY - 1 });
  const days = doseDays(ep, [ep], null, [], pausesNone, TODAY, TODAY + 10, null);
  assert.deepEqual(days.beyond, { earlier: false, later: true });
});

test('a day with a logged dose stays logged even when another slot that day is open', () => {
  const ep = episode({ startEpochDay: TODAY - 10 });
  const twice = schedule({ recurrence: { kind: 'everyNDays', everyNDays: 1 }, dosesPerDay: 2 });
  const days = doseDays(ep, [ep], twice, [dose(TODAY - 1)], pausesNone, TODAY, TODAY, null);
  assert.equal(kinds(days)[-1], 'logged');
  assert.ok(!days.passedDays.includes(TODAY - 1), 'a day with a dose is not listed as nothing logged');
});

test('days before the regimen started are not passed', () => {
  const ep = episode({ startEpochDay: TODAY - 2 });
  const days = doseDays(ep, [ep], { ...everyDay }, [], pausesNone, TODAY, TODAY, null);
  assert.deepEqual(kinds(days), { [-2]: 'passed', [-1]: 'passed', 0: 'next' });
});

test('a logged day names its dose, the latest of the day when there are several, so a square opens that record', () => {
  const ep = episode();
  const morning = dose(TODAY - 2, { id: 'morning' });
  const evening = dose(TODAY - 2, { id: 'evening', timestamp: startOfDayTimestamp(TODAY - 2) + 20 * 3600000 });
  const skipped = dose(TODAY - 2, { id: 'skipped', status: 'skipped', timestamp: startOfDayTimestamp(TODAY - 2) + 22 * 3600000 });
  const days = doseDays(ep, [ep], null, [evening, skipped, morning], pausesNone, TODAY, TODAY + 3, TODAY - 2);
  const byDay = new Map(days.days.map((day) => [day.epochDay - TODAY, day.doseId]));
  assert.equal(byDay.get(-2), 'evening');
  assert.equal(byDay.get(-1), null, 'a day with no dose names none');
  assert.equal(byDay.get(3), null, 'the next dose names none');
});
