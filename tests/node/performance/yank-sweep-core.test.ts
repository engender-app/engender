// @ts-nocheck
/* The yank sweep's arithmetic, unit-tested on synthetic frames. The desktop sweep proved itself by injecting wrong marks into a
   real browser; that proves the whole chain but says nothing about which
   half broke when it goes quiet. These pin the four failure shapes - and,
   just as much, the shapes that must NOT be flagged, because a detector
   that fires on every legitimate animation is a detector nobody reads.

   The hydration sweep's additions are pinned here too: the
   wider teleport floor over its calmer window, the camera's transient
   arithmetic on synthetic gray frames, and the screen inventory the two
   crawlers walk. */
import { describe, expect, it } from 'vitest';

import {
  BLOAT_PX,
  COLOR_DELTA,
  HYDRATION_NEEDS,
  HYDRATION_PX,
  PROOF,
  TELEPORT_PX,
  colorDistance,
  deviceTargetFromArgs,
  findPixelYanks,
  findYanks,
  hydrationScreensFor,
  isBlankGray,
  missingProofYanks,
  parseCssColor,
  readRenderYanks,
  clipInsetBox,
  replySlices,
  scenesFor,
  scrapeIdExpression
} from '../../yank-sweep-core.mjs';

/** A frame holding one mark, sized and placed - the shape the rows
 *  instrument produces, minus everything the arithmetic does not read. */
const frame = (row, at) => ({ at, active: false, rows: row ? { mark: row } : {}, vt: {} });
const mark = (over = {}) => ({ x: 10, y: 20, w: 100, h: 24, o: 1, ...over });
/** `n` frames of the same resting mark - the stillness a spike is read
 *  against. */
const still = (n, over) => Array.from({ length: n }, (_, i) => frame(mark(over), i * 16));

describe('readRenderYanks', () => {
  it('accepts one painted frame and rejects blank or empty casts', async () => {
    const painted = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVQI12NgYGD4//8/AAYBAv4Kby8eAAAAAElFTkSuQmCC';
    const blank = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR7sAAAAASUVORK5CYII=';
    await expect(readRenderYanks([{ data: painted, at: 0 }], '/tmp', 'static', 'light', undefined, { readyFrame: painted })).resolves.toEqual({ cast: 1, findings: [] });
    await expect(readRenderYanks([{ data: painted, at: 0 }], '/tmp', 'old', 'light', undefined, { readyFrame: blank })).rejects.toThrow('first frame does not match the ready screen');
    await expect(readRenderYanks([{ data: blank, at: 0 }], '/tmp', 'blank', 'light')).rejects.toThrow('only 1 screencast frames');
    await expect(readRenderYanks([], '/tmp', 'missing', 'light')).rejects.toThrow('only 0 screencast frames');
  });
});

