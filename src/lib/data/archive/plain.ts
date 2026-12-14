/* The plain export: the journal as CSV or JSON, with no encryption anywhere near it. The
   screen puts it behind a warning and a confirm; this file only knows how to write the two
   files.

   It reads the same snapshot the encrypted archive is packed from, so there is one
   description of what a journal holds rather than two that drift. What it does not reuse is
   the archive's identity: uuids and file names mean nothing in a spreadsheet, and there is
   no plain import path to match rows for (F22). The CSV is what a person reads, so it
   carries words - dimension names, tag labels, values in native units (ADR-0012).

   Built-in rows are stored as bare keys with no wording at all (builtins.ts), so the names
   have to come from the message catalogue. They arrive as functions rather than as an
   import: labels.ts is paraglide, and nothing the Node tier touches may import it. */

import { attributeDrug } from '../regimenEpisode';
import { dateInputValueFromEpochDay, epochDayFromTimestamp } from '../epochDay';
import { ARCHIVE_FORMAT_VERSION } from './container';
import type { ArchiveEntry, ArchiveJournal, PortablePreferences } from './payload';

/** What a dose row's wording is asked for. */
export type DoseTermKind = 'route' | 'status' | 'injectionSite' | 'applicationSite' | 'vehicle';

/** How a built-in gets its wording. Both signatures are labels.ts's, so the
    screen hands its own lookups straight over. */
export interface PlainNaming {
  dimensionName(key: string): string;
  tagLabel(id: string): string;
  /** What a table is called when a CSV holds more than one. Absent, the key. */
  areaName?(area: BookArea): string;
  /** The words a dose row's route, status, site and vehicle are read with. Absent, the key. */
  doseTerm?(kind: DoseTermKind, key: string): string;
}

/** The parts of a journal a plain export can be limited to. They are the journal book's own
    record types (journalBook.ts), under the same keys, so the two pickers say the same words.
    A part with rows of its own and a date to place them by is a row here: an area adds itself
    by adding one to PLAIN_AREAS below, and the picker lists whatever the format being written
    can carry. Doses and labs are not journal book parts: the book's
    sheet never offers them, and the Care screens ask for them by name. */
export type BookArea = 'entries' | 'milestones' | 'sideEffects';
export type PlainArea = BookArea | 'doses' | 'labs';
const BOOK_AREAS: readonly BookArea[] = ['entries', 'milestones', 'sideEffects'];

/** A slice of the journal: both ends of the range inclusive, as epoch days, and the areas
    whose rows are kept. What this leaves out leaves the file whole: a row outside the range
    or in an area not named is not written at all.

    Every serializer here takes it as an optional last argument, and none is the whole
    journal exactly as it was written before this existed. Another screen asks for its slice
    the same way: `journalCsv(snapshot.journal, naming, { range, areas: ['milestones'] })`, with
    its own area added to PlainArea first. */
export interface PlainScope {
  range: { start: number; end: number };
  areas: readonly PlainArea[];
}

/** RFC 4180 quoting: a field is quoted when it holds a delimiter, a quote
    or a line break, and a quote inside it is doubled. A note is free text
    with all three in it sooner or later, which is the one thing a
    hand-rolled CSV always gets wrong. Rows are separated by a bare LF
    rather than the RFC's CRLF - every spreadsheet reads both, and a note's
    own newlines are LF, so one file with two conventions in it would be
    stranger than one that consistently uses the shorter.

    A field starting with `=`, `+`, `-` or `@` is a formula to Excel and
    LibreOffice, not text - and a note is a person's own words, sometimes
    handed to a clinician, so a leading one gets a `'` in front of it. That
    guard is a spreadsheet convention, not an RFC 4180 quote, so it runs
    before the quoting check above and does not exempt the field from it. */
