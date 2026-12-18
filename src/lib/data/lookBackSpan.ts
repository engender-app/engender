/* Look back span arithmetic and shared reading query. */

import type { ChartAnnotation } from '../charts/annotations';
import { dateInputValueFromEpochDay, localDateFromEpochDay, epochDayFromLocalDate } from './epochDay';
import type { EraSpan, JournalBounds } from './eras';
import { spanOverlapsRange } from './span';

/** Both ends inclusive, the way `recap(from, to)` takes a range. */
export interface Span {
  start: number;
  end: number;
}

export type SpanHandle = 'start' | 'end';

/** How many days the door opens on: wrapped's own default window
    (`WRAPPED_RANGE_DEFAULT` is `d30`), so the charts under the timeline
    read what the range view would have read before a finger touched it. */
export const DEFAULT_SPAN_DAYS = 30;

/** Where the rail begins: the earliest of the journal's first entry (the
    bounds already skip the trash), a milestone's day and an era's start,
    the things the rail draws from their first day. A milestone still ahead
    is not history, and an era with no start reaches back before the
    journal rather than to a day, so neither moves the edge. Null where
    nothing dated exists yet: the door has an empty state for that, and a
    rail from today to today is not it. */
export function historyStart(
  input: {
    bounds: JournalBounds | null;
    milestones: readonly { epochDay: number }[];
    eras: readonly EraSpan[];
  },
  todayEpochDay: number
): number | null {
  const days: number[] = [];
  if (input.bounds) days.push(input.bounds.firstEpochDay);
  for (const milestone of input.milestones) if (milestone.epochDay <= todayEpochDay) days.push(milestone.epochDay);
  for (const era of input.eras) if (era.startEpochDay !== null) days.push(era.startEpochDay);
  if (!days.length) return null;
  return Math.min(todayEpochDay, ...days);
}

/** The last `DEFAULT_SPAN_DAYS` ending on a day, or the whole rail where the
    rail is shorter than that.

    The day is today: the window the door opens on. */
export function defaultSpan(railStart: number, endEpochDay: number): Span {
  return { start: Math.max(railStart, endEpochDay - DEFAULT_SPAN_DAYS + 1), end: endEpochDay };
}

/** How many days one step of a handle covers, from how many pixels a day
    is worth where the handle is.

    A rail of years drawn across a phone leaves a day at a fraction of a
    pixel, so a handle that moved by the day would move by whatever the
    finger's jitter rounded to. Days where a day is three pixels or more,
    weeks where a week is, months elsewhere: each is the finest step a
    person can still place by eye at that density. The scale below is not
    linear, so the answer is asked per place on the rail rather than once
    for its length. */
export function grainAt(pxPerDay: number): 1 | 7 | 30 {
  if (pxPerDay >= 3) return 1;
  if (pxPerDay * 7 >= 3) return 7;
  return 30;
}

/** Where a pointed-at day lands.

    A magnet within tolerance wins: an era's edge, the
    first entry - the days the rail already draws, which is what "point at a
    span" means when a finger is near one. Otherwise the day snaps to the
    grain, counted back from today so today itself is always reachable and
    the steps are the same wherever the rail happens to start. Never off
    either end of the rail. */
export function snapDay(
  day: number,
  rail: { start: number; today: number; grain: number; magnets: readonly number[]; toleranceDays: number }
): number {
  const clamp = (d: number) => Math.min(rail.today, Math.max(rail.start, d));
  let nearest: number | null = null;
  for (const magnet of rail.magnets) {
    if (Math.abs(magnet - day) > rail.toleranceDays) continue;
    if (nearest === null || Math.abs(magnet - day) < Math.abs(nearest - day)) nearest = magnet;
  }
  if (nearest !== null) return clamp(nearest);
  const back = Math.round((rail.today - day) / rail.grain) * rail.grain;
  return clamp(rail.today - back);
}

/** How many days back the recent piece of the rail reaches, and the share
    of the rail the older piece gets. */
const RECENT_DAYS = 365;
const OLDER_SHARE = 1 / 3;

/** A day's place along the rail, 0 at the start and 1 today.

    Two linear pieces: the last twelve months on the right two thirds, and
    everything before them on the first third. Each piece is a plain ruler,
    so a month is the same width anywhere in it, and the last month gets the
    same room on a two-year journal as on a ten-year one, where the
    square-root scale this replaces stretched every day by a different
    amount. The year ticks say where the older years fall. A rail of a year or less is one piece; a rail one
    day long has nowhere to place anything but its end. */
