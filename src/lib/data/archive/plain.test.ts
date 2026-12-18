import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { startOfDayTimestamp } from '../epochDay.ts';
import { PREFERENCE_DEFAULTS } from '../prefs/catalogue.ts';
import { ARCHIVE_FORMAT_VERSION } from './container.ts';
import { portablePreferences } from './payload.ts';
import type { ArchiveEntry, ArchiveJournal } from './payload.ts';
import { emptyArchiveJournal } from '../journal/archiveSections.ts';
import { journalCsv, journalJson, plainScopeCounts, type PlainNaming, type PlainScope } from './plain.ts';
import { goldenJournal, goldenNaming, goldenPreferences } from './test-support/plain-golden-journal.ts';

/* January, so that local midnight plus a whole number of hours reads back
   as that hour in every timezone: the CSV's time column is wall-clock
   local, and a fixture on a DST transition day would read an hour off in
   whichever zone the test happens to run in. */
const JAN_15 = 20468;
const JAN_16 = 20469;

const at = (epochDay: number, hour: number, minute: number) =>
  startOfDayTimestamp(epochDay) + (hour * 60 + minute) * 60_000;

/** Built-in wording, which storage does not hold (builtins.ts). The screen
    passes paraglide's lookups here; the two below are enough to prove a
    key is asked for rather than the empty name a built-in row carries. */
const naming: PlainNaming = {
  dimensionName: (key) => (key === 'femininity' ? 'Femininity' : key),
  tagLabel: (id) => (id === 'e-happy' ? 'happy' : id)
};

function entry(fields: Partial<ArchiveEntry>): ArchiveEntry {
  return {
    uuid: 'e1',
    epochDay: JAN_15,
    timestamp: at(JAN_15, 7, 15),
    mood: null,
    note: '',
    dims: {},
    tags: [],
    photos: [],
    recordings: [],
    videos: [],
    bodyRegions: {},
    starred: false,
    presentationId: null,
    ...fields
  };
}

function journalOf(entries: ArchiveEntry[]): ArchiveJournal {
  return {
    ...emptyArchiveJournal(),
    dimensions: [
      { key: 'femininity', name: '', low: '', high: '', min: 0, max: 100, builtIn: true, hidden: false },
      { key: 'masculinity', name: '', low: '', high: '', min: 0, max: 100, builtIn: true, hidden: false },
      { key: 'voice', name: 'Voice', low: 'off', high: 'mine', min: 0, max: 10, builtIn: false, hidden: false },
      { key: 'binder', name: 'Binder hours', low: 'none', high: 'all day', min: 0, max: 12, builtIn: false, hidden: true }
    ],
    tagGroups: [
      {
        key: 'emotions',
        name: '',
        enabled: true,
        builtIn: true,
        tags: [
          { id: 'e-happy', label: '', builtIn: true, hidden: false },
          { id: 'tag-uuid', label: 'karaoke', builtIn: false, hidden: false }
        ]
      }
    ],
    entries
  };
}

const rows = (csv: string) => csv.split('\n');

test('the header is date, time, mood, a column per dimension, tags, note', () => {
  const csv = journalCsv(journalOf([entry({ dims: { femininity: 60, voice: 7, binder: 3 } })]), naming);
  assert.equal(rows(csv)[0], 'date,time,mood,Femininity,Voice,Binder hours,tags,note');
});

test('a dimension nothing was ever logged against gets no column', () => {
  const csv = journalCsv(journalOf([entry({ dims: { femininity: 60 } })]), naming);
  assert.equal(rows(csv)[0], 'date,time,mood,Femininity,tags,note');
});

test('values are native units, and an entry that skipped a dimension leaves it empty', () => {
  const csv = journalCsv(
    journalOf([
      entry({ mood: 4, dims: { femininity: 60, voice: 7 } }),
      entry({ uuid: 'e2', epochDay: JAN_16, timestamp: at(JAN_16, 21, 40), dims: { voice: 3 } })
    ]),
    naming
  );
  assert.deepEqual(rows(csv).slice(1), [
    '2026-01-15,07:15,4,60,7,,',
    '2026-01-16,21:40,,,3,,',
    ''
  ]);
});

test('tags come out as the words the app shows, built-in ones included', () => {
  const csv = journalCsv(journalOf([entry({ tags: ['e-happy', 'tag-uuid'] })]), naming);
  assert.equal(rows(csv)[1], '2026-01-15,07:15,,happy; karaoke,');
});

test('a note with commas, quotes and newlines survives as one field', () => {
  const note = 'Told them my name, out loud.\nShe said "finally".';
  const csv = journalCsv(journalOf([entry({ note })]), naming);
  assert.equal(
    csv,
    ['date,time,mood,tags,note', '2026-01-15,07:15,,,"Told them my name, out loud.', 'She said ""finally""."', ''].join('\n')
  );
});

