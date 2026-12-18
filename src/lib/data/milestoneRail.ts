/* The milestone rail's geometry, kept pure so it can be tested without a page: what sits on
   the rail, where each day falls, and how wide the river is week by week. MilestoneRail
   measures its blocks and draws; everything it draws is placed by these three functions.

   The scale is true time. A long stretch behind today with nothing in it folds to a fixed
   height, and the scale then stretches between two blocks that would otherwise touch, so
   the words never collide however close two dates are. */

import type { Era, Milestone } from './types';

/** An era with both ends resolved: an open start begins where the journal does, and an
    end that is open or still ahead stops at today, since the rail draws no era into the
    future. `index` is the era's place among the drawn ones, which picks its colour. */
export interface RailEra {
  id: string;
  name: string;
  start: number;
  end: number;
  index: number;
}

export type RailAnchor =
  | { kind: 'era'; id: string; day: number; era: RailEra }
  | { kind: 'milestone'; id: string; day: number; milestone: Milestone; future: boolean }
  | { kind: 'today'; id: 'today'; day: number };

/* At the same day an era opens before a milestone, and a milestone dated today comes
   before the marker: the marker is where the line stops being the past. */
const ORDER = { era: 0, milestone: 1, today: 2 } as const;

/** Everything that takes room on the rail, in day order. `firstDay` is the journal's
    first day, entries and milestones both, which an era with no start begins at. A
    journal with no milestones gets nothing: the screen has an empty state for that. */
export function railAnchors(milestones: readonly Milestone[], eras: readonly Era[], today: number, firstDay: number): RailAnchor[] {
  if (!milestones.length) return [];
  const out: RailAnchor[] = [];
  let index = 0;
  for (const era of eras) {
    const start = era.startEpochDay ?? Math.min(firstDay, today);
    const end = Math.min(era.endEpochDay ?? today, today);
    if (start > today || end < start) continue;
    out.push({ kind: 'era', id: `era:${era.id}`, day: start, era: { id: era.id, name: era.name, start, end, index: index++ } });
  }
  for (const milestone of milestones) {
    out.push({ kind: 'milestone', id: milestone.id, day: milestone.epochDay, milestone, future: milestone.epochDay > today });
  }
  out.push({ kind: 'today', id: 'today', day: today });
  return out.sort((a, b) => a.day - b.day || ORDER[a.kind] - ORDER[b.kind]);
}

/** A block on the rail: its anchor day's line sits `lead` px under the block's top, and
    the block runs on `below` px under that line. */
export interface SizedAnchor {
  id: string;
  day: number;
  lead: number;
  below: number;
}

export interface RailScaleOptions {
  /** Pixels per day at true time. */
  pxDay: number;
  /** How many empty days in a row behind today fold. */
  foldAt: number;
  /** The height a fold takes, however long it is. */
  foldPx: number;
  /** The least air between one block's bottom and the next one's top. */
  gap: number;
}

export interface RailScale {
  /** The y of each anchor's line, by anchor id. */
  y: Map<string, number>;
  /** The y of any day, fractional days included, clamped to the rail. */
  yOf(day: number): number;
  height: number;
}

/** Days `start` to `end` to pixels. `busy` are the days that hold something - an entry, a
    milestone - which no fold may swallow. `anchors` must be in day order. */
