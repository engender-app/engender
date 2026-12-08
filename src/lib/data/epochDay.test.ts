/* Epoch-day round-trip check (ADR-0001), replacing the old plain-Node
   script now that the harness exists. Run under both
   timezones to catch UTC-anchored regressions:

     TZ=America/Los_Angeles npm test -- epochDay
     TZ=Europe/Warsaw npm test -- epochDay

   The LA case is the regression ADR-0001 exists for: west of UTC, a
   UTC-anchored day calculation renders the previous calendar day. */
import { test, expect } from 'vitest';
import {
  todayEpochDay,
  msUntilNextLocalMidnight,
  epochDayFromLocalDate,
  epochDayFromCalendarDate,
  localDateFromEpochDay,
  epochDayFromTimestamp,
  startOfDayTimestamp,
  epochDayFromDateInputValue,
  dateInputValueFromEpochDay,
  epochDayFromParam,
  isStorableEpochDay,
  epochDayFromDateInputValueOrToday,
  dayRangeStartMax,
  dayRangeEndMin,
  calendarDuration,
  durationParts,
  crossesCalendarYear,
  anniversaryYears,
  customInclusiveRange,
  epochDayMonthsAgo,
  nextAnniversaryEpochDay,
  ongoingWindowRange,
  previousCalendarMonthRange,
  previousCalendarWeekRange,
  previousCalendarYearRange,
  relativeDayFromToday,
  yearToDateRange
} from './epochDay.ts';

const tz = process.env.TZ ?? '(system default)';

test(`epochDayFromLocalDate(2024-01-01) is 19723 under TZ=${tz}`, () => {
  // Known-good literal, independent of the implementation: 2024-01-01 is
  // epoch day 19723 (1704067200000ms UTC / 86400000ms per day).
  expect(epochDayFromLocalDate(new Date(2024, 0, 1))).toBe(19723);
});

test.for([
  new Date(2024, 0, 15, 0, 0, 0),
  new Date(2024, 0, 15, 22, 0, 0),
  new Date(2024, 0, 15, 23, 59, 59)
])(`round-trip holds regardless of time-of-day under TZ=${tz}`, (d) => {
  const back = localDateFromEpochDay(epochDayFromLocalDate(d));
  expect([back.getFullYear(), back.getMonth(), back.getDate()]).toEqual([
    d.getFullYear(),
    d.getMonth(),
    d.getDate()
  ]);
});

test(`localDateFromEpochDay(todayEpochDay()) matches the device's calendar date under TZ=${tz}`, () => {
  const now = new Date();
  const local = localDateFromEpochDay(todayEpochDay());
  expect([local.getFullYear(), local.getMonth(), local.getDate()]).toEqual([
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ]);
});

test(`epochDayFromTimestamp round-trips with epochDayFromLocalDate under TZ=${tz}`, () => {
  const d = new Date(2024, 5, 10, 23, 30);
  expect(epochDayFromTimestamp(d.getTime())).toBe(epochDayFromLocalDate(d));
});

for (const [zone, month, day] of [
  ['Europe/Warsaw', 2, 31],
  ['America/Los_Angeles', 2, 10]
] as const) {
  test(`startOfDayTimestamp spans 23 hours across spring forward in ${zone}`, () => {
    const originalTz = process.env.TZ;
    process.env.TZ = zone;
    try {
      const springForward = epochDayFromLocalDate(new Date(2024, month, day));
      const before = startOfDayTimestamp(springForward);
      const after = startOfDayTimestamp(springForward + 1);
      expect(after - before).toBe(23 * 3600000);
    } finally {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
    }
  });
}

test(`startOfDayTimestamp spans a full 86400000ms on an ordinary day under TZ=${tz}`, () => {
  const day = epochDayFromLocalDate(new Date(2024, 6, 15));
  expect(startOfDayTimestamp(day + 1) - startOfDayTimestamp(day)).toBe(86400000);
});

test(`epochDayFromDateInputValue round-trips with dateInputValueFromEpochDay under TZ=${tz}`, () => {
  const day = epochDayFromLocalDate(new Date(2024, 2, 1));
  expect(dateInputValueFromEpochDay(day)).toBe('2024-03-01');
  expect(epochDayFromDateInputValue('2024-03-01')).toBe(day);
});