describe('findYanks', () => {
  it('reports a mark that teleports between two still frames', () => {
    /* Eight frames of a smooth 6px slide, then 200px in one - and it stays
       teleported, so the return trip is not what gets flagged. */
    const frames = [
      ...Array.from({ length: 8 }, (_, i) => frame(mark({ y: 20 + i * 6 }), i * 16)),
      frame(mark({ y: 20 + 8 * 6 + 200 }), 128),
      ...still(4, { y: 20 + 8 * 6 + 200 })
    ];
    const yanks = findYanks(frames, 'rows');
    expect(yanks).toContainEqual(
      expect.objectContaining({ kind: 'teleport', mark: 'mark' })
    );
  });

  it('ignores a jump made while a sheet covers the mark, and reports the same jump uncovered', () => {
    const run = (over) => [
      ...Array.from({ length: 4 }, (_, i) => frame(mark({ y: 300, ...over }), i * 16)),
      frame(mark({ y: 447, ...over }), 64),
      ...still(4, { y: 447, ...over })
    ];
    const stats = {};
    expect(findYanks(run({ cv: true }), 'rows', undefined, undefined, undefined, stats).filter((y) => y.kind === 'teleport')).toEqual([]);
    expect(stats.covered).toBe(1);
    expect(findYanks(run({}), 'rows')).toContainEqual(expect.objectContaining({ kind: 'teleport', mark: 'mark' }));
  });

  it('ignores a jump made at zero opacity, counts it, and reports the same jump once it paints', () => {
    /* A group fading in behind a delay moves with the layout around it while nothing of it
       is painted. The sweep that flagged it had `c` falling on the steps either side, which
       dropped them, so the jump had nothing to be read against. */
    const run = (over) => [
      ...Array.from({ length: 4 }, (_, i) => frame(mark({ y: 300, c: 0.5, ...over }), i * 16)),
      frame(mark({ y: 331, c: 0.6, ...over }), 64),
      ...still(4, { y: 331, c: 0.6, ...over })
    ];
    const stats = {};
    expect(findYanks(run({ o: 0 }), 'rows', undefined, undefined, undefined, stats).filter((y) => y.kind === 'teleport')).toEqual([]);
    expect(stats.unpainted).toBe(1);
    expect(findYanks(run({ o: 0.3 }), 'rows')).toContainEqual(expect.objectContaining({ kind: 'teleport', mark: 'mark' }));
  });

  it('skips an arrival of a mark resting beneath the app nav, counts it once, and counts a static one not at all', () => {
    const arriving = (over) => [
      frame(mark({ o: 0, c: 0, v: false, y: 810, ...over }), 0),
      frame(mark({ o: 0, c: 0, v: false, y: 810, ...over }), 16),
      frame(mark({ o: 1, c: 1, v: true, y: 810, ...over }), 32),
      ...still(4, { y: 810, ...over })
    ];
    const stats = {};
    expect(findYanks(arriving({ nv: true }), 'rows', undefined, undefined, undefined, stats).filter((y) => y.kind === 'arrival')).toEqual([]);
    expect(stats.coveredArrivals).toBe(1);
    expect(findYanks(arriving({}), 'rows')).toContainEqual(expect.objectContaining({ kind: 'arrival', mark: 'mark' }));
    const quiet = {};
    findYanks(still(6, { y: 810, nv: true }), 'rows', undefined, undefined, undefined, quiet);
    expect(quiet.coveredArrivals ?? 0).toBe(0);
  });

  it('reads the first move of a slide as a slide when the fade beside it started a frame early', () => {
    /* The care-stock-add pass that flagged: the old content slides up with its sheet while it fades,
       and the fade (c falling) began on the second pair, so the pairs beside the first move were
       dropped as fades and the 17.5px first move had no moving neighbour. */
    const slide = (ys, cs) => ys.map((y, i) => ({ ...frame(mark({ y, c: cs[i], v: cs[i] > 0 }), 5 + i * 16), ft: 16.7 * (i + 1) }));
    const stats = {};
    const frames = slide([688, 670.5, 646.1, 617, 581.8, 539.7], [1, 1, 0.68, 0.155, 0, 0]);
    expect(findYanks(frames, 'rows', undefined, undefined, undefined, stats).filter((y) => y.kind === 'teleport')).toEqual([]);
    expect(stats.slidingWhileFading).toBe(1);
  });

  it('still reports a teleport whose fading neighbours are not moving', () => {
    const frames = [
      ...Array.from({ length: 3 }, (_, i) => ({ ...frame(mark({ y: 300, c: 1 }), i * 16), ft: 16.7 * (i + 1) })),
      { ...frame(mark({ y: 318, c: 1 }), 48), ft: 66.8 },
      { ...frame(mark({ y: 318, c: 0.6 }), 64), ft: 83.5 },
      { ...frame(mark({ y: 318, c: 0.2 }), 80), ft: 100.2 }
    ];
    expect(findYanks(frames, 'rows')).toContainEqual(expect.objectContaining({ kind: 'teleport', mark: 'mark' }));
  });

  it('still reports a jump beside a fading pair that is the only other move', () => {
    const f = (y, c, at) => ({ ...frame(mark({ y, c, v: c > 0 }), at), ft: 16.7 * (at / 16 + 1) });
    const frames = [f(300, 1, 0), f(300, 1, 16), f(300, 1, 32), f(340, 1, 48), f(380, 0.5, 64), f(380, 0.2, 80), f(380, 0.1, 96)];
    expect(findYanks(frames, 'rows')).toContainEqual(expect.objectContaining({ kind: 'teleport', mark: 'mark' }));
  });

  it('ignores a layout move made at opacity 0 or by a link whose pictures are all at 0, and reports the same move painted', () => {
    const run = (over) => [
      ...Array.from({ length: 4 }, (_, i) => frame(mark({ y: 300, ...over }), i * 16)),
      frame(mark({ y: 447, ...over }), 64),
      ...still(4, { y: 447, ...over })
    ];
    const teleports = (over, stats = {}) =>
      findYanks(run(over), 'rows', undefined, undefined, undefined, stats).filter((y) => y.kind === 'teleport');
    const hidden = {};
    expect(teleports({ o: 0 }, hidden)).toEqual([]);
    expect(hidden.unpainted).toBe(1);
    expect(teleports({ o: 1, vo: 0 })).toEqual([]);
    expect(teleports({ o: 1, vo: 0.021 })).toEqual([]);
    expect(teleports({ o: 1, vo: 0.2 })).toHaveLength(1);
    expect(teleports({ o: 1, vo: 1 })).toHaveLength(1);
    expect(teleports({ o: 1 })).toHaveLength(1);
  });

  it('does not call a background-only box a vanish once its background had faded out, but still does when it had not', () => {
    const rows = (bg, over) => [
      ...Array.from({ length: 3 }, (_, i) => frame(mark({ bg, ...over }), i * 16)),
      frame(null, 48),
      ...Array.from({ length: 4 }, (_, i) => frame(null, 64 + i * 16))
    ];
    const settles = 7;
    const vanishes = (frames, stats = {}) =>
      findYanks(frames, 'rows', settles, undefined, undefined, stats).filter((y) => y.kind === 'vanish');
    const faded = {};
    expect(vanishes(rows('rgba(233, 241, 247, 0)', { bo: true }), faded)).toEqual([]);
    expect(faded.fadedPaintLeft).toBe(1);
    expect(vanishes(rows('rgba(233, 241, 247, 0)', {}))).toHaveLength(1);
    expect(vanishes(rows('rgba(233, 241, 247, 0.6)', { bo: true }))).toHaveLength(1);
  });

  it('does not read a row sliding off the viewport edge as still, and still reports a lone jump', () => {
    const slide = (ys, cs) => ys.map((y, i) => frame(mark({ y, c: cs[i], v: cs[i] > 0 }), i * 16));
    const stats = {};
    expect(
      findYanks(slide([752, 752, 752, 782, 818, 864, 920], [1, 1, 1, 1, 0.47, 0, 0]), 'rows', undefined, undefined, undefined, stats)
    ).toEqual([]);
    expect(stats.slidingWhileFading).toBe(1);
    expect(findYanks(slide([752, 752, 752, 782, 782, 782, 782], [1, 1, 1, 1, 1, 1, 1]), 'rows')).toContainEqual(
      expect.objectContaining({ kind: 'teleport', mark: 'mark' })
    );
    expect(findYanks(slide([752, 752, 752, 782, 785, 785, 785], [1, 1, 1, 1, 0.9, 0.9, 0.9]), 'rows')).toContainEqual(
      expect.objectContaining({ kind: 'teleport', mark: 'mark' })
    );
  });

  it('reads a row that leaves the viewport in one step as the slide continuing, not as stillness beyond it', () => {
    /* calendar-month-open at 390: a pill 20px into its slide, then gone off the bottom edge in the
       next frame, with only hidden pairs after it. */
    const f = (y, c, at) => ({ ...frame(mark({ y, c, o: c, v: c > 0 }), at), ft: 16.7 * (at / 16 + 1) });
    const slide = [f(772, 1, 0), f(772, 1, 16), f(772, 1, 32), f(793, 1, 48), f(849, 0, 64), f(889, 0, 80), f(936, 0, 96)];
    expect(findYanks(slide, 'rows').filter((y) => y.kind === 'teleport')).toEqual([]);
    const lone = [f(772, 1, 0), f(772, 1, 16), f(772, 1, 32), f(793, 1, 48), f(793, 1, 64), f(793, 1, 80), f(793, 1, 96)];
    expect(findYanks(lone, 'rows').filter((y) => y.kind === 'teleport')).toHaveLength(1);
  });

  it('ignores motion that stays outside the viewport', () => {
    const frames = [
      frame(mark({ y: 4800, v: false }), 0),
      frame(mark({ y: 4800, v: false }), 16),
      frame(mark({ y: 5000, v: false }), 32),
      frame(mark({ y: 5000, v: false }), 48)
    ];
    expect(findYanks(frames, 'rows')).toEqual([]);
  });

  it('does not report a box moving from view to below the viewport', () => {
    const frames = [
      frame(mark({ y: 700, v: true, o: 1 }), 0),
      frame(mark({ y: 700, v: true, o: 1 }), 16),
      frame(mark({ y: 5000, v: false, o: 0 }), 32),
      frame(mark({ y: 5000, v: false, o: 0 }), 48)
    ];
    expect(findYanks(frames, 'rows')).toEqual([]);
  });

  it('ignores a crossfade leaver layout jump while it fades', () => {
    const frames = [
      frame(mark({ leaving: false, o: 1 }), 0),
      frame(mark({ leaving: true, o: 1, y: 220 }), 16),
      frame(mark({ leaving: true, o: 0.7, y: 220 }), 32),
      frame(mark({ leaving: true, o: 0.4, y: 220 }), 48),
      frame(mark({ leaving: true, o: 0.1, y: 220 }), 64)
    ];
    expect(findYanks(frames, 'rows').filter((y) => y.kind === 'teleport')).toEqual([]);
  });

  it('does not read a scroll as mark teleportation', () => {
    const frames = [frame(mark({ y: 300, sy: 0 }), 0), frame(mark({ y: 76, sy: 224 }), 16), frame(mark({ y: 76, sy: 224 }), 32)];
    expect(findYanks(frames, 'rows').filter((y) => y.kind === 'teleport')).toEqual([]);
  });

  it('ignores a nearly invisible crossfade skeleton moving out of flow', () => {
    const frames = [
      frame(mark({ y: 124, o: 0, leaving: true }), 0),
      frame(mark({ y: 638, o: 0.053, leaving: true }), 16),
      frame(mark({ y: 643, o: 0.017, leaving: true }), 32)
    ];
    expect(findYanks(frames, 'rows').filter((y) => y.kind === 'teleport')).toEqual([]);
  });

  it('does not read a clipped reveal as an opacity arrival', () => {
    const frames = [
      frame(mark({ o: 0.375, c: 0.375 }), 0),
      frame(mark({ o: 1, c: 1 }), 16),
      frame(mark({ o: 1, c: 1 }), 32),
      frame(mark({ o: 1, c: 1 }), 48)
    ];
    expect(findYanks(frames, 'rows').filter((y) => y.kind === 'arrival')).toEqual([]);
  });

  it('still reports a visible mark jumping without a fade', () => {
    const frames = [
      frame(mark({ v: true, leaving: true }), 0),
      frame(mark({ v: true, leaving: true }), 16),
      frame(mark({ v: true, leaving: true, y: 220 }), 32),
      frame(mark({ v: true, leaving: true, y: 220 }), 48)
    ];
    expect(findYanks(frames, 'rows')).toContainEqual(expect.objectContaining({ kind: 'teleport' }));
  });

  it('does not report a mark that slides, however fast', () => {
    /* 30px per frame, well over TELEPORT_PX, but every neighbour moves the
       same 30px: a slide, not a spike. */
    const frames = Array.from({ length: 12 }, (_, i) => frame(mark({ y: 20 + i * 30 }), i * 16));
    expect(findYanks(frames, 'rows')).toEqual([]);
  });

  it('does not report teleport when movement matches neighbour velocity across dropped frames', () => {
    /* Moving 3px per 16ms frame, then an 80ms gap (5 frames) where it moves 15px,
       then continues at 3px per 16ms frame. Same velocity throughout. */
    const frames = [
      frame(mark({ y: 0 }), 0),
      frame(mark({ y: 3 }), 16),
      frame(mark({ y: 6 }), 32),
      frame(mark({ y: 21 }), 112),
      frame(mark({ y: 24 }), 128),
      frame(mark({ y: 27 }), 144)
    ];
    expect(findYanks(frames, 'rows')).toEqual([]);
  });

  it('still reports teleport across dropped frames if jump exceeds expected distance', () => {
    /* Resting, then an 80ms gap with a 200px jump, then resting. */
    const frames = [
      frame(mark({ y: 0 }), 0),
      frame(mark({ y: 0 }), 32),
      frame(mark({ y: 200 }), 112),
      frame(mark({ y: 200 }), 144)
    ];
    expect(findYanks(frames, 'rows')).toContainEqual(
      expect.objectContaining({ kind: 'teleport', mark: 'mark' })
    );
  });

  it('reports a mark cut from full opacity to nothing in one frame', () => {
    const frames = [...still(6), frame(mark({ o: 0 }), 96), ...still(4)];
    expect(findYanks(frames, 'rows')).toContainEqual(
      expect.objectContaining({ kind: 'vanish', mark: 'mark' })
    );
  });

  it('does not report vanish when opacity fades smoothly across dropped frames', () => {
    /* Fade from 0.76 to 0.01 over an 80ms gap (5 frames, ~0.15 drop/frame). */
    const frames = [
      frame(mark({ o: 1 }), 0),
      frame(mark({ o: 0.76 }), 32),
      frame(mark({ o: 0.01 }), 112),
      frame(mark({ o: 0 }), 128)
    ];
    expect(findYanks(frames, 'rows')).toEqual([]);
  });

  it('does not report a smooth mark leaving the viewport as an opacity cut', () => {
    const frames = [
      frame(mark({ y: 790, o: 1, c: 1, v: true }), 0),
      frame(mark({ y: 812, o: 0.5, c: 0.5, v: true }), 16),
      frame(mark({ y: 834, o: 0.01, c: 0.01, v: true }), 32),
      frame(mark({ y: 856, o: 0, c: 0, v: false }), 48)
    ];
    expect(findYanks(frames, 'rows')).toEqual([]);
  });

  it('reports a mark absent for two mid-gesture frames and back', () => {
    const frames = [...still(5), frame(null, 80), frame(null, 96), ...still(3)];
    expect(findYanks(frames, 'rows')).toContainEqual(
      expect.objectContaining({ kind: 'limbo', mark: 'mark' })
    );
  });

  describe('there-and-back shape', () => {
    it('reports a mark displaced by more than teleport floor for one frame and returned', () => {
      const frames = [
        ...still(6, { y: 20 }),
        frame(mark({ y: 220 }), 96),
        ...still(4, { y: 20 })
      ];
      const yanks = findYanks(frames, 'rows');
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'there-and-back', mark: 'mark' })
      );
    });

    it('reports the photos-persona-light 104ms defect shape over hydration window', () => {
      /* Six marks including .photo-thumb dropped 339px for one frame and returned */
      const frames = [
        frame(mark({ y: 305.6 }), 70),
        frame(mark({ y: 305.6 }), 86),
        frame(mark({ y: 644.6 }), 104),
        frame(mark({ y: 305.6 }), 130),
        frame(mark({ y: 305.6 }), 150)
      ];
      const yanks = findYanks(frames, 'rows', frames.length - 1, HYDRATION_PX);
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'there-and-back', mark: 'mark', at: 104 })
      );
    });

    it('does not report when displacement is below the teleport floor', () => {
      const frames = [
        ...still(6, { y: 20 }),
        frame(mark({ y: 20 + TELEPORT_PX - 1 }), 96),
        ...still(4, { y: 20 })
      ];
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'there-and-back')).toEqual([]);
    });

    it('does not report when return journey does not return near start', () => {
      /* Displaced 200px, but only returns 10px - not there-and-back */
      const frames = [
        ...still(6, { y: 20 }),
        frame(mark({ y: 220 }), 96),
        ...still(4, { y: 210 })
      ];
      const yanks = findYanks(frames, 'rows');
      expect(yanks.some((y) => y.kind === 'there-and-back')).toBe(false);
    });

    it('reports when initial displacement clears teleport floor and returns to start even if return delta < teleportPx', () => {
      /* Starts at 0, jumps to 40 (teleportPx = 40), returns to 6 (dReturn = 6 <= returnFraction = 14).
         Return delta is |40 - 6| = 34px, which is less than 40px. */
      const frames = [
        ...still(6, { y: 0 }),
        frame(mark({ y: 40 }), 96),
        ...still(4, { y: 6 })
      ];
      const yanks = findYanks(frames, 'rows');
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'there-and-back', mark: 'mark' })
      );
    });

    it('does not report when outside frames are in motion (animating/sliding)', () => {
      /* 30px per frame motion with a 30px reversal */
      const frames = [
        frame(mark({ y: 0 }), 0),
        frame(mark({ y: 30 }), 16),
        frame(mark({ y: 60 }), 32),
        frame(mark({ y: 90 }), 48),
        frame(mark({ y: 60 }), 64),
        frame(mark({ y: 90 }), 80),
        frame(mark({ y: 120 }), 96)
      ];
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'there-and-back')).toEqual([]);
    });
  });

  describe('arrival shape', () => {
    it('reports tree form: mark absent from start, present at >= VISIBLE in one frame, and holds', () => {
      const frames = [
        frame(null, 0),
        frame(null, 16),
        frame(null, 32),
        frame(mark({ o: 1 }), 48),
        frame(mark({ o: 1 }), 64),
        frame(mark({ o: 1 }), 80),
        frame(mark({ o: 1 }), 96)
      ];
      const yanks = findYanks(frames, 'rows');
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'arrival', mark: 'mark', at: 48 })
      );
    });

    it('reports opacity-step form: mark at <= GONE jumping to >= VISIBLE in one frame and holding', () => {
      const frames = [
        frame(mark({ o: 0 }), 0),
        frame(mark({ o: 0 }), 16),
        frame(mark({ o: 0 }), 32),
        frame(mark({ o: 1 }), 48),
        frame(mark({ o: 1 }), 64),
        frame(mark({ o: 1 }), 80),
        frame(mark({ o: 1 }), 96)
      ];
      const yanks = findYanks(frames, 'rows');
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'arrival', mark: 'mark', at: 48 })
      );
    });

    it('reports opacity-step form: mark entering at low opacity (0.08) jumping to >= VISIBLE in one frame', () => {
      const frames = [
        frame(null, 0),
        frame(null, 16),
        frame(mark({ o: 0.08 }), 32),
        frame(mark({ o: 1 }), 48),
        frame(mark({ o: 1 }), 64),
        frame(mark({ o: 1 }), 80),
        frame(mark({ o: 1 }), 96)
      ];
      const yanks = findYanks(frames, 'rows');
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'arrival', mark: 'mark', at: 48 })
      );
    });

    it('starts no opacity step from a read taken while the fade waited to start (CI run 50179000794)', () => {
      const curve = (pending) => [
        frame(null, 0),
        frame(null, 17),
        frame(null, 33),
        frame(mark({ o: 0.004, ...(pending ? { pa: true } : {}) }), 50),
        frame(mark({ o: 0.719 }), 67),
        frame(mark({ o: 0.867 }), 83),
        frame(mark({ o: 0.941 }), 100),
        frame(mark({ o: 1 }), 117)
      ];
      expect(findYanks(curve(true), 'rows').filter((y) => y.kind === 'arrival')).toEqual([]);
      expect(findYanks(curve(false), 'rows')).toContainEqual(expect.objectContaining({ kind: 'arrival', mark: 'mark', at: 67 }));
    });

    it('still reports a pop to full opacity after a read taken while some fade waited to start', () => {
      const frames = [
        frame(null, 0),
        frame(mark({ o: 0.004, pa: true }), 17),
        frame(mark({ o: 1 }), 33),
        frame(mark({ o: 1 }), 50),
        frame(mark({ o: 1 }), 67)
      ];
      expect(findYanks(frames, 'rows')).toContainEqual(expect.objectContaining({ kind: 'arrival', mark: 'mark', at: 33 }));
    });

    it('reads a repeated frame clock as one frame, not a stop beside a step (CI run 50190156911)', () => {
      /* letters-save's Seal letter button as that run read it, leaving with its sheet: one
         dropped frame at 66.7ms, and the 116.7ms frame read twice.
         [frame clock, y, opacity, share of the box on screen] */
      const reads = [[16.7, 703, 1, 1], [33.3, 703, 0.759, 1], [50, 703, 0.605, 1], [83.3, 749.2, 0.483, 1], [116.7, 820, 0.227, 0.5], [116.7, 820, 0.227, 0.5], [133.3, 867.7, 0, 0], [150, 921.9, 0, 0], [166.7, 976.3, 0, 0], [183.3, 1024.3, 0, 0], [200, 1063.5, 0, 0], [216.7, 1094.7, 0, 0], [233.3, 1119.4, 0, 0], [250, 1139.2, 0, 0], [266.7, 1155.2, 0, 0], [283.3, 1168, 0, 0]];
      const frames = reads.map(([ft, y, o, c]) => ({ ...frame(mark({ x: 20, y, w: 126.3, h: 48, o, c, v: c > 0 }), Math.round(ft)), ft }));
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'teleport')).toEqual([]);
    });

    it('reads no bloat into a mark that grows while it fades out under GONE (CI run 50190156911)', () => {
      /* calendar-month-open's week fill leaving as the month unfolds: [frame clock, w, h, opacity] */
      const reads = [[0, 9, 24, 1], [50, 9, 24, 1], [83.3, 12, 26, 0.477], [116.7, 17, 28, 0.195], [150, 24, 32, 0.073],
        [183.3, 31, 36, 0.024], [216.7, 36, 39, 0.006], [266.7, 40, 41, 0], [300, 41, 42, 0], [333.3, 43, 43, 0]];
      const frames = reads.map(([ft, w, h, o]) => ({ ...frame(mark({ w, h, o }), Math.round(ft)), ft }));
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'bloat')).toEqual([]);
    });

    it('reads no bloat into a mark that shrinks back while it fades in from under GONE (CI run 50219882071)', () => {
      /* calendar-month-close's week fill returning as the month folds: [frame clock, w, h, opacity] */
      const reads = [[0, 43, 43, 0], [33.3, 43, 43, 0], [66.7, 42, 43, 0.006], [100, 40, 41, 0.05], [133.3, 31, 36, 0.2],
        [166.7, 24, 32, 0.45], [200, 17, 28, 0.7], [233.3, 12, 26, 0.9], [266.7, 9, 24, 1], [300, 9, 24, 1], [333.3, 9, 24, 1],
        [366.7, 9, 24, 1], [400, 9, 24, 1], [433.3, 9, 24, 1], [466.7, 9, 24, 1], [500, 9, 24, 1]];
      const frames = reads.map(([ft, w, h, o]) => ({ ...frame(mark({ w, h, o }), Math.round(ft)), ft }));
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'bloat')).toEqual([]);
    });

    it('reads no bloat into a shrink sampled across dropped frames (4x CPU, CI run 50219882071)', () => {
      /* calendar-month-close's returning empty-day fill, mounted mid-shrink: [frame clock, w, h] */
      const reads = [[383.3, 38, 40], [450, 25, 33], [500, 17, 28], [550, 13, 26], [600, 11, 25], [650, 10, 24], [700, 9, 24],
        [750, 9, 24], [800, 9, 24], [833.3, 9, 24], [866.6, 9, 24], [916.6, 9, 24], [950, 9, 24]];
      const frames = [frame(null, 0), frame(null, 333), ...reads.map(([ft, w, h]) => ({ ...frame(mark({ w, h }), Math.round(ft)), ft }))];
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'bloat')).toEqual([]);
    });

    it('still reports a one-frame bloat whose neighbours are at rest across dropped frames', () => {
      const reads = [[0, 9, 24], [66.7, 9, 24], [133.3, 40, 41], [200, 9, 24], [266.7, 9, 24], [333.3, 9, 24]];
      const frames = reads.map(([ft, w, h]) => ({ ...frame(mark({ w, h }), Math.round(ft)), ft }));
      expect(findYanks(frames, 'rows')).toContainEqual(expect.objectContaining({ kind: 'bloat' }));
    });

    it('still reports a seen one-frame bloat beside frames at rest', () => {
      const reads = [[0, 9, 24, 1], [16.7, 9, 24, 1], [33.3, 40, 41, 0.5], [50, 9, 24, 1], [66.7, 9, 24, 1], [83.3, 9, 24, 1]];
      const frames = reads.map(([ft, w, h, o]) => ({ ...frame(mark({ w, h, o }), Math.round(ft)), ft }));
      expect(findYanks(frames, 'rows')).toContainEqual(expect.objectContaining({ kind: 'bloat' }));
    });

    it('reads a wholly clipped mark uncovered across a dropped frame as a reveal, not an arrival (CI run 50224961604)', () => {
      const read = (paint, gap) => [
        { ...frame(mark({ o: 0, c: 0, v: false }), 0), ft: 0 },
        { ...frame(mark({ o: 0, c: 0, v: false }), 17), ft: 16.7 },
        { ...frame(mark({ o: 0.996 * paint, c: 0.996 }), gap ? 50 : 33), ft: gap ? 50 : 33.3 },
        { ...frame(mark({ o: paint, c: 1 }), 67), ft: 66.7 },
        { ...frame(mark({ o: paint, c: 1 }), 83), ft: 83.3 },
        { ...frame(mark({ o: paint, c: 1 }), 100), ft: 100 }
      ];
      const arrivals = (frames) => findYanks(frames, 'rows').filter((y) => y.kind === 'arrival');
      expect(arrivals(read(1, true))).toEqual([]);
      /* Its own paint jumped too: an opacity arrival, dropped frame or not. */
      expect(arrivals(read(0.85, true)).length).toBe(1);
      /* No dropped frame: the reveal took one frame, as read. */
      expect(arrivals(read(1, false)).length).toBe(1);
    });

    it('reads a drop from a pending fade-out as a fade, and still reports a cut (CI run 50224961604)', () => {
      const read = (pa, last) => [
        { ...frame(mark({ o: 1 }), 17), ft: 16.7 },
        { ...frame(mark({ o: 1 }), 33), ft: 33.3 },
        { ...frame(mark({ o: 1, ...(pa ? { pa: true } : {}) }), 50), ft: 50 },
        { ...frame(last, 83), ft: 83.3 },
        { ...frame(mark({ o: 0, c: 0 }), 100), ft: 100 },
        { ...frame(mark({ o: 0, c: 0 }), 117), ft: 116.7 }
      ];
      const vanishes = (frames) => findYanks(frames, 'rows').filter((y) => y.kind === 'vanish');
      expect(vanishes(read(true, mark({ o: 0.029, c: 0.362 })))).toEqual([]);
      expect(vanishes(read(false, mark({ o: 0.029, c: 0.362 }))).length).toBe(1);
      expect(vanishes(read(true, null)).length).toBe(1);
    });

    it('reads a leaving mark whose fade-out is pending as fading, and still reports one at full opacity with no fade pending (CI run 50257379741)', () => {
      /* hair-removal-save's empty notice sliding away: [frame clock, y, opacity, pending] */
      const read = (pendingAtJump) => [[0, 173, 1, false], [33.3, 173, 1, false], [83.3, 189, 1, true],
        [116.7, 189, 1, true], [150, 231, 1, pendingAtJump], [183.3, 260, 0.003, false], [216.7, 278, 0, false],
        [233.3, 286, 0, false], [250, 292, 0, false]]
        .map(([ft, y, o, pa], i) => ({ ...frame(mark({ y, o, c: 1, ...(pa ? { pa: true } : {}), ...(i >= 2 ? { leaving: true } : {}) }), Math.round(ft)), ft }));
      const teleports = (frames) => findYanks(frames, 'rows').filter((y) => y.kind === 'teleport');
      expect(teleports(read(true))).toEqual([]);
      expect(teleports(read(false)).length).toBe(1);
    });

    it('does not report arrivals when allowArrivals is false (hydration window)', () => {
      const frames = [
        frame(null, 0),
        frame(null, 16),
        frame(mark({ o: 1 }), 32),
        frame(mark({ o: 1 }), 48),
        frame(mark({ o: 1 }), 64)
      ];
      const yanks = findYanks(frames, 'rows', frames.length - 1, TELEPORT_PX, false);
      expect(yanks.filter((y) => y.kind === 'arrival')).toEqual([]);
    });

    it('does not report marks present and visible from frame 0', () => {
      const frames = [
        frame(mark({ o: 1 }), 0),
        frame(mark({ o: 1 }), 16),
        frame(mark({ o: 1 }), 32),
        frame(mark({ o: 1 }), 48)
      ];
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'arrival')).toEqual([]);
    });

    it('does not report smooth entrance fades', () => {
      const frames = [
        frame(null, 0),
        frame(null, 16),
        frame(mark({ o: 0.1 }), 32),
        frame(mark({ o: 0.3 }), 48),
        frame(mark({ o: 0.55 }), 64),
        frame(mark({ o: 0.8 }), 80),
        frame(mark({ o: 1 }), 96)
      ];
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'arrival')).toEqual([]);
    });

    it('does not report transient flicker that does not hold', () => {
      /* Present for only 1 frame */
      const frames = [
        frame(null, 0),
        frame(null, 16),
        frame(mark({ o: 1 }), 32),
        frame(null, 48),
        frame(null, 64)
      ];
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'arrival')).toEqual([]);
    });

    it('does not report an element that mounts and travels into place (sliding sheet)', () => {
      const frames = [
        frame(null, 0),
        frame(null, 16),
        frame(mark({ o: 1, y: 800 }), 32),
        frame(mark({ o: 1, y: 600 }), 48),
        frame(mark({ o: 1, y: 400 }), 64),
        frame(mark({ o: 1, y: 200 }), 80),
        frame(mark({ o: 1, y: 100 }), 96)
      ];
      expect(findYanks(frames, 'rows').filter((y) => y.kind === 'arrival')).toEqual([]);
    });

    it('reports arrival if element mounts and stays at resting destination', () => {
      const frames = [
        frame(null, 0),
        frame(null, 16),
        frame(mark({ o: 1, y: 100 }), 32),
        frame(mark({ o: 1, y: 100 }), 48),
        frame(mark({ o: 1, y: 100 }), 64),
        frame(mark({ o: 1, y: 100 }), 80),
        frame(mark({ o: 1, y: 100 }), 96)
      ];
      const yanks = findYanks(frames, 'rows');
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'arrival', mark: 'mark', at: 32 })
      );
    });
  });

  describe('bloat - the field-blind shape', () => {
    it.each([
      ['transparent', { o: 0 }],
      ['clipped', { v: false, c: 0 }]
    ])('ignores an oversized %s first placement before the mark becomes visible', (_, hidden) => {
      const frames = [frame(null, 0), frame(mark({ w: 350, ...hidden }), 16), ...still(8)];
      expect(findYanks(frames, 'rows').filter((yank) => yank.kind === 'bloat')).toEqual([]);
    });

    it('reports an oversized visible first placement', () => {
      const frames = [frame(null, 0), frame(mark({ w: 350 }), 16), ...still(8)];
      expect(findYanks(frames, 'rows')).toContainEqual(
        expect.objectContaining({ kind: 'bloat', mark: 'mark' })
      );
    });

    it('reports a mark that renders larger than its resting bounds for one frame', () => {
      const frames = [...still(8), frame(mark({ h: 520 }), 128), ...still(4)];
      const yanks = findYanks(frames, 'rows');
      expect(yanks).toContainEqual(
        expect.objectContaining({ kind: 'bloat', mark: 'mark', frames: [8, 9] })
      );
    });

    it('reports it on the width axis alone', () => {
      const frames = [...still(8), frame(mark({ w: 380 }), 128), ...still(4)];
      expect(findYanks(frames, 'rows')).toContainEqual(
        expect.objectContaining({ kind: 'bloat', mark: 'mark' })
      );
    });

    it('reports it off the view-transition instrument, where the defect lived', () => {
      /* The blind's pseudo row: a clip that answers the full window for one
         frame before the real, capped extent settles. */
      const vt = (h, at) => ({
        at,
        active: true,
        rows: {},
        vt: { 'new(blind)': { x: 0, y: 0, w: 390, h, o: 1 } }
      });
      const frames = [
        vt(260, 0), vt(260, 16), vt(260, 32), vt(260, 48),
        vt(844, 64),
        vt(260, 80), vt(260, 96)
      ];
      expect(findYanks(frames, 'vt')).toContainEqual(
        expect.objectContaining({ kind: 'bloat', mark: 'new(blind)' })
      );
    });

    it('does not report growth under the pixel floor', () => {
      const frames = [...still(8), frame(mark({ h: 24 + BLOAT_PX - 1 }), 128), ...still(4)];
      expect(findYanks(frames, 'rows')).toEqual([]);
    });

    it('does not report a mark that grows and stays grown', () => {
      /* A layout change, not a yank: the run never comes back. */
      const frames = [...still(8), ...still(6, { h: 520 })];
      expect(findYanks(frames, 'rows')).toEqual([]);
    });

    it('does not report an animating box, whose neighbours are moving too', () => {
      /* The blind's own slide: 40px of height change per frame over the
         whole run, so no frame has stillness on both sides of it. */
      const frames = Array.from({ length: 14 }, (_, i) =>
        frame(mark({ h: 24 + i * 40, w: 100 }), i * 16)
      );
      expect(findYanks(frames, 'rows')).toEqual([]);
    });

    it('does not report proportional jitter on a large mark', () => {
      /* 8px on a 300px-tall mark: over a sixth of the proof mark's own
         height, under every threshold a mark this size carries. */
      const frames = [...still(8, { h: 300 }), frame(mark({ h: 308, w: 100 }), 128), ...still(4, { h: 300 })];
      expect(findYanks(frames, 'rows')).toEqual([]);
    });
  });

  describe('colour shape', () => {
    it('persistent abrupt change: reports a mark whose colour jumps between two still frames and stays', () => {
      /* Resting at #888, then jumps to #e00 and stays - a persistent colour jump */
      const frames = [
        ...still(6, { bg: '#888' }),
        frame(mark({ bg: '#e00' }), 96),
        ...still(4, { bg: '#e00' })
      ];
      expect(findYanks(frames, 'rows')).toContainEqual(
        expect.objectContaining({ kind: 'colour', mark: 'mark' })
      );
    });

    it('one-frame return: reports a mark whose colour flips for one frame and returns', () => {
      /* Resting at #888, one frame at #e00, then returns to #888 */
      const frames = [
        ...still(6, { bg: '#888' }),
        frame(mark({ bg: '#e00' }), 96),
        ...still(4, { bg: '#888' })
      ];
      expect(findYanks(frames, 'rows')).toContainEqual(
        expect.objectContaining({ kind: 'colour', mark: 'mark' })
      );
    });

    it('smooth theme interpolation: does not report when colour transitions smoothly across frames', () => {
      /* Smooth fade in lightness over 10 frames */
      const frames = Array.from({ length: 10 }, (_, i) =>
        frame(mark({ bg: `oklab(${0.8 - i * 0.04} 0 0)` }), i * 16)
      );
      expect(findYanks(frames, 'rows')).toEqual([]);
    });

    it('transparent-colour no-op: does not report when transparent colour values vary without visible change', () => {
      /* Transparent background variations: transparent -> rgba(0,0,0,0) -> rgba(255,0,0,0) */
      const frames = [
        ...still(4, { bg: 'transparent' }),
        frame(mark({ bg: 'rgba(0, 0, 0, 0)' }), 64),
        frame(mark({ bg: 'rgba(255, 0, 0, 0)' }), 80),
        ...still(4, { bg: 'transparent' })
      ];
      expect(findYanks(frames, 'rows')).toEqual([]);
    });

    it('does not report colour delta below the COLOR_DELTA floor', () => {
      /* Small step below COLOR_DELTA (0.14) */
      const frames = [
        ...still(6, { bg: 'oklab(0.70 0 0)' }),
        frame(mark({ bg: 'oklab(0.75 0 0)' }), 96),
        ...still(4, { bg: 'oklab(0.75 0 0)' })
      ];
      expect(findYanks(frames, 'rows')).toEqual([]);
    });

    it('does not report colour change when whole screen recolours (theme switch)', () => {
      /* 10 marks all change colour on the same frame */
      const multiMarkFrame = (bg, at) => {
        const rows = {};
        for (let m = 0; m < 10; m++) {
          rows[`mark-${m}`] = mark({ bg });
        }
        return { at, active: false, rows, vt: {} };
      };
      const frames = [
        ...Array.from({ length: 5 }, (_, i) => multiMarkFrame('#888', i * 16)),
        ...Array.from({ length: 5 }, (_, i) => multiMarkFrame('#e00', (5 + i) * 16))
      ];
      expect(findYanks(frames, 'rows')).toEqual([]);
    });

    it('reports a border-only control whose border colour jumps and stays', () => {
      /* Border-only mark: no background, no text, only border */
      const frames = [
        ...still(6, { bg: undefined, fg: undefined, bc: '#888' }),
        frame(mark({ bg: undefined, fg: undefined, bc: '#e00' }), 96),
        ...still(4, { bg: undefined, fg: undefined, bc: '#e00' })
      ];
      expect(findYanks(frames, 'rows')).toContainEqual(
        expect.objectContaining({ kind: 'colour', mark: 'mark' })
      );
    });

    it('does not report when neither side has a visible border', () => {
      const frames = [
        ...still(6, { bg: undefined, fg: undefined, bc: undefined }),
        frame(mark({ bg: undefined, fg: undefined, bc: undefined }), 96),
        ...still(4, { bg: undefined, fg: undefined, bc: undefined })
      ];
      expect(findYanks(frames, 'rows')).toEqual([]);
    });
  });
});