export function railScale(anchors: readonly SizedAnchor[], busy: Iterable<number>, start: number, end: number, today: number, options: RailScaleOptions): RailScale {
  const { pxDay, foldAt, foldPx, gap } = options;
  const span = end - start + 2;
  const held = new Set(busy);
  for (const a of anchors) held.add(a.day);

  /* True time with folds: base[i] is the y of day start + i before any stretching. A
     stretch that runs up to today stays at true time, so the quiet since the last thing
     written reads as long as it was. */
  const base = new Float64Array(span);
  let y = 0;
  for (let d = start; d <= end + 1; d++) {
    let run = 0;
    while (d + run < end && d + run > start && !held.has(d + run)) run++;
    const fold = run >= foldAt && d + run < today;
    for (let k = 0; k < Math.max(1, run); k++) {
      base[d + k - start] = fold ? y + (k / run) * foldPx : y;
      if (!fold) y += pxDay;
    }
    if (fold) y += foldPx;
    d += Math.max(1, run) - 1;
  }
  const baseOf = (day: number) => base[Math.max(0, Math.min(span - 1, day - start))];

  /* Each anchor that would come within `gap` of the block above it pushes it and
     everything after it down, the push spread evenly over the days between the two so the
     scale never jumps. */
  const shifts: { from: number; to: number; by: number }[] = [];
  const at = new Map<string, number>();
  let pushed = 0;
  let previous: { day: number; bottom: number } | null = null;
  for (const a of anchors) {
    let line = baseOf(a.day) + pushed;
    if (previous) {
      const by = previous.bottom + gap + a.lead - line;
      if (by > 0) {
        shifts.push({ from: previous.day, to: a.day, by });
        pushed += by;
        line += by;
      }
    }
    at.set(a.id, line);
    previous = { day: a.day, bottom: line + a.below };
  }

  const yOf = (day: number) => {
    const whole = Math.floor(day);
    let v = baseOf(whole) + (baseOf(whole + 1) - baseOf(whole)) * (day - whole);
    for (const { from, to, by } of shifts) {
      if (day >= to) v += by;
      else if (day > from) v += (by * (day - from)) / (to - from);
    }
    return v;
  };
  return { y: at, yOf, height: yOf(end + 1) };
}

/** How much was written, week by week from `start` to today, each week's count smoothed
    with its neighbours' and scaled so the busiest week is 1. A week with entries is a point
    on its middle day. A week with none is 0 from its first day to its last, so no bar lands
    in it: smoothed or read between two middles, an empty week took a share of its
    neighbour and a quiet stretch drew as a thin, steady river. The first and last points
    are `start` and today at 0, so the river closes at both ends. */
export function railRiver(counts: readonly { epochDay: number; count: number }[], start: number, today: number): { day: number; value: number }[] {
  const weeks = Math.max(1, Math.ceil((today - start + 1) / 7));
  const raw = new Array<number>(weeks).fill(0);
  for (const { epochDay, count } of counts) {
    if (epochDay < start || epochDay > today) continue;
    raw[Math.floor((epochDay - start) / 7)] += count;
  }
  const smooth = raw.map((c, i) => (c === 0 ? 0 : ((raw[i - 1] ?? 0) + 2 * c + (raw[i + 1] ?? 0)) / 4));
  const max = Math.max(...smooth);
  const points = smooth.flatMap((c, i) =>
    c === 0
      ? [
          { day: Math.min(today, start + i * 7), value: 0 },
          { day: Math.min(today, start + i * 7 + 6), value: 0 }
        ]
      : [{ day: Math.min(today, start + i * 7 + 3.5), value: c / max }]
  );
  return [{ day: start, value: 0 }, ...points, { day: today, value: 0 }];
}

/** The river drawn as bars: one every `pitch` px down it, each with the river's value at
    that height, read off a straight line between its two nearest points. `points` run down
    the page, `y` never decreasing; where the river is shut there is no bar. */
export function riverBars(points: readonly { y: number; value: number }[], pitch: number): { y: number; value: number }[] {
  const out: { y: number; value: number }[] = [];
  if (points.length < 2) return out;
  const top = points[0].y;
  const bottom = points[points.length - 1].y;
  let i = 0;
  for (let k = 0; top + k * pitch <= bottom; k++) {
    const y = top + k * pitch;
    while (i < points.length - 2 && (points[i + 1].y < y || points[i + 1].y === points[i].y)) i++;
    const a = points[i];
    const b = points[i + 1];
    const value = b.y > a.y ? a.value + ((b.value - a.value) * (y - a.y)) / (b.y - a.y) : a.value;
    if (value > 0) out.push({ y, value });
  }
  return out;
}