export function railPosition(day: number, railStart: number, todayEpochDay: number): number {
  const length = todayEpochDay - railStart;
  if (length <= 0) return 1;
  const at = Math.min(todayEpochDay, Math.max(railStart, day));
  if (length <= RECENT_DAYS) return (at - railStart) / length;
  const seam = todayEpochDay - RECENT_DAYS;
  if (at < seam) return ((at - railStart) / (seam - railStart)) * OLDER_SHARE;
  return OLDER_SHARE + ((at - seam) / RECENT_DAYS) * (1 - OLDER_SHARE);
}

/** The inverse: the day under a position, rounded to a whole day and held
    to the rail. */
export function dayAtPosition(position: number, railStart: number, todayEpochDay: number): number {
  const p = Math.min(1, Math.max(0, position));
  const length = todayEpochDay - railStart;
  if (length <= 0) return todayEpochDay;
  if (length <= RECENT_DAYS) return Math.round(railStart + p * length);
  const seam = todayEpochDay - RECENT_DAYS;
  if (p < OLDER_SHARE) return Math.round(railStart + (p / OLDER_SHARE) * (seam - railStart));
  return Math.round(seam + ((p - OLDER_SHARE) / (1 - OLDER_SHARE)) * RECENT_DAYS);
}

/** A handle moved to a day, without ever crossing the other one: a span is
    two days in order, and a start dragged past the end stops at it. */
export function moveHandle(span: Span, handle: SpanHandle, day: number): Span {
  if (handle === 'start') return { start: Math.min(day, span.end), end: span.end };
  return { start: span.start, end: Math.max(day, span.start) };
}

/** Which handle a tap on the rail moves: the nearer one, and the end when
    the tap is exactly between them, since extending towards today is the
    more usual wish. */
export function nearestHandle(span: Span, day: number): SpanHandle {
  return Math.abs(day - span.start) < Math.abs(day - span.end) ? 'start' : 'end';
}

export interface EraBand {
  id: string;
  name: string;
  start: number;
  end: number;
  /** The era reaches back before the journal (ADR-0049); the band runs to
      the rail's start and says so with an open edge. */
  openStart: boolean;
  /** The era is still running; the band runs to today. */
  openEnd: boolean;
}

/** The eras as bands on the rail, clamped to it. An era wholly ahead of
    today draws nothing: the rail is what is behind the person. */
export function eraBands(
  eras: readonly (EraSpan & { id: string })[],
  railStart: number,
  todayEpochDay: number
): EraBand[] {
  const out: EraBand[] = [];
  for (const era of eras) {
    if (era.startEpochDay !== null && era.startEpochDay > todayEpochDay) continue;
    const start = Math.max(railStart, era.startEpochDay ?? railStart);
    const end = Math.min(todayEpochDay, era.endEpochDay ?? todayEpochDay);
    if (end < start) continue;
    out.push({
      id: era.id,
      name: era.name,
      start,
      end,
      openStart: era.startEpochDay === null,
      openEnd: era.endEpochDay === null
    });
  }
  return out;
}

/* Select regimen episodes and surgery days from journal/chartAnnotations.ts,
   the shared dated-history query; the rail draws eras from their own table
   and milestones from their mirror. Tryouts, dose pauses, appointments,
   recovery windows and area completion or suspension are left to their own
   screens: the rail is the eras, the regimen under them, and the days that
   happened. */

/** The kind of stretch the history layer draws under the eras. A band
    still says which kind it is, so the eras and the episodes stay two
    tables (`span.ts`'s header refuses merging them). */
export type RailHistoryKind = 'regimen';

const HISTORY_ORDER: readonly RailHistoryKind[] = ['regimen'];

/** One stretch on the rail, already clamped to it. `openStart`/`openEnd`
    carry the same meaning `EraBand` gives them: the band runs off the end
    of the rail rather than ending there, so the edge is not drawn. */
export interface RailBand {
  id: string;
  kind: RailHistoryKind;
  /** An episode's drug. The query types it nullable because some kinds
      have no name of their own; an episode is not one, so the rail falls
      back to the kind's own word rather than drawing an unnamed band. */
  name: string | null;
  start: number;
  end: number;
  openStart: boolean;
  openEnd: boolean;
}

/** A day on the rail rather than a stretch: a milestone, or a procedure's
    surgery day. Drawn as a mark, not a band. */
export type RailDayKind = 'milestone' | 'surgery';

export interface RailDay {
  id: string;
  kind: RailDayKind;
  /** A milestone's name, a procedure's. A procedure may have none, and the
      kind's own word stands in. */
  name: string | null;
  day: number;
}

/** What the legend can name: the eras, the rail's own top layer, the
    history kinds under them, and the two kinds of day. */
export type RailLegendKind = 'era' | RailHistoryKind | RailDayKind;

const HISTORY_OF_ANNOTATION: Partial<Record<ChartAnnotation['kind'], RailHistoryKind>> = {
  regimen: 'regimen'
};