describe('scenesFor', () => {
  it('adds the proof scene only when proving', () => {
    expect(scenesFor().map((s) => s.name)).not.toContain('proof-injected-yanks');
    expect(scenesFor({ prove: true }).map((s) => s.name)[0]).toBe('proof-injected-yanks');
  });

  it('narrows to the named scenes', () => {
    expect(scenesFor({ only: ['mood-pick'] }).map((s) => s.name)).toEqual(['mood-pick']);
  });

  it('keeps the proof scene when narrowing a proof run', () => {
    expect(scenesFor({ prove: true, only: ['mood-pick'] }).map((s) => s.name)).toEqual([
      'proof-injected-yanks',
      'mood-pick'
    ]);
  });
});

describe('the hydration floor', () => {
  /* The same spike, read at both floors: what the gesture sweep catches
   * at 14px, the hydration sweep lets pass until the ticket's own 24px. */
  const jump = (d) => [...still(6), frame(mark({ y: 20 + d }), 96), ...still(4, { y: 20 + d })];

  it('flags a jump over the hydration floor in a still window', () => {
    const frames = jump(30);
    expect(findYanks(frames, 'rows', frames.length - 1, HYDRATION_PX)).toContainEqual(
      expect.objectContaining({ kind: 'teleport', mark: 'mark' })
    );
  });

  it('does not flag a jump the gesture floor catches but the ticket floor does not', () => {
    const frames = jump(TELEPORT_PX + 2);
    expect(findYanks(frames, 'rows')).toContainEqual(
      expect.objectContaining({ kind: 'teleport', mark: 'mark' })
    );
    expect(findYanks(frames, 'rows', frames.length - 1, HYDRATION_PX)).toEqual([]);
  });
});

