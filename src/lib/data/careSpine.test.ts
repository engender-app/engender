import { test } from 'vitest';
import assert from 'node:assert/strict';
import { lastLoggedDoseDay, nextExpectedSlot, railEpisodes, scheduleDoseFacts, SPINE_FORWARD_DAYS } from './careSpine';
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
    drug: null,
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

/* Which order the regimens are drawn in */

test('every running episode gets a lane, oldest first', () => {
  const curve = episode({ id: 'ep-curve', drug: 'estradiol', startEpochDay: TODAY - 10 });
  const other = episode({ id: 'ep-other', drug: 'sertraline', startEpochDay: TODAY - 300 });
  assert.deepEqual(
    railEpisodes([other, curve]).map((e) => e.id),
    ['ep-other', 'ep-curve']
  );
});

test('two hormone episodes both get a lane rather than cancelling each other out', () => {
  const first = episode({ id: 'ep-1', drug: 'estradiol', startEpochDay: TODAY - 400 });
  const second = episode({ id: 'ep-2', drug: 'testosterone', startEpochDay: TODAY - 40 });
  assert.deepEqual(
    railEpisodes([second, first]).map((e) => e.id),
    ['ep-1', 'ep-2'],
    'the older episode is drawn first; neither is primary'
  );
});

test('one active episode of any drug is one lane', () => {
  const solo = episode({ drug: 'sertraline' });
  assert.deepEqual(railEpisodes([solo]), [solo]);
});

test('no active episode is no lane', () => {
  assert.deepEqual(railEpisodes([]), []);
});

test('lanes of the same class read oldest first', () => {
  const young = episode({ id: 'ep-young', drug: 'Sertraline', startEpochDay: TODAY - 50 });
  const old = episode({ id: 'ep-old', drug: 'Progesterone', startEpochDay: TODAY - 300 });
  assert.deepEqual(
    railEpisodes([young, old]).map((e) => e.id),
    ['ep-old', 'ep-young']
  );
});

/* The two facts Care reads off the dose log */

test('the last logged dose is the most recent one that happened', () => {
  assert.equal(lastLoggedDoseDay([dose(TODAY - 9), dose(TODAY - 2)]), TODAY - 2);
});

test('a skipped dose is not a dose that happened', () => {
  assert.equal(lastLoggedDoseDay([dose(TODAY - 9), dose(TODAY - 2, { status: 'skipped' })]), TODAY - 9);
});

test('no doses is no last dose', () => {
  assert.equal(lastLoggedDoseDay([]), null);
});

test('the next expected slot is the first one nothing is logged against', () => {
  const slot = nextExpectedSlot(schedule(), TODAY - 14, [], [], TODAY);
  assert.equal(slot?.epochDay, TODAY);
});

test("today's slot already logged moves the next one on", () => {
  const slot = nextExpectedSlot(schedule(), TODAY - 14, [dose(TODAY)], [], TODAY);
  assert.equal(slot?.epochDay, TODAY + 7);
});

test('a pause covering the next slot skips past it', () => {
  const pause: DosePause = {
    id: 'p-1',
    episodeId: 'ep-1',
    startEpochDay: TODAY,
    endEpochDay: TODAY + 1,
    reason: 'planned'
  };
  const slot = nextExpectedSlot(schedule(), TODAY - 14, [], [pause], TODAY);
  assert.equal(slot?.epochDay, TODAY + 7);
});

test('a rhythm whose next slot is past the rail has no next slot to show', () => {
  const slot = nextExpectedSlot(
    schedule({ recurrence: { kind: 'everyNDays', everyNDays: SPINE_FORWARD_DAYS + 30 } }),
    TODAY - 1,
    [],
    [],
    TODAY
  );
  assert.equal(slot, null);
});

/* One episode's own last and next dose, scoped so an unrelated concurrent
   schedule cannot bleed into either reading */

test('a dose from an earlier episode of the same drug still counts as the last one', () => {
  const oldRow = episode({ id: 'ep-old', drug: 'estradiol', startEpochDay: TODAY - 200, endEpochDay: TODAY - 50 });
  const currentRow = episode({ id: 'ep-current', drug: 'estradiol', startEpochDay: TODAY - 49 });
  const doses = [dose(TODAY - 60)]; // logged while ep-old was the active row
  const facts = scheduleDoseFacts(currentRow, [oldRow, currentRow], null, doses, [], TODAY);
  assert.equal(facts.lastDoseEpochDay, TODAY - 60);
});

/* The one edge the drug-name scoping reads differently to the whole-log scan it replaced: a
   dose logged before any episode covered it at all (nothing running yet, or an episode
   later deleted from under it). The old, unfiltered read counted it regardless;
   attributeDrug has nothing to attribute it to and drops it. A deliberate, documented
   narrowing, not an oversight - a dose with no regimen covering it has nothing to say about
   that regimen's rail. */
test('a dose predating any episode does not count as that episode’s last one', () => {
  const solo = episode({ startEpochDay: TODAY - 10 });
  const facts = scheduleDoseFacts(solo, [solo], null, [dose(TODAY - 20)], [], TODAY);
  assert.equal(facts.lastDoseEpochDay, null, 'the dose predates the only episode there is, so it attributes to nothing');
});

test("a concurrent unrelated schedule's dose does not become this episode's last dose", () => {
  const curve = episode({ id: 'ep-curve', drug: 'estradiol' });
  const other = episode({ id: 'ep-other', drug: 'sertraline', dose: 50, doseUnit: 'mg', route: 'oral' });
  const doses = [
    dose(TODAY - 1, { drug: 'estradiol' }),
    dose(TODAY, { drug: 'sertraline' })
  ];
  const facts = scheduleDoseFacts(curve, [curve, other], null, doses, [], TODAY);
  assert.equal(facts.lastDoseEpochDay, TODAY - 1, 'today’s dose was the other drug, not this one');
});

test('no schedule for an episode means no next dose, but last dose still reads', () => {
  const solo = episode();
  const facts = scheduleDoseFacts(solo, [solo], null, [dose(TODAY - 3)], [], TODAY);
  assert.deepEqual(facts, { lastDoseEpochDay: TODAY - 3, lastDoseId: `d-${TODAY - 3}`, nextDoseEpochDay: null });
});

test("next dose still asks doseSchedule.ts's own arithmetic, scoped to this episode's id", () => {
  const solo = episode({ startEpochDay: TODAY - 14 });
  const facts = scheduleDoseFacts(solo, [solo], schedule(), [], [], TODAY);
  assert.equal(facts.nextDoseEpochDay, TODAY);
});