test(`epochDayFromDateInputValue returns null for the empty string under TZ=${tz}`, () => {
  expect(epochDayFromDateInputValue('')).toBeNull();
});

/* 16 call sites each decided by hand what an unreadable date means - 15 answered "today",
   one answered null. This is that one answer, written down once. */
test(`epochDayFromDateInputValueOrToday falls back to today for the empty string under TZ=${tz}`, () => {
  expect(epochDayFromDateInputValueOrToday('')).toBe(todayEpochDay());
});

test(`epochDayFromDateInputValueOrToday passes a real value through under TZ=${tz}`, () => {
  const day = epochDayFromLocalDate(new Date(2024, 2, 1));
  expect(epochDayFromDateInputValueOrToday('2024-03-01')).toBe(day);
});

/* Four screens (clinician summary, photo export, search, wrapped) each hand-wrote the same
   two-ended range - start can't run past end, end can't run before start. This is that
   pair, written once. */
test(`dayRangeStartMax lets an empty end field mean "no upper bound" under TZ=${tz}`, () => {
  expect(dayRangeStartMax('')).toBeUndefined();
});

test(`dayRangeStartMax caps the start field at the end field's value under TZ=${tz}`, () => {
  expect(dayRangeStartMax('2024-03-01')).toBe('2024-03-01');
});

test(`dayRangeEndMin lets an empty start field mean "no lower bound" under TZ=${tz}`, () => {
  expect(dayRangeEndMin('')).toBeUndefined();
});

test(`dayRangeEndMin floors the end field at the start field's value under TZ=${tz}`, () => {
  expect(dayRangeEndMin('2024-03-01')).toBe('2024-03-01');
});

test(`calendarDuration never carries a 364-day gap as 12 months under TZ=${tz}`, () => {
  const from = epochDayFromLocalDate(new Date(2023, 0, 1));
  const to = epochDayFromLocalDate(new Date(2023, 11, 31)); // 364 days later
  expect(calendarDuration(from, to)).toEqual({ years: 0, months: 11, days: 30 });
});

test(`calendarDuration puts a 421-day gap at 1 year, not 14 months, under TZ=${tz}`, () => {
  const from = epochDayFromLocalDate(new Date(2023, 0, 1));
  const to = from + 421;
  const d = calendarDuration(from, to);
  expect(d.years).toBe(1);
  expect(d.months).toBeLessThanOrEqual(11);
});

test(`calendarDuration.months is always 0-11 regardless of gap length under TZ=${tz}`, () => {
  const from = epochDayFromLocalDate(new Date(2020, 0, 1));
  for (const gap of [10, 100, 364, 365, 400, 421, 1000, 3000]) {
    const { months } = calendarDuration(from, from + gap);
    expect(months).toBeGreaterThanOrEqual(0);
    expect(months).toBeLessThanOrEqual(11);
  }
});

/* durationParts is the one place the "largest one or two units" rule lives:
fmtDuration renders it as words, and a letter's countdown
   draws the same parts as numbers on blocks. Two renderings of one rule, so
   a card and a sentence about the same gap can never disagree. */
test(`durationParts gives years and months for a gap over a year under TZ=${tz}`, () => {
  expect(durationParts({ years: 4, months: 11, days: 6 })).toEqual([
    { n: 4, unit: 'years' },
    { n: 11, unit: 'months' }
  ]);
});

test(`durationParts drops a zero second unit rather than showing it under TZ=${tz}`, () => {
  expect(durationParts({ years: 2, months: 0, days: 9 })).toEqual([{ n: 2, unit: 'years' }]);
});

test(`durationParts stops at months, never months and days, under TZ=${tz}`, () => {
  expect(durationParts({ years: 0, months: 1, days: 14 })).toEqual([{ n: 1, unit: 'months' }]);
});

test(`durationParts falls to days under a month, zero included, under TZ=${tz}`, () => {
  expect(durationParts({ years: 0, months: 0, days: 12 })).toEqual([{ n: 12, unit: 'days' }]);
  expect(durationParts({ years: 0, months: 0, days: 0 })).toEqual([{ n: 0, unit: 'days' }]);
});