test('a note opening with a formula character exports as text, not a formula', () => {
  // Manually confirmed: `'=1+1` opens in LibreOffice Calc and Excel showing
  // the literal text =1+1, not the number 2.
  const csv = journalCsv(journalOf([entry({ note: '=1+1' })]), naming);
  assert.equal(rows(csv)[1], "2026-01-15,07:15,,,'=1+1");
});

test('+, - and @ are guarded the same way, and a later one in the field is not', () => {
  const csv = journalCsv(
    journalOf([
      entry({ note: '+going up' }),
      entry({ uuid: 'e2', note: '-2 today' }),
      entry({ uuid: 'e3', note: '@mentioned this' }),
      entry({ uuid: 'e4', note: 'up 2-3 points' })
    ]),
    naming
  );
  assert.deepEqual(rows(csv).slice(1, 5), [
    "2026-01-15,07:15,,,'+going up",
    "2026-01-15,07:15,,,'-2 today",
    "2026-01-15,07:15,,,'@mentioned this",
    '2026-01-15,07:15,,,up 2-3 points'
  ]);
});

test('leading tabs and carriage returns stay text in spreadsheet cells', () => {
  const tab = journalCsv(journalOf([entry({ note: '\t=1+1' })]), naming);
  assert.equal(rows(tab)[1], "2026-01-15,07:15,,,'\t=1+1");
  const carriageReturn = journalCsv(journalOf([entry({ note: '\r=1+1' })]), naming);
  assert.ok(carriageReturn.includes("\"'\r=1+1\""));
});

test('a custom dimension name and a custom tag label get the same guard, header included', () => {
  // csvField backs every column, not just the note - a custom dimension
  // name and a custom tag label are the person's own free text too, so a
  // leading guard character is neutralised in the header and the tags
  // column exactly as it is in the note.
  const journal = journalOf([entry({ dims: { rent: 5 }, tags: ['expenses'] })]);
  journal.dimensions.push({ key: 'rent', name: '=Rent', low: '', high: '', min: 0, max: 100, builtIn: false, hidden: false });
  journal.tagGroups.push({
    key: 'money',
    name: '',
    enabled: true,
    builtIn: false,
    tags: [{ id: 'expenses', label: '@work', builtIn: false, hidden: false }]
  });

  const csv = journalCsv(journal, naming);
  assert.equal(rows(csv)[0], "date,time,mood,'=Rent,tags,note");
  assert.equal(rows(csv)[1], "2026-01-15,07:15,,5,'@work,");
});

test('a journal with no entries is still a readable file', () => {
  assert.equal(journalCsv(journalOf([]), naming), 'date,time,mood,tags,note\n');
});

test('the JSON carries the whole journal and the settings that travel with it', () => {
  const journal = journalOf([entry({ mood: 4, note: 'zażółć gęślą jaźń', dims: { voice: 7 } })]);
  const parsed = JSON.parse(journalJson(journal, portablePreferences({ ...PREFERENCE_DEFAULTS, name: 'Alicja' })));

  assert.equal(parsed.formatVersion, ARCHIVE_FORMAT_VERSION);
  assert.deepEqual(parsed.journal, journal);
  assert.equal(parsed.preferences.name, 'Alicja');
  // Device-local settings do not leave the device in an archive (ADR-0003),
  // and a file anyone can read is no place to start.
  assert.equal(parsed.preferences.pinHash, undefined);
});

/* The text, not the parse: what someone opens is a file, so the file is
   what this pins - the key order, the indentation and the version at the
   top of it, which a parsed comparison would let change silently. The key
   order is the order sections are declared in (archiveSections.ts), which
   is also the order a snapshot writes them. */
test('the JSON reads as a file, indented, version first', () => {
  const empty: ArchiveJournal = emptyArchiveJournal();
  const written = journalJson(empty, portablePreferences({ ...PREFERENCE_DEFAULTS, name: 'Ola', palette: 'lesbian' }));

  assert.equal(
    written.split('\n').slice(0, 53).join('\n'),
    `{
  "formatVersion": 2,
  "journal": {
    "deletions": [],
    "dimensions": [],
    "presets": [],
    "tagGroups": [],
    "presentations": [],
    "bodyRegions": [],
    "entries": [],
    "marginNotes": [],
    "documents": [],
    "milestones": [],
    "labResults": [],
    "taper": [],
    "taperSessions": [],
    "sideEffects": [],
    "cycleEvents": [],
    "eras": [],
    "eraMutes": [],
    "effectCategories": [],
    "personalEffectTypes": [],
    "personalEffects": [],
    "progressPhotos": [],
    "progressPoses": [],
    "hairRemovalSessions": [],
    "procedures": [],
    "providers": [],
    "appointments": [],
    "reminders": [],
    "letters": [],
    "voicePracticeTakes": [],
    "roadmapChecks": [],
    "roadmapCategories": [],
    "roadmapGoals": [],
    "roadmapInstitutions": [],
    "roadmapInstitutionChanges": [],
    "regimenEpisodes": [],
    "doseEvents": [],
    "doseSchedules": [],
    "dosePauses": [],
    "medicationStock": [],
    "tryouts": [],
    "tryoutTypes": [],
    "feltSenseEntries": [],
    "checklists": [],
    "wearSessions": [],
    "voiceBenchmarks": [],
    "comfortItems": [],
    "areaStates": [],
    "importLog": []
  },
  "preferences": {`
  );
  assert.match(
    written,
    /\n {4}"name": "Ola",\n {4}"activeScales": \[\n {6}"euphoria_dysphoria",\n {6}"femininity",\n {6}"masculinity"\n {4}\],/
  );
  assert.match(written, /\n {4}"palette": "lesbian",/);
});