describe('findPixelYanks', () => {
  /* A 20x20 gray frame: small enough to build by hand, large enough that
   * a 6x6 block of changed pixels clears the transient and region floors
   * the real camera's thresholds impose. */
  const W = 20;
  const H = 20;
  const flat = (v) => new Uint8Array(W * H).fill(v);
  const withBlock = (v, x0, y0, bw, bh) => {
    const g = flat(v);
    for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) g[y * W + x] = 220;
    return g;
  };
  const ats = (n) => Array.from({ length: n }, (_, i) => i * 16);

  it('reports a block painted for one frame and gone again', () => {
    const grays = [flat(100), flat(100), withBlock(100, 4, 4, 6, 6), flat(100), flat(100)];
    const { findings } = findPixelYanks(grays, W, H, ats(5));
    expect(findings).toContainEqual(
      expect.objectContaining({ kind: 'flash', frame: 2, areaPct: expect.closeTo(0.09, 2) })
    );
  });

  it('does not report a block that arrives and stays - a load, not a flash', () => {
    const grays = [flat(100), flat(100), withBlock(100, 4, 4, 6, 6), withBlock(100, 4, 4, 6, 6)];
    expect(findPixelYanks(grays, W, H, ats(4)).findings).toEqual([]);
  });

  it('does not report a column sliding one step a frame - motion, not a transient', () => {
    const slide = (x) => withBlock(100, x, 0, 1, H);
    const grays = [slide(3), slide(4), slide(5), slide(6), slide(7)];
    expect(findPixelYanks(grays, W, H, ats(5)).findings).toEqual([]);
  });

  it('reports a block absent for multiple frames and back (multi-frame dropout)', () => {
    const grays = [
      withBlock(100, 4, 4, 6, 6),
      withBlock(100, 4, 4, 6, 6),
      flat(100),
      flat(100),
      flat(100),
      withBlock(100, 4, 4, 6, 6),
      withBlock(100, 4, 4, 6, 6)
    ];
    const { findings } = findPixelYanks(grays, W, H, ats(7));
    expect(findings).toContainEqual(
      expect.objectContaining({ kind: 'dropout', frame: 2, toFrame: 4, span: 3 })
    );
  });
});