test(`durationParts never returns more than two parts, over every gap, under TZ=${tz}`, () => {
  const from = epochDayFromLocalDate(new Date(2020, 0, 1));
  for (let gap = 0; gap <= 4000; gap += 7) {
    const parts = durationParts(calendarDuration(from, from + gap));
    expect(parts.length).toBeGreaterThanOrEqual(1);
    expect(parts.length).toBeLessThanOrEqual(2);
  }
});

test(`calendarDuration is order-independent under TZ=${tz}`, () => {
  const a = epochDayFromLocalDate(new Date(2022, 3, 15));
  const b = epochDayFromLocalDate(new Date(2024, 6, 2));
  expect(calendarDuration(a, b)).toEqual(calendarDuration(b, a));
});

test(`nextAnniversaryEpochDay finds the milestone's calendar date every year, across a leap year, under TZ=${tz}`, () => {
  // A milestone set on 2023-03-01 (non-leap) is 366 days before its first
  // anniversary because 2024 is a leap year — the exact case the old
  // `% 365` check got wrong. The correct anniversary is still 2024-03-01.
  const milestone = epochDayFromLocalDate(new Date(2023, 2, 1));
  const today = epochDayFromLocalDate(new Date(2024, 2, 1));
  expect(nextAnniversaryEpochDay(milestone, today)).toBe(today);
});

test(`nextAnniversaryEpochDay rolls to next year once this year's date has passed, under TZ=${tz}`, () => {
  const milestone = epochDayFromLocalDate(new Date(2023, 2, 1));
  const today = epochDayFromLocalDate(new Date(2024, 2, 2));
  const next = nextAnniversaryEpochDay(milestone, today);
  expect(localDateFromEpochDay(next).getFullYear()).toBe(2025);
  expect(localDateFromEpochDay(next).getMonth()).toBe(2);
  expect(localDateFromEpochDay(next).getDate()).toBe(1);
});

test(`nextAnniversaryEpochDay finds this year's date when it is still ahead, under TZ=${tz}`, () => {
  const milestone = epochDayFromLocalDate(new Date(2023, 2, 1));
  const today = epochDayFromLocalDate(new Date(2024, 1, 15));
  expect(nextAnniversaryEpochDay(milestone, today)).toBe(epochDayFromLocalDate(new Date(2024, 2, 1)));
});

test(`a 29 February milestone keeps its anniversary on the 28th in a common year, under TZ=${tz}`, () => {
  // Rolling the date forward would put it on 1 March, which is a different
  // day of a different month and belongs to whatever was logged then. The
  // rule is that an anniversary is never skipped and never moves month.
  const milestone = epochDayFromLocalDate(new Date(2024, 1, 29));
  const feb28 = epochDayFromLocalDate(new Date(2025, 1, 28));

  expect(nextAnniversaryEpochDay(milestone, epochDayFromLocalDate(new Date(2025, 0, 1)))).toBe(feb28);
  expect(nextAnniversaryEpochDay(milestone, feb28)).toBe(feb28);
  // The day after, this year's anniversary is behind us rather than ahead.
  expect(nextAnniversaryEpochDay(milestone, feb28 + 1)).toBe(epochDayFromLocalDate(new Date(2026, 1, 28)));
  // And in the next leap year it is back on the 29th.
  expect(nextAnniversaryEpochDay(milestone, epochDayFromLocalDate(new Date(2028, 0, 1)))).toBe(
    epochDayFromLocalDate(new Date(2028, 1, 29))
  );
});

test(`anniversaryYears counts the anniversaries that have arrived, under TZ=${tz}`, () => {
  const milestone = epochDayFromLocalDate(new Date(2023, 2, 1));

  expect(anniversaryYears(milestone, epochDayFromLocalDate(new Date(2024, 1, 29)))).toBe(0);
  expect(anniversaryYears(milestone, epochDayFromLocalDate(new Date(2024, 2, 1)))).toBe(1);
  expect(anniversaryYears(milestone, epochDayFromLocalDate(new Date(2026, 2, 1)))).toBe(3);
});

