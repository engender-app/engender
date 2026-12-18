import { describe, expect, it } from 'vitest';

import type { Era, Milestone } from './types';
import { railAnchors, railRiver, railScale, riverBars, type SizedAnchor } from './milestoneRail';

const TODAY = 20500;

const milestone = (id: string, epochDay: number): Milestone => ({
  id,
  name: id,
  epochDay,
  description: '',
  templateKey: null,
  photo: null
});
const era = (id: string, startEpochDay: number | null, endEpochDay: number | null): Era => ({ id, name: id, startEpochDay, endEpochDay });
const ids = (anchors: { id: string }[]) => anchors.map((a) => a.id);

describe('what sits on the rail', () => {
  it('draws nothing at all with no milestones', () => {
    expect(railAnchors([], [era('e', 20000, null)], TODAY, 20000)).toEqual([]);
  });

  it('marks today between the last milestone behind and the first ahead', () => {
    expect(ids(railAnchors([milestone('past', TODAY - 30), milestone('soon', TODAY + 30)], [], TODAY, TODAY - 30))).toEqual(['past', 'today', 'soon']);
  });

  it('opens on today where every milestone is ahead, and closes on it where every one is behind', () => {
    expect(ids(railAnchors([milestone('soon', TODAY + 10)], [], TODAY, TODAY))).toEqual(['today', 'soon']);
    expect(ids(railAnchors([milestone('old', TODAY - 10)], [], TODAY, TODAY - 10))).toEqual(['old', 'today']);
  });

  it('puts a milestone dated today before the marker, and an era before a milestone on its first day', () => {
    const anchors = railAnchors([milestone('now', TODAY), milestone('start', TODAY - 50)], [era('e', TODAY - 50, null)], TODAY, TODAY - 50);
    expect(ids(anchors)).toEqual(['era:e', 'start', 'now', 'today']);
  });

  it('closes an open era at the journal edges and at today, and leaves out one that has not begun', () => {
    const anchors = railAnchors(
      [milestone('m', TODAY - 100)],
      [era('before', null, TODAY - 200), era('now', TODAY - 150, null), era('later', TODAY + 5, null)],
      TODAY,
      TODAY - 400
    );
    const eras = anchors.flatMap((a) => (a.kind === 'era' ? [a.era] : []));
    expect(eras.map((e) => [e.id, e.start, e.end])).toEqual([
      ['before', TODAY - 400, TODAY - 200],
      ['now', TODAY - 150, TODAY]
    ]);
    expect(eras.map((e) => e.index)).toEqual([0, 1]);
  });

  it('marks a milestone ahead of today as future', () => {
    const anchors = railAnchors([milestone('soon', TODAY + 1), milestone('now', TODAY)], [], TODAY, TODAY);
    expect(anchors.flatMap((a) => (a.kind === 'milestone' ? [[a.id, a.future]] : []))).toEqual([
      ['now', false],
      ['soon', true]
    ]);
  });
});

/* A block `lead` px above its day's line and `below` px under it. */
const sized = (id: string, day: number, lead = 10, below = 30): SizedAnchor => ({ id, day, lead, below });
const OPTS = { pxDay: 2, foldAt: 45, foldPx: 40, gap: 20 };