function csvField(value: string): string {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

const csvRow = (fields: string[]) => fields.map(csvField).join(',');

/** Wall-clock local time, the same clock the entry was logged against - the
    day it belongs to is the epoch day beside it, never this. */
function localTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** One column per gender dimension anything was ever logged against, in the
    journal's own order. Custom and hidden dimensions are in it on the same
    terms as built-in ones: hiding a dimension removes it from the pickers
    and changes nothing about the entries that already carry it. A dimension nobody has used is left out rather than exported as
    a column of blanks. */
function dimensionColumns(journal: ArchiveJournal, naming: PlainNaming) {
  const used = new Set(journal.entries.flatMap((e) => Object.keys(e.dims)));
  return journal.dimensions
    .filter((d) => used.has(d.key))
    .map((d) => ({ key: d.key, header: d.builtIn ? naming.dimensionName(d.key) : d.name }));
}

const entryRow = (entry: ArchiveEntry, columns: { key: string }[], tags: Map<string, string>) => [
  dateInputValueFromEpochDay(entry.epochDay),
  localTime(entry.timestamp),
  entry.mood === null ? '' : String(entry.mood),
  ...columns.map((c) => (c.key in entry.dims ? String(entry.dims[c.key]) : '')),
  // Semicolons, so the one field that can hold several things does not read
  // as several fields to a person scanning the column.
  entry.tags.map((id) => tags.get(id) ?? id).join('; '),
  entry.note
];

/** One area's place in a plain export: the journal section its rows live in, the day each
    row belongs to, and (when the area can be written as a CSV table) its columns. */
interface AreaDef<K extends keyof ArchiveJournal> {
  section: K;
  day(row: ArchiveJournal[K][number]): number;
  csv?: (rows: ArchiveJournal[K], journal: ArchiveJournal, naming: PlainNaming) => string[][];
}

const dayText = (day: number | null | undefined) => (day == null ? '' : dateInputValueFromEpochDay(day));

const PLAIN_AREAS: { [A in PlainArea]: AreaDef<keyof ArchiveJournal> } = {
  entries: {
    section: 'entries',
    day: (row) => (row as ArchiveEntry).epochDay,
    csv: (rows, journal, naming) => {
      const columns = dimensionColumns({ ...journal, entries: rows as ArchiveEntry[] }, naming);
      const tags = new Map(
        journal.tagGroups.flatMap((g) =>
          g.tags.map((t) => [t.id, t.builtIn ? naming.tagLabel(t.id) : t.label] as const)
        )
      );
      return [
        ['date', 'time', 'mood', ...columns.map((c) => c.header), 'tags', 'note'],
        ...(rows as ArchiveEntry[]).map((e) => entryRow(e, columns, tags))
      ];
    }
  },
  milestones: {
    section: 'milestones',
    day: (row) => (row as ArchiveJournal['milestones'][number]).epochDay,
    csv: (rows) => [
      ['date', 'name', 'description'],
      ...(rows as ArchiveJournal['milestones']).map((x) => [dayText(x.epochDay), x.name, x.description ?? ''])
    ]
  },
  sideEffects: {
    section: 'sideEffects',
    day: (row) => (row as ArchiveJournal['sideEffects'][number]).epochDay,
    csv: (rows) => [
      ['date', 'name', 'severity', 'resolved'],
      ...(rows as ArchiveJournal['sideEffects']).map((x) => [
        dayText(x.epochDay),
        x.name,
        x.severity === null ? '' : String(x.severity),
        dayText(x.resolvedEpochDay)
      ])
    ]
  },
  doses: {
    section: 'doseEvents',
    day: (row) => epochDayFromTimestamp((row as ArchiveJournal['doseEvents'][number]).timestamp),
    csv: (rows, journal, naming) => {
      const term = (kind: DoseTermKind, key: string | null) =>
        key === null || key === '' ? '' : (naming.doseTerm?.(kind, key) ?? key);
      return [
        ['date', 'time', 'drug', 'dose', 'unit', 'route', 'site', 'vehicle', 'status'],
        ...(rows as ArchiveJournal['doseEvents']).map((x) => [
          dayText(epochDayFromTimestamp(x.timestamp)),
          localTime(x.timestamp),
          attributeDrug(journal.regimenEpisodes as never, x).drug ?? '',
          String(x.dose),
          x.doseUnit,
          term('route', x.route),
          x.injectionSite ? term('injectionSite', x.injectionSite) : term('applicationSite', x.applicationSite),
          term('vehicle', x.vehicle),
          term('status', x.status)
        ])
      ];
    }
  },
  labs: {
    section: 'labResults',
    day: (row) => (row as ArchiveJournal['labResults'][number]).epochDay,
    csv: (rows) => [
      ['date', 'time', 'analyte', 'value', 'unit', 'provider', 'note'],
      ...(rows as ArchiveJournal['labResults']).map((x) => [
        dayText(x.epochDay),
        x.drawTime ?? '',
        x.analyte,
        String(x.value),
        x.unit,
        x.provider,
        x.note
      ])
    ]
  }
};

/** Every area a JSON slice can carry. */
export const PLAIN_AREA_KEYS = Object.keys(PLAIN_AREAS) as PlainArea[];

/** The areas a CSV can carry. */
export const PLAIN_CSV_AREAS = PLAIN_AREA_KEYS.filter((a) => PLAIN_AREAS[a].csv);

/** The rows of one area that a scope keeps, in the journal's own order. */
function rowsIn<A extends PlainArea>(journal: ArchiveJournal, area: A, scope: PlainScope): ArchiveJournal[keyof ArchiveJournal] {
  const def = PLAIN_AREAS[area];
  const { start, end } = scope.range;
  return (journal[def.section] as unknown[]).filter((row) => {
    const day = def.day(row as never);
    return day >= start && day <= end;
  }) as ArchiveJournal[keyof ArchiveJournal];
}

/** How many rows a scope writes, per area, counted by the filter that writes them. The sheet
    says this before anything is written. */
export function plainScopeCounts(journal: ArchiveJournal, scope: PlainScope): Record<PlainArea, number> {
  const counts = { entries: 0, milestones: 0, sideEffects: 0, doses: 0, labs: 0 };
  for (const area of scope.areas) counts[area] = (rowsIn(journal, area, scope) as unknown[]).length;
  return counts;
}

/** The first and last day an area has a row on, or null when it has none. A screen that saves
    "all of it" names the file by the days it covers, so it asks for them here. */
export function plainAreaSpan(journal: ArchiveJournal, area: PlainArea): { start: number; end: number } | null {
  const def = PLAIN_AREAS[area];
  const days = (journal[def.section] as unknown[]).map((row) => def.day(row as never));
  if (days.length === 0) return null;
  let start = days[0];
  let end = days[0];
  for (const day of days) {
    if (day < start) start = day;
    if (day > end) end = day;
  }
  return { start, end };
}

/** With no scope, the entries as one table: what this wrote before scopes. With one, a table
    for each area it names; a single area is still just the table, and several are each
    headed by their name and separated by an empty line. */
export function journalCsv(journal: ArchiveJournal, naming: PlainNaming, scope?: PlainScope): string {
  if (!scope) return csvText(PLAIN_AREAS.entries.csv!(journal.entries, journal, naming));

  const areas = scope.areas.filter((area) => PLAIN_AREAS[area].csv);
  const tables = areas.map((area) => PLAIN_AREAS[area].csv!(rowsIn(journal, area, scope) as never, journal, naming));
  if (tables.length === 1) return csvText(tables[0]);
  return tables.map((table, i) => csvText([[(BOOK_AREAS.includes(areas[i] as BookArea) ? naming.areaName?.(areas[i] as BookArea) : undefined) ?? areas[i]], ...table])).join('\n');
}

const csvText = (rows: string[][]) => rows.map(csvRow).join('\n').concat('\n');

/** The full structure, which is the archive's payload without the parts
    only the archive can carry: the photo files travel as bytes in an
    archive body (pack.ts) and cannot travel in a text file at all, so the
    entries name their photos here and that is all. The format version is
    the archive's, because the shape is the archive's. */
export function journalJson(journal: ArchiveJournal, preferences: PortablePreferences, scope?: PlainScope): string {
  if (!scope) return JSON.stringify({ formatVersion: ARCHIVE_FORMAT_VERSION, journal, preferences }, null, 2);
  return JSON.stringify({ formatVersion: ARCHIVE_FORMAT_VERSION, journal: sliceOf(journal, scope) }, null, 2);
}

/** What a slice keeps besides its rows: the words an entry is read with. Dimensions, tags and
    body regions are definitions, and an entry's numbers and ids mean nothing without them. Every other
    section is rows, and is empty unless the scope names it. Settings are not rows and stay
    home: a file for a clinician or a friend is not the place to put them. */
const SLICE_KEEPS: readonly (keyof ArchiveJournal)[] = ['dimensions', 'tagGroups', 'bodyRegions'];

function sliceOf(journal: ArchiveJournal, scope: PlainScope): ArchiveJournal {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(journal) as (keyof ArchiveJournal)[]) out[key] = SLICE_KEEPS.includes(key) ? journal[key] : [];
  for (const area of scope.areas) out[PLAIN_AREAS[area].section] = rowsIn(journal, area, scope);
  return out as unknown as ArchiveJournal;
}