/* The default export is the one a person gets by tapping once. It is compared byte for byte
   with files written from the code before the range and area choice existed
   (fixtures/plain-golden.*, test-support/plain-golden-journal.ts), so the serializers
   gaining a scope argument cannot change what no scope writes. */
test('the default CSV is byte-identical to the one written before scopes existed', () => {
  const golden = readFileSync(new URL('./fixtures/plain-golden.csv', import.meta.url), 'utf8');
  assert.equal(journalCsv(goldenJournal(), goldenNaming), golden);
});

/* The golden journal's timestamps are local times, and the JSON stores them as instants, so
   the file holds the instants of the zone it was written in: Europe/Warsaw. The CSV writes
   local times back out and reads the same in any zone. */
test('the default JSON is byte-identical to the one written before scopes existed', () => {
  const golden = readFileSync(new URL('./fixtures/plain-golden.json', import.meta.url), 'utf8');
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Warsaw';
    assert.equal(journalJson(goldenJournal(), goldenPreferences()), golden);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

/* 20468 + 3 (the 18th) to 20468 + 25 (the 9th of Feb). Takes entries g2, g3, g4 and the
   milestone on the 18th; the side effect on the 19th and the headache on the 9th are
   both in the range too, so naming two areas is what leaves them out. */
const RANGE = { start: JAN_15 + 3, end: JAN_15 + 25 };

test('a scoped JSON holds only the chosen areas, inside the range', () => {
  const scope: PlainScope = { range: RANGE, areas: ['entries', 'milestones'] };
  const parsed = JSON.parse(journalJson(goldenJournal(), goldenPreferences(), scope));

  assert.deepEqual(parsed.journal.entries.map((e: { uuid: string }) => e.uuid), ['g2', 'g3', 'g4']);
  assert.deepEqual(parsed.journal.milestones.map((x: { id: string }) => x.id), ['m1']);
  assert.deepEqual(parsed.journal.sideEffects, []);
  // The words a kept entry is read with stay; a person's settings do not travel in a slice.
  assert.equal(parsed.journal.dimensions.length, 2);
  assert.equal(parsed.preferences, undefined);
  assert.equal(parsed.formatVersion, ARCHIVE_FORMAT_VERSION);
});

test('a scoped CSV of one area is the plain table with only that area inside the range', () => {
  const csv = journalCsv(goldenJournal(), goldenNaming, { range: RANGE, areas: ['entries'] });
  assert.equal(
    csv,
    `date,time,mood,Femininity,Voice,tags,note
2026-01-18,21:05,2,,3,,'=SUM(A1)
2026-01-24,12:05,,,,,zażółć gęślą jaźń
2026-02-04,08:05,5,71,,happy,
`
  );
});

test('a scoped CSV of two areas holds one titled table each and nothing else', () => {
  const csv = journalCsv(goldenJournal(), { ...goldenNaming, areaName: (a) => `[${a}]` }, {
    range: RANGE,
    areas: ['milestones', 'sideEffects']
  });
  assert.equal(
    csv,
    `[milestones]
date,name,description
2026-01-18,First day out,A good one

[sideEffects]
date,name,severity,resolved
2026-01-19,Dry skin,2,2026-01-25
2026-02-09,Headache,,
`
  );
});

test('a range with nothing in it still writes a readable file', () => {
  const csv = journalCsv(goldenJournal(), goldenNaming, { range: { start: 1, end: 2 }, areas: ['entries'] });
  assert.equal(csv, 'date,time,mood,tags,note\n');
});

test('what a scope will write is counted by the same filter that writes it', () => {
  const counts = plainScopeCounts(goldenJournal(), { range: RANGE, areas: ['entries', 'milestones', 'sideEffects'] });
  assert.deepEqual(counts, { entries: 3, milestones: 1, sideEffects: 2, doses: 0, labs: 0 });
});