test(`a 29 February milestone reads as a whole year old on its 28 February anniversary, under TZ=${tz}`, () => {
  // 2025-02-28 is 365 days after 2024-02-29. The anniversary clamps to the
  // 28th, and the gap clamps the same way, so the
  // two agree that a whole year has passed rather than the gap reading a
  // day short of it.
  const milestone = epochDayFromLocalDate(new Date(2024, 1, 29));
  const feb28 = epochDayFromLocalDate(new Date(2025, 1, 28));

  expect(calendarDuration(milestone, feb28)).toEqual({ years: 1, months: 0, days: 0 });
  expect(anniversaryYears(milestone, feb28)).toBe(1);
  expect(anniversaryYears(milestone, feb28 - 1)).toBe(0);
});

test(`epochDayMonthsAgo steps back whole calendar months under TZ=${tz}`, () => {
  const today = epochDayFromLocalDate(new Date(2026, 7, 20)); // 20 August 2026

  expect(epochDayMonthsAgo(today, 1)).toBe(epochDayFromLocalDate(new Date(2026, 6, 20)));
  expect(epochDayMonthsAgo(today, 6)).toBe(epochDayFromLocalDate(new Date(2026, 1, 20)));
  expect(epochDayMonthsAgo(today, 12)).toBe(epochDayFromLocalDate(new Date(2025, 7, 20)));
});

test(`epochDayMonthsAgo clamps a day-of-month that doesn't exist in the target month, under TZ=${tz}`, () => {
  // 31 October minus one month is 30 September, not 1 November via rollover.
  const oct31 = epochDayFromLocalDate(new Date(2026, 9, 31));
  expect(epochDayMonthsAgo(oct31, 1)).toBe(epochDayFromLocalDate(new Date(2026, 8, 30)));

  // A year back from 29 February in a leap year lands on 28 February.
  const feb29 = epochDayFromLocalDate(new Date(2024, 1, 29));
  expect(epochDayMonthsAgo(feb29, 12)).toBe(epochDayFromLocalDate(new Date(2023, 1, 28)));
});

test(`previousCalendarMonthRange covers a leap February under TZ=${tz}`, () => {
  const range = previousCalendarMonthRange(epochDayFromLocalDate(new Date(2024, 2, 15)));
  expect(range.year).toBe(2024);
  expect(range.month).toBe(1);
  expect(range.start).toBe(epochDayFromLocalDate(new Date(2024, 1, 1)));
  expect(range.end).toBe(epochDayFromLocalDate(new Date(2024, 1, 29)));
});

test(`previousCalendarMonthRange crosses the year boundary in January under TZ=${tz}`, () => {
  const range = previousCalendarMonthRange(epochDayFromLocalDate(new Date(2024, 0, 10)));
  expect(range.year).toBe(2023);
  expect(range.month).toBe(11);
  expect(range.start).toBe(epochDayFromLocalDate(new Date(2023, 11, 1)));
  expect(range.end).toBe(epochDayFromLocalDate(new Date(2023, 11, 31)));
});

/* Monday-first, because the calendar heat-map already is (HeatMap.svelte
   pads its grid with `(getUTCDay() + 6) % 7`), and a weekly wrapped that
   started its week on a Sunday would cover a different seven days than the
   strip the same person reads on Home. */
test(`previousCalendarWeekRange is the Monday-to-Sunday week before this one, asked from midweek, under TZ=${tz}`, () => {
  // Thursday 13 August 2026.
  const range = previousCalendarWeekRange(epochDayFromLocalDate(new Date(2026, 7, 13)));
  expect(range.start).toBe(epochDayFromLocalDate(new Date(2026, 7, 3))); // Monday
  expect(range.end).toBe(epochDayFromLocalDate(new Date(2026, 7, 9))); // Sunday
});

test(`previousCalendarWeekRange asked on a Monday gives the week that ended yesterday under TZ=${tz}`, () => {
  // Monday 10 August 2026: the week just ended, so it is the whole answer.
  const monday = epochDayFromLocalDate(new Date(2026, 7, 10));
  const range = previousCalendarWeekRange(monday);
  expect(range.start).toBe(monday - 7);
  expect(range.end).toBe(monday - 1);
});