describe('isBlankGray (cross-document blank frames)', () => {
  const flat = (v, n = 400) => new Uint8Array(n).fill(v);

  it('reads a solid fill as blank, whatever its gray level', () => {
    expect(isBlankGray(flat(0))).toBe(true);
    expect(isBlankGray(flat(255))).toBe(true);
    expect(isBlankGray(flat(105))).toBe(true); // pure magenta's own luma
  });

  it('reads real content as not blank even when its mean lands on the sentinel gray', () => {
    // Half the frame at 0, half at 210: mean is ~105, same as flat(105)
    // above, but the spread is what a toast or a header actually looks
    // like - the bug the first (magenta, mean-matched) attempt had.
    const g = new Uint8Array(400);
    for (let i = 0; i < g.length; i++) g[i] = i < 200 ? 0 : 210;
    expect(isBlankGray(g)).toBe(false);
  });

  it('tolerates the antialiasing noise a lossless render still carries', () => {
    const g = flat(100);
    g[0] = 106; // inside DIFF_EPS
    expect(isBlankGray(g)).toBe(true);
  });
});

describe('hydrationScreensFor', () => {
  it('adds the proof scene only when proving, and narrows to the named scenes', () => {
    const names = hydrationScreensFor().map((s) => s.name);
    expect(names).not.toContain('proof-injected-yanks');
    expect(hydrationScreensFor({ prove: true }).map((s) => s.name)[0]).toBe('proof-injected-yanks');
    expect(hydrationScreensFor({ only: ['stats'] }).map((s) => s.name)).toEqual(['stats']);
  });

  it('keeps the proof scene when narrowing a proof run', () => {
    expect(hydrationScreensFor({ prove: true, only: ['stats'] }).map((s) => s.name)).toEqual([
      'proof-injected-yanks',
      'stats'
    ]);
  });

  it('names every needs token it uses in HYDRATION_NEEDS', () => {
    for (const scene of hydrationScreensFor())
      if (scene.needs) expect(Object.keys(HYDRATION_NEEDS)).toContain(scene.needs);
  });

  it('carries the two prologue scenes exactly once each', () => {
    const names = hydrationScreensFor().map((s) => s.name);
    expect(names.filter((n) => n === 'onboarding-mount')).toHaveLength(1);
    expect(names.filter((n) => n === 'lock-gate')).toHaveLength(1);
  });

  it('gives every scene a name, a route and a description', () => {
    for (const scene of hydrationScreensFor())
      expect(scene).toEqual(
        expect.objectContaining({ name: expect.any(String), at: expect.any(String), is: expect.any(String) })
      );
  });
});

