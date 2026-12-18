/* Tier 0 of the motion system: Home's flag sun, the app's one authored moment and the only
   ambient loop that survives. Kept apart from the FlagSun component so the two things
   acceptance actually pins numbers to - ring geometry and the per-theme colour nudge - are
   unit-testable without mounting Svelte. */
import { cssHex } from '#lib/theme/colour.ts';

/** The sun's outer diameter, the same for every flag: a
    fixed step per ring instead would make three-stripe pansexual a third
    the size of seven-stripe agender. */
/* SUN_OUTER stays exported only for its own test. */
export const SUN_OUTER = 350;

interface SunRing {
  /** Diameter in px. */
  diameter: number;
  color: string;
  /** Seconds before the entrance starts. */
  inDelay: number;
  /** Seconds before the breathing loop starts. */
  breatheDelay: number;
}

/** The screens whose field draws Today's sun at Today's size in Today's corner, keyed by
    path: Today's own and Settings', which shares it. Two openings ask: a navigation
    between the two shares one sun above the moving curtain, and an unlock landing on
    either holds the gate's sun, which is the same drawing. */
const TODAYS_SUN_SCREENS = new Set(['/', '/settings']);

/** The screen `pathname` names if its field draws Today's sun, with a trailing slash
    taken off, so `/settings/` is the same screen as `/settings`; otherwise null. */
export function todaysSunScreen(pathname: string | null | undefined): string | null {
  if (!pathname) return null;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;
  return TODAYS_SUN_SCREENS.has(path) ? path : null;
}

/** A navigation from one of those screens to the other: the sun is one object across it. */
export function sharesTodaysSun(from: string | null | undefined, to: string | null | undefined): boolean {
  const a = todaysSunScreen(from);
  const b = todaysSunScreen(to);
  return a !== null && b !== null && a !== b;
}

/** The ring rule on its own: `n` radii, outermost first, each one band
    thinner than the last, so the innermost is a disc exactly one band
    across. Exported because the app draws this rule twice and must not
    hold it twice - Home's sun below, and the mark
    (#lib/components/mark.ts), which is the same drawing cropped to a tile
    and is why opening the app completes what the launcher icon started. */
export function ringRadii(n: number, outer: number): number[] {
  return Array.from({ length: n }, (_, i) => (outer * (n - i)) / n);
}

/** One ring per stripe, outermost stripe outermost, all equal radial
    thickness: the innermost ring is a disc whose radius is exactly one
    band, carrying the same weight as every ring around it, the way a
    flag's stripes are all the same width. Bisexual's doubled stops
    (`#D60270, #D60270, #9B4F96, ...`) turn into two adjacent equal rings
    of the same colour, which reads as one thicker band - its 2:1:2
    proportion for free. Polish uses one full-size disc, red on white in
    light mode and white on red in dark mode. */
export function sunRings(stripes: string[], dark: boolean, palette?: string): SunRing[] {
  if (palette === 'polish' && stripes.length > 0) {
    return [{ diameter: SUN_OUTER, color: stripes[dark ? 0 : 1], inDelay: 0, breatheDelay: 0.85 }];
  }
  const radii = ringRadii(stripes.length, SUN_OUTER / 2);
  return stripes.map((hex, i) => ({
    diameter: radii[i] * 2,
    color: hex,
    inDelay: i * 0.11,
    breatheDelay: i * 0.11 + 0.85
  }));
}

/** `--motif-stripes`'s value is a bare comma list of colours, read via
    getComputedStyle rather than duplicated in a parallel TS table - the
    same token every other palette-aware surface in the app reads, so a
    new palette needs no second place taught its stripes. */
export function parseMotifStripes(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(cssHex);
}