test(`previousCalendarWeekRange asked on a Sunday does not swallow the week it is in under TZ=${tz}`, () => {
  /* Sunday is the last day of its own week under Monday-first, and the
     off-by-one that a `getDay()`-based version makes: Sunday reads as day 0,
     which would put the week boundary a day late and hand back the six days
     the person is still living through. */
  const sunday = epochDayFromLocalDate(new Date(2026, 7, 9));
  const range = previousCalendarWeekRange(sunday);
  expect(range.start).toBe(sunday - 13);
  expect(range.end).toBe(sunday - 7);
});

/* Negative epoch days: a single `%` keeps the sign of its left operand, so
   before 1969-12-29 it returns a negative remainder and the range comes back
   as the week the day is still in. Unreachable through the app, which only
   ever asks about today - but this module is where every caller gets its
   epoch-day arithmetic, so the helper answers for its whole domain. */
test(`previousCalendarWeekRange still looks backwards on a pre-1970 Sunday under TZ=${tz}`, () => {
  const sunday = epochDayFromLocalDate(new Date(1969, 11, 28));
  const range = previousCalendarWeekRange(sunday);
  expect(range.end).toBeLessThan(sunday);
  expect(range.start).toBe(epochDayFromLocalDate(new Date(1969, 11, 15)));
  expect(range.end).toBe(epochDayFromLocalDate(new Date(1969, 11, 21)));
});

test(`previousCalendarWeekRange never covers the day it was asked about, over four years of days, under TZ=${tz}`, () => {
  const start = epochDayFromLocalDate(new Date(1968, 0, 1));
  for (let day = start; day < start + 1461; day++) {
    const range = previousCalendarWeekRange(day);
    expect(range.end).toBeLessThan(day);
    expect(range.end - range.start).toBe(6);
  }
});

test(`previousCalendarWeekRange spans seven days and crosses a year boundary under TZ=${tz}`, () => {
  // Friday 2 January 2026; the week before it starts in December.
  const range = previousCalendarWeekRange(epochDayFromLocalDate(new Date(2026, 0, 2)));
  expect(range.start).toBe(epochDayFromLocalDate(new Date(2025, 11, 22)));
  expect(range.end).toBe(epochDayFromLocalDate(new Date(2025, 11, 28)));
  expect(range.end - range.start).toBe(6);
});

test(`previousCalendarYearRange covers the leap year offered by a January recap under TZ=${tz}`, () => {
  const range = previousCalendarYearRange(epochDayFromLocalDate(new Date(2025, 0, 10)));
  expect(range.year).toBe(2024);
  expect(range.start).toBe(epochDayFromLocalDate(new Date(2024, 0, 1)));
  expect(range.end).toBe(epochDayFromLocalDate(new Date(2024, 11, 31)));
});

test(`ongoingWindowRange(7) includes today and the six days before under TZ=${tz}`, () => {
  const today = epochDayFromLocalDate(new Date(2026, 7, 13));
  expect(ongoingWindowRange(today, 7)).toEqual({ start: today - 6, end: today, days: 7 });
});

test(`ongoingWindowRange(30) stays inclusive under TZ=${tz}`, () => {
  const today = epochDayFromLocalDate(new Date(2026, 7, 13));
  const range = ongoingWindowRange(today, 30);
  expect(range.start).toBe(today - 29);
  expect(range.end).toBe(today);
  expect(range.days).toBe(30);
});

test(`ongoingWindowRange(90) stays inclusive under TZ=${tz}`, () => {
  const today = epochDayFromLocalDate(new Date(2026, 7, 13));
  const range = ongoingWindowRange(today, 90);
  expect(range.start).toBe(today - 89);
  expect(range.end).toBe(today);
  expect(range.days).toBe(90);
});

test(`yearToDateRange starts on local January 1 and ends on today under TZ=${tz}`, () => {
  const today = epochDayFromLocalDate(new Date(2026, 7, 13));
  expect(yearToDateRange(today)).toEqual({
    start: epochDayFromLocalDate(new Date(2026, 0, 1)),
    end: today,
    year: 2026
  });
});