describe('colour distance arithmetic', () => {
  it('oklab() versus rgb(): evaluates equivalence and distance between formats accurately', () => {
    // Exact red: rgb(255, 0, 0) in OKLab is oklab(0.627955 0.224863 0.125846)
    const rgbRed = parseCssColor('rgb(255, 0, 0)');
    const oklabRed = parseCssColor('oklab(0.627955 0.224863 0.125846)');
    expect(colorDistance(rgbRed, oklabRed)).toBeCloseTo(0, 4);

    // Exact white: rgb(255, 255, 255) vs oklab(1 0 0)
    expect(colorDistance('rgb(255, 255, 255)', 'oklab(1 0 0)')).toBeCloseTo(0, 4);

    // Distance between oklab and rgb forms of different colours
    const oklabGreen = 'oklab(0.5197 0.14 -0.1)';
    expect(colorDistance('rgb(255, 0, 0)', oklabGreen)).toBeGreaterThan(COLOR_DELTA);
  });

  it('parses rgb, rgba, oklab, color(srgb) and hex formats', () => {
    const rgb = parseCssColor('rgb(255, 0, 0)');
    const hex = parseCssColor('#f00');
    expect(colorDistance(rgb, hex)).toBeCloseTo(0, 4);

    const oklab = parseCssColor('oklab(0.7 0.1 -0.1)');
    expect(oklab[0]).toBeCloseTo(0.7, 3);
    expect(oklab[1]).toBeCloseTo(0.1, 3);
    expect(oklab[2]).toBeCloseTo(-0.1, 3);
    expect(oklab[3]).toBe(1);

    const srgb = parseCssColor('color(srgb 1 0 0)');
    expect(colorDistance(rgb, srgb)).toBeCloseTo(0, 4);
  });

  it('measures distance accurately for known colour defects', () => {
    /* Nonbinary yellow to olive/brown contrast-floor defect measures ~0.39 */
    const yellow = 'rgb(252, 244, 52)';
    const olive = 'rgb(138, 117, 0)';
    const dYellowOlive = colorDistance(yellow, olive);
    expect(dYellowOlive).toBeGreaterThan(0.35);
    expect(dYellowOlive).toBeGreaterThan(COLOR_DELTA);

    /* Pure red to green hue flip (identical luma 76) measures ~0.38 */
    const red = 'rgb(255, 0, 0)';
    const green = 'rgb(0, 129, 0)';
    const dRedGreen = colorDistance(red, green);
    expect(dRedGreen).toBeGreaterThan(0.35);
    expect(dRedGreen).toBeGreaterThan(COLOR_DELTA);
  });

  it('treats transparent-to-transparent as zero distance', () => {
    expect(colorDistance('transparent', 'rgba(0, 0, 0, 0)')).toBe(0);
    expect(colorDistance('rgba(255, 0, 0, 0)', 'rgba(0, 0, 0, 0)')).toBe(0);
  });

  it('ignores fully transparent paint regardless of raw RGB channels', () => {
    // Red transparent vs green transparent: raw channels differ maximally, but both alpha 0
    expect(colorDistance('rgba(255, 0, 0, 0)', 'rgba(0, 255, 0, 0)')).toBe(0);
  });

  it('compares rendered alpha rather than raw channels', () => {
    // Same raw RGB, different alpha: rendered alpha produces distance
    const d = colorDistance('rgba(255, 0, 0, 1)', 'rgba(255, 0, 0, 0.2)');
    expect(d).toBeGreaterThan(COLOR_DELTA);
  });

  it('measures appearance when transitioning from transparent to opaque', () => {
    const d = colorDistance('rgba(0, 0, 0, 0)', 'rgb(255, 255, 255)');
    expect(d).toBeGreaterThan(COLOR_DELTA);
  });

  describe('missingProofYanks', () => {
    const allSix = [
      { mark: `${PROOF.teleport}foo`, kind: 'teleport' },
      { mark: `${PROOF.vanish}foo`, kind: 'vanish' },
      { mark: `${PROOF.bloat}foo`, kind: 'bloat' },
      { mark: `${PROOF.colour}foo`, kind: 'colour' },
      { mark: `${PROOF.thereAndBack}foo`, kind: 'there-and-back' },
      { mark: `${PROOF.arrival}foo`, kind: 'arrival' }
    ];

    it('passes when all six injected marks are present', () => {
      const report = [{ scene: PROOF.scene, yanks: allSix }];
      expect(missingProofYanks(report)).toEqual([]);
    });

    it('reports missing there-and-back and arrival when omitted', () => {
      const partial = allSix.slice(0, 4); // Only the first four
      const report = [{ scene: PROOF.scene, yanks: partial }];
      const missing = missingProofYanks(report);
      expect(missing).toContainEqual(expect.stringContaining('there-and-back'));
      expect(missing).toContainEqual(expect.stringContaining('arrival'));
    });

    it('checks each proof pass, not only the first', () => {
      const report = [
        { scene: PROOF.scene, profile: 'persona', theme: 'light', pass: 1, yanks: allSix },
        { scene: PROOF.scene, profile: 'persona', theme: 'light', pass: 2, yanks: [] }
      ];
      expect(missingProofYanks(report)).toContainEqual(expect.stringContaining('pass 2: a 200px jump'));
      expect(missingProofYanks(report).some((item) => item.includes('pass 1'))).toBe(false);
      expect(missingProofYanks(report)[0]).toContain(`${PROOF.scene} persona light pass 2:`);
    });

    it('does not check arrival when checkArrival is false (hydration window)', () => {
      const fiveYanks = allSix.filter((y) => y.kind !== 'arrival');
      const report = [{ scene: PROOF.scene, styleYanks: fiveYanks }];
      expect(missingProofYanks(report, { checkArrival: false })).toEqual([]);
    });
  });
});

