import { describe, expect, it } from 'vitest';
import { dayStepTargets, earliestDay } from './dayStep';

const TODAY = 20700;
const FIRST = 20600;

describe('dayStepTargets: the calendar days a day screen steps to', () => {
  it('steps to the calendar day on either side, empty or not', () => {
    expect(dayStepTargets({ epochDay: 20650, today: TODAY, firstEpochDay: FIRST, nextHasSomething: false })).toEqual({
      previous: 20649,
      next: 20651
    });
  });

  it('stops going back on the first entry day, and does not step at all with no entries', () => {
    expect(dayStepTargets({ epochDay: FIRST, today: TODAY, firstEpochDay: FIRST, nextHasSomething: false }).previous).toBeNull();
    expect(dayStepTargets({ epochDay: FIRST - 3, today: TODAY, firstEpochDay: FIRST, nextHasSomething: false }).previous).toBeNull();
    expect(dayStepTargets({ epochDay: 20650, today: TODAY, firstEpochDay: null, nextHasSomething: false }).previous).toBeNull();
  });

  it('stops at today unless the day after has something expected on it', () => {
    expect(dayStepTargets({ epochDay: TODAY - 1, today: TODAY, firstEpochDay: FIRST, nextHasSomething: false }).next).toBe(TODAY);
    expect(dayStepTargets({ epochDay: TODAY, today: TODAY, firstEpochDay: FIRST, nextHasSomething: false }).next).toBeNull();
    expect(dayStepTargets({ epochDay: TODAY, today: TODAY, firstEpochDay: FIRST, nextHasSomething: true }).next).toBe(TODAY + 1);
    expect(dayStepTargets({ epochDay: TODAY + 1, today: TODAY, firstEpochDay: FIRST, nextHasSomething: false }).next).toBeNull();
  });

  it('keeps stepping back from a future day', () => {
    expect(dayStepTargets({ epochDay: TODAY + 2, today: TODAY, firstEpochDay: FIRST, nextHasSomething: false }).previous).toBe(TODAY + 1);
  });
});

describe('earliestDay: where the journal begins', () => {
  it('takes the earliest first day, so a dose or milestone before the first entry is reachable', () => {
    expect(earliestDay([20600, 20590, null, 20650])).toBe(20590);
    const first = earliestDay([20600, 20590]);
    expect(dayStepTargets({ epochDay: 20595, today: TODAY, firstEpochDay: first, nextHasSomething: false }).previous).toBe(20594);
    expect(dayStepTargets({ epochDay: 20590, today: TODAY, firstEpochDay: first, nextHasSomething: false }).previous).toBeNull();
  });

  it('is null when no kind of record has a day', () => {
    expect(earliestDay([null, undefined])).toBeNull();
    expect(earliestDay([])).toBeNull();
  });
});
