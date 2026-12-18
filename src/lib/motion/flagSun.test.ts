import { readFileSync } from 'node:fs';
import { DISGUISED_PALETTE } from '../data/prefs/catalogue.ts';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { SUN_OUTER, parseMotifStripes, ringRadii, sharesTodaysSun, sunRings, todaysSunScreen } from './flagSun';

const root = fileURLToPath(new URL('../../../', import.meta.url));

/** Reads the app's real `--motif-stripes` per palette from the stylesheet
    itself, so this test exercises the same flags production does rather
    than a second, hand-copied list that could drift from palettes.css. */
function realPalettes(): Record<string, string[]> {
  const css = readFileSync(join(root, 'src/lib/theme/palettes.css'), 'utf8');
  const out: Record<string, string[]> = {};
  for (const match of css.matchAll(/\[data-palette="([^"]+)"\]\s*\{\s*--motif-stripes:\s*([^;]+);/g)) {
    out[match[1]] = parseMotifStripes(match[2]);
  }
  /* Not a flag: the disguised gate's neutral palette, which draws no sun. */
  delete out[DISGUISED_PALETTE];
  return out;
}

const palettes = realPalettes();

describe('parseMotifStripes', () => {
  it('reads the minified stylesheet the way palettes.css writes it', () => {
    expect(parseMotifStripes('#5bcefa, #f5a9b8, #fff, #f5a9b8, #5bcefa')).toEqual(palettes.trans);
  });
});

describe('ringRadii', () => {
  /* The ring rule itself, lifted out of sunRings so the mark
     (src/lib/components/mark.ts) draws from the same function rather than
     from a second copy of the same arithmetic. Held against the flag
     lengths the app actually ships - 3 stripes (pansexual) up to 7
     (rainbow, agender) - because the shortest flag is where the rule binds
     first. */
  it('gives one radius per ring, outermost first, down to one band', () => {
    for (let n = 3; n <= 7; n++) {
      const radii = ringRadii(n, 100);
      expect(radii, `n ${n}`).toHaveLength(n);
      expect(radii[0], `n ${n} outermost`).toBe(100);
      expect(radii.at(-1), `n ${n} innermost`).toBeCloseTo(100 / n);
    }
  });

  it('steps every ring down by one equal band', () => {
    for (let n = 3; n <= 7; n++) {
      const radii = ringRadii(n, 100);
      for (let i = 1; i < n; i++) {
        expect(radii[i - 1] - radii[i], `n ${n} ring ${i}`).toBeCloseTo(100 / n);
      }
    }
  });

  it('scales with its outer radius rather than with a fixed step', () => {
    expect(ringRadii(5, 50)).toEqual(ringRadii(5, 100).map((r) => r / 2));
  });
});

describe('sunRings', () => {
  it('finds all 16 palettes to test against - the parser has drifted otherwise', () => {
    expect(Object.keys(palettes)).toHaveLength(16);
  });

  it('makes one ring per stripe, in the flag\'s own order, for every palette in both themes', () => {
    for (const [name, stripes] of Object.entries(palettes)) {
      for (const dark of [false, true]) {
        const rings = sunRings(stripes, dark);
        expect(rings, name).toHaveLength(stripes.length);
      }
    }
  });

  it('gives every flag the same outer diameter and an innermost ring one band wide', () => {
    for (const [name, stripes] of Object.entries(palettes)) {
      const rings = sunRings(stripes, false);
      expect(rings[0].diameter, `${name} outermost`).toBe(SUN_OUTER);
      expect(rings.at(-1)!.diameter, `${name} innermost`).toBeCloseTo(SUN_OUTER / stripes.length);
    }
  });

  it('draws the same rule ringRadii states, at the sun\'s own size', () => {
    for (const [name, stripes] of Object.entries(palettes)) {
      const drawn = sunRings(stripes, false).map((ring) => ring.diameter);
      expect(drawn, name).toEqual(ringRadii(stripes.length, SUN_OUTER / 2).map((r) => r * 2));
    }
  });

  it('steps every ring down by the same radial thickness', () => {
    for (const [name, stripes] of Object.entries(palettes)) {
      const rings = sunRings(stripes, false);
      const band = SUN_OUTER / stripes.length;
      for (let i = 1; i < rings.length; i++) {
        expect(rings[i - 1].diameter - rings[i].diameter, `${name} ring ${i}`).toBeCloseTo(band);
      }
    }
  });

  it('offsets the entrance 0.11s per ring, outside-in, and the breathe 0.85s behind that', () => {
    const rings = sunRings(palettes.rainbow, false);
    rings.forEach((ring, i) => {
      expect(ring.inDelay).toBeCloseTo(i * 0.11);
      expect(ring.breatheDelay).toBeCloseTo(i * 0.11 + 0.85);
    });
  });

  it('draws intersex purple outside yellow', () => {
    expect(palettes.intersex).toEqual(['#7902AA', '#FFD800']);
    expect(sunRings(palettes.intersex, false).map((ring) => ring.color)).toEqual(palettes.intersex);
  });

  it('draws one larger Polish disc and reverses its colour in dark mode', () => {
    for (const dark of [false, true]) {
      const rings = sunRings(palettes.polish, dark, 'polish');
      expect(rings).toEqual([
        {
          diameter: SUN_OUTER,
          color: dark ? '#FFFFFF' : '#DC143C',
          inDelay: 0,
          breatheDelay: 0.85
        }
      ]);
      expect(rings[0].diameter).toBe(2 * sunRings(palettes.polish, dark)[1].diameter);
    }
    expect(sunRings([], false, 'polish')).toEqual([]);
  });

  it("bisexual's doubled stops give two adjacent same-colour rings, its 2:1:2 for free", () => {
    const rings = sunRings(palettes.bisexual, false);
    expect(rings.map((r) => r.color)).toEqual(['#D60270', '#D60270', '#9B4F96', '#0038A8', '#0038A8']);
  });
});