test(`customInclusiveRange requires both boundaries under TZ=${tz}`, () => {
  const start = epochDayFromLocalDate(new Date(2026, 7, 1));
  const end = epochDayFromLocalDate(new Date(2026, 7, 13));
  expect(customInclusiveRange(null, end)).toBeNull();
  expect(customInclusiveRange(start, null)).toBeNull();
});

test(`customInclusiveRange keeps both inclusive boundaries, including today, under TZ=${tz}`, () => {
  const start = epochDayFromLocalDate(new Date(2026, 7, 1));
  const end = epochDayFromLocalDate(new Date(2026, 7, 13));
  expect(customInclusiveRange(start, end)).toEqual({ start, end });
});

test(`customInclusiveRange rejects reversed boundaries under TZ=${tz}`, () => {
  const start = epochDayFromLocalDate(new Date(2026, 7, 13));
  const end = epochDayFromLocalDate(new Date(2026, 7, 1));
  expect(customInclusiveRange(start, end)).toBeNull();
});

/* A chart's gutter writes the year on its ends only where the range crosses
   one. The lab results screen is what found this:
   its range is however long somebody has been having blood drawn, so a
   series running 22 June 2025 to 17 June 2026 drew "22 Jun" beside "17 Jun"
   and read as a chart running backwards. */
test(`crossesCalendarYear is false inside one year under TZ=${tz}`, () => {
  const from = epochDayFromLocalDate(new Date(2026, 0, 1));
  const to = epochDayFromLocalDate(new Date(2026, 11, 31));
  expect(crossesCalendarYear(from, to)).toBe(false);
});

test(`crossesCalendarYear is true across new year, even one day apart, under TZ=${tz}`, () => {
  const from = epochDayFromLocalDate(new Date(2025, 11, 31));
  const to = epochDayFromLocalDate(new Date(2026, 0, 1));
  expect(crossesCalendarYear(from, to)).toBe(true);
});

test(`crossesCalendarYear is true for the lab range that found it under TZ=${tz}`, () => {
  const from = epochDayFromLocalDate(new Date(2025, 5, 22));
  const to = epochDayFromLocalDate(new Date(2026, 5, 17));
  expect(crossesCalendarYear(from, to)).toBe(true);
});

/* .2: "in 0 days" and "in 1 days" - a reminder due today or tomorrow, or one already gone
   by, each got its own case instead of the general "in n days" clamped at zero. */
test(`relativeDayFromToday is today at zero days under TZ=${tz}`, () => {
  expect(relativeDayFromToday(100, 100)).toEqual({ kind: 'today' });
});

test(`relativeDayFromToday is tomorrow at one day out under TZ=${tz}`, () => {
  expect(relativeDayFromToday(101, 100)).toEqual({ kind: 'tomorrow' });
});

test(`relativeDayFromToday is "in" for two or more days out under TZ=${tz}`, () => {
  expect(relativeDayFromToday(112, 100)).toEqual({ kind: 'in', days: 12 });
});

test(`relativeDayFromToday is "passed" rather than clamped for a day already gone under TZ=${tz}`, () => {
  expect(relativeDayFromToday(97, 100)).toEqual({ kind: 'passed', days: 3 });
});

test(`relativeDayFromToday is "passed" with days: 1 for yesterday under TZ=${tz}`, () => {
  expect(relativeDayFromToday(99, 100)).toEqual({ kind: 'passed', days: 1 });
});


test('calendar fields count skipped local dates and avoid the year 0–99 remapping', () => {
  expect(epochDayFromCalendarDate(2011, 12, 30)).toBe(15338);
  expect(epochDayFromCalendarDate(1970, 1, 1)).toBe(0);
  expect(epochDayFromCalendarDate(0, 1, 1)).toBe(-719528);
  expect(epochDayFromCalendarDate(2025, 2, 29)).toBeNull();
  expect(epochDayFromCalendarDate(2024, 2, 29)).toBe(19782);
});

