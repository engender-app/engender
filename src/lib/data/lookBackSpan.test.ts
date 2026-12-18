import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPAN_DAYS,
  defaultSpan,
  eraBands,
  eraOfferDue,
  factSpan,
  historyBands,
  historyKindsPresent,
  historyStart,
  moveHandle,
  nearestHandle,
  railDays,
  railFacts,
  railLegendKinds,
  railPosition,
  dayAtPosition,
  snapDay,
  grainAt,
  spanRangeQuery,
  stretchPresets,
  yearTicks
} from './lookBackSpan';
import { annotationsInRange, type ChartAnnotationSource } from '../charts/annotations';

const TODAY = 20700;

describe('historyStart: the earliest day the person authored anything dated', () => {
  it('reaches back to an era that starts before the first entry', () => {
    const start = historyStart(
      {
        bounds: { firstEpochDay: 20000, lastEpochDay: TODAY },
        milestones: [],
        eras: [{ id: 'a', name: 'A', startEpochDay: 17000, endEpochDay: 19000 }]
      },
      TODAY
    );
    expect(start).toBe(17000);
  });

  it('ignores an era with no start', () => {
    const start = historyStart(
      {
        bounds: { firstEpochDay: 20000, lastEpochDay: TODAY },
        milestones: [],
        eras: [{ id: 'a', name: 'A', startEpochDay: null, endEpochDay: 20100 }]
      },
      TODAY
    );
    expect(start).toBe(20000);
  });

  it('is null when nothing dated exists yet', () => {
    expect(historyStart({ bounds: null, milestones: [], eras: [] }, TODAY)).toBeNull();
  });

  it('reaches back to a past milestone, and never forward to one still ahead', () => {
    const bounds = { firstEpochDay: 20000, lastEpochDay: TODAY };
    expect(historyStart({ bounds, milestones: [{ epochDay: 19000 }], eras: [] }, TODAY)).toBe(19000);
    expect(historyStart({ bounds: null, milestones: [{ epochDay: TODAY + 5 }], eras: [] }, TODAY)).toBeNull();
  });

  it('never reaches past today, even on a journal with only future-dated entries', () => {
    const start = historyStart({ bounds: { firstEpochDay: TODAY + 3, lastEpochDay: TODAY + 9 }, milestones: [], eras: [] }, TODAY);
    expect(start).toBe(TODAY);
  });
});

describe('defaultSpan: the door opens on the last thirty days, clamped to the rail', () => {
  it('ends today and runs thirty days back', () => {
    expect(defaultSpan(18000, TODAY)).toEqual({ start: TODAY - DEFAULT_SPAN_DAYS + 1, end: TODAY });
  });

  it('is the whole rail on a shorter history', () => {
    expect(defaultSpan(TODAY - 4, TODAY)).toEqual({ start: TODAY - 4, end: TODAY });
  });
});

describe('grainAt: a handle moves in days, weeks or months by how dense the rail is where it stands', () => {
  it('steps by day at three pixels a day, by week at three a week, by month below', () => {
    expect(grainAt(6)).toBe(1);
    expect(grainAt(3)).toBe(1);
    expect(grainAt(2.9)).toBe(7);
    expect(grainAt(3 / 7)).toBe(7);
    expect(grainAt(0.4)).toBe(30);
  });
});

describe('snapDay: a pointed-at day lands on the grain, or on a magnet close to it', () => {
  const rail = { start: 18000, today: TODAY };

  it('snaps to the grain counted back from today', () => {
    expect(snapDay(TODAY - 10, { ...rail, grain: 7, magnets: [], toleranceDays: 0 })).toBe(TODAY - 7);
    expect(snapDay(TODAY - 11, { ...rail, grain: 7, magnets: [], toleranceDays: 0 })).toBe(TODAY - 14);
  });

  it('prefers a magnet within tolerance over the grain', () => {
    expect(snapDay(TODAY - 10, { ...rail, grain: 7, magnets: [TODAY - 12], toleranceDays: 3 })).toBe(TODAY - 12);
  });

  it('ignores a magnet out of tolerance', () => {
    expect(snapDay(TODAY - 10, { ...rail, grain: 7, magnets: [TODAY - 20], toleranceDays: 3 })).toBe(TODAY - 7);
  });

  it('never leaves the rail', () => {
    expect(snapDay(17000, { ...rail, grain: 30, magnets: [], toleranceDays: 0 })).toBe(18000);
    expect(snapDay(TODAY + 50, { ...rail, grain: 1, magnets: [], toleranceDays: 0 })).toBe(TODAY);
  });
});