/* The WebView's devtools socket closes the connection for any reply of 4 MiB or more -
   measured on the Pixel 10a (Vanadium 153): a 3.9 MB string comes back, 4.0 MB drops the
   socket, every time. The sampler's frame table passes that on the app's densest screens,
   so the device harness stringifies it page-side and pulls it back in slices. What can be
   tested away from a phone is the arithmetic that cuts them. */
describe('replySlices', () => {
  it('returns one slice when the reply is already under the cap', () => {
    expect(replySlices(500, 1000)).toEqual([[0, 500]]);
  });

  it('covers the whole string with no gap and no overlap', () => {
    const slices = replySlices(2500, 1000);
    expect(slices[0][0]).toBe(0);
    expect(slices.at(-1)[1]).toBe(2500);
    for (let i = 1; i < slices.length; i++) expect(slices[i][0]).toBe(slices[i - 1][1]);
  });

  it('never cuts a slice longer than the cap', () => {
    for (const [from, to] of replySlices(5_764_000, 1_048_576)) expect(to - from).toBeLessThanOrEqual(1_048_576);
  });

  it('cuts /settings 5.76 MB reply into slices the socket carries', () => {
    /* The measured payload: 178 marks over 211 frames. Every slice has to
       leave room for the JSON the reply wraps it in, so the cap is a
       quarter of the socket's own 4 MiB. */
    const slices = replySlices(5_764_022, 1_048_576);
    expect(slices).toHaveLength(6);
    expect(slices.at(-1)[1]).toBe(5_764_022);
  });

  it('has nothing to cut for an empty reply', () => {
    expect(replySlices(0, 1000)).toEqual([]);
  });
});