test('msUntilNextLocalMidnight lands on the next local midnight', () => {
  const now = new Date(2026, 9, 5, 23, 59, 30);
  expect(msUntilNextLocalMidnight(now)).toBe(30_000);
  const after = new Date(now.getTime() + msUntilNextLocalMidnight(now));
  expect(epochDayFromLocalDate(after)).toBe(epochDayFromLocalDate(now) + 1);
  expect(after.getHours()).toBe(0);
  const morning = new Date(2026, 9, 5, 0, 0, 0);
  expect(epochDayFromLocalDate(new Date(morning.getTime() + msUntilNextLocalMidnight(morning)))).toBe(epochDayFromLocalDate(morning) + 1);
});

test('calendar duration borrows across a year boundary and keeps exact-month zero days', () => {
  const day = (year: number, month: number, date: number) => epochDayFromCalendarDate(year, month, date)!;
  expect(calendarDuration(day(2025, 11, 20), day(2026, 1, 10))).toEqual({ years: 0, months: 1, days: 21 });
  expect(calendarDuration(day(2025, 12, 15), day(2026, 1, 15))).toEqual({ years: 0, months: 1, days: 0 });
  expect(calendarDuration(day(2025, 12, 31), day(2026, 1, 1))).toEqual({ years: 0, months: 0, days: 1 });
});

/* The old borrow added the length of the month before the end date once, so a start day
   longer than that month left days negative: 31 January to 1 March came out as 1 month and
   -2 days. a month from the 31st ends on the shorter month's last day, so 31 January + 1
   month is 28 or 29 February and 31 January to 1 March is 1 month 1 day. Every expected
   value below is worked by hand from that rule, not from the implementation. */
test('31 January to 1 March is 1 month 1 day, never negative days', () => {
  const day = (year: number, month: number, date: number) => epochDayFromCalendarDate(year, month, date)!;
  const d = calendarDuration(day(2026, 1, 31), day(2026, 3, 1));
  expect(d.days).toBeGreaterThanOrEqual(0);
  expect(d).toEqual({ years: 0, months: 1, days: 1 });
});

test.for([
  // The 29th, 30th and 31st into a common February (28 days).
  ['2026-01-29', '2026-02-28', { years: 0, months: 1, days: 0 }],
  ['2026-01-30', '2026-02-28', { years: 0, months: 1, days: 0 }],
  ['2026-01-31', '2026-02-28', { years: 0, months: 1, days: 0 }],
  ['2026-01-31', '2026-02-27', { years: 0, months: 0, days: 27 }],
  ['2026-01-29', '2026-03-01', { years: 0, months: 1, days: 1 }],
  ['2026-01-30', '2026-03-01', { years: 0, months: 1, days: 1 }],
  ['2026-01-31', '2026-03-02', { years: 0, months: 1, days: 2 }],
  ['2026-01-31', '2026-03-03', { years: 0, months: 1, days: 3 }],
  ['2026-01-31', '2026-03-31', { years: 0, months: 2, days: 0 }],
  // The same into a leap February (29 days).
  ['2028-01-29', '2028-02-29', { years: 0, months: 1, days: 0 }],
  ['2028-01-30', '2028-02-29', { years: 0, months: 1, days: 0 }],
  ['2028-01-31', '2028-02-29', { years: 0, months: 1, days: 0 }],
  ['2028-01-31', '2028-02-28', { years: 0, months: 0, days: 28 }],
  ['2028-01-29', '2028-03-01', { years: 0, months: 1, days: 1 }],
  ['2028-01-30', '2028-03-01', { years: 0, months: 1, days: 1 }],
  ['2028-01-31', '2028-03-01', { years: 0, months: 1, days: 1 }],
  // The 29th, 30th and 31st into a 30-day month. Only the 31st is missing
  // from April, so the 29th and 30th are controls the old code also got right.
  ['2026-03-29', '2026-04-30', { years: 0, months: 1, days: 1 }],
  ['2026-03-30', '2026-04-30', { years: 0, months: 1, days: 0 }],
  ['2026-03-30', '2026-05-01', { years: 0, months: 1, days: 1 }],
  ['2026-03-29', '2026-04-28', { years: 0, months: 0, days: 30 }],
  ['2026-03-31', '2026-04-30', { years: 0, months: 1, days: 0 }],
  ['2026-03-31', '2026-05-01', { years: 0, months: 1, days: 1 }],
  ['2026-05-31', '2026-06-30', { years: 0, months: 1, days: 0 }],
  ['2026-08-31', '2026-10-01', { years: 0, months: 1, days: 1 }],
  ['2026-10-31', '2026-11-30', { years: 0, months: 1, days: 0 }],
  ['2026-03-31', '2026-05-31', { years: 0, months: 2, days: 0 }],
  // Across a year boundary, where the old borrow reached the wrong month.
  ['2025-12-31', '2026-02-28', { years: 0, months: 2, days: 0 }],
  ['2025-12-31', '2026-03-01', { years: 0, months: 2, days: 1 }],
  ['2025-01-31', '2026-03-01', { years: 1, months: 1, days: 1 }],
  // A year from 29 February ends on 28 February, by the same clamp.
  ['2024-02-29', '2025-02-28', { years: 1, months: 0, days: 0 }],
  ['2024-02-29', '2025-03-01', { years: 1, months: 0, days: 1 }],
  ['2024-02-29', '2024-03-28', { years: 0, months: 0, days: 28 }],
  ['2024-02-29', '2024-03-29', { years: 0, months: 1, days: 0 }]
] as const)('calendarDuration from %s to %s clamps to the shorter month', ([from, to, expected]) => {
  const a = epochDayFromDateInputValue(from)!;
  const b = epochDayFromDateInputValue(to)!;
  expect(calendarDuration(a, b)).toEqual(expected);
  expect(calendarDuration(b, a)).toEqual(expected);
});

