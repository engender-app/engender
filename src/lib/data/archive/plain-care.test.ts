import assert from 'node:assert/strict';
import { test } from 'vitest';
import { startOfDayTimestamp } from '../epochDay.ts';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import type { ArchiveJournal } from './payload.ts';
import { journalCsv, journalJson, plainAreaSpan, plainScopeCounts, type PlainNaming } from './plain.ts';
import { goldenJournal } from './test-support/plain-golden-journal.ts';

/* January, so local midnight plus whole hours reads back as that hour in every zone. */
const JAN_15 = 20468;
const at = (day: number, hour: number, minute: number) => startOfDayTimestamp(day) + (hour * 60 + minute) * 60_000;

const naming: PlainNaming = {
  dimensionName: (key) => key,
  tagLabel: (id) => id,
  doseTerm: (kind, key) => `${kind}:${key}`
};

function dose(id: string, day: number, hour: number, fields: Record<string, unknown> = {}) {
  return {
    id, timestamp: at(day, hour, 30), route: 'oral', dose: 2, doseUnit: 'mg', injectionSite: null, vehicle: null,
    applicationSite: null, status: 'taken', scheduledDose: null, scheduledRoute: null, scheduledTimestamp: null,
    drug: null, source: 'person', ...fields
  };
}

function lab(id: string, day: number, fields: Record<string, unknown> = {}) {
  return {
    id, epochDay: day, analyte: 'Estradiol', value: 180, unit: 'pmol/L', note: '', drawTime: null, provider: '',
    timingRoute: null, timingHours: null, timingDayOfInterval: null, ...fields
  };
}

function careJournal(): ArchiveJournal {
  return {
    ...goldenJournal(),
    regimenEpisodes: [
      { id: 'r1', drug: 'Estradiol valerate', drugClass: 'hrt', ester: null, dose: 2, doseUnit: 'mg', route: 'oral', interval: 'daily',
        startEpochDay: JAN_15 - 30, endEpochDay: null, endReason: null, hidden: false }
    ],
    doseEvents: [
      dose('d-before', JAN_15 - 1, 9),
      dose('d1', JAN_15 + 2, 8),
      dose('d2', JAN_15 + 5, 21, { route: 'im', dose: 5, injectionSite: 'thigh-left', vehicle: 'oil', status: 'skipped' }),
      dose('d3', JAN_15 + 6, 7, { route: 'gel', applicationSite: 'upperArm', drug: 'Testosterone, "gel"' }),
      dose('d-after', JAN_15 + 20, 9)
    ],
    labResults: [
      lab('l-before', JAN_15 - 2),
      lab('l1', JAN_15 + 3, { drawTime: '08:15', provider: 'Dr Lin', note: '=fasting' }),
      lab('l2', JAN_15 + 6, { analyte: 'Total testosterone', value: 0.9, unit: 'nmol/L' }),
      lab('l-after', JAN_15 + 20)
    ]
  } as unknown as ArchiveJournal;
}

const RANGE = { start: JAN_15, end: JAN_15 + 10 };

test('a doses CSV holds the doses inside the range and nothing else', () => {
  const csv = journalCsv(careJournal(), naming, { range: RANGE, areas: ['doses'] });
  assert.equal(
    csv,
    `date,time,drug,dose,unit,route,site,vehicle,status
2026-01-17,08:30,Estradiol valerate,2,mg,route:oral,,,status:taken
2026-01-20,21:30,Estradiol valerate,5,mg,route:im,injectionSite:thigh-left,vehicle:oil,status:skipped
2026-01-21,07:30,"Testosterone, ""gel""",2,mg,route:gel,applicationSite:upperArm,,status:taken
`
  );
});

test('a labs CSV holds the results inside the range and nothing else', () => {
  const csv = journalCsv(careJournal(), naming, { range: RANGE, areas: ['labs'] });
  assert.equal(
    csv,
    `date,time,analyte,value,unit,provider,note
2026-01-18,08:15,Estradiol,180,pmol/L,Dr Lin,'=fasting
2026-01-21,,Total testosterone,0.9,nmol/L,,
`
  );
});

test('the span of an area is its first and last day', () => {
  assert.deepEqual(plainAreaSpan(careJournal(), 'doses'), { start: JAN_15 - 1, end: JAN_15 + 20 });
  assert.equal(plainAreaSpan(emptyArchiveJournal(), 'labs'), null);
});

test('a range with no doses still writes a readable file', () => {
  const csv = journalCsv(careJournal(), naming, { range: { start: 1, end: 2 }, areas: ['doses'] });
  assert.equal(csv, 'date,time,drug,dose,unit,route,site,vehicle,status\n');
});

test('the counts come from the filter that writes the rows', () => {
  const counts = plainScopeCounts(careJournal(), { range: RANGE, areas: ['doses', 'labs'] });
  assert.equal(counts.doses, 3);
  assert.equal(counts.labs, 2);
  assert.equal(counts.entries, 0);
});

test('a doses JSON slice holds only the doses in the range', () => {
  const parsed = JSON.parse(journalJson(careJournal(), {} as never, { range: RANGE, areas: ['doses'] }));
  assert.deepEqual(parsed.journal.doseEvents.map((d: { id: string }) => d.id), ['d1', 'd2', 'd3']);
  assert.deepEqual(parsed.journal.labResults, []);
  assert.deepEqual(parsed.journal.entries, []);
});

test('an empty journal writes headers only', () => {
  const csv = journalCsv(emptyArchiveJournal(), naming, { range: RANGE, areas: ['labs'] });
  assert.equal(csv, 'date,time,analyte,value,unit,provider,note\n');
});