/** The regimen episodes out of a range's annotations, in the order the
    query already sorted them (oldest first).

    `annotationsInRange` has done the clamping, so an episode that started
    before the rail arrives already cut to the rail's start and knowing that
    its own start fell outside - which is exactly the open edge a band
    draws. A stretch still running arrives reaching to today with
    `endsInRange` false, the same. */
export function historyBands(annotations: readonly ChartAnnotation[]): RailBand[] {
  const out: RailBand[] = [];
  for (const annotation of annotations) {
    const kind = HISTORY_OF_ANNOTATION[annotation.kind];
    if (!kind) continue;
    out.push({
      id: annotation.id,
      kind,
      name: annotation.name,
      start: annotation.fromEpochDay,
      end: annotation.toEpochDay,
      openStart: !annotation.startsInRange,
      openEnd: !annotation.endsInRange
    });
  }
  return out;
}

/** The milestones and surgery days on the rail, oldest first. A day before
    the rail's start or after today is not drawn: a milestone still ahead is
    not history. Surgeries come from the same annotations the bands do; a
    procedure with no date yet never reaches here, since the query drops a
    record with no day. */
export function railDays(
  input: { milestones: readonly { id: string; name: string; epochDay: number }[]; annotations: readonly ChartAnnotation[] },
  railStart: number,
  todayEpochDay: number
): RailDay[] {
  const days: RailDay[] = [
    ...input.milestones.map((ms) => ({ id: ms.id, kind: 'milestone' as const, name: ms.name, day: ms.epochDay })),
    ...input.annotations
      .filter((annotation) => annotation.kind === 'surgery')
      .map((annotation) => ({ id: annotation.id, kind: 'surgery' as const, name: annotation.name, day: annotation.fromEpochDay }))
  ];
  return days
    .filter((day) => day.day >= railStart && day.day <= todayEpochDay)
    .sort((a, b) => a.day - b.day || (a.kind === b.kind ? 0 : a.kind === 'milestone' ? -1 : 1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Which history kinds this journal has anything of, in lane order. A kind
    with no band takes no lane, so a journal with no regimen has no empty
    row under its eras. */
export function historyKindsPresent(bands: readonly RailBand[]): RailHistoryKind[] {
  const present = new Set(bands.map((band) => band.kind));
  return HISTORY_ORDER.filter((kind) => present.has(kind));
}

/** What the legend names, in the rail's own order: the eras first, since they are the layer
    that stands up, then the lanes bottom-up, then the days. Absent kinds are absent - a
    journal with no regimen does not read "Regimen". */
export function railLegendKinds(bands: readonly RailBand[], hasEras: boolean, days: readonly RailDay[]): RailLegendKind[] {
  const dayKinds = (['milestone', 'surgery'] as const).filter((kind) => days.some((day) => day.kind === kind));
  return [...(hasEras ? (['era'] as const) : []), ...historyKindsPresent(bands), ...dayKinds];
}

export type StretchPresetKey = 'd30' | 'd90' | 'year' | 'all';

/** The common stretches, each ending today, as the span each one sets.

    Not clamped by hand: a stretch that would begin before the rail begins
    is the rail's own start. A stretch that comes out the same as a wider
    one after that (a 70-day journal's last 90 days is everything) is left
    out, since two buttons for one answer say a difference that is not
    there. A rail of 30 days or fewer has one stretch in it, so there is
    nothing to choose between and the list is empty. */
export function stretchPresets(railStart: number, todayEpochDay: number): { key: StretchPresetKey; span: Span }[] {
  const yearStart = epochDayFromLocalDate(new Date(localDateFromEpochDay(todayEpochDay).getFullYear(), 0, 1));
  const clamp = (start: number): Span => ({ start: Math.max(railStart, start), end: todayEpochDay });
  const all: { key: StretchPresetKey; span: Span }[] = [
    { key: 'd30', span: clamp(todayEpochDay - 29) },
    { key: 'd90', span: clamp(todayEpochDay - 89) },
    { key: 'year', span: clamp(yearStart) },
    { key: 'all', span: clamp(railStart) }
  ];
  /* Narrowest first, so a short stretch is never listed after a longer one (in January this
     year is shorter than 30 days). */
  all.sort((a, b) => b.span.start - a.span.start);
  const kept = all.filter((preset, i) => !all.slice(i + 1).some((wider) => wider.span.start === preset.span.start));
  return kept.length > 1 ? kept : [];
}

/** Query shared by span readings. */
export function spanRangeQuery(span: Span): string {
  return `?from=${dateInputValueFromEpochDay(span.start)}&to=${dateInputValueFromEpochDay(span.end)}`;
}

/** Whether a settled span is due the "name this
    stretch" offer, given the spans already handled - named or dismissed -
    this session. Never for a span overlapping one already handled, which is
    what keeps a handle nudged by a day, or a span narrowed inside the one
    just dismissed, from raising the offer again for what is substantially
    the same stretch. */
export function eraOfferDue(span: Span, handled: readonly Span[]): boolean {
  return !handled.some((h) => spanOverlapsRange({ startEpochDay: h.start, endEpochDay: h.end }, span.start, span.end));
}

/* ## The same facts as a list

   The rail's own bands are 8px high and its marks smaller, which is a picture of a history
   rather than a set of targets: the first audit's U4 measured them and asked for an
   accessible way to the same facts that does not depend on aim. The list the door draws
   under the rail reads from here, so the two never disagree about what the rail holds -
   the same clamped days and the same identities.

   Nothing new is read for it. The eras arrive as `eraBands` already clamped them, the
   episodes as `historyBands` did and the days as `railDays` did; this orders them and says
   what each one selects. */

/** What the rail draws that somebody can point at. `era` is not a history
    kind - an era is the rail's own top layer - so this names what a person
    sees rather than how it is drawn, the same way `RailLegendKind` does. */
export type RailFactKind = 'era' | RailHistoryKind | RailDayKind;

/** One selectable fact, with the days it covers on the rail. */
export interface RailFact {
  id: string;
  kind: RailFactKind;
  /** The person's own name for it, or null where the record has none and
      the kind's own word stands in. */
  name: string | null;
  /** The fact's own days, clamped to the rail exactly as the band is drawn.
      A day carries its one day at both ends. */
  start: number;
  end: number;
  /** A day rather than a stretch, which selects differently (`factSpan`). */
  isDay: boolean;
}

/** Newest first, which is the order a person reads their own history in
    when they are looking for something recent. Ties break by kind and then
    by id so the list never reorders itself between renders. */
const FACT_ORDER: readonly RailFactKind[] = ['era', 'regimen', 'milestone', 'surgery'];

/** Every fact on the rail as one list. Everything arrives already clamped
    (`eraBands`, `historyBands`, `railDays`). */
export function railFacts(input: { eras: readonly EraBand[]; history: readonly RailBand[]; days: readonly RailDay[] }): RailFact[] {
  const facts: RailFact[] = [
    ...input.eras.map((era) => ({ id: era.id, kind: 'era' as const, name: era.name, start: era.start, end: era.end, isDay: false })),
    ...input.history.map((band) => ({ id: band.id, kind: band.kind, name: band.name, start: band.start, end: band.end, isDay: false })),
    ...input.days.map((day) => ({ id: day.id, kind: day.kind, name: day.name, start: day.day, end: day.day, isDay: true }))
  ];
  return facts.sort(
    (a, b) =>
      b.end - a.end ||
      b.start - a.start ||
      FACT_ORDER.indexOf(a.kind) - FACT_ORDER.indexOf(b.kind) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/** The span a fact in the list selects: a stretch's own two days, or the door's default
    window ending on a day, since one day is not a reading. On the rail a tap on a day's
    mark only names it; the list row is where a day is chosen as the end of a span. */
export function factSpan(fact: RailFact, railStart: number): Span {
  return fact.isDay ? defaultSpan(railStart, fact.end) : { start: fact.start, end: fact.end };
}

/** The most year marks one rail draws. A journal spans decades; a rail that
    reaches back further (a day stored near the minimum JS date) keeps every
    Nth year instead of building a mark per year. */
const MAX_YEAR_TICKS = 200;

/** Each 1 January strictly after the rail's start and no later than today:
    the marks a rail of years is read by, thinned to MAX_YEAR_TICKS. */
export function yearTicks(railStart: number, todayEpochDay: number): { epochDay: number; year: number }[] {
  const out: { epochDay: number; year: number }[] = [];
  const first = localDateFromEpochDay(railStart).getFullYear() + 1;
  const last = localDateFromEpochDay(todayEpochDay).getFullYear();
  const step = Math.max(1, Math.ceil((last - first + 1) / MAX_YEAR_TICKS));
  for (let year = first; year <= last; year += step) {
    const epochDay = epochDayFromLocalDate(new Date(year, 0, 1));
    if (epochDay > railStart && epochDay <= todayEpochDay) out.push({ epochDay, year });
  }
  return out;
}

/** The Look back door's active span across in-session visits and Back
    restoration. Plain module memory, cleared on reload. */
let lastLookBackSpan: Span | null = null;

export function getLastLookBackSpan(): Span | null {
  return lastLookBackSpan;
}

export function setLastLookBackSpan(span: Span | null): void {
  lastLookBackSpan = span;
}