test(`calendarDuration never returns negative days, over every start day of 2023-2028, under TZ=${tz}`, () => {
  const start = epochDayFromLocalDate(new Date(2023, 0, 1));
  const end = epochDayFromLocalDate(new Date(2028, 11, 31));
  const outOfRange: string[] = [];
  for (let from = start; from <= end; from++) {
    for (let gap = 0; gap <= 800; gap += 1) {
      const d = calendarDuration(from, from + gap);
      if (d.days < 0 || d.days > 30 || d.months < 0 || d.months > 11 || d.years < 0) {
        outOfRange.push(`${dateInputValueFromEpochDay(from)} +${gap}: ${JSON.stringify(d)}`);
      }
    }
  }
  expect({ count: outOfRange.length, first: outOfRange.slice(0, 5) }).toEqual({ count: 0, first: [] });
});

test('custom inclusive range accepts one calendar day', () => {
  expect(customInclusiveRange(20000, 20000)).toEqual({ start: 20000, end: 20000 });
});

test('a missing range end stays invalid before the Unix epoch', () => {
  expect(customInclusiveRange(-1, null)).toBeNull();
  expect(customInclusiveRange(0, null)).toBeNull();
});

test('epochDayFromParam keeps a storable day and drops everything else', () => {
  expect(epochDayFromParam('20000', 20500)).toBe(20000);
  expect(epochDayFromParam('0', 20500)).toBe(0);
  for (const raw of [null, '', 'abc', '1.5', '1000000000000', '99999999', '-800000', '-1', ' ', '1e3', '+5', ' 5', '0x10']) {
    expect(epochDayFromParam(raw, 20500)).toBeNull();
  }
});

test('epochDayFromDateInputValue reads a two-digit year as that year, not as 19xx', () => {
  expect(epochDayFromDateInputValue('0085-05-05')).toBeLessThan(0);
  expect(epochDayFromDateInputValue('0085-05-05')).not.toBe(epochDayFromDateInputValue('1985-05-05'));
  expect(epochDayFromDateInputValue('1985-05-05')).toBe(epochDayFromLocalDate(new Date(1985, 4, 5)));
});

test('isStorableEpochDay bounds both ends', () => {
  expect(isStorableEpochDay(0, 20000)).toBe(true);
  expect(isStorableEpochDay(-1, 20000)).toBe(false);
  expect(isStorableEpochDay(20000 + 36525, 20000)).toBe(true);
  expect(isStorableEpochDay(20000 + 36526, 20000)).toBe(false);
  expect(isStorableEpochDay(NaN, 20000)).toBe(false);
});
