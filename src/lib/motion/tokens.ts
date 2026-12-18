/* Svelte's JS-driven transitions (Sheet, Toasts) sit outside CSS's reach, so neither
   reduced-motion selector in theme/base.css can clamp their durations the way it clamps
   every CSS animation and transition. These mirror the same --dur-* and --motion-distance-
   tokens and the same html[data-a11y-motion] signal +layout.svelte already stamps, so a
   Svelte transition and its CSS neighbours never drift apart.

   It also carries the two pieces every JS-driven transition here shares: the easing, and
   opacity-alone, which is what both tier 2's reduced-motion substitute and tier 3's
   no-clip-path fallback come down to. */

import { quintOut } from 'svelte/easing';
import type { TransitionConfig } from 'svelte/transition';

/** --ease-out, for the transitions that cannot read a CSS token.

    --ease-out is cubic-bezier(0.22, 1, 0.36, 1). quintOut tracks it to within
    0.011 across the whole curve, which is under a tenth of a pixel over a 24px
    travel, so the two really are one easing rather than two that happen to
    look alike. */
export const EASE_OUT = quintOut;

/** The same --ease-out curve as EASE_OUT, as the string form WAAPI's own `animate()` takes
    - `Animation` has no `css(t)` to hand a JS function to, so the two constants exist for
    the two APIs and must be kept to the one curve by hand. */
export const EASE_OUT_CSS = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** --ease-out-soft's control points: --ease-out with the instant off the
    front, for a long travel setting off (base.css says why).
    src/lib/motion/blindSettle.test.ts holds them to the token. */
export const EASE_OUT_SOFT_POINTS = [0.38, 0.32, 0.2, 1] as const;

/** The same curve as the string WAAPI takes, built from the points so the
    two cannot drift apart. */
export const EASE_OUT_SOFT_CSS = `cubic-bezier(${EASE_OUT_SOFT_POINTS.join(', ')})`;

/** The opacity an arrival fades in from, instead of 0. Blink
    does not draw a layer at opacity 0, so content fading in from 0 was first
    rastered, and its GPU pipelines first built, on the first frame of its
    own fade, and on the Pixel 10a that frame stalled for 50 to 130 ms. At
    this value it is drawn while it waits, and no eye can tell it from 0: it
    moves a pixel at most one level in 255 over whatever lies under it. The
    splash hold in app.html waits at the same value. */
export const NIL_OPACITY = 0.004;

/** Opacity alone over `duration`, which two different jobs both need: tier
    2's reduced-motion substitute, and tier 3's fallback where the runtime has
    no clip-path. Shared from here rather than written out in both, since the
    shape is identical and only the duration differs. `from` is the opacity it starts at,
    for an arrival that starts at NIL_OPACITY rather than 0. */
export function fadeOnly(duration: number, from = 0): TransitionConfig {
  return { duration, easing: EASE_OUT, css: (t) => `opacity: ${from + (1 - from) * t}` };
}

interface MotionDocument {
  documentElement: { dataset: Record<string, string | undefined> };
}

function currentDocument(): MotionDocument | undefined {
  return typeof document === 'undefined' ? undefined : document;
}

export function isReducedMotion(doc: MotionDocument | undefined = currentDocument()): boolean {
  return doc?.documentElement.dataset.a11yMotion === 'reduce';
}

/** The `behavior` for a programmatic scroll: eased, or instant under reduced
    motion. One place, so a scroll jump cannot teleport in a single frame
    without the motion setting having been asked. */
export function scrollBehavior(): 'auto' | 'smooth' {
  return isReducedMotion() ? 'auto' : 'smooth';
}

export type DurationToken = '--dur-fast' | '--dur-med' | '--dur-slow' | '--dur-press' | '--dur-authored' | '--dur-sun-open' | '--dur-bloom' | '--dur-rail-draw' | '--stagger-step';
type DistanceToken = '--motion-distance-xs' | '--motion-distance-sm' | '--motion-distance-md';

/** The values base.css authors each token at, for the no-DOM path - exported so
    tokens.test.ts can hold this table against base.css itself rather than trusting it not
    to drift. (MO-004): 27 call sites used to restate one of these by hand, and --dur-fast
    (150ms) had already drifted to 160 at two of them. One table, read once. */