describe('the rail is two linear pieces: the last twelve months on two thirds of it', () => {
  it('is one linear piece on a rail of a year or less', () => {
    expect(railPosition(18000, 18000, 18100)).toBe(0);
    expect(railPosition(18050, 18000, 18100)).toBeCloseTo(0.5, 9);
    expect(railPosition(18100, 18000, 18100)).toBe(1);
    expect(railPosition(TODAY - 182.5, TODAY - 365, TODAY)).toBeCloseTo(0.5, 9);
  });

  it('puts the day twelve months back at a third, and is linear either side of it', () => {
    const sixYears = TODAY - 6 * 365;
    expect(railPosition(sixYears, sixYears, TODAY)).toBe(0);
    expect(railPosition(TODAY - 365, sixYears, TODAY)).toBeCloseTo(1 / 3, 9);
    expect(railPosition(TODAY, sixYears, TODAY)).toBe(1);
    /* Halfway through the older years is halfway to the third. */
    expect(railPosition(sixYears + (5 * 365) / 2, sixYears, TODAY)).toBeCloseTo(1 / 6, 9);
    /* Halfway through the last year is halfway from the third to today. */
    expect(railPosition(TODAY - 182.5, sixYears, TODAY)).toBeCloseTo(2 / 3, 9);
  });

  it('gives the last month the same room whatever came before the last year', () => {
    const month = (start: number) => 1 - railPosition(TODAY - 30, start, TODAY);
    expect(month(TODAY - 2 * 365)).toBeCloseTo(month(TODAY - 10 * 365), 9);
    expect(month(TODAY - 2 * 365)).toBeCloseTo((30 / 365) * (2 / 3), 9);
  });

  it('holds a day off either end to the rail', () => {
    expect(railPosition(17000, 18000, TODAY)).toBe(0);
    expect(railPosition(TODAY + 9, 18000, TODAY)).toBe(1);
    expect(dayAtPosition(-2, 18000, TODAY)).toBe(18000);
    expect(dayAtPosition(3, 18000, TODAY)).toBe(TODAY);
  });

  it('reads a position back to the day it came from, on both pieces', () => {
    for (const start of [18000, TODAY - 200]) {
      for (const day of [start, start + 1, TODAY - 365, TODAY - 364, TODAY - 30, TODAY - 1, TODAY]) {
        if (day < start) continue;
        expect(dayAtPosition(railPosition(day, start, TODAY), start, TODAY)).toBe(day);
      }
    }
  });

  it('is whole when the rail is one day long', () => {
    expect(railPosition(TODAY, TODAY, TODAY)).toBe(1);
    expect(dayAtPosition(0.4, TODAY, TODAY)).toBe(TODAY);
  });
});

describe('moving a handle keeps the span a span', () => {
  it('moves the named handle and never crosses the other', () => {
    expect(moveHandle({ start: 100, end: 200 }, 'start', 150)).toEqual({ start: 150, end: 200 });
    expect(moveHandle({ start: 100, end: 200 }, 'start', 250)).toEqual({ start: 200, end: 200 });
    expect(moveHandle({ start: 100, end: 200 }, 'end', 50)).toEqual({ start: 100, end: 100 });
  });

  it('names the nearer handle for a tap on the rail, the end on a tie', () => {
    expect(nearestHandle({ start: 100, end: 200 }, 120)).toBe('start');
    expect(nearestHandle({ start: 100, end: 200 }, 190)).toBe('end');
    expect(nearestHandle({ start: 100, end: 200 }, 150)).toBe('end');
  });
});

describe('eraBands: eras clamped to the rail, open bounds reaching its ends', () => {
  it('clamps both ends and marks which were open', () => {
    const bands = eraBands(
      [
        { id: 'before', name: 'Before', startEpochDay: null, endEpochDay: 18500 },
        { id: 'mid', name: 'Middle', startEpochDay: 18501, endEpochDay: 19000 },
        { id: 'now', name: 'Now', startEpochDay: 19001, endEpochDay: null }
      ],
      18000,
      TODAY
    );
    expect(bands).toEqual([
      { id: 'before', name: 'Before', start: 18000, end: 18500, openStart: true, openEnd: false },
      { id: 'mid', name: 'Middle', start: 18501, end: 19000, openStart: false, openEnd: false },
      { id: 'now', name: 'Now', start: 19001, end: TODAY, openStart: false, openEnd: true }
    ]);
  });

  it('drops an era that lies wholly ahead of today', () => {
    expect(
      eraBands([{ id: 'x', name: 'Later', startEpochDay: TODAY + 1, endEpochDay: null }], 18000, TODAY)
    ).toEqual([]);
  });
});