describe('scraping a detail id off a list screen', () => {
  /** Runs a page expression against a stand-in document, the way
   *  page.evaluate would: `hrefs` are its links, `cards` the elements a
   *  card selector can match, keyed by that selector. */
  const onPage = async (expression, { hrefs = [], cards = {} } = {}) => {
    const link = (href) => ({ getAttribute: () => href });
    globalThis.document = {
      querySelectorAll: (sel) => {
        const prefix = /^a\[href\^="(.*)"\]$/.exec(sel)?.[1];
        return prefix === undefined ? [] : hrefs.filter((h) => h.startsWith(prefix)).map(link);
      },
      querySelector: (sel) => (sel in cards ? { getAttribute: () => cards[sel] } : null)
    };
    try {
      return await (0, eval)(expression);
    } finally {
      delete globalThis.document;
    }
  };
  const quick = { waitMs: 0 };

  it('reads the id after the prefix, past a list\'s add-a-day cells', async () => {
    const hrefs = ['/', '/entry/new/20000', '/entry/660'];
    expect(await onPage(scrapeIdExpression(HYDRATION_NEEDS.entry, quick), { hrefs })).toBe('660');
  });

  it('takes no add control or deeper route for a record', async () => {
    const hrefs = ['/transition/tryouts/new', '/transition/tryouts/abc/photos', '/transition/tryouts/?x=1'];
    expect(await onPage(scrapeIdExpression(HYDRATION_NEEDS.tryout, quick), { hrefs })).toBeNull();
  });

  it('drops a query or hash from the id', async () => {
    const hrefs = ['/media/documents/d-1?from=list'];
    expect(await onPage(scrapeIdExpression(HYDRATION_NEEDS.document, quick), { hrefs })).toBe('d-1');
  });

  it('reads a letter off its card, an unsealed one before a sealed one', async () => {
    const [unsealed, any] = HYDRATION_NEEDS.letter.cards;
    expect(await onPage(scrapeIdExpression(HYDRATION_NEEDS.letter, quick), { cards: { [any]: 'sealed-1', [unsealed]: 'open-1' } })).toBe('open-1');
    expect(await onPage(scrapeIdExpression(HYDRATION_NEEDS.letter, quick), { cards: { [any]: 'sealed-1' } })).toBe('sealed-1');
  });

  it('waits for rows that draw after the list settles', async () => {
    const hrefs = [];
    setTimeout(() => hrefs.push('/transition/tryouts/t-7'), 150);
    expect(await onPage(scrapeIdExpression(HYDRATION_NEEDS.tryout, { waitMs: 1000 }), { hrefs })).toBe('t-7');
  });

  it('marks reminders as a list only the device can read', () => {
    expect(HYDRATION_NEEDS.reminder.androidOnly).toBe(true);
  });
});

describe('deviceTargetFromArgs', () => {
  /* The device runner installs, force-stops and launches whatever package it is given, and
     dev.engender.app holds journal data. The check runs before the runner's first
     adb call, so a refusal touches nothing. */
  const ok = ['SERIAL', '--package', 'dev.engender.app.test.mr02'];
  it('takes the serial, the test package and its own forward port', () => {
    expect(deviceTargetFromArgs(ok)).toEqual({ serial: 'SERIAL', pkg: 'dev.engender.app.test.mr02', port: 9341, apk: undefined });
    expect(deviceTargetFromArgs([...ok, '--port', '9360', 'build/app-debug.apk', '--passes', '1']))
      .toMatchObject({ port: 9360, apk: 'build/app-debug.apk' });
  });
  it('refuses a missing package', () => {
    expect(() => deviceTargetFromArgs(['SERIAL'])).toThrow('--package');
  });
  it('refuses the real journal and anything outside the test namespace', () => {
    for (const pkg of ['dev.engender.app', 'dev.engender.app.test.', 'dev.engender.app.test.a.b', 'dev.engender.app.testing', 'com.example'])
      expect(() => deviceTargetFromArgs(['SERIAL', '--package', pkg])).toThrow('never driven');
  });
  it('refuses a missing serial and a bad port', () => {
    expect(() => deviceTargetFromArgs(['--package', 'dev.engender.app.test.mr02'])).toThrow('serial');
    for (const port of ['0', 'abc', '70000'])
      expect(() => deviceTargetFromArgs([...ok, '--port', port])).toThrow('--port');
  });
});

/* a clip travelling from a percentage to a length computes to calc() while it runs, and the
   sampler read that as the whole box, so every kit-block-in wipe looked like an arrival in
   one frame. */
describe('clipInsetBox', () => {
  const box = { left: 100, top: 200, right: 124, bottom: 224, width: 24, height: 24 };
  it('reads plain lengths and percentages, and ignores the corner radius', () => {
    expect(clipInsetBox(box, 'inset(-6px 100% -6px -6px round 6px)')).toEqual({ left: 94, top: 194, right: 100, bottom: 230 });
    expect(clipInsetBox(box, 'none')).toBe(box);
  });
  it('reads a calc() that mixes a percentage and a length mid-travel', () => {
    const r = clipInsetBox(box, 'inset(-6px calc(50% - 3px) -6px -6px round 6px)');
    expect(r.left).toBe(94);
    expect(r.right).toBeCloseTo(124 - (12 - 3));
  });
});

describe('clipInsetBox on a mark\'s own clip', () => {
  const box = { left: 100, top: 200, right: 124, bottom: 224, width: 24, height: 24 };
  it('counts none of the outset, so a closed kit-block-in shows nothing of the mark', () => {
    const r = clipInsetBox(box, 'inset(-6px 100% -6px -6px round 6px)', true);
    expect(Math.max(0, r.right - r.left)).toBe(0);
    const q = clipInsetBox(box, 'inset(-6px calc(75% + 0px) -6px -6px round 6px)', true);
    expect((q.right - q.left) * (q.bottom - q.top)).toBe(6 * 24);
  });
});