export const DURATION_FALLBACK: Record<DurationToken, number> = {
  '--dur-fast': 150,
  '--dur-med': 240,
  '--dur-slow': 380,
  '--dur-press': 260,
  '--dur-authored': 700,
  '--dur-sun-open': 900,
  '--dur-bloom': 800,
  '--dur-rail-draw': 1200,
  '--stagger-step': 50
};

/* DISTANCE_FALLBACK stays exported only for its own test. */
export const DISTANCE_FALLBACK: Record<DistanceToken, number> = {
  '--motion-distance-xs': 4,
  '--motion-distance-sm': 10,
  '--motion-distance-md': 24
};

/* Every token this module reads, so one read of the root's computed style serves them all. */
const TOKENS = [...Object.keys(DURATION_FALLBACK), '--dur-crossfade', ...Object.keys(DISTANCE_FALLBACK)];
const tokenValues = new Map<string | undefined, Map<string, string>>();

/** A token as the root's computed style has it, read once per reduced-motion state.
    getComputedStyle().getPropertyValue() brings the whole document's style up to date
    first, and a transition is built right after Svelte has inserted new DOM, so a read per
    transition was a style recalculation in the middle of every update. The values change
    only with the reduced-motion state (base.css), which html[data-a11y-motion] carries for
    both the system setting and the app's own, so that is what the cache is keyed on. */
function readToken(token: string): string | undefined {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return undefined;
  const state = document.documentElement.dataset.a11yMotion;
  let values = tokenValues.get(state);
  if (!values) {
    const style = getComputedStyle(document.documentElement);
    values = new Map(TOKENS.map((name) => [name, style.getPropertyValue(name).trim()]));
    /* No --dur-med means the stylesheet has not applied yet: answer from this read, but
       keep it out of the cache, or the fallbacks would stand in for the tokens for good. */
    if (values.get('--dur-med')) tokenValues.set(state, values);
  }
  return values.get(token);
}

function readCssNumber(token: string, fallback: number): number {
  const parsed = parseFloat(readToken(token) ?? '');
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
  * Return the duration in milliseconds. Production CSS minifiers
  * can rewrite 240ms as .24s. Parse the unit so both yield 240
  * instead of running JavaScript animations a thousand times faster.
  */
function readCssMs(token: string, fallback: number): number {
  const raw = readToken(token);
  if (raw === undefined) return fallback;
  const parsed = parseFloat(raw);
  if (!Number.isFinite(parsed)) return fallback;
  /* `ms` first: `.endsWith('s')` is true of both units, and that ordering is
     the whole bug in miniature. */
  if (/ms$/i.test(raw)) return parsed;
  if (/s$/i.test(raw)) return parsed * 1000;
  /* Unitless is not a valid <time> in CSS, so treat it as the ms the tokens
     are authored in rather than inventing a unit for it. */
  return parsed;
}

/** A duration that reduced motion is allowed to take to zero.

    --dur-crossfade is deliberately absent from the union: it exists because
    this function returns 0 under reduced motion, so routing it through here
    would reintroduce the instant cut it was added to prevent. Read it with
    crossfadeDuration() instead. */
export function motionDuration(token: DurationToken): number {
  return isReducedMotion() ? 0 : readCssMs(token, DURATION_FALLBACK[token]);
}

export function motionDistance(token: DistanceToken): number {
  return readCssNumber(token, DISTANCE_FALLBACK[token]);
}

/** How long a reduced-motion substitute crossfades for.

    Deliberately not motionDuration(): that returns 0 under reduced motion,
    which is the right answer for a movement and the wrong one here.
    The reduced-motion contract substitutes rather than deletes - tier 2 becomes
    a crossfade, and a crossfade with no duration is an instant cut.
    prefers-reduced-motion is about movement; opacity does not move
    anything. --dur-crossfade sits outside base.css's clamp blocks for the
    same reason. */
export function crossfadeDuration(): number {
  return readCssMs('--dur-crossfade', 120);
}

/** One breath of the flag sun, --dur-breathe. Not motionDuration(): under reduced
    motion the breathing stops rather than shortens, and base.css leaves this token
    out of its clamp for the same reason. */
export function breathDuration(): number {
  return readCssMs('--dur-breathe', 7000);
}