describe('the flag is the flag', () => {
  /* The rule, stated twice and without qualification: every colour drawn as the flag is the
     flag's own hex. There used to be a per-theme nudge in this file - a near-black band
     lifted on the dark theme, white and the two yellows dulled on the light one - so that a
     band which nearly matches the page would still read. It is gone, and this is what keeps
     it gone: a substitution reintroduced anywhere in the ring path fails here rather than
     being noticed on a screenshot months later.

     Held against `--motif-stripes` itself rather than a list written out here, so the
     assertion is "the sun draws what palettes.css says" and cannot drift from the flags the
     app actually ships. */
  for (const theme of [true, false]) {
    it(`draws every stripe of all 16 palettes at its exact hex, ${theme ? 'dark' : 'light'}`, () => {
      for (const [name, stripes] of Object.entries(palettes)) {
        const drawn = sunRings(stripes, theme).map((ring) => ring.color);
        expect(drawn, name).toEqual(stripes);
      }
    });
  }

  it('is the same set of colours whichever theme is showing', () => {
    // The pair that made the nudge tempting: trans's white on light, agender's
    // black on dark. Neither moves now.
    for (const [name, stripes] of Object.entries(palettes)) {
      expect(sunRings(stripes, true).map((r) => r.color), name).toEqual(
        sunRings(stripes, false).map((r) => r.color)
      );
    }
    expect(palettes.trans).toContain('#FFFFFF');
  });
});