describe('days to pixels', () => {
  it('runs at true time where nothing crowds', () => {
    const scale = railScale([sized('a', 100), sized('b', 200)], [100, 120, 140, 160, 180, 200], 100, 200, 200, OPTS);
    expect(scale.y.get('b')! - scale.y.get('a')!).toBe(200);
    expect(scale.yOf(150) - scale.yOf(100)).toBe(100);
  });

  it('stretches so one block never comes within the gap of the next', () => {
    const anchors = [sized('a', 100, 10, 60), sized('b', 103, 25, 30), sized('c', 104, 10, 30)];
    const scale = railScale(anchors, [100, 103, 104], 100, 110, 110, OPTS);
    for (let i = 1; i < anchors.length; i++) {
      const above = scale.y.get(anchors[i - 1].id)! + anchors[i - 1].below;
      const top = scale.y.get(anchors[i].id)! - anchors[i].lead;
      expect(top - above).toBeGreaterThanOrEqual(OPTS.gap - 1e-9);
    }
  });

  it('keeps day order everywhere, through a stretch', () => {
    const scale = railScale([sized('a', 100, 10, 200), sized('b', 110)], [100, 105, 110], 90, 120, 120, OPTS);
    for (let d = 90; d < 120; d++) expect(scale.yOf(d + 1)).toBeGreaterThan(scale.yOf(d));
  });

  it('folds a long quiet stretch behind today to a fixed height, and never one that reaches today', () => {
    const quiet = railScale([sized('a', 100, 1, 1), sized('b', 300, 1, 1)], [100, 300], 100, 400, 400, OPTS);
    /* 199 empty days between them: folded to foldPx instead of 398px. */
    expect(quiet.y.get('b')! - quiet.y.get('a')!).toBe(2 + OPTS.foldPx);
    const toToday = railScale([sized('a', 100)], [100], 100, 300, 300, OPTS);
    expect(toToday.yOf(300) - toToday.yOf(100)).toBe(400);
  });

  it('leaves a stretch shorter than the fold at true time', () => {
    const scale = railScale([sized('a', 100), sized('b', 140)], [100, 140], 100, 140, 140, OPTS);
    expect(scale.y.get('b')! - scale.y.get('a')!).toBe(80);
  });

  it('is as tall as the last day', () => {
    const scale = railScale([sized('a', 100)], [100], 100, 120, 110, OPTS);
    expect(scale.height).toBe(scale.yOf(121));
  });
});

describe('the river', () => {
  it('is a week a point, zero where nothing was written and one at the busiest week', () => {
    const river = railRiver(
      [
        { epochDay: 100, count: 1 },
        { epochDay: 101, count: 2 },
        { epochDay: 130, count: 1 }
      ],
      100,
      140
    );
    expect(river.every((p) => p.value >= 0 && p.value <= 1)).toBe(true);
    expect(Math.max(...river.map((p) => p.value))).toBe(1);
    expect(river.find((p) => p.day > 114 && p.day < 121)!.value).toBe(0);
    expect(river[0].day).toBe(100);
    expect(river[river.length - 1].day).toBe(140);
  });

  it('draws nothing across weeks with no entries, not even the edge of a busy neighbour', () => {
    /* Entries in the first week (100-106) and the sixth (135-141), none in between. The
       smoothing used to lend an empty week a quarter of its neighbour, and the bars between
       two week middles tapered half a week into the empty stretch, so a quiet month read as
       a thin steady river. */
    const counts = [
      { epochDay: 101, count: 3 },
      { epochDay: 136, count: 3 }
    ];
    const river = railRiver(counts, 100, 141);
    expect(river.filter((p) => p.day >= 107 && p.day <= 134).every((p) => p.value === 0)).toBe(true);
    const bars = riverBars(river.map((p) => ({ y: p.day, value: p.value })), 1);
    expect(bars.filter((b) => b.y >= 107 && b.y <= 134)).toEqual([]);
    expect(bars.some((b) => b.y < 107) && bars.some((b) => b.y > 134)).toBe(true);
  });

  it('is flat with no entries', () => {
    expect(railRiver([], 100, 140).every((p) => p.value === 0)).toBe(true);
  });

  it('ends at today: an entry dated ahead is not drawn past it', () => {
    const river = railRiver([{ epochDay: 150, count: 3 }], 100, 140);
    expect(Math.max(...river.map((p) => p.day))).toBe(140);
  });
});

describe('the river as bars', () => {
  const points = [
    { y: 0, value: 0 },
    { y: 40, value: 1 },
    { y: 80, value: 0 }
  ];

  it('puts a bar every pitch down the river, its value read off the river there', () => {
    expect(riverBars(points, 10)).toEqual([
      { y: 10, value: 0.25 },
      { y: 20, value: 0.5 },
      { y: 30, value: 0.75 },
      { y: 40, value: 1 },
      { y: 50, value: 0.75 },
      { y: 60, value: 0.5 },
      { y: 70, value: 0.25 }
    ]);
  });

  it('leaves out where the river is shut', () => {
    expect(riverBars([{ y: 0, value: 0 }, { y: 20, value: 0 }, { y: 30, value: 1 }], 5).map((b) => b.y)).toEqual([25, 30]);
  });

  it('copes with points at the same height, as a fold can make', () => {
    expect(riverBars([{ y: 0, value: 0 }, { y: 10, value: 1 }, { y: 10, value: 0.5 }, { y: 20, value: 0 }], 10)).toEqual([{ y: 10, value: 1 }]);
  });
});