describe('the rail draws the regimen under the eras, and marks milestones and surgery days', () => {
  const RAIL_START = 18000;
  /* Every kind the shared query returns, put through its own selection so
     these read the shapes the screen really hands over (charts/annotations.ts)
     rather than a hand-built copy of them. The rail draws eras from their own
     table, regimen episodes and surgery days from here, and milestones from
     their own mirror; tryouts and recovery windows are left to their own
     screens. */
  const sources: ChartAnnotationSource[] = [
    { id: 'e1', kind: 'regimen', name: 'Estradiol', startEpochDay: 17000, endEpochDay: 19000 },
    { id: 'e2', kind: 'regimen', name: 'Estradiol valerate', startEpochDay: 19001, endEpochDay: null },
    { id: 't1', kind: 'tryout', name: 'Alex', startEpochDay: 20000, endEpochDay: 20100 },
    { id: 's1', kind: 'surgery', name: 'Orchiectomy', startEpochDay: 20300, endEpochDay: null },
    { id: 'm1', kind: 'milestone', name: 'Came out', startEpochDay: 20400, endEpochDay: null },
    { id: 'era1', kind: 'era', name: 'First year', startEpochDay: 19500, endEpochDay: null },
    { id: 'r1', kind: 'recovery', name: 'Orchiectomy', startEpochDay: 20301, endEpochDay: 20390 }
  ];
  const annotations = annotationsInRange(sources, { from: RAIL_START, to: TODAY, today: TODAY });

  it('takes the regimen episodes and nothing else, clamped to the rail', () => {
    expect(historyBands(annotations)).toEqual([
      { id: 'e1', kind: 'regimen', name: 'Estradiol', start: RAIL_START, end: 19000, openStart: true, openEnd: false },
      { id: 'e2', kind: 'regimen', name: 'Estradiol valerate', start: 19001, end: TODAY, openStart: false, openEnd: true }
    ]);
  });

  it('gives the regimen a row only where the journal has one', () => {
    expect(historyKindsPresent(historyBands(annotations))).toEqual(['regimen']);
    expect(historyKindsPresent([])).toEqual([]);
  });

  const milestones = [
    { id: 'm2', name: 'Name day', epochDay: 20300 },
    { id: 'm3', name: 'Before the rail', epochDay: RAIL_START - 1 },
    { id: 'm4', name: 'Still ahead', epochDay: TODAY + 1 }
  ];

  it('marks the milestones and surgery days on the rail, oldest first, and nothing ahead of today', () => {
    expect(railDays({ milestones, annotations }, RAIL_START, TODAY)).toEqual([
      { id: 'm2', kind: 'milestone', name: 'Name day', day: 20300 },
      { id: 's1', kind: 'surgery', name: 'Orchiectomy', day: 20300 }
    ]);
  });

  it('names in the legend only the kinds this journal has', () => {
    const days = railDays({ milestones, annotations }, RAIL_START, TODAY);
    expect(railLegendKinds(historyBands(annotations), true, days)).toEqual(['era', 'regimen', 'milestone', 'surgery']);
    expect(railLegendKinds(historyBands(annotations), false, days.slice(1))).toEqual(['regimen', 'surgery']);
    expect(railLegendKinds([], false, [])).toEqual([]);
  });
});

describe('spanRangeQuery', () => {
  it('passes span dates to readings', () => {
    expect(spanRangeQuery({ start: 20655, end: 20690 })).toBe('?from=2026-07-21&to=2026-08-25');
  });
});

describe('yearTicks: one mark per new year inside the rail', () => {
  it('lists each 1 January after the start and up to today', () => {
    /* 19723 is 2024-01-01, 20089 is 2025-01-01, 20454 is 2026-01-01. */
    expect(yearTicks(19600, 20500)).toEqual([
      { epochDay: 19723, year: 2024 },
      { epochDay: 20089, year: 2025 },
      { epochDay: 20454, year: 2026 }
    ]);
  });

  it('has no tick on a rail that crosses no new year', () => {
    expect(yearTicks(19730, 19800)).toEqual([]);
  });
});

describe('eraOfferDue: the "name this stretch" offer raises once per span', () => {
  it('is due for a span nothing has handled yet', () => {
    expect(eraOfferDue({ start: 20600, end: 20630 }, [])).toBe(true);
  });

  it('is not due for the exact span already handled', () => {
    const span = { start: 20600, end: 20630 };
    expect(eraOfferDue(span, [span])).toBe(false);
  });

  it('is not due for a span that only overlaps a handled one, nudged a day', () => {
    expect(eraOfferDue({ start: 20601, end: 20630 }, [{ start: 20600, end: 20630 }])).toBe(false);
  });

  it('is not due for a span narrowed inside one already handled', () => {
    expect(eraOfferDue({ start: 20610, end: 20620 }, [{ start: 20600, end: 20630 }])).toBe(false);
  });

  it('is due again for a span that shares no day with anything handled', () => {
    expect(eraOfferDue({ start: 20700, end: 20730 }, [{ start: 20600, end: 20630 }])).toBe(true);
  });
});