describe("Home's header reserves room for the sun at its breathing size", () => {
  /* 12: the reserve held only the resting radius, so the breathing loop's outermost ring
     grew past its own room for half of every 7s cycle and overflow: hidden shaved it flat
     along the header's bottom edge. CSS cannot read SUN_OUTER, so .home-header keeps its own
     175px literal - this is what holds that literal to SUN_OUTER/2 rather than trusting a
     comment to notice it drifted. Read from +page.svelte's own <style> block rather than
     screens.css, where .home-header lived. */
  const home = readFileSync(join(root, 'src/routes/+page.svelte'), 'utf8');
  const base = readFileSync(join(root, 'src/lib/theme/base.css'), 'utf8');
  const components = readFileSync(join(root, 'src/lib/styles/components.css'), 'utf8');

  it("home-field's resting radius is SUN_OUTER/2, not a second number", () => {
    const raw = /\.home-field\s*\{[\s\S]*?min-height:\s*calc\([^;]*?(\d+)px \* var\(--sun-breathe-scale\)/.exec(
      home
    );
    expect(raw, '.home-field should set min-height from a literal px radius').not.toBeNull();
    expect(Number(raw![1])).toBe(SUN_OUTER / 2);
  });

  it('reserves the resting radius times --sun-breathe-scale, not the resting radius alone', () => {
    // The exact expression, not just that the token appears somewhere in
    // it: a `.toContain` check here would still pass a reserve that divided
    // by the scale instead of multiplying by it - shrinking the room for
    // the sun rather than growing it, which is worse than the bug this
    // fixes and would pass just as silently.
    const raw = /\.home-field\s*\{[\s\S]*?min-height:\s*calc\(([^;]+)\);/.exec(home);
    expect(raw, '.home-field should set min-height').not.toBeNull();
    expect(raw![1].replace(/\s+/g, ' ').trim()).toBe(
      `${SUN_OUTER / 2}px * var(--sun-breathe-scale) + var(--space-7)`
    );
  });

  /* Both halves. The --space-7 in the reserve above is the room under the disc picked off
     the bench's five-value row: 38px of gap at rest, 32px at the breathing loop's midpoint.

     And the field the sun sits in stops at the window inset rather than crossing it. Every
     other field in the app still bleeds up through the inset - that is rule 7, and a flat
     block of one colour behind the status bar is fine. A flag is not: Android draws the
     bar's icons in one tint over whatever the app painted, and the bar's right end crossed
     two to four of the sun's rings, so on trans the signal bars and the battery were gone
     against the white stripe. The two screens that draw a sun are the two that stop
     bleeding, and the mark keeps centre 0 by the corner moving rather than the disc. */
  it('keeps the sun on its field\'s own corner', () => {
    const rule = /\.sun\s*\{([^}]*)\}/.exec(components);
    expect(rule, 'components.css should declare .sun').not.toBeNull();
    expect(rule![1]).toMatch(/top:\s*0/);
  });

  it('lets neither sun-bearing field pull up by the whole inset', () => {
    for (const [name, css] of [
      ['.home-field', /\.home-field\s*\{([\s\S]*?)\}/.exec(home)?.[1]],
      ['.step-field', /\n\.step-field\s*\{([\s\S]*?)\}/.exec(components)?.[1]]
    ] as const) {
      expect(css, `${name} should be declared`).toBeTruthy();
      expect(css, `${name} should not pull itself up through the whole inset`).not.toMatch(
        /margin:\s*calc\(-1 \* var\(--inset-top\)\)/
      );
      /* It may take `--field-bleed-top`, which is the slack the bar leaves under its own
         icons and is floored so a short bar keeps its clearance. The sun's corner rides up
         with the field, which is the point: the gap measured on the device was between the
         icons and the field, not inside the field. */
      expect(css, `${name} should take the sanctioned bleed`).toMatch(
        /margin:\s*calc\(-1 \* var\(--field-bleed-top\)\)/
      );
      expect(css, `${name} should not pad the inset back in`).not.toMatch(
        /padding:[^;]*var\(--inset-top\)/
      );
    }
  });

  it('is the same --sun-breathe-scale the breathing keyframe itself grows to', () => {
    const tokenValue = /--sun-breathe-scale:\s*([\d.]+);/.exec(base);
    const keyframeValue = /@keyframes breathe\s*\{[\s\S]*?50%\s*\{[^}]*scale\((var\([^)]+\))\)/.exec(components);
    expect(tokenValue, 'theme/base.css should define --sun-breathe-scale').not.toBeNull();
    expect(keyframeValue, 'the breathe keyframe should scale by a var()').not.toBeNull();
    expect(keyframeValue![1].trim()).toBe('var(--sun-breathe-scale)');
    // Not 1: the whole point is that the reserve accounts for growth.
    expect(Number(tokenValue![1])).toBeGreaterThan(1);
  });
});

/* One answer for every opening that asks which screens draw Today's sun: a navigation between
   two of them shares it, and an unlock landing on one holds the gate's. */
describe("the screens that draw Today's sun", () => {
  it('names Today and Settings, with or without a trailing slash, and nothing else', () => {
    expect(todaysSunScreen('/')).toBe('/');
    expect(todaysSunScreen('/settings')).toBe('/settings');
    expect(todaysSunScreen('/settings/')).toBe('/settings');
    expect(todaysSunScreen('/settings//')).toBe('/settings');
    for (const path of ['/calendar', '/stats', '/settings/security', '/entry/new/today', '/care', '/more', '', null, undefined]) {
      expect(todaysSunScreen(path), String(path)).toBeNull();
    }
  });

  it('shares the sun only between the two, in either direction', () => {
    expect(sharesTodaysSun('/', '/settings')).toBe(true);
    expect(sharesTodaysSun('/settings/', '/')).toBe(true);
    expect(sharesTodaysSun('/', '/')).toBe(false);
    expect(sharesTodaysSun('/settings', '/settings/')).toBe(false);
    expect(sharesTodaysSun('/', '/calendar')).toBe(false);
    expect(sharesTodaysSun(undefined, '/settings')).toBe(false);
  });
});