describe('railFacts: the rail as a list somebody can read down', () => {
  const era = { id: 'era-1', name: 'Before', start: 20400, end: 20500, openStart: true, openEnd: false };
  const later = { id: 'era-2', name: 'After', start: 20501, end: TODAY, openStart: false, openEnd: true };
  const regimen = { id: 'ep-1', kind: 'regimen' as const, name: 'Estradiol', start: 20450, end: TODAY, openStart: false, openEnd: true };
  const earlier = { id: 'ep-0', kind: 'regimen' as const, name: 'Spironolactone', start: 20450, end: 20600, openStart: false, openEnd: false };

  const milestone = { id: 'ms-1', kind: 'milestone' as const, name: 'Came out', day: 20550 };
  const surgery = { id: 'pr-1', kind: 'surgery' as const, name: null, day: 20420 };

  it('holds every kind the rail draws, with the days the rail drew them at, newest first', () => {
    expect(
      railFacts({ eras: [era, later], history: [regimen, earlier], days: [surgery, milestone] }).map((fact) => [fact.kind, fact.name, fact.start, fact.end])
    ).toEqual([
      ['era', 'After', 20501, TODAY],
      ['regimen', 'Estradiol', 20450, TODAY],
      ['regimen', 'Spironolactone', 20450, 20600],
      ['milestone', 'Came out', 20550, 20550],
      ['era', 'Before', 20400, 20500],
      ['surgery', null, 20420, 20420]
    ]);
  });

  it('puts the era first where an era and an episode cover the very same days', () => {
    const same = { ...regimen, start: 20501 };
    expect(railFacts({ eras: [later], history: [same], days: [] }).map((fact) => fact.kind)).toEqual(['era', 'regimen']);
  });

  it('selects a stretch as its own days, and a day as the thirty days ending on it', () => {
    const [afterEra, came, early] = railFacts({ eras: [later], history: [], days: [milestone, { ...milestone, id: 'early', day: 20410 }] });
    expect(factSpan(afterEra, 20400)).toEqual({ start: 20501, end: TODAY });
    expect(factSpan(came, 20400)).toEqual({ start: 20550 - DEFAULT_SPAN_DAYS + 1, end: 20550 });
    expect(factSpan(early, 20400)).toEqual({ start: 20400, end: 20410 });
  });
});

describe('yearTicks: extreme rails stay bounded', () => {
  it('thins a rail that reaches the minimum JS date instead of building a mark per year', () => {
    const started = Date.now();
    const ticks = yearTicks(-99_000_000, 20500);
    expect(Date.now() - started).toBeLessThan(500);
    expect(ticks.length).toBeLessThanOrEqual(200);
    expect(ticks.length).toBeGreaterThan(0);
  });

  it('copes with a start day that is not a date at all', () => {
    expect(yearTicks(-1e300, 20500)).toEqual([]);
    expect(yearTicks(Number.NaN, 20500)).toEqual([]);
  });
});

describe('stretchPresets: the common stretches, ending today', () => {
  const day = (y: number, mo: number, d: number) => Math.floor(Date.UTC(y, mo, d) / 86400000);
  const NOW = day(2026, 11, 12);
  const RAIL = day(2020, 2, 3);
  const spans = (railStart: number) => Object.fromEntries(stretchPresets(railStart, NOW).map((p) => [p.key, p.span]));

  it('names the last 30 days, the last 90 days, this year and everything', () => {
    const got = spans(RAIL);
    expect(got.d30).toEqual({ start: NOW - 29, end: NOW });
    expect(got.d90).toEqual({ start: NOW - 89, end: NOW });
    expect(got.year).toEqual({ start: day(2026, 0, 1), end: NOW });
    expect(got.all).toEqual({ start: RAIL, end: NOW });
  });

  it('keeps the 30-day stretch the door opens on', () => {
    expect(spans(RAIL).d30).toEqual(defaultSpan(RAIL, NOW));
  });

  it('never reaches before the rail, and drops a stretch the next one repeats', () => {
    const start = NOW - 50;
    expect(stretchPresets(start, NOW).map((p) => p.key)).toEqual(['d30', 'all']);
    expect(spans(start).all).toEqual({ start, end: NOW });
  });

  it('lists the narrowest stretch first, so in January this year comes before 30 days', () => {
    const jan = day(2026, 0, 10);
    const keys = stretchPresets(day(2020, 0, 1), jan).map((p) => p.key);
    expect(keys).toEqual(['year', 'd30', 'd90', 'all']);
  });

  it('offers nothing to choose between on a rail no longer than 30 days', () => {
    expect(stretchPresets(NOW - 10, NOW)).toEqual([]);
    expect(stretchPresets(NOW, NOW)).toEqual([]);
  });
});
