// @ts-nocheck
/* The yank sweep's shared half: the scene table, the thresholds and the arithmetic that
   turns sampled frames into findings, and the page-side sampler and proof injection as
   expression strings, so the desktop sweep (`yank-sweep.mjs`, Playwright against a preview
   server) and the device sweep (`yank-sweep-device.mjs`, CDP over the WebView's devtools
   socket on a real Android phone) run the same instruments rather than two copies drifting
   apart.

   Nothing here imports anything app-side: this module stays reachable from the Node tier
   and loadable without a build. The imports are node:fs/promises and plain data and plain
   decoding from the same tier (`tests/setup-flow.mjs`, `tests/png-decode.mjs`). */

import { mkdir, rename, writeFile } from 'node:fs/promises';
import { SETUP_STEPS } from './setup-flow.mjs';
import { decodePng, grayFrame } from './png-decode.mjs';

export function parseSweepViewport(value) {
  const dimensions = typeof value === 'string' && /^[1-9]\d*x[1-9]\d*$/.test(value)
    ? value.split('x').map(Number) : [];
  if (dimensions.length !== 2 || dimensions.some((dimension) => !Number.isSafeInteger(dimension)))
    throw new Error('viewport must be WIDTHxHEIGHT with positive integer dimensions');
  return { width: dimensions[0], height: dimensions[1] };
}

/** A jump under this many pixels is not a teleport however sharp it is: at
    390px wide, a mark moving 12px in a frame is still inside its own glyph. */
export const TELEPORT_PX = 14;
/** And it is only a yank if the frames either side of it are still by
    comparison. Against the whole run's median this test is useless: a mark
    is at rest for most of a scene, so the median is 0 and every frame that
    moves at all trips a ratio. What separates a teleport from a fast slide
    is what its neighbours are doing - a slide arrives at speed and leaves at
    speed, a teleport has stillness on both sides of it. */
export const TELEPORT_RATIO = 4;
/** Opacity at or above this is on screen; under GONE it is not there. */
export const VISIBLE = 0.5;
export const GONE = 0.03;
/** The blind's own defect, named by "it first yanks and takes up the whole screen, then it
    yanks back to its target state". A mark rendering larger than its own resting bounds for
    a frame or two. The floor absorbs ordinary sub-pixel rounding and one-line reflows; the
    ratio keeps a small mark's growth from needing a huge pixel count to count as huge. */
export const BLOAT_PX = 24;
export const BLOAT_RATIO = 1.4;
/** A sheet is a cover only when its own effective CSS opacity (itself times
    every ancestor) is at least this: a page row moving beneath it is then
    behind a surface that paints over it. Float noise is the only slack. Cover
    relies on the sheet's background being opaque. */
export const COVER_OPACITY = 0.98;
/** How long to follow a gesture. The door change is 380ms and the slowest
    stagger runs a few frames past it; what is left is the stillness that
    says it landed rather than stopped. */
export const SCENE_MS = 1100;
/** The hydration sweep's own two clocks. Its blind spot was never the arithmetic - it was
 the window: the gesture sweep's settle waits 1400ms before recording, and the cold-mount
 pops happen entirely inside that wait. So the hydration window records from the navigation
 itself and holds for three seconds, with nothing settled on the page first. */
export const HYDRATION_MS = 3000;
/** Scenes that open a sheet after mount are the one exception: the sheet's
 *  own hydration is the question there, so the screen underneath is
 *  allowed to finish first - the same settle the gesture sweep uses, and
 *  for the same reason. */
export const HYDRATION_SETTLE_MS = 1600;

/** Keep Runtime.evaluate replies below WebView's 4 MiB limit.
 * The sampler can exceed it on dense pages. Slice at 1 MiB so JSON
 * escaping, which can double the payload, leaves room in each reply.
 */
const DEVTOOLS_REPLY_CAP = 4 * 1024 * 1024;
const REPLY_SLICE = DEVTOOLS_REPLY_CAP / 4;

/** Where to cut a reply of `total` characters so no slice exceeds `cap`.
 *  Returns `[from, to]` pairs covering the whole string in order, with no
 *  gap and no overlap; an empty reply has nothing to cut. */
export function replySlices(total, cap = REPLY_SLICE) {
  const slices = [];
  for (let from = 0; from < total; from += cap) slices.push([from, Math.min(from + cap, total)]);
  return slices;
}

/** The ticket's own floor: a bounding box moving under this in one frame
 *  is layout breathing, not a yank. The gesture sweep's 14px floor stays
 *  what it is; this is a wider net over a calmer window, where the
 *  neighbours of a genuine hydration pop are still rather than sliding. */
export const HYDRATION_PX = 24;

/** The colour difference threshold in OKLab space. OKLab Euclidean distance
 *  is perceptual: 0.02 is a just-noticeable difference, 0.05 is a subtle shift,
 *  0.10-0.14 is a distinct step, and the yellow-to-olive contrast-floor defect
 *   measures ~0.39. Red-to-green hue flips measure ~0.38.
 *  At 0.14, normal sub-pixel antialiasing and smooth easing transitions remain well
 *  below the threshold, while true sudden colour flips are caught.
 *  OKLab rather than sRGB because sRGB euclidean distance distorts perceived differences
 *  between dark and light theme pairs, whereas OKLab scales uniformly with human vision
 *  and matches the colour space used by the app's tokens and stylesheets. */
export const COLOR_DELTA = 0.14;
/** When more than this many marks on the screen change colour on the exact same frame,
 *  it is a screen-wide theme or palette switch rather than a component colour defect.
 *  A theme switch changes every colour on the screen at once; component
 *  colour defects affect only the component's own marks. */
const GLOBAL_RECOLOUR_MARKS = 6;

function srgbToLinear(c) {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function rgbToOklab(r, g, b, alpha = 1) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    alpha
  ];
}

/** Parses a CSS colour string (rgb, rgba, oklab, color(srgb ...), hex, transparent)
 *  into [L, a, b, alpha] in OKLab space. */
export function parseCssColor(str) {
  if (!str || str === 'transparent') return [0, 0, 0, 0];
  const s = str.trim();
  if (s.startsWith('#')) {
    const raw = s.slice(1);
    if (raw.length === 3 || raw.length === 4) {
      const r = parseInt(raw[0] + raw[0], 16);
      const g = parseInt(raw[1] + raw[1], 16);
      const b = parseInt(raw[2] + raw[2], 16);
      const a = raw.length === 4 ? parseInt(raw[3] + raw[3], 16) / 255 : 1;
      return rgbToOklab(r, g, b, a);
    }
    if (raw.length === 6 || raw.length === 8) {
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      const a = raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1;
      return rgbToOklab(r, g, b, a);
    }
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (rgbMatch) {
    const parseChan = (v) => (v.endsWith('%') ? (parseFloat(v) * 255) / 100 : parseFloat(v));
    const parseAlpha = (v) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    return rgbToOklab(parseChan(rgbMatch[1]), parseChan(rgbMatch[2]), parseChan(rgbMatch[3]), parseAlpha(rgbMatch[4]));
  }
  const oklabMatch = /^oklab\(\s*([\d.]+%?)\s+([-\d.]+%?)\s+([-\d.]+%?)\s*(?:\/\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (oklabMatch) {
    const parseL = (v) => (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    const parseAB = (v) => (v.endsWith('%') ? (parseFloat(v) * 0.4) / 100 : parseFloat(v));
    const parseAlpha = (v) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    return [
      parseL(oklabMatch[1]),
      parseAB(oklabMatch[2]),
      parseAB(oklabMatch[3]),
      parseAlpha(oklabMatch[4])
    ];
  }
  const srgbMatch = /^color\(\s*srgb\s+([\d.]+%?)\s+([\d.]+%?)\s+([\d.]+%?)\s*(?:\/\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (srgbMatch) {
    const parseChan = (v) => (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v)) * 255;
    const parseAlpha = (v) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    return rgbToOklab(parseChan(srgbMatch[1]), parseChan(srgbMatch[2]), parseChan(srgbMatch[3]), parseAlpha(srgbMatch[4]));
  }
  return [0, 0, 0, 0];
}

/** Premultiplied Euclidean distance in OKLab space, rendered-alpha aware.
 *  Fully transparent paints (alpha <= 0.001) are ignored: raw RGB channels
 *  of transparent paint have zero perceptual effect. Rendered alpha is compared
 *  rather than raw channels, so fading in/out or appearance/disappearance is
 *  measured in proportion to rendered visibility. */
export function colorDistance(c1Str, c2Str) {
  if (!c1Str && !c2Str) return 0;
  if (c1Str === c2Str) return 0;
  const c1 = typeof c1Str === 'string' ? parseCssColor(c1Str) : c1Str;
  const c2 = typeof c2Str === 'string' ? parseCssColor(c2Str) : c2Str;
  if (!c1 || !c2) return 0;
  const a1 = c1[3] ?? 1;
  const a2 = c2[3] ?? 1;
  if (a1 <= 0.001 && a2 <= 0.001) return 0;
  const L1 = c1[0] * a1, chA1 = c1[1] * a1, chB1 = c1[2] * a1;
  const L2 = c2[0] * a2, chA2 = c2[1] * a2, chB2 = c2[2] * a2;
  const dAlpha = a1 - a2;
  return Math.hypot(L1 - L2, chA1 - chA2, chB1 - chB2, dAlpha * 0.5);
}

function markColorDelta(a, b) {
  if (!a || !b) return 0;
  const dBg = a.bg || b.bg ? colorDistance(a.bg, b.bg) : 0;
  const dFg = a.fg || b.fg ? colorDistance(a.fg, b.fg) : 0;
  const dBc = a.bc || b.bc ? colorDistance(a.bc, b.bc) : 0;
  return Math.max(dBg, dFg, dBc);
}

/** The names the app hands to a view transition: the blind, the field that contains it, the
    page under it, the bar, then one per mark printed on each side of the field and one per
    ring of the sun on each side. Read from the pseudo elements, so a name that is not
    participating on a frame simply answers nothing. */
export const VT_NAMES = [
  'blind',
  'field',
  'screen',
  'nav',
  ...Array.from({ length: 8 }, (_, i) => `fp-a-${i}`),
  ...Array.from({ length: 8 }, (_, i) => `fp-b-${i}`),
  ...Array.from({ length: 8 }, (_, i) => `sun-a-${i}`),
  ...Array.from({ length: 8 }, (_, i) => `sun-b-${i}`)
];

/** The scene --prove adds, and the four marks it expects back. Kept beside
    the injection below so the two cannot drift apart. */
export const PROOF = {
  scene: 'proof-injected-yanks',
  teleport: '.yank-proof-jump|',
  vanish: '.yank-proof-cut|',
  bloat: '.yank-proof-bloat|',
  colour: '.yank-proof-colour|',
  thereAndBack: '.yank-proof-there-and-back|',
  arrival: '.yank-proof-arrival|'
};

/* Each scene names a resting state, a gesture and its expected result.
   Include door directions and changes to sheets, folds, notices, rows,
   segments and saves. firstRun names the setup step to stop on. Each
   transport uses its own walk. */
const SCENES = [
  { name: 'door-today-journal', at: '/', act: '[data-nav-item="calendar"], [data-rail-item="calendar"]', nav: true, after: {"route": "/calendar"}, is: 'the blind pulled up to Journal' },
  { name: 'door-journal-lookback', at: '/calendar', act: '[data-nav-item="stats"], [data-rail-item="stats"]', nav: true, after: {"route": "/stats"}, is: 'the blind between two doors' },
  { name: 'door-lookback-transition', at: '/stats', act: '[data-nav-item="settings"], [data-rail-item="settings"]', nav: true, after: {"route": "/more"}, is: 'the blind down to Transition' },
  { name: 'door-transition-today', at: '/more', act: '[data-nav-item="home"], [data-rail-item="home"]', nav: true, after: {"route": "/"}, is: 'the blind back to the tallest field' },
  { name: 'door-today-lookback', at: '/', act: '[data-nav-item="stats"], [data-rail-item="stats"]', nav: true, after: {"route": "/stats"}, is: 'the blind from today to lookback' },
  { name: 'door-today-transition', at: '/', act: '[data-nav-item="settings"], [data-rail-item="settings"]', nav: true, after: {"route": "/more"}, is: 'the blind from today to transition' },
  { name: 'door-journal-today', at: '/calendar', act: '[data-nav-item="home"], [data-rail-item="home"]', nav: true, after: {"route": "/"}, is: 'the blind from journal to today' },
  { name: 'door-journal-transition', at: '/calendar', act: '[data-nav-item="settings"], [data-rail-item="settings"]', nav: true, after: {"route": "/more"}, is: 'the blind from journal to transition' },
  { name: 'door-lookback-today', at: '/stats', act: '[data-nav-item="home"], [data-rail-item="home"]', nav: true, after: {"route": "/"}, is: 'the blind from lookback to today' },
  { name: 'door-lookback-journal', at: '/stats', act: '[data-nav-item="calendar"], [data-rail-item="calendar"]', nav: true, after: {"route": "/calendar"}, is: 'the blind from lookback to journal' },
  { name: 'door-transition-journal', at: '/more', act: '[data-nav-item="calendar"], [data-rail-item="calendar"]', nav: true, after: {"route": "/calendar"}, is: 'the blind from transition to journal' },
  { name: 'door-transition-lookback', at: '/more', act: '[data-nav-item="stats"], [data-rail-item="stats"]', nav: true, after: {"route": "/stats"}, is: 'the blind from transition to lookback' },
  { name: 'deep-settings-tags', at: '/settings', act: 'a[href="/settings/tags"]', prepare: ['[data-list-row="tag-groups"]'], nav: true, after: {"route": "/settings/tags"}, is: 'a door into a deep screen' },
  { name: 'deep-back', at: '/settings/tags', act: 'back', nav: true, after: {"route": "/settings"}, is: 'a deep screen back to its door' },
  { name: 'sheet-quick-add', at: '/', act: '[data-rail-add], [data-nav-fab]', after: {"selector": "[data-fan]"}, is: 'the sheet rising' },
  { name: 'segment-lookback', at: '/stats', act: '[data-span-band]', when: 'persona', after: {"selector": "[data-span-timeline]", "attribute": "data-span-start"}, is: 'the segmented pill sliding' },
  { name: 'span-offer-appear', at: '/stats', act: '[data-span-band]', when: 'persona', after: {"selector": "[data-era-offer]"}, is: 'a span settled on the rail, the "name this stretch" offer opening its own height (redesign ticket 48)' },
  { name: 'mood-pick', at: '/', act: '[data-mood="4"]', after: {"route": "/entry/new/today"}, is: 'a mood picked, the row looking at it' },
  { name: 'home-tile-close', at: '/', act: '[data-wear-stop]', when: 'persona', reseed: true, after: {"selector": "[data-wear-stop]", "absent": true}, is: 'the wear tile stopped on Home, the tile and its tier giving back their room' },
  { name: 'notice-dismiss', at: '/', act: '[data-backup-notice] [data-notice-dismiss]', when: 'persona', reseed: true, after: {"selector": "[data-backup-notice]", "absent": true}, is: 'a notice dismissed, its height closing' },
  /* Safe space opens on the breath and everything else is one tap down, so the tap off that
     screen is the gesture added and the one place a person mid-crisis meets a navigation.
     The letters row it used to tap went with; the resources row is the way down every
     journal has. */
  { name: 'safe-space-way-down', at: '/doubt', act: '[data-list-row="resources"]', nav: true, after: {"route": "/support/resources"}, is: 'a way down from the breath' },

  /* Transition screens: buttons, switchers and modals */
  { name: 'milestones-picker', at: '/transition/milestones', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'the milestone template picker sheet rising' },
  /* The recorded list is disclosed before measuring the edit action. */
  { name: 'milestones-edit', at: '/transition/milestones', act: '[data-tl-open]', when: 'persona', after: {"selector": "[data-sheet]"}, is: 'an existing milestone edit sheet opening' },
  { name: 'milestones-rail-edit', at: '/transition/milestones', act: '[data-tl-open]', when: 'persona', after: {"selector": "[data-sheet]"}, is: 'a mark on the rail opening the same editor' },
  { name: 'roadmap-goal-tick', at: '/transition/roadmap', act: '[data-goal] .kit-row-main', when: 'persona', after: {"selector": "[data-goal]", "attribute": "data-status"}, is: 'a goal check state cycled' },
  { name: 'roadmap-open-goal', at: '/transition/roadmap', act: '[data-open-goal]', press: true, when: 'persona', after: {"selector": "[data-sheet]"}, is: 'a goal details sheet opening' },
  { name: 'roadmap-add-goal', at: '/transition/roadmap', act: '[data-add-goal]', when: 'persona', after: {"selector": "[data-sheet]"}, is: 'the add custom goal sheet opening' },
  { name: 'roadmap-add-category', at: '/transition/roadmap', act: '[data-add-category]', after: {"selector": "[data-sheet]"}, is: 'the new category sheet opening' },
  { name: 'roadmap-edit-category', at: '/transition/roadmap', act: '[data-edit-category]', when: 'persona', after: {"selector": "[data-sheet]"}, is: 'a category sheet opening' },
  { name: 'roadmap-open-institution', at: '/transition/roadmap', act: '[data-institution]', when: 'persona', after: {"selector": "[data-sheet]"}, is: 'an institution sheet opening' },
  { name: 'roadmap-add-institution', at: '/transition/roadmap', act: '[data-add-institution]', after: {"selector": "[data-sheet]"}, is: 'the add institution sheet opening' },
  { name: 'letters-compose', freshEmpty: true, at: '/transition/letters', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'the compose letter sheet opening' },
  /* The good-moments list opens on six and discloses the rest in place, so the control
     collapses while fourteen cards clip open under it. New movement, and the one on this
     screen most likely to read as a jump. */
  { name: 'doubt-evidence-see-all', at: '/doubt/evidence', act: '[data-evidence-see-all]', when: 'persona', after: {"selector": "[data-evidence-see-all]", "absent": true}, is: 'the rest of the good moments disclosed under the six' },
  /* `[data-letter-open]` rather than `[data-letter]` a sealed letter's card answers no
     press at all now, and it is the first card on the screen, so the old selector picked
     the one letter that cannot open. This handle is on the two states that can. */
  { name: 'letters-read', at: '/transition/letters', act: '[data-letter-open]', when: 'persona', after: {"selector": "[data-letter-state=\"reading\"]"}, is: 'a letter unfolded to read' },
  { name: 'tryouts-open', at: '/transition/tryouts', act: '[data-open-tryout], a[data-tryout]', when: 'persona', nav: true, after: {"route": "chosen-href"}, is: 'navigating to tryout detail' },
  { name: 'eras-add', at: '/settings/eras', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'the add era sheet opening' },

  /* Settings screens: swatches, switchers, switches and modals */
  { name: 'settings-palette', at: '/settings', act: '[data-palette-pick="nonbinary"]', after: {"selector": "html", "attribute": "data-palette", "value": "nonbinary"}, is: 'picking a palette swatch' },
  { name: 'settings-mood-preset', at: '/settings', act: '[data-list-row="mood-colours"]', after: {"selector": "[data-sheet]"}, is: 'the mood colours sheet opening' },
  { name: 'settings-accessibility', at: '/settings', act: '[data-list-row="accessibility"]', after: {"selector": "[data-sheet]"}, is: 'the accessibility sheet opening' },
  { name: 'settings-tag-groups', at: '/settings', act: '[data-list-row="tag-groups"]', after: {"selector": "[data-sheet]"}, is: 'the tag groups sheet opening' },
  { name: 'settings-theme-switcher', at: '/settings', act: '[data-segmented="theme"] [data-segment="dark"]', after: {"selector": "html", "attribute": "data-theme", "value": "dark"}, is: 'switching theme segmented control' },
  { name: 'settings-switch', at: '/settings', prepare: [{ act: '[data-list-row="features"]' }], act: '[data-cycle-tracking-toggle] button.switch', after: {"selector": "[data-cycle-tracking-toggle] button.switch", "attribute": "aria-checked"}, is: 'toggling a settings switch' },
  { name: 'settings-scales', at: '/settings', act: '[data-list-row="scales"]', after: {"selector": "[data-sheet]"}, is: 'the gender scales checklist sheet opening' },
  { name: 'settings-disguise', at: '/settings', act: '[data-list-row="disguise"]', after: {"selector": "[data-sheet]"}, is: 'the disguise preview sheet opening' },
  { name: 'settings-about', at: '/settings', act: '[data-list-row="about"]', after: {"selector": "[data-sheet]"}, is: 'the about sheet opening' },
  { name: 'presentations-add', at: '/settings', prepare: ['[data-list-row="presentations"]'], act: '[data-sheet] [data-add]', after: { selector: '[name="presentation-name"]' }, is: 'the add presentation sheet opening' },
  { name: 'tags-hide', at: '/settings/tags', act: '[data-tag-hide]', prepare: ['[data-tag-group] [data-disclosure-toggle]'], when: 'persona', after: {"selector": "[data-tag-hide]", "attribute": "aria-label"}, is: 'hiding a tag in settings' },
  { name: 'reminders-open', at: '/settings/reminders', act: 'a[href^="/settings/reminders/"]', androidOnly: true, requiresFixture: 'reminder', when: 'persona', after: {"route": "chosen-href"}, is: 'opening a reminder for editing' },
  { name: 'regimen-add', at: '/care/regimen', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'opening regimen template picker sheet' },
  { name: 'doses-sheet', at: '/care/doses', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'the dose editor sheet opening' },
  { name: 'surgery-sheet', at: '/health/surgery', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'the procedure sheet opening' },
  { name: 'care-log-a-dose', at: '/care', act: '[data-care-log]', when: 'persona', nav: true, after: { route: '/care/doses', selector: '[data-sheet]' }, is: 'Log a dose on Care arriving at the dose log with its editor sheet open' },
  { name: 'care-next-dose', at: '/care', act: '[data-care-next-dose]', when: 'persona', nav: true, after: { route: '/care/doses', selector: '[data-sheet]' }, is: 'Next dose on Care arriving at the dose log with its editor sheet open' },
  { name: 'regimen-edit', at: '/care/regimen', act: '[data-episode]', when: 'persona', after: {"selector": "[data-sheet]"}, is: 'opening regimen episode editor' },
  /* The stock editor stopped being its own screen, so opening it is no longer one
     `at`/`act` step from a cold load - it is a sheet off Care's regimen block, which the
     carpet's sweep can add a scene for once it is naming sheet-opens-sheet scenes generally
     (ADR-0084). */
  /* Setup's four movements. `firstRun` is what these
     need that no other scene does: the flow is reached through the demo's
     first-run control and then walked, and the settle deliberately leaves
     setup when it finds it. Every step change moves the field's own edge
     rather than running a view transition, so three of these read as state
     changes and the handover reads as a transition - which is the sweep
     deciding, not the scene declaring. */
  {
    name: 'setup-step-forward',
    when: 'empty',
    after: {"selector": "[data-setup-question]", "text": true},
    at: '/',
    firstRun: 'flag',
    actionAt: '/onboarding',
    act: '[data-next]',
    is: "the field's edge pulled down to the next step, with the question riding it"
  },
  {
    name: 'setup-step-back',
    when: 'empty',
    after: {"selector": "[data-setup-question]", "text": true},
    at: '/',
    firstRun: 'scales',
    actionAt: '/onboarding',
    act: '[data-back]',
    is: 'the same edge pulled up, which is the direction that must not overshoot'
  },
  {
    name: 'setup-flag-pick',
    when: 'empty',
    after: {"selector": "html", "attribute": "data-palette", "value": "agender"},
    at: '/',
    firstRun: 'flag',
    actionAt: '/onboarding',
    act: '[data-palette-pick="agender"]',
    is: 'a flag picked: the frame landing, the field wiping, the sun redrawing over the old one'
  },
  {
    name: 'setup-handover',
    when: 'empty',
    after: {"route": "/"},
    at: '/',
    firstRun: 'done',
    actionAt: '/onboarding',
    act: '[data-finish]',
    nav: true,
    is: "setup's field closing to Home's, as one object"
  },
  { name: 'quick-add-close', at: '/', prepare: ['[data-nav-fab], [data-rail-add]'], act: '.fan-scrim', after: { selector: '[data-fan]', absent: true }, is: 'the open fan withdrawing into its add control' },
  { name: 'quick-add-mood', at: '/', prepare: ['[data-nav-fab], [data-rail-add]'], act: '[data-fan-target="mood-4"]', after: { route: '/entry/new/today' }, is: 'choosing a mood from the open fan and entering today' },
  { name: 'quick-add-backdate', at: '/', prepare: ['[data-nav-fab], [data-rail-add]'], act: '[data-fan-target="another-day"]', after: { selector: '[data-sheet]' }, is: 'the fan handing over to the backdate sheet' },
  { name: 'quick-add-backdate-close', at: '/', prepare: ['[data-nav-fab], [data-rail-add]', '[data-fan-target="another-day"]'], act: '[data-sheet-scrim]', after: { selector: '[data-sheet]', absent: true }, is: 'the backdate sheet withdrawing' },
  { name: 'quick-add-date-picker', at: '/', prepare: ['[data-nav-fab], [data-rail-add]', '[data-fan-target="another-day"]'], act: '[data-date-value]', after: { selector: '[data-date-picker-entry]' }, is: 'the backdate calendar opening' },
  { name: 'calendar-month-open', at: '/calendar', when: 'persona', act: '[data-cal-open]', after: { selector: '[data-cal-open]', attribute: 'aria-expanded', value: 'true' }, is: 'expanding the calendar month from its strip: the faces fade in after the days unfold' },
  { name: 'calendar-month-close', at: '/calendar', when: 'persona', prepare: ['[data-cal-open]'], act: '[data-cal-open]', after: { selector: '[data-cal-open]', attribute: 'aria-expanded', value: 'false' }, is: 'folding the calendar month back to its strip' },
  { name: 'doses-attribution-open', at: '/care/doses', act: '.doses-attribution-toggle', after: { selector: '.doses-attribution-toggle', attribute: 'aria-expanded', value: 'true' }, is: 'the dose attribution fold opening' },
  { name: 'doses-attribution-close', at: '/care/doses', prepare: ['.doses-attribution-toggle'], act: '.doses-attribution-toggle', after: { selector: '.doses-attribution-toggle', attribute: 'aria-expanded', value: 'false' }, is: 'the dose attribution fold closing' },
  { name: 'care-stock-open', at: '/care', act: '[data-care-regimen-stock]', when: 'persona', after: { selector: '[data-sheet]' }, is: 'the regimen stock sheet opening in Care' },
  { name: 'care-stock-add', at: '/care', prepare: ['[data-list-row="stock"]'], act: '[data-notice="care-stock-empty"] [data-notice-action]', when: 'empty', after: { selector: '[data-save-stock]' }, is: 'the nested stock editor opening' },
  { name: 'settings-about-close', at: '/settings', prepare: ['[data-list-row="about"]'], act: '[data-sheet-scrim]', after: { selector: '[data-sheet]', absent: true }, is: 'the About sheet withdrawing' },
  { name: 'today-editor-open', at: '/', act: '[data-edit-today]', after: { selector: '[data-today-editor]' }, is: 'the front page editor opening' },
  { name: 'today-editor-reset-ask', at: '/', prepare: ['[data-edit-today]'], act: '[data-edit-reset]', after: { selector: '[data-confirm-edit-reset]' }, is: 'the front page reset confirmation opening' }
,
  { name: 'wear-week-earlier', at: '/body/wear', act: '[data-strip-earlier]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the wear week earlier' },
  { name: 'wear-week-later', at: '/body/wear', prepare: ['[data-strip-earlier]'], act: '[data-strip-later]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the wear week later' },
  { name: 'hair-removal-week-earlier', at: '/body/hair-removal', act: '[data-strip-earlier]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the hair-removal week earlier' },
  { name: 'hair-removal-week-later', at: '/body/hair-removal', prepare: ['[data-strip-earlier]'], act: '[data-strip-later]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the hair-removal week later' },
  { name: 'dilation-week-earlier', at: '/health/dilation', act: '[data-strip-earlier]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the dilation week earlier' },
  { name: 'dilation-week-later', at: '/health/dilation', prepare: ['[data-strip-earlier]'], act: '[data-strip-later]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the dilation week later' },
  { name: 'cycle-week-earlier', at: '/health/cycle-events', act: '[data-strip-earlier]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the cycle week earlier' },
  { name: 'cycle-week-later', at: '/health/cycle-events', prepare: ['[data-strip-earlier]'], act: '[data-strip-later]', when: 'persona', after: { selector: '[data-strip-week]', text: true }, is: 'paging the cycle week later' },
  { name: 'roadmap-add-sheet', at: '/transition/roadmap', act: '[data-add]', after: { selector: '[data-sheet]' }, is: 'the add sheet of steps, categories and sets opening' },
  { name: 'comfort-reorder', at: '/doubt/comfort', act: '[data-comfort-grip]', key: 'ArrowDown', when: 'persona', after: { selector: '[data-comfort-item]', order: 'data-comfort-item' }, is: 'moving the first comfort row down with keyboard' },
  { name: 'today-editor-reorder', at: '/', prepare: ['[data-edit-today]'], act: '[data-edit-grip]', key: 'ArrowDown', when: 'persona', after: { selector: '[data-edit-pinned-row]', order: 'data-edit-pinned-row' }, is: 'moving a pinned row down with keyboard' },
  { name: 'voice-tab-switch', at: '/voice', act: '[data-segmented="voice-tab"] [data-segment]:not([aria-checked="true"])', after: { selector: '[data-segmented="voice-tab"] [aria-checked="true"]', attribute: 'data-segment' }, is: 'switching the voice surface' },
  { name: 'tryout-new', at: '/transition/tryouts', act: 'a[href="/transition/tryouts/new"]', after: { route: '/transition/tryouts/new' }, is: 'opening the new tryout editor' },
  { name: 'milestone-delete-ask', at: '/transition/milestones', prepare: ['[data-tl-open]'], act: '[data-delete-milestone]', when: 'persona', after: { selector: '[data-sheet] .btn-danger' }, is: 'asking to remove a recorded milestone without confirming it' },
  { name: 'hair-removal-create', freshEmpty: true, at: '/body/hair-removal', act: '[data-add]', after: { selector: '[data-save-hair-removal-session]' }, is: 'opening a new hair removal session' },
  { name: 'hair-removal-save', at: '/body/hair-removal', freshEmpty: true, prepare: ['[data-add]'], act: '[data-save-hair-removal-session]', after: { selector: '[data-hair-removal-saved]', countIncrease: 1, alsoAbsent: '[data-sheet]' }, is: 'saving a new hair removal session and returning to its list' },
  { name: 'hair-removal-cancel', freshEmpty: true, at: '/body/hair-removal', prepare: ['[data-add]'], act: '[data-close-record]', after: { selector: '[data-sheet]', absent: true }, is: 'backing out of an untouched session editor' },
  { name: 'hair-removal-scroll', at: '/body/hair-removal', prepare: ['[data-hair-removal-areas] [data-disclosure-toggle]'], act: 'scroll', scrollTop: 120, after: { scrollTop: 120 }, is: 'scrolling the expanded hair removal areas' },
  { name: 'hair-removal-return', at: '/body/hair-removal', startScroll: 120, prepare: ['[data-hair-removal-areas] [data-disclosure-toggle]', { act: 'scroll', scrollTop: 120, after: { scrollTop: 120 } }], act: '[data-nav-item="settings"], [data-rail-item="settings"]', after: { route: '/more' }, is: 'returning to Transition from scrolled hair removal' },
  { name: 'hair-removal-back', freshEmpty: true, at: '/body/hair-removal', act: 'back', after: { route: '/more' }, is: 'backing out of hair removal' },
  { name: 'letters-save', at: '/transition/letters', freshEmpty: true, prepare: ['[data-add]', { act: '#letter-text', value: 'I wrote this letter during the motion sweep.' }, '#letter-unlock', { act: '[data-date-picker-entry]', dayOffset: 1 }, '[data-date-picker-apply]'], act: '[data-save-letter]', after: { selector: '[data-letter]', countIncrease: 1, alsoAbsent: '[data-sheet]' }, is: 'sealing a new letter and returning to its list' },
  { name: 'letters-cancel', freshEmpty: true, at: '/transition/letters', prepare: ['[data-add]'], act: '[data-close-record]', after: { selector: '[data-sheet]', absent: true }, is: 'backing out of an untouched letter editor' },
  { name: 'letters-scroll', at: '/transition/letters', when: 'persona', act: 'scroll', scrollTop: 120, after: { scrollTop: 120 }, is: 'scrolling the populated letters screen' },
  { name: 'letters-return', at: '/transition/letters', when: 'persona', startScroll: 120, prepare: [{ act: 'scroll', scrollTop: 120, after: { scrollTop: 120 } }], act: '[data-nav-item="settings"], [data-rail-item="settings"]', after: { route: '/more' }, is: 'returning to Transition from scrolled letters' },
  { name: 'letters-back', freshEmpty: true, at: '/transition/letters', act: 'back', after: { route: '/more' }, is: 'backing out of letters' },
  { name: 'letters-reading-close', at: '/transition/letters', when: 'persona', prepare: ['[data-letter-open]'], act: '[data-letter-close]', after: { selector: '[data-letter-state="reading"]', absent: true }, is: 'returning an open letter to its folded row' },
  { name: 'transition-letters-scrolled-entry', freshEmpty: true, at: '/more', startScrollMinimum: 1, prepare: [{ act: 'scroll', scrollTop: 0 }, { act: 'scroll', scrollTop: 320, after: { scrollTop: 320 } }], act: '[data-list-row="letters"]', after: { route: '/transition/letters' }, is: 'opening Letters from scrolled Transition' },
  { name: 'letters-back-to-scrolled-transition', freshEmpty: true, at: '/more', actionAt: '/transition/letters', prepare: [{ act: 'scroll', scrollTop: 0 }, { act: 'scroll', scrollTop: 320, after: { scrollTop: 320 } }, { act: '[data-list-row="letters"]', startScrollMinimum: 1, after: { route: '/transition/letters' } }], act: 'back', after: { route: '/more', restoreScroll: true }, is: 'backing out of Letters to its scrolled Transition origin' }

];

/** The scenes a run covers: the table above, narrowed to `only`, with the
 *  proof scene always prepended when the run is out to show it can fail. */
export function scenesFor({ prove = false, only = [] } = {}) {
  for (const name of only) if (!SCENES.some((scene) => scene.name === name)) throw new Error(`unknown gesture scene: ${name}`);
  const scenes = only.length ? SCENES.filter((s) => only.includes(s.name)) : SCENES;
  return prove
    ? [{ name: PROOF.scene, at: '/', act: 'inject', is: 'six marks built to be wrong, so the arithmetic can be seen to catch them' }, ...scenes]
    : scenes;
}

/** Semantic labels explain a mark; node identity decides whether it left. */
export function createMarkIdentity() {
  const identities = new WeakMap();
  let next = 0;
  return (node, semantic) => {
    if (!identities.has(node)) identities.set(node, `${semantic}#node-${++next}`);
    return identities.get(node);
  };
}

export function sceneForTheme(scene, theme) {
  if (scene.name !== 'settings-theme-switcher') return { ...scene, startTheme: theme };
  const target = theme === 'light' ? 'dark' : 'light';
  return { ...scene, startTheme: theme, act: `[data-segmented="theme"] [data-segment="${target}"]`, after: { selector: 'html', attribute: 'data-theme', value: target } };
}

/** Dispatch proof travels with the first sampled frame on both transports. */
export function dispatchSceneAction(scene, env = globalThis, prepareOnly = false) {
  const { document, location } = env;
  const requested = scene.act;
  const evidence = { requested, dispatched: false, beforeRoute: location.pathname, beforeSearch: location.search, beforeTheme: document.documentElement?.dataset.theme, themeProof: env.__sweepThemeProof };
  const actionRoute = scene.actionAt ?? scene.at;
  if (actionRoute && location.pathname !== actionRoute) throw new Error(`wrong action route: expected ${actionRoute}, got ${location.pathname}`);
  evidence.beforeScroll = document.querySelector?.('[data-app-scroll-region]')?.scrollTop;
  if (scene.startScrollMinimum !== undefined && !(evidence.beforeScroll >= scene.startScrollMinimum))
    throw new Error(`starting scroll below ${scene.startScrollMinimum}px: ${evidence.beforeScroll}px`);
  if (scene.startScroll !== undefined) {
    evidence.beforeScroll = document.querySelector('[data-app-scroll-region]')?.scrollTop;
    if (Math.abs(evidence.beforeScroll - scene.startScroll) > 1 || evidence.beforeScroll === undefined)
      throw new Error(`wrong starting scroll: expected ${scene.startScroll}px, got ${evidence.beforeScroll}px`);
  }
  if (requested === 'scroll') {
    const selector = '[data-app-scroll-region]';
    const region = document.querySelector(selector);
    if (!region) throw new Error('missing scroll region: ' + selector);
    const maximum = region.scrollHeight - region.clientHeight;
    if (maximum < scene.scrollTop) throw new Error(`insufficient scroll range: ${maximum}px for ${scene.scrollTop}px`);
    const proof = { ...evidence, beforeScroll: region.scrollTop, maximumScroll: maximum, scrollSelector: selector };
    if (prepareOnly) return { ...proof, prepared: true };
    region.scrollTo({ top: scene.scrollTop, behavior: 'smooth' });
    env.__sweepAction = { ...proof, dispatched: true };
    return env.__sweepAction;
  }
  if (!prepareOnly && scene.name) evidence.preparation = env.__sweepPreparation;
  if (env.__sweepDocumentProof) evidence.documentProof = env.__sweepDocumentProof;
  if (env.__sweepNavigationProof) evidence.navigationProof = env.__sweepNavigationProof;
  if (requested === 'none') return { ...evidence, programmatic: 'cold-load', dispatched: true };
  if (requested === 'inject') {
    if (typeof env.__yankProof !== 'function') throw new Error('missing injected proof action');
    env.__yankProof();
    return { ...evidence, programmatic: 'injected proof', dispatched: true };
  }
  const selector = requested === 'back' ? '[data-screen-back]' : requested;
  const hits = [...document.querySelectorAll(selector)];
  if (!hits.length) throw new Error(`missing target: ${selector}`);
  const visible = hits.filter((el) => {
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    for (let node = el; node; node = node.parentElement) {
      const style = env.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    }
    const box = el.getBoundingClientRect();
    const css = env.getComputedStyle(el);
    return box.width > 0 && box.height > 0 && css.display !== 'none' && css.visibility !== 'hidden' && Number(css.opacity) > 0;
  });
  if (!visible.length) throw new Error(`target not visible: ${selector}`);
  const enabled = visible.filter((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.closest('[inert]'));
  if (!enabled.length) throw new Error(`no enabled target: ${selector}`);
  let hit, box, point, front;
  for (const candidate of enabled) {
    hit = candidate;
    if (prepareOnly) {
      if (scene.key) {
        hit.focus();
        if (document.activeElement !== hit) throw new Error('keyboard target did not receive focus');
      }
      hit.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    box = hit.getBoundingClientRect();
    const left = Math.max(0, box.left), top = Math.max(0, box.top);
    const right = Math.min(env.innerWidth ?? box.left + box.width, box.left + box.width);
    const bottom = Math.min(env.innerHeight ?? box.top + box.height, box.top + box.height);
    const insetX = Math.min(8, (right - left) / 2), insetY = Math.min(8, (bottom - top) / 2);
    const points = [
      { x: box.left + box.width / 2, y: box.top + box.height / 2 },
      { x: left + insetX, y: top + insetY }, { x: right - insetX, y: top + insetY },
      { x: left + insetX, y: bottom - insetY }, { x: right - insetX, y: bottom - insetY }
    ];
    point = right > left && bottom > top && points.find((point) => {
      front = document.elementFromPoint(point.x, point.y);
      return front === hit || hit.contains(front);
    });
    if (point) break;
  }
  if (!point) throw new Error('target remains covered or outside viewport: ' + selector);
  evidence.point = point;
  evidence.bounds = { left: box.left, top: box.top, width: box.width, height: box.height };
  evidence.hit = { tag: front.tagName, id: front.id || null, target: front === hit, descendant: front !== hit };
  evidence.chosen = { selector, tag: hit.tagName, id: hit.id || null, label: hit.getAttribute('aria-label'), text: hit.textContent?.trim().slice(0, 100), href: hit.getAttribute('href') };
  if (prepareOnly) return { ...evidence, prepared: true };
  const after = scene.after;
  if (after?.selector) evidence.beforePresent = !!document.querySelectorAll(after.selector)[0];
  if (after?.countIncrease !== undefined) evidence.beforeCount = document.querySelectorAll(after.selector).length;
  if (after?.attribute) {
    const subject = after.selector ? document.querySelectorAll(after.selector)[0] : hit;
    evidence.beforeValue = subject?.getAttribute(after.attribute) ?? null;
  }
  if (after?.text) evidence.beforeValue = document.querySelectorAll(after.selector)[0]?.textContent ?? null;
  if (after?.order) evidence.beforeValue = [...document.querySelectorAll(after.selector)].map((el) => el.getAttribute(after.order)).join('|');
  if (scene.value !== undefined || scene.dayOffset !== undefined) {
    if (!['INPUT', 'TEXTAREA'].includes(hit.tagName) || hit.readOnly) throw new Error('target is not an editable field: ' + selector);
    let value = scene.value;
    if (scene.dayOffset !== undefined) {
      const day = new Date();
      day.setDate(day.getDate() + scene.dayOffset);
      value = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    }
    hit.value = value;
    hit.dispatchEvent(new env.Event('input', { bubbles: true }));
    evidence.entered = hit.value;
  } else if (scene.key) {
    if (document.activeElement !== hit) throw new Error('keyboard target lacks prepared focus: ' + selector);
    hit.dispatchEvent(new env.KeyboardEvent('keydown', { key: scene.key, bubbles: true, cancelable: true }));
    evidence.key = scene.key;
  } else hit.click();
  evidence.dispatched = true;
  if (!scene.cleanup) env.__sweepAction = evidence;
  return evidence;
}

export const cleanupSceneExpression = (scene) => scene.name !== 'span-offer-appear' ? 'null' : `(async () => {
  const cleanup = { cleanup: true, act: '[data-era-offer-dismiss]', after: { selector: '[data-era-offer]', absent: true } };
  const dispatch = ${dispatchSceneAction};
  let ready = false;
  for (let i = 0; i < 200 && !ready; i++) {
    try { dispatch(cleanup, globalThis, true); ready = true; }
    catch { await new Promise((resolve) => setTimeout(resolve, 50)); }
  }
  if (!ready) throw new Error('naming offer cleanup control did not become ready');
  const action = dispatch(cleanup);
  for (let i = 0; i < 200 && document.querySelector('[data-era-offer]'); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  return (${verifySceneAction})(cleanup, action);
})()`;



export const actionPreparationExpression = (scene) => `(${dispatchSceneAction})(${JSON.stringify(scene)}, globalThis, true)`;

/** Check an explicit route or state outcome, never infer success from zero yanks. */
export function verifySceneAction(scene, action, env = globalThis) {
  if (!action?.dispatched) throw new Error('action was not dispatched');
  if (scene.startTheme && action.beforeTheme !== scene.startTheme) throw new Error(`wrong starting theme: expected ${scene.startTheme}, got ${action.beforeTheme}`);
  if (scene.act === 'inject' || scene.act === 'none') return { ...action, verified: true };
  const after = scene.after;
  if (!after) throw new Error(`missing action postcondition: ${scene.name ?? scene.act}`);
  const route = env.location.pathname;
  if (after.scrollTop !== undefined) {
    const afterScroll = env.document.querySelector(action.scrollSelector)?.scrollTop;
    if (!Number.isFinite(afterScroll) || route !== action.beforeRoute || Math.abs(afterScroll - after.scrollTop) > 1 || afterScroll === action.beforeScroll)
      throw new Error(`postcondition scroll: expected ${after.scrollTop}px on ${action.beforeRoute}, got ${afterScroll}px on ${route}`);
    return { ...action, verified: true, afterRoute: route, afterScroll, postcondition: after };
  }
  if (after.countIncrease !== undefined) {
    const afterCount = env.document.querySelectorAll(after.selector).length;
    if (route !== action.beforeRoute || afterCount !== action.beforeCount + after.countIncrease)
      throw new Error(`postcondition count: expected ${action.beforeCount + after.countIncrease}, got ${afterCount} on ${route}`);
    if (after.alsoAbsent && env.document.querySelectorAll(after.alsoAbsent).length) throw new Error('postcondition absent: ' + after.alsoAbsent);
    return { ...action, verified: true, afterRoute: route, afterCount, postcondition: after };
  }
  if (after.route) {
    const expected = after.route === 'chosen-href' ? action.chosen?.href?.split(/[?#]/)[0] : after.route;
    if (route !== expected) throw new Error(`postcondition route: expected ${expected}, got ${route}`);
    if (route === action.beforeRoute && env.location.search === (action.beforeSearch ?? '')) throw new Error(`postcondition route unchanged: ${route}`);
    if (after.selector && !env.document.querySelector(after.selector)) throw new Error(`postcondition present: ${after.selector}`);
  } else {
    const subject = env.document.querySelectorAll(after.selector)[0];
    if (after.absent ? !!subject : !subject) throw new Error(`postcondition ${after.absent ? 'absent' : 'present'}: ${after.selector}`);
    if (!after.attribute && !after.text && !after.order && (after.absent ? !action.beforePresent : action.beforePresent)) throw new Error(`postcondition state unchanged: ${after.selector}`);
    if (after.text || after.order) {
      const value = after.order ? [...env.document.querySelectorAll(after.selector)].map((el) => el.getAttribute(after.order)).join('|') : subject?.textContent;
      if (value === action.beforeValue) throw new Error(`postcondition content unchanged: ${after.selector}`);
    }
    if (after.attribute) {
      const value = subject?.getAttribute(after.attribute) ?? null;
      if (after.value !== undefined ? value !== after.value || value === action.beforeValue : value === action.beforeValue) throw new Error(`postcondition attribute unchanged or wrong: ${after.attribute}=${value}`);
    }
  }
  let scrollRestoration;
  if (after.restoreScroll) {
    const source = action.preparation?.steps.map(step => step.action).findLast(step => step?.beforeRoute === route
      && step.chosen?.href?.split(/[?#]/)[0] === action.beforeRoute);
    if (!Number.isFinite(source?.beforeScroll)) throw new Error('missing source scroll proof');
    const actual = env.document.querySelector('[data-app-scroll-region]')?.scrollTop;
    if (!Number.isFinite(actual)) throw new Error('missing returned scroll region');
    scrollRestoration = { expected: source.beforeScroll, actual, restored: Math.abs(actual - source.beforeScroll) <= 1 };
  }
  return { ...action, verified: true, afterRoute: route, afterTheme: env.document.documentElement?.dataset.theme, postcondition: after,
    ...(scrollRestoration ? { scrollRestoration } : {}) };
}

export const actionPostconditionExpression = (scene, action) => `(${verifySceneAction})(${JSON.stringify(scene)}, ${JSON.stringify(action)})`;

/** Boot seeding is preparation, not a motion settle window. Poll with feedback. */
export async function waitForReadiness(read, {
  timeoutMs = 600000, pollMs = 1000, now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), onProgress = () => {}
} = {}) {
  const started = now();
  let state;
  let feedbackAt = -Infinity;
  for (;;) {
    state = await read();
    if (state.ready) return { ...state, elapsedMs: now() - started };
    if (now() - started >= timeoutMs) throw new Error(`boot readiness timed out after ${timeoutMs}ms: ${JSON.stringify(state)}`);
    if (now() - feedbackAt >= 10000) { onProgress({ ...state, elapsedMs: now() - started }); feedbackAt = now(); }
    await sleep(pollMs);
  }
}

export const BOOT_READINESS_EXPRESSION = `(() => ({
  ready: document.querySelector('[data-app-root]')?.dataset.boot === 'ready' && !!document.querySelector('[data-home-hello]'),
  route: location.pathname,
  gate: document.querySelector('[data-app-root]')?.dataset.boot ?? 'no app root',
  setup: !!document.querySelector('[data-setup-question]'),
  access: !!document.querySelector('[data-access-modes]')
}))()`;

export async function finishFirstRun(evaluate, options = {}) {
  if (!(await evaluate(WALK_FIRST_RUN_FINISH_EXPRESSION))) throw new Error('first-run finish was not dispatched');
  return waitForReadiness(() => evaluate(BOOT_READINESS_EXPRESSION), options);
}

/** Empty-profile flows start each repeat with no saved records. */
export async function resetSceneProfile(scene, profile, evaluate, options = {}) {
  if (!scene.freshEmpty || profile !== 'empty') return null;
  await evaluate(JUMP_FIRST_RUN_EXPRESSION);
  const ready = await finishFirstRun(evaluate, options);
  await evaluate(markProfileExpression(profile));
  return { profile, emptyJournalRestored: true, ready };
}

const PROFILE_KEY = 'yank-sweep-prepared-profile';
export const markProfileExpression = (profile) => `localStorage.setItem(${JSON.stringify(PROFILE_KEY)}, ${JSON.stringify(profile)}); true;`;
export const profileProofExpression = (profile) => `(() => {
  const proof = { prepared: localStorage.getItem(${JSON.stringify(PROFILE_KEY)}),
    greeting: document.querySelector('[data-home-hello]')?.textContent?.trim(), route: location.pathname };
  if (proof.prepared !== ${JSON.stringify(profile)}) throw new Error('wrong journal profile: ' + JSON.stringify(proof));
  if (${JSON.stringify(profile)} === 'persona' && !proof.greeting?.includes('Nina')) throw new Error('persona greeting missing: ' + JSON.stringify(proof));
  return proof;
})()`;

function readThemeProof(requested, env = globalThis) {
  const button = [...env.document.querySelectorAll('.demo-bar button')].find((node) =>
    (node.textContent ?? '').trim() === (requested === 'dark' ? 'Dark' : 'Light'));
  return { requested, selected: !!button?.classList.contains('is-active'),
    persisted: JSON.parse(env.localStorage.getItem('engender-boot-prefs') ?? '{}').theme,
    painted: env.document.documentElement.dataset.theme,
    transitioning: env.document.documentElement.dataset.appearanceTransition !== undefined };
}

export const coldLoadProofExpression = (href, profile, theme, outcome = null) => `(() => {
  const themeProof = (${readThemeProof})(${JSON.stringify(theme)});
  const expected = new URL(${JSON.stringify(href)}, location.origin);
  const outcome = ${JSON.stringify(outcome)};
  const requested = expected.pathname + expected.search;
  if (outcome?.consumedQuery) expected.searchParams.delete(outcome.consumedQuery);
  const surface = outcome?.selector ? document.querySelector(outcome.selector) : null;
  const proof = { ...(globalThis.__sweepDocumentProof ? { documentProof: globalThis.__sweepDocumentProof } : {}), themeProof, requested, expected: expected.pathname + expected.search, route: location.pathname + location.search,
    surface: outcome?.selector ? !!surface?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : undefined,
    surfaceSelector: outcome?.selector,
    profile: localStorage.getItem(${JSON.stringify(PROFILE_KEY)}),
    boot: document.querySelector('[data-app-root]')?.dataset.boot, theme: document.documentElement.dataset.theme,
    loading: !!document.querySelector('[data-gate-skeleton]'), unavailable: !!document.querySelector('[data-unavailable], [data-notice$="-unavailable"]') };
  if (proof.route !== proof.expected) throw new Error('cold-load wrong route: ' + JSON.stringify(proof));
  if (outcome?.selector && !proof.surface) throw new Error('cold-load missing raised surface: ' + JSON.stringify(proof));
  if (proof.profile !== ${JSON.stringify(profile)}) throw new Error('cold-load wrong profile: ' + JSON.stringify(proof));
  if (proof.boot !== 'ready' || proof.unavailable || proof.loading) throw new Error('cold-load unfinished screen: ' + JSON.stringify(proof));
  if (proof.theme !== ${JSON.stringify(theme)} || !themeProof.selected || themeProof.persisted !== ${JSON.stringify(theme)} || themeProof.transitioning) throw new Error('cold-load wrong theme: ' + JSON.stringify(proof));
  return proof;
})()`;

export function verifyGateProof(proof, profile, theme) {
  if (proof.route !== '/') throw new Error('PIN gate wrong route: ' + JSON.stringify(proof));
  if (proof.profile !== profile) throw new Error('PIN gate wrong profile: ' + JSON.stringify(proof));
  if (proof.theme !== theme || !proof.themeProof?.selected || proof.themeProof.persisted !== theme || proof.themeProof.painted !== theme || proof.themeProof.transitioning) throw new Error('PIN gate wrong theme: ' + JSON.stringify(proof));
  if (!proof.pin || proof.home || !['needs-unlock', 'ready'].includes(proof.boot)) throw new Error('PIN gate wrong boot state: ' + JSON.stringify(proof));
  return { ...proof, gate: 'pin' };
}

export const gateProofExpression = (profile, theme) => `(${verifyGateProof})({
  ...(globalThis.__sweepDocumentProof ? { documentProof: globalThis.__sweepDocumentProof } : {}),
  themeProof: (${readThemeProof})(${JSON.stringify(theme)}),
  route: location.pathname + location.search,
  profile: localStorage.getItem(${JSON.stringify(PROFILE_KEY)}),
  theme: document.documentElement.dataset.theme,
  boot: document.querySelector('[data-app-root]')?.dataset.boot,
  pin: !!document.querySelector('[data-pin-pad]'), home: !!document.querySelector('[data-home-hello]')
}, ${JSON.stringify(profile)}, ${JSON.stringify(theme)})`;

/** Partial snapshots survive a stopped sweep and remain explicitly incomplete. */
export function createReportRecorder(outDir, metadata, inventory, profiles, themes, passes, errors) {
  const report = [];
  let pending = Promise.resolve();
  const persist = () => {
    const snapshot = JSON.stringify({ ...metadata, complete: false, coverage: coverageSummary(inventory, profiles, themes, passes, report), report, errors }, null, 2);
    pending = pending.then(async () => {
      await writeFile(`${outDir}/report.partial.json.tmp`, snapshot);
      await rename(`${outDir}/report.partial.json.tmp`, `${outDir}/report.partial.json`);
    });
  };
  report.push = (...rows) => {
    for (const row of rows) {
      row.status = row.error ? 'failed' : row.skipped ? 'excluded' : 'measured';
      const candidates = (row.yanks?.length ?? row.styleYanks?.length ?? 0) + (row.pixelFindings?.length ?? 0);
      if (candidates) row.findingClassification = row.scene === PROOF.scene ? 'injected-defects' : 'unreviewed-candidates';
    }
    const count = Array.prototype.push.apply(report, rows);
    persist();
    return count;
  };
  persist();
  return { report, persist, flush: () => pending };
}

/** Expected repeats remain visible even when setup aborts before a scene runs. */
export function coverageSummary(scenes, profiles, themes, passes, report) {
  const expected = [];
  for (const profile of profiles) for (const theme of themes) for (const scene of scenes) {
    if (scene.when && scene.when !== profile) continue;
    const repeats = scene.setup ? 1 : passes;

    for (let pass = 1; pass <= repeats; pass++) expected.push({ scene: scene.name, profile, theme, pass });
  }
  const key = (row) => `${row.scene}:${row.profile}:${row.theme}:${row.pass ?? 1}`;
  const rows = new Map(report.map((row) => [key(row), row]));
  const grouped = {};
  const counts = { requested: expected.length, attempted: 0, measured: 0, skipped: 0, failed: 0, missing: 0 };
  const missing = [];
  for (const run of expected) {
    const row = rows.get(key(run));
    const status = !row ? 'missing' : row.error ? 'failed' : row.skipped ? 'skipped' : 'measured';
    counts[status]++;
    if (status === 'failed' || status === 'measured') counts.attempted++;
    if (!row) missing.push(run);
    const group = `${run.profile}:${run.theme}`;
    grouped[group] ??= { requested: 0, attempted: 0, measured: 0, skipped: 0, failed: 0, missing: 0 };
    grouped[group].requested++;
    grouped[group][status]++;
    if (status === 'failed' || status === 'measured') grouped[group].attempted++;
  }
  return { ...counts, groups: grouped, missingRuns: missing, inventory: scenes };
}

export function navigateSweepPage(path, env = globalThis) {
  env.location.assign(path);
  return true;
}

export async function navigateFreshSweepPage(path, evaluate, options = {}) {
  const previousTimeOrigin = await evaluate('performance.timeOrigin');
  if (!Number.isFinite(previousTimeOrigin)) throw new Error('invalid previous document time origin');
  await evaluate(`(${navigateSweepPage})(${JSON.stringify(path)});`);
  return waitForReadiness(async () => {
    try {
      const timeOrigin = await evaluate('performance.timeOrigin');
      if (!Number.isFinite(timeOrigin)) throw new Error('invalid current document time origin');
      return { ready: timeOrigin !== previousTimeOrigin, previousTimeOrigin, timeOrigin, stage: 'document navigation' };
    } catch (error) {
      if (!/Execution context was destroyed|Cannot find default execution context/.test(String(error))) throw error;
      return { ready: false, previousTimeOrigin, stage: 'document navigation', contextError: String(error) };
    }
  }, { timeoutMs: 40000, pollMs: 100, ...options });
}

export const documentProofExpression = (previousTimeOrigin) => `(() => {
  const previousTimeOrigin = ${JSON.stringify(previousTimeOrigin)};
  const timeOrigin = performance.timeOrigin;
  if (!Number.isFinite(previousTimeOrigin) || !Number.isFinite(timeOrigin)) throw new Error('invalid document time origin');
  if (timeOrigin === previousTimeOrigin) throw new Error('native settle retained its previous document');
  return globalThis.__sweepDocumentProof = { previousTimeOrigin, timeOrigin };
})()`;

export const gestureNavigationExpression = (path, predecessor = null) => `(${async function (path, predecessor) {
  const proofRoot = document.querySelector('[data-app-root]');
  for (const node of proofRoot?.querySelectorAll(':scope > [class^="yank-proof-"]') ?? []) node.remove();
  delete globalThis.__yankProof;
  const started = Date.now();
  const wait = async (ready, stage) => {
    while (!ready()) {
      if (Date.now() - started >= 40000) throw new Error('gesture preparation timed out: ' + stage + ' ' + JSON.stringify({
        route: location.pathname + location.search, boot: document.querySelector('[data-app-root]')?.getAttribute('data-boot') ?? null,
        mainChildren: document.querySelector('#app-main')?.children.length ?? null,
        elapsedMs: Date.now() - started
      }));
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  for (const [selector, absent] of [['[data-quick-add]', '[data-fan]'], ['[data-sheet-scrim]', '[data-sheet-scrim]'], ['[data-leave-setup]', '[data-leave-setup]']]) {
    const control = document.querySelector(selector);
    if (control) { control.click(); await wait(() => !document.querySelector(absent), 'overlay cleanup ' + absent); }
  }
  const origin = performance.timeOrigin;
  if (!Number.isFinite(origin)) throw new Error('invalid gesture document time origin');
  const previousRoute = location.pathname + location.search;
  const roots = [...(document.querySelector('#app-main')?.children ?? [])];
  if (!roots.length) throw new Error('gesture preparation has no mounted source screen');
  const jump = async (href) => {
    await wait(() => !document.documentElement.dataset.nav, 'previous navigation transition');
    const select = document.querySelector('#demo-jump');
    if (!select || select.disabled) throw new Error('gesture demo navigation control unavailable');
    const option = document.createElement('option');
    option.value = href;
    select.append(option);
    try { select.value = href; select.dispatchEvent(new Event('change', { bubbles: true })); }
    finally { option.remove(); }
    await wait(() => location.pathname + location.search === href, 'route ' + href);
    await wait(() => document.querySelector('[data-app-root][data-boot="ready"]')
      && document.querySelector('#app-main')?.children.length > 0, 'mounted route ' + href);
    await wait(() => !document.documentElement.dataset.nav, 'navigation transition ' + href);
  };
  const intermediate = predecessor ?? (path === '/settings/licences' ? '/calendar' : '/settings/licences');
  if (previousRoute === intermediate) await jump(intermediate === '/calendar' ? '/settings/licences' : '/calendar');
  await jump(intermediate);
  /* Android keeps a visited door mounted, hidden and inert, so a door left
     behind never disconnects and a revisited door is the same node shown
     again. A retained door counts as gone at both waits; every other screen
     still has to disconnect. */
  const gone = node => !node.isConnected || node.matches('[data-retained-door]');
  await wait(() => roots.every(gone), 'old screen remained mounted');
  const intermediateRoots = [...document.querySelector('#app-main').children];
  await jump(path);
  await wait(() => intermediateRoots.every(gone), 'target screen did not remount');
  await wait(() => !document.documentElement.dataset.appearanceTransition, 'appearance transition');
  if (performance.timeOrigin !== origin) throw new Error('gesture SPA navigation replaced its document');
  const proof = { kind: 'spa-mount', requested: path, previousRoute, intermediate,
    actualRoute: location.pathname + location.search, previousTimeOrigin: origin, timeOrigin: performance.timeOrigin,
    oldRootDetached: roots.every(gone), targetMounted: document.querySelector('#app-main').children.length > 0 };
  globalThis.__sweepDocumentProof = null;
  return globalThis.__sweepNavigationProof = proof;
}})(${JSON.stringify(path)}, ${JSON.stringify(predecessor)})`;

export async function preparePinGate(theme, prepare, applyTheme) {
  await prepare();
  return applyTheme(theme);
}

export const prepareSceneExpression = (scene) => `(async () => {
  const scene = ${JSON.stringify(scene)};
  const control = ${dispatchSceneAction};
  globalThis.__sweepAction = null;
  globalThis.__sweepPreparation = { scene: scene.name, steps: [] };
  const prepare = async (step) => {
    let error;
    for (let attempt = 0; attempt < 200; attempt++) {
      try {
        const proof = control(step, globalThis, true);
        globalThis.__sweepPreparation.steps.push({ ...proof, attempts: attempt + 1 });
        return proof;
      } catch (caught) {
        error = String(caught);
        if (!/missing target|target not visible|no enabled target|target remains covered/.test(error)) break;
        await sleep(50);
      }
    }
    globalThis.__sweepPreparation.error = error;
    throw new Error('target preparation did not become ready: ' + error);
  };
  const dispatch = async (step) => {
    await prepare(step);
    const action = control(step);
    globalThis.__sweepPreparation.steps.at(-1).action = action;
    return action;
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const appearanceReady = () => document.documentElement.dataset.appearanceTransition === undefined
    && JSON.parse(localStorage.getItem('engender-boot-prefs') ?? '{}').theme === scene.startTheme;
  const waitAppearance = async () => {
    for (let i = 0; i < 60 && !appearanceReady(); i++) await sleep(50);
    if (!appearanceReady()) throw new Error('appearance preparation transition or theme mirror did not settle');
  };
  for (const scrim of document.querySelectorAll('.fan-scrim, [data-sheet-scrim]')) scrim.click();
  for (let i = 0; i < 60 && document.querySelector('.fan-scrim, [data-sheet-scrim]'); i++) await sleep(50);
  if (document.querySelector('.fan-scrim, [data-sheet-scrim]')) throw new Error('previous overlay did not close');
  if (scene.name === 'settings-theme-switcher') {
    await dispatch({ act: '[data-segmented="theme"] [data-segment="' + scene.startTheme + '"]' });
    await waitAppearance();
  }
  if (scene.name === 'settings-palette') {
    for (const act of ['[data-palette-pick="trans"]', '[data-segmented="theme"] [data-segment="' + scene.startTheme + '"]']) {
      await dispatch({ act });
      if (act.includes('data-segmented')) await waitAppearance();
      else {
        for (let i = 0; i < 60 && document.documentElement.dataset.appearanceTransition !== undefined; i++) await sleep(50);
        if (document.documentElement.dataset.appearanceTransition !== undefined) throw new Error('palette preparation transition did not finish');
      }
    }
  }

  if (document.querySelector('[data-edit-done]')) { await dispatch({ act: '[data-edit-done]' }); await sleep(500); }
  const attribution = document.querySelector('.doses-attribution-toggle[aria-expanded="true"]');
  if (attribution) { attribution.click(); await sleep(500); }
  if (scene.name === 'segment-lookback' || scene.name === 'span-offer-appear') {
    await dispatch({ act: '[data-span-band]' });
    await sleep(500);
    const timeline = document.querySelector('[data-span-timeline]');
    const before = timeline.getAttribute('data-span-start');
    if (scene.name === 'span-offer-appear') {
      await dispatch({ act: '[data-span-handle="start"]', key: 'Home' });
      await sleep(500);
      await dispatch({ act: '[data-span-handle="end"]', key: 'Home' });
      await sleep(500);
      await dispatch({ act: '[data-era-offer-dismiss]' });
      for (let i = 0; i < 200 && document.querySelector('[data-era-offer]'); i++) await sleep(50);
      if (document.querySelector('[data-era-offer]')) throw new Error('preparation naming offer did not dismiss');
    } else {
      const key = Number(before) > Number(timeline.getAttribute('data-rail-start')) ? 'ArrowLeft' : 'ArrowRight';
      await dispatch({ act: '[data-span-handle="start"]', key });
      await sleep(500);
    }
    if (timeline.getAttribute('data-span-start') === before) throw new Error('span prerequisite did not change its start');
  }
  for (const step of scene.prepare ?? []) {
    const action = await dispatch(typeof step === 'string' ? { act: step } : step);
    if (step.after) {
      for (let i = 0; i < 200; i++) {
        try { (${verifySceneAction})(step, action); break; }
        catch (error) { if (i === 199) throw error; await sleep(50); }
      }
    }
    await sleep(500);
  }
  if (scene.act !== 'inject' && scene.act !== 'none') await prepare(scene);
  return true;
})()`;

/** Ignore injected demo chrome and the letter button replaced during its
    card's unfold. A sun ring is redrawn on flag change so it keeps the new
    stripe colour through the transition. */
/* Clipped arrivals, scrolling sheets and faded skeleton moves are filtered in findYanks,
   where their frame state can be checked. A mark-name exemption here would also hide real
   defects on those marks. */
export const EXEMPT = /^\.demo-bar|\[data-toast\]|^\.toast|^\.sun-ring\||\.letter-main-btn\./;

/** The six deliberately wrong marks. All sit among real neighbours: the
    jump slides smoothly before it teleports, the cut fades part of the way
    before it is taken off screen, the bloat rests at its own size while
    everything around it is still, the colour mark sits at rest before
    flipping sharply and staying, the there-and-back mark jumps and returns
    in one frame, and the arrival mark pops into existence at full opacity
    and stays. Driven from a rAF loop of their own, started by the gesture
    the scene names.

    An expression string, not a function value, so the devtools socket on
    the device can run the same injection the desktop sweep does. */
export const INJECT_PROOF_EXPRESSION =
  (() => {
    const root = document.querySelector('[data-app-root]');
    for (const old of root.querySelectorAll('[class^="yank-proof-"]')) old.remove();
    const make = (cls) => {
      const el = document.createElement('div');
      el.className = cls;
      el.textContent = cls;
      el.style.cssText =
        'position:absolute;left:20px;top:200px;width:120px;height:24px;background:#888;z-index:99';
      root.append(el);
      return el;
    };
    const jump = make('yank-proof-jump');
    const cut = make('yank-proof-cut');
    cut.style.top = '240px';
    const bloat = make('yank-proof-bloat');
    bloat.style.top = '280px';
    // Keep the injected paint defect visible to the same area threshold on desktop.
    bloat.style.width = `${innerWidth > 600 ? innerWidth * 0.35 : 120}px`;
    const colour = make('yank-proof-colour');
    colour.style.top = '320px';
    const thereAndBack = make('yank-proof-there-and-back');
    thereAndBack.style.top = '360px';
    const arrival = make('yank-proof-arrival');
    arrival.style.top = '400px';
    arrival.style.display = 'none';
    window.__yankProof = () => {
      let frame = 0;
      const tick = () => {
        frame++;
        /* The device's full-tree sampler can read fewer frames than the
           compositor casts. Repeat each wrong shape so a dropped DOM
           sample does not make the proof depend on one lucky frame. */
        const phase = ((frame - 1) % 14) + 1;
        /* Eight frames of a smooth 6px slide, then 200px in one. */
        jump.style.translate = `0 ${phase <= 8 ? phase * 6 : 8 * 6 + 200}px`;
        /* Fade partway, then cut to zero in one frame and hold there. */
        cut.style.opacity = phase <= 4 ? String(1 - phase * 0.04) : '0';
        /* Eight frames at the resting 24px, one frame a window-tall 520 -
           the field-blind's own shape, on a mark built to have it. */
        bloat.style.height = phase === 9 ? '520px' : '24px';
        /* Eight frames at resting #888, then sudden flip to #000 and stays -
           a persistent colour jump. */
        colour.style.background = phase <= 8 ? '#888' : '#000';
        /* Eight frames at resting 0px, one frame displaced 200px, then returned. */
        thereAndBack.style.translate = phase === 8 ? '0 200px' : '0 0px';
        /* Absent for five frames, then appears at full opacity and holds. */
        arrival.style.display = phase <= 5 ? 'none' : 'block';
        if (frame < 84) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
  }).toString();

const HIDE_DEMO_BAR_CSS = '.demo-bar { display: none !important; }';

export const INIT_HIDE_DEMO_SCRIPT = `(() => {
  const inject = () => {
    const parent = document.head || document.documentElement;
    if (parent && !document.getElementById('yank-sweep-hide-demo')) {
      const style = document.createElement('style');
      style.id = 'yank-sweep-hide-demo';
      style.textContent = ${JSON.stringify(HIDE_DEMO_BAR_CSS)};
      parent.appendChild(style);
    }
  };
  inject();
  document.addEventListener('DOMContentLoaded', inject);
})()`;

/** Headless Chromium always denies `navigator.storage.persist()` (no
 *  profile behind it to grant), which raises the app's own "didn't grant
 *  persistent storage" toast on every cold load (`boot.svelte.ts`'s
 *  `warn-persist-denied`); the dropout detector then misreads its fade
 *  over changing content as a region vanishing. Stubbed to resolve true
 *  before any page script runs, so the sweep measures the app rather
 *  than manufacturing its own finding. */
export const STUB_PERSIST_SCRIPT = `(() => {
  if (!navigator.storage) return;
  navigator.storage.persist = () => Promise.resolve(true);
  navigator.storage.persisted = () => Promise.resolve(true);
})()`;

/** The page-side half of settling a scene: toasts gone, demo bar hidden
    (kept in the tree for the setup scenes' first-run control, but out of
    the frame and out of the flow), and the requested theme restored through runtime preferences. An expression string for the same reason as
    above. */
export const SETTLE_PAGE_EXPRESSION = (theme) =>
  `(async () => {
    let hide = document.getElementById('yank-sweep-hide-demo');
    if (!hide) {
      hide = document.createElement('style');
      hide.id = 'yank-sweep-hide-demo';
      hide.textContent = ${JSON.stringify(HIDE_DEMO_BAR_CSS)};
      (document.head || document.documentElement).appendChild(hide);
    }
    for (const toast of document.querySelectorAll('[data-toast]')) toast.remove();
    for (const bar of document.querySelectorAll('.demo-bar')) bar.style.display = 'none';
    document.body.classList.remove('has-demo-bar');
    const requested = ${JSON.stringify(theme)};
    const button = [...document.querySelectorAll('.demo-bar button')].find((node) =>
      (node.textContent ?? '').trim() === (requested === 'dark' ? 'Dark' : 'Light'));
    if (!button) throw new Error('no requested theme control on the demo bar');
    const proof = () => ({ requested, selected: button.classList.contains('is-active'),
      persisted: JSON.parse(localStorage.getItem('engender-boot-prefs') ?? '{}').theme,
      painted: document.documentElement.dataset.theme,
      transitioning: document.documentElement.dataset.appearanceTransition !== undefined });
    const aligned = () => { const state = proof(); return state.selected
      && state.persisted === requested && state.painted === requested && !state.transitioning; };
    if (!aligned()) button.click();
    for (let i = 0; i < 200 && !aligned(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
    globalThis.__sweepThemeProof = proof();
    if (!aligned()) throw new Error('requested theme did not align: ' + JSON.stringify(proof()));
    return proof();
  })()`;

/** The sampler. One rAF loop, reading both instruments into a keyed row per
    frame; the arithmetic happens afterwards in node, so the page does as
    little as possible between frames.

    Returned as an expression string rather than a function value so the
    same code runs through Playwright's evaluate and through the WebView's
    devtools socket on a device. */
/** Parse both lengths and mixed calc() in animated inset clips. Keep this
    helper self-contained for the page sampler. Clamp a mark's own clip to
    its box. An ancestor's outset can show overflowing children. */
export function clipInsetBox(box, clipPath, own = false) {
  const raw = /^inset\((.*)\)$/.exec(clipPath ?? '')?.[1];
  if (!raw) return box;
  const parts = [];
  let depth = 0;
  let part = '';
  for (const ch of raw) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (part) parts.push(part);
      part = '';
    } else part += ch;
  }
  if (part) parts.push(part);
  const round = parts.indexOf('round');
  if (round >= 0) parts.length = round;
  const values = [parts[0], parts[1] ?? parts[0], parts[2] ?? parts[0], parts[3] ?? parts[1] ?? parts[0]];
  const px = (value, size) => {
    const terms = [...value.replace(/^calc\(|\)$/g, '').matchAll(/(^|[+-])\s*(-?[\d.]+(?:e-?\d+)?)(%|px)?/g)];
    if (!terms.length) return NaN;
    return terms.reduce((sum, [, sign, n, unit]) => {
      const v = unit === '%' ? (parseFloat(n) * size) / 100 : parseFloat(n);
      return sum + (sign === '-' ? -v : v);
    }, 0);
  };
  const edges = [px(values[0], box.height), px(values[1], box.width), px(values[2], box.height), px(values[3], box.width)];
  if (edges.some((value) => !Number.isFinite(value))) return box;
  const cut = (edge) => (own ? Math.max(0, edge) : edge);
  return {
    left: box.left + cut(edges[3]),
    top: box.top + cut(edges[0]),
    right: box.right - cut(edges[1]),
    bottom: box.bottom - cut(edges[2])
  };
}

export function samplerExpression(act, ms, names) {
  const fn = async (scene, ms, names, dispatch, createIdentity, insetBox, coverOpacity) => {
    const identity = createIdentity();
    const act = scene.act;
    let action;
    const root = document.querySelector('[data-app-root]');
    const readPseudo = (pseudo, prop) =>
      getComputedStyle(document.documentElement, pseudo)?.getPropertyValue(prop) ?? '';
    /* A name that is not in this transition answers nothing, which is how
       the set of participants is discovered rather than declared. */
    const vtRow = (side, name) => {
      const transform = readPseudo(`::view-transition-${side}(${name})`, 'transform');
      const opacity = readPseudo(`::view-transition-${side}(${name})`, 'opacity');
      if (!opacity && (!transform || transform === 'none')) return null;
      const m = /matrix\(([^)]+)\)/.exec(transform)?.[1].split(',').map(Number);
      const ride = /(-?[\d.]+)px/.exec(
        readPseudo(`::view-transition-${side}(${name})`, 'translate').split(/\s+/)[1] ?? ''
      )?.[1];
      /* The painted extent of the group's box, straight from the used
         width/height the browser answers for the pseudo - the number the
         bloat test reads, and the one thing the field-blind defect moved
         without its transform ever saying so. `auto` and 0 both fall back
         to the viewport, which for a box that should be clipped is itself
         the unbounded case the View Transitions spec names. */
      const px = (prop, fallback) => {
        const v = parseFloat(readPseudo(`::view-transition-${side}(${name})`, prop));
        return Number.isFinite(v) && v > 0 ? Math.round(v * 10) / 10 : fallback;
      };
      const cut = /inset\(0px 0px (-?[\d.]+)px/.exec(
        readPseudo(`::view-transition-${side}(${name})`, 'clip-path')
      )?.[1];
      return {
        x: Math.round((m ? m[4] : 0) * 10) / 10,
        /* The mark's own travel plus the ride it takes with the blind: the
           two together are where it is on the frame. */
        y: Math.round(((m ? m[5] : 0) + Number(ride ?? 0)) * 10) / 10,
        w: px('width', innerWidth),
        h: px('height', innerHeight),
        o: opacity === '' ? 1 : Math.round(Number(opacity) * 1000) / 1000,
        ...(cut === undefined ? {} : { edge: Math.round((innerHeight - Number(cut)) * 10) / 10 })
      };
    };
    const STATE_CLS =
      /^(is-active|is-selected|is-open|is-fan-open|is-checked|is-ticked|is-withdrawn|press|press-add|setup-paint-was|roadmap-ticked|roadmap-skip|roadmap-done|roadmap-skip-text)$/;
    const semanticKey = (el) => {
      const clsList = [...el.classList].filter((c) => !STATE_CLS.test(c));
      const cls = clsList.length ? `.${clsList.join('.')}` : el.tagName.toLowerCase();
      const letter = el.closest?.('[data-letter]')?.getAttribute('data-letter');
      const scope =
        el.getAttribute?.('data-swatch') ??
        el.getAttribute?.('data-mood-swatch') ??
        el.getAttribute?.('data-tile') ??
        el.getAttribute?.('data-segment') ??
        el.getAttribute?.('data-goal') ??
        el.getAttribute?.('data-list-row') ??
        el.closest?.('[data-swatch]')?.getAttribute('data-swatch') ??
        el.closest?.('[data-mood-swatch]')?.getAttribute('data-mood-swatch') ??
        el.closest?.('[data-tile]')?.getAttribute('data-tile') ??
        el.closest?.('[data-segmented]')?.getAttribute('data-segmented') ??
        el.closest?.('[data-goal]')?.getAttribute('data-goal') ??
        el.closest?.('[data-track]')?.getAttribute('data-track') ??
        el.closest?.('[data-list-row]')?.getAttribute('data-list-row') ??
        letter ??
        '';
      /* The text is what tells one row of a list from the next, trimmed
         so a count ticking up does not make a mark into a new mark. */
      /* SectionHeading's action can change while its named section stays
         put. Key the painted rule by its h2; sample the action's own marks
         separately so a count fade is not reported as a heading swap. */
      const words = el.hasAttribute('data-section-heading')
        ? el.querySelector('h2')?.textContent
        : el.hasAttribute('data-reading-grid')
          ? el.getAttribute('aria-label')
          : el.textContent;
      const text = letter && el.tagName === 'BUTTON'
        ? '' : (words ?? '').trim().replace(/\d+/g, '#').slice(0, 24);
      return `${scope ? `[${scope}]` : ''}${cls}|${text}`;
    };
    const key = (el) => identity(el, semanticKey(el));
    /* The browser's own answer to "is a transition running", for the
       length of this sample only; restored before the promise resolves. */
    let active = false;
    const startViewTransition = document.startViewTransition?.bind(document);
    if (startViewTransition)
      document.startViewTransition = (...a) => {
        const running = startViewTransition(...a);
        /* `ready`, not the call. Between calling and ready the browser is
           still taking its snapshot and has applied no animation, so those
           frames paint the outgoing page as it was and the pseudos answer
           with their identity defaults - which reads as the destination
           sitting there at full opacity for a frame and then snapping to
           the start of its animation. It is not painted, and counting it
           put a teleport and two vanishes on every navigation in the app. */
        running.ready.catch(() => {}).then(() => {
          active = true;
        });
        running.finished.catch(() => {}).then(() => {
          active = false;
        });
        return running;
      };
    const restore = () => {
      if (startViewTransition) document.startViewTransition = startViewTransition;
    };

    const clipBox = (box, style) => insetBox(box, style.clipPath);
    const intersection = (a, b) => ({
      left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
      right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom)
    });

    /* Opacity composed from `el` up to, not including, `stop`. */
    const opacityUp = (el, stop) => {
      let o = 1;
      for (let n = el; n && n !== stop; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
      return o;
    };

    const frames = [];
    const t0 = performance.now();
    /* Absent outside a browser (the Node tier's own fake document), where every step falls
       back to the read time. */
    const timeline = document.timeline;
    const tl0 = timeline ? Number(timeline.currentTime) : NaN;
    /* The gesture starts on the second frame, not before the first. A
       resting frame is what "it was there and then it was not" is measured
       against, and without one the sweep cannot see a cut that finishes
       inside 16ms: with the notice's transition removed it was already
       gone by the first sample, no frame held it, and the injected cut in
       --prove went unreported. It also gives the teleport test real
       neighbours at the start of a run instead of a missing one. */
    const go = () => { action = dispatch(scene); frames[0].action = action; };
    let started = false;
    return await new Promise((done, reject) => {
      /* Change a hidden sentinel in rAF. ResizeObserver reads after the app's
         resize actions and before paint, so intermediate layout never enters
         the report. The sentinel changes only once per frame. */
      const sentinel = document.createElement('div');
      sentinel.style.cssText = 'position:fixed;visibility:hidden;width:1px;height:1px;pointer-events:none';
      document.body.append(sentinel);
      let width = 1;
      let pending = false;
      const observer = new ResizeObserver(() => {
        if (!pending) return;
        pending = false;
        const now = performance.now() - t0;
        const live = document.querySelector('[data-app-root]') ?? root;
        const rows = {};
        /* Elements whose animation is waiting to start. Until it starts, the main
           thread reads the animation's held first keyframe, while a compositor
           that started it in an earlier frame already paints further along. */
        const waiting = new Set((document.getAnimations?.() ?? []).filter((a) => a.pending && a.playState === 'running' && (a.effect?.getKeyframes?.() ?? []).some((k) => 'opacity' in k)).map((a) => a.effect?.target).filter(Boolean));
        const waitsUp = (el) => {
          if (!waiting.size) return false;
          for (let n = el; n; n = n.parentElement) if (waiting.has(n)) return true;
          return false;
        };
        if (live) {
          const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
          /* A page mark wholly beneath an open, fully opaque sheet is not on
             screen: the sheet's surface paints over it. A move behind it is
             read as covered (`cv`); the pixels are the authority that nothing
             shows through. Beneath means the topmost thing at the mark's
             centre and corners is the sheet, so a toast or popover that
             paints above one is still measured. */
          const covers = [...document.querySelectorAll('[data-sheet]')]
            .filter((sheet) => opacityUp(sheet, document.documentElement) >= coverOpacity)
            .map((sheet) => ({ sheet, box: sheet.getBoundingClientRect() }));
          const underSheet = (el, box) => {
            if (!covers.length || el.closest('[data-sheet]')) return false;
            const cover = covers.find((c) =>
              box.left >= c.box.left && box.right <= c.box.right &&
              box.top >= c.box.top && box.bottom <= c.box.bottom);
            if (!cover) return false;
            const px = (v, lo, hi) => Math.min(hi - 1, Math.max(lo + 1, v));
            const xs = [box.left + 1, (box.left + box.right) / 2, box.right - 1].map((v) => px(v, 0, innerWidth));
            const ys = [box.top + 1, (box.top + box.bottom) / 2, box.bottom - 1].map((v) => px(v, 0, innerHeight));
            return xs.every((x) => ys.every((y) => {
              const top = document.elementFromPoint(x, y);
              /* The sheet's drag wrapper answers for the panel's own area. */
              return !!top && (cover.sheet.contains(top) || !!top.closest('[data-sheet-drag]')?.contains(cover.sheet));
            }));
          };
          /* The app's floating nav paints an opaque surface over the screen's
             bottom edge. A mark that rests wholly beneath it is never seen, so
             its arrival is not one (`nv`, read in findYanks). */
          const navEl = document.querySelector('[data-app-nav]');
          const navBox = navEl && /^rgb\(|^#/.test(getComputedStyle(navEl).backgroundColor) &&
            opacityUp(navEl, document.documentElement) >= coverOpacity
            ? navEl.getBoundingClientRect() : null;
          const underNav = (el, box) => {
            if (!navBox || navEl.contains(el)) return false;
            const w = Math.min(box.right, navBox.right) - Math.max(box.left, navBox.left);
            const h = Math.min(box.bottom, navBox.bottom) - Math.max(box.top, navBox.top);
            if (w <= 0 || h <= 0 || (w * h) / (box.width * box.height) < 0.6) return false;
            const top = document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
            return !!top && navEl.contains(top);
          };
          const ancestorClips = new WeakMap();
          for (const el of live.querySelectorAll(act === 'inject' ? '[class^="yank-proof-"]' : '*')) {
            const cs = getComputedStyle(el);
            if (cs.display === 'none') continue;
            const box = el.getBoundingClientRect();
            if (!box.width || !box.height) continue;
            let visibleBox = intersection(insetBox(box, cs.clipPath, true), viewport);
            if (visibleBox.right > visibleBox.left && visibleBox.bottom > visibleBox.top) {
              for (let up = el.parentElement; up && up !== live; up = up.parentElement) {
                let clip = ancestorClips.get(up);
                if (clip === undefined) {
                  const style = getComputedStyle(up);
                  const ancestorBox = up.getBoundingClientRect();
                  const clipsOverflow = /(hidden|clip|scroll|auto)/.test(`${style.overflowX} ${style.overflowY}`);
                  clip = style.clipPath !== 'none'
                    ? clipBox(ancestorBox, style)
                    : clipsOverflow ? ancestorBox : null;
                  ancestorClips.set(up, clip);
                }
                if (clip) visibleBox = intersection(visibleBox, clip);
                if (visibleBox.right <= visibleBox.left || visibleBox.bottom <= visibleBox.top) break;
              }
            }
            const visibleArea = Math.max(0, visibleBox.right - visibleBox.left) * Math.max(0, visibleBox.bottom - visibleBox.top);
            const visibility = Math.min(1, visibleArea / (box.width * box.height));
            /* Sample boxes that paint a surface or contain direct text. Transparent wrappers
               inherit descendant text in their keys, so a text change would report movement
               for a box that never paints. The proof scene uses marks that paint. */
            const paints =
              cs.backgroundImage !== 'none' ||
              cs.borderTopWidth !== '0px' ||
              cs.borderBottomWidth !== '0px' ||
              cs.borderLeftWidth !== '0px' ||
              cs.borderRightWidth !== '0px' ||
              cs.boxShadow !== 'none' ||
              cs.outlineStyle !== 'none' ||
              !/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(cs.backgroundColor);
            const ownWords = [...el.childNodes].some(
              (n) => n.nodeType === 3 && n.textContent.trim().length > 0
            );
            const hasVisual =
              (el.tagName === 'BUTTON' || el.tagName === 'A') &&
              el.querySelector('svg, img, .switch-track') !== null;
            if (!paints && !ownWords && !hasVisual) continue;
            /* What a row's paint rests on, for findYanks to tell a mark that stopped
               painting from one that was taken away. `bo`: the box paints only through
               its background. `vo`: a link or button that paints nothing itself, only
               through the svg or img inside it, and the strongest of those, so a
               wrapper whose pictures are all at opacity 0 is not read as on screen. */
            const bgOnly =
              !ownWords && !hasVisual &&
              cs.backgroundImage === 'none' &&
              cs.borderTopWidth === '0px' && cs.borderBottomWidth === '0px' &&
              cs.borderLeftWidth === '0px' && cs.borderRightWidth === '0px' &&
              cs.boxShadow === 'none' && cs.outlineStyle === 'none';
            let visualOpacity;
            if (!paints && !ownWords && hasVisual) {
              visualOpacity = 0;
              for (const picture of el.querySelectorAll('svg, img, .switch-track')) {
                visualOpacity = Math.max(visualOpacity, opacityUp(picture, live));
              }
            }
            const k = key(el);
            /* First one wins: a repeated key inside one frame is a list of
               identical marks, and following the first is enough to see a
               jump the whole list makes. */
            if (rows[k]) continue;
            /* Effective opacity, not the element's own: opacity composes
               down the tree, so a title at 1 inside a notice at 0 is not
               on screen and its removal is not a disappearance. Reading
               the own value reported all six of a dismissed notice's
               marks as vanishing, when what had happened is that their
               box faded first and took them with it. */
            const o = visibility * opacityUp(el, live);
            const borderVisible =
              cs.borderTopWidth !== '0px' &&
              cs.borderTopStyle !== 'none' &&
              !/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(cs.borderTopColor);
            let scrollY = window.scrollY;
            for (let up = el.parentElement; up; up = up.parentElement) scrollY += up.scrollTop;
            rows[k] = {
              semantic: semanticKey(el),
              x: Math.round(box.x * 10) / 10,
              y: Math.round(box.y * 10) / 10,
              w: Math.round(box.width * 10) / 10,
              h: Math.round(box.height * 10) / 10,
              o: Math.round(o * 1000) / 1000,
              c: Math.round(visibility * 1000) / 1000,
              v: visibleArea > 0,
              leaving: !!el.closest('[data-leaving]'),
              ...(underSheet(el, box) ? { cv: true } : {}),
              ...(underNav(el, box) ? { nv: true } : {}),
              ...(bgOnly ? { bo: true } : {}),
              ...(waitsUp(el) ? { pa: true } : {}),
              ...(visualOpacity !== undefined ? { vo: Math.round(visibility * visualOpacity * 1000) / 1000 } : {}),
              /* Viewport movement caused by scroll is not mark motion. */
              sy: scrollY,
              bg: cs.backgroundColor,
              fg: cs.color,
              ...(borderVisible ? { bc: cs.borderTopColor } : {})
            };
          }
        }
        const vt = {};
        for (const name of names)
          for (const side of ['old', 'new']) {
            const row = vtRow(side, name);
            if (row) vt[`${side}(${name})`] = row;
          }
        /* The frame's animation clock, which every animated value read above was
           computed for. On a loaded runner a read can land well into its frame, so
           two frames of animation can be read 17ms apart; steps are measured
           against this rather than against the moment of reading. */
        const clockAt = timeline ? Number(timeline.currentTime) - tl0 : NaN;
        const ft = Number.isFinite(clockAt) ? Math.round(clockAt * 10) / 10 : undefined;
        frames.push({ at: Math.round(now), ft, wallAt: performance.timeOrigin + performance.now(), active, rows, vt });
        if (!started) {
          started = true;
          try { go(); } catch (error) {
            observer.disconnect(); sentinel.remove(); restore(); reject(error); return;
          }
        }
        if (now < ms) requestAnimationFrame(tick);
        else {
          observer.disconnect();
          sentinel.remove();
          restore();
          done(frames);
        }
      });
      observer.observe(sentinel);
      const tick = () => {
        pending = true;
        sentinel.style.width = `${++width % 2 + 1}px`;
      };
      requestAnimationFrame(tick);
    });
  };
  return `(${fn})(${JSON.stringify(typeof act === 'string' ? { act } : act)}, ${JSON.stringify(ms)}, ${JSON.stringify(names)}, ${dispatchSceneAction}, ${createMarkIdentity}, ${clipInsetBox}, ${COVER_OPACITY})`;
}

/** The arithmetic, in node: per mark, per consecutive frame pair.
 *
 * `settles` is the frame the gesture is over on. Everything a view
 * transition publishes stops existing on that frame at once - the browser
 * tearing its pseudo elements down, not an element being yanked - so a
 * departure there is the end of the run rather than a defect. Left at the
 * last frame for a DOM run, where a mark still on screen at the end is
 * exactly what should be there.
 */
export function findYanks(all, instrument, settles = all.length - 1, teleportPx = TELEPORT_PX, allowArrivals = true, stats = {}) {
  /* Two reads with one frame clock read one frame. On a loaded runner a late
     read repeats the frame before it, and kept twice it is a zero step that
     leaves a real step with "0px in the frames either side": CI diag run
     50190156911 read letters-save's sheet at 116.7ms twice, and its buttons
     then teleported 46px in one frame. Only the first read of a frame counts. */
  const frames = all.filter((f, i) => i === 0 || f.ft === undefined || f.ft !== all[i - 1].ft);
  settles = frames.findLastIndex((f) => all.indexOf(f) <= settles);
  const keys = new Set();
  for (const f of frames) for (const k of Object.keys(f[instrument])) keys.add(k);
  const yanks = [];

  /* Pre-check frame transitions for global recolouring (theme or palette switch).
     If many marks change colour on the exact same frame, the entire screen recoloured at once. */
  const recolouredOnFrame = new Map();
  for (let i = 1; i < frames.length; i++) {
    let count = 0;
    const aRows = frames[i - 1][instrument] ?? {};
    const bRows = frames[i][instrument] ?? {};
    for (const k of Object.keys(aRows)) {
      const a = aRows[k];
      const b = bRows[k];
      if (a && b && markColorDelta(a, b) >= COLOR_DELTA) count++;
    }
    recolouredOnFrame.set(i, count);
  }

  for (const k of keys) {
    const run = frames.map((f, i) => ({ i, at: f.at, ft: f.ft, row: f[instrument][k] ?? null }));
    const present = run.filter((r) => r.row);
    if (present.length < 2) continue;
    if (instrument === 'rows' && !present.some((r) => r.row.v !== false)) continue;

    /* The per-frame movement of this mark, over the frames where it is in
       the tree on both sides. Normalized to nominal 16ms frames so a dropped
       frame on hardware does not inflate apparent velocity. */
    const deltas = [];
    /* Pairs skipped for fading (below) still show the mark sliding. They
       never become findings, but a frame beside one is not "still": the
       fade can start a frame earlier on one pass than the next, and the
       first move of an ordinary slide then read as a teleport. Pairs a
       cover, an unpainted mark or a scroll carries are filtered first, as for findings. */
    const fadingNorm = new Map();
    const hiddenNorm = new Map();
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1].row;
      const b = run[i].row;
      if (!a || !b) continue;
      /* A row that has left the screen keeps travelling out of sight. That is
         not a candidate, but it is the slide continuing for the pair before
         it: a row leaving the viewport in one step has no visible pair
         beyond. */
      if (instrument === 'rows' && a.v === false && b.v === false) {
        const hiddenDt = Math.max(1, (run[i].ft ?? run[i].at ?? (i * 16)) - (run[i - 1].ft ?? run[i - 1].at ?? ((i - 1) * 16)));
        hiddenNorm.set(i, Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, hiddenDt / 16));
        continue;
      }
      const fading = a.c !== undefined && b.c < a.c;
      /* A pair that ends out of view while fading (a row sliding off the
         viewport edge) still shows the slide, so only the other hidden
         pairs are dropped here. */
      if (instrument === 'rows' && (a.v === false || (b.v === false && !fading))) continue;
      /* Crossfade placeholders can move when lifted out of flow, but
         their measured jump happens after paint is under 10% opacity. */
      if (a.leaving && b.leaving && Math.max(a.o, b.o) < 0.1) continue;
      /* A leaving mark whose fade-out is pending still reads its first keyframe, so its
         opacity has not fallen yet: hair-removal-save's empty notice read 1 at the first
         frame of its slide away (trial run 50257379741, "42px in one frame"). */
      if (b.leaving && (!a.leaving || b.o < a.o || b.pa)) continue;
      /* Moved while an opaque sheet covered it on both frames: never painted.
         Counted in `stats.covered` so a later sweep can tell a fix from a
         silenced finding. */
      if (a.cv && b.cv) {
        if (Math.hypot(b.x - a.x, b.y - a.y) >= teleportPx) stats.covered = (stats.covered ?? 0) + 1;
        continue;
      }
      /* Moved while nothing of it was painted: its own opacity is under 0.5% (`o` is that
         opacity times the visible fraction `c`, so it is read only where at least a tenth of
         the box is on screen; `vo` stands in for it on a link that paints nothing itself,
         the strongest opacity of the pictures inside, read as unseen under GONE; read for teleports only, the vanish and arrival checks still read `o`). A group fading in behind a delay travels with the layout
         around it unseen. Counted in `stats.unpainted`, as `covered` is; its steps stay as
         context for the marks beside it, like a fade's, but are never a finding. */
      const unseen = (r) => (r.vo === undefined ? r.o === 0 : r.vo < GONE);
      if (unseen(a) && unseen(b) && (a.c ?? 1) >= 0.1 && (b.c ?? 1) >= 0.1) {
        const moved = Math.hypot(b.x - a.x, b.y - a.y);
        if (moved >= teleportPx) stats.unpainted = (stats.unpainted ?? 0) + 1;
        const unseenDt = Math.max(1, (run[i].ft ?? run[i].at ?? (i * 16)) - (run[i - 1].ft ?? run[i - 1].at ?? ((i - 1) * 16)));
        fadingNorm.set(i, moved / Math.max(1, unseenDt / 16));
        continue;
      }
      const dt = Math.max(1, (run[i].ft ?? run[i].at ?? (i * 16)) - (run[i - 1].ft ?? run[i - 1].at ?? ((i - 1) * 16)));
      const steps = Math.max(1, dt / 16);
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (Math.abs(b.y - a.y + (b.sy ?? 0) - (a.sy ?? 0)) < teleportPx &&
          Math.abs((b.sy ?? 0) - (a.sy ?? 0)) >= teleportPx) continue;
      if (fading) {
        fadingNorm.set(i, d / steps);
        continue;
      }
      deltas.push({ i, d, dNorm: d / steps, steps, at: run[i].at });
    }

    for (let n = 0; deltas.length && n < deltas.length; n++) {
      const { i, d, dNorm, steps, at } = deltas[n];
      if (d < teleportPx * steps) continue;
      /* The fastest of the frames either side, normalized to 16ms steps.
         A slide's neighbours are moving too; a teleport's are not.
         Across dropped frames on hardware, scale the ratio by the square root
         of steps to absorb normal ease-out deceleration across the multi-frame
         window while catching true teleport spikes. */
      const stillAround = Math.max(deltas[n - 1]?.dNorm ?? 0, deltas[n + 1]?.dNorm ?? 0);
      /* A fading neighbour counts only when the pair beyond it moves too:
         a slide keeps moving, a jump that merely happens to be followed by
         another jump does not. */
      const stillNorm = (j) => deltas.find((x) => x.i === j)?.dNorm ?? 0;
      const slidNorm = (j) => fadingNorm.get(j) ?? 0;
      const fadeAround = Math.max(
        Math.min(slidNorm(i - 1), Math.max(stillNorm(i - 2), slidNorm(i - 2), hiddenNorm.get(i - 2) ?? 0)),
        Math.min(slidNorm(i + 1), Math.max(stillNorm(i + 2), slidNorm(i + 2), hiddenNorm.get(i + 2) ?? 0))
      );
      const around = Math.max(stillAround, fadeAround);
      const ratio = TELEPORT_RATIO * Math.max(1, Math.sqrt(steps));
      if (dNorm >= Math.max(stillAround, 0.25) * ratio && dNorm < Math.max(around, 0.25) * ratio) {
        stats.slidingWhileFading = (stats.slidingWhileFading ?? 0) + 1;
      }
      if (dNorm >= Math.max(around, 0.25) * ratio) {
        yanks.push({
          kind: 'teleport',
          mark: k,
          frames: [i - 1, i],
          at,
          detail: `${Math.round(d)}px in one frame, ${Math.round(around * 10) / 10}px in the frames either side`
        });
        continue;
      }

      /* There-and-back shape: displaced by at least teleport floor
         and returned within one frame to within a small fraction of where it started,
         with the frames outside the pair at rest. Runs in both windows. */
      if (
        n + 1 < deltas.length &&
        deltas[n + 1].i === i + 1 &&
        run[i - 1]?.row &&
        run[i + 1]?.row
      ) {
        const dReturn = Math.hypot(run[i + 1].row.x - run[i - 1].row.x, run[i + 1].row.y - run[i - 1].row.y);
        const returnFraction = Math.max(teleportPx * 0.35, d * 0.2);
        if (dReturn <= returnFraction) {
          const outside = Math.max(deltas[n - 1]?.dNorm ?? 0, deltas[n + 2]?.dNorm ?? 0);
          const outsideRatio = TELEPORT_RATIO * Math.max(1, Math.sqrt(steps));
          if (dNorm >= Math.max(outside, 0.25) * outsideRatio && outside <= teleportPx * 0.5) {
            yanks.push({
              kind: 'there-and-back',
              mark: k,
              frames: [i - 1, i],
              at,
              detail: `${Math.round(d)}px in one frame, returned on next frame`
            });
            n++;
            continue;
          }
        }
      }
    }

    /* Colour jumps and one-frame flips against still neighbours.
       Normalized by time delta so dropped frames do not artificially inflate rate. */
    const colorDeltas = [];
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1].row;
      const b = run[i].row;
      if (!a || !b) continue;
      const dt = Math.max(1, (run[i].ft ?? run[i].at ?? (i * 16)) - (run[i - 1].ft ?? run[i - 1].at ?? ((i - 1) * 16)));
      const steps = Math.max(1, dt / 16);
      const dc = markColorDelta(a, b);
      colorDeltas.push({ i, dc, dcNorm: dc / steps, steps, at: run[i].at });
    }

    for (let n = 0; n < colorDeltas.length; n++) {
      const { i, dc, dcNorm, steps, at } = colorDeltas[n];
      if (dc < COLOR_DELTA * steps) continue;
      if ((recolouredOnFrame.get(i) ?? 0) >= GLOBAL_RECOLOUR_MARKS) continue;

      const around = Math.max(colorDeltas[n - 1]?.dcNorm ?? 0, colorDeltas[n + 1]?.dcNorm ?? 0);
      const ratio = TELEPORT_RATIO * Math.max(1, Math.sqrt(steps));
      const stepChange = dcNorm >= Math.max(around, 0.02) * ratio;

      let returned = false;
      if (
        n + 1 < colorDeltas.length &&
        colorDeltas[n + 1].i === i + 1 &&
        run[i - 1]?.row &&
        run[i + 1]?.row &&
        colorDeltas[n + 1].dc >= COLOR_DELTA * colorDeltas[n + 1].steps
      ) {
        const returnDist = markColorDelta(run[i - 1].row, run[i + 1].row);
        const outside = Math.max(colorDeltas[n - 1]?.dcNorm ?? 0, colorDeltas[n + 2]?.dcNorm ?? 0);
        if (returnDist < COLOR_DELTA * 0.5 && outside <= COLOR_DELTA * 0.25) {
          returned = true;
        }
      }

      if (stepChange || returned) {
        yanks.push({
          kind: 'colour',
          mark: k,
          frames: [i - 1, i],
          at,
          detail: returned
            ? `colour delta ${Math.round(dc * 100) / 100} in one frame, returned on next frame`
            : `colour delta ${Math.round(dc * 100) / 100} in one frame, ${Math.round(around * 100) / 100} in the frames either side`
        });
        if (returned) n++;
      }
    }

    /* Vanishing: full opacity to nothing, or out of the tree from full
       opacity, with no frame in between. Normalized by time delta so a
       smooth fade across a dropped frame (peak slope ~0.27/frame on a
       150ms ease-out) is not flagged as an instantaneous cut (>= 0.35/frame). */
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1].row;
      const b = run[i].row;
      if (!a || a.o < VISIBLE) continue;
      if (instrument === 'rows' && (a.v === false || b?.v === false)) continue;
      const dt = Math.max(1, (run[i].ft ?? run[i].at ?? (i * 16)) - (run[i - 1].ft ?? run[i - 1].at ?? ((i - 1) * 16)));
      const steps = Math.max(1, dt / 16);
      const dropPerFrame = (a.o - (b ? b.o : 0)) / steps;
      /* A mark sliding through the viewport edge can lose almost all its
         visible area in one frame while its own opacity stays at 1. */
      const paintDropPerFrame = b
        ? (a.o / (a.c || 1) - b.o / (b.c || 1)) / steps
        : dropPerFrame;
      /* The arrival rule's pending excuse, mirrored for a fade out: a read that held
         a pending fade's first keyframe. hair-removal-save's CTA read 1 while its
         fade waited, then 0.029 33ms later (CI run 50224961604). A mark cut from
         the tree, or cut with no pending fade, still counts. */
      const fadeOutRead = !!b && b.o > 0 && !!a.pa;
      if (b && b.o <= GONE && !fadeOutRead && dropPerFrame >= 0.35 && paintDropPerFrame >= 0.35)
        yanks.push({
          kind: 'vanish',
          mark: k,
          frames: [i - 1, i],
          at: run[i].at,
          detail: `opacity ${a.o} to ${b.o} in one frame`
        });
      /* A departure on or after the frame the gesture settles on is the run
         ending. One before it, from full opacity, is a mark being taken
         off screen with no frame in between. */
      if (!b && i < settles && a.bo && Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(a.bg)?.[1] ?? 1) < GONE) {
        /* A box that paints only its background, left the sample on a frame
           after that background had faded to an alpha under GONE: it
           stopped painting, it was not taken away. Counted. */
        stats.fadedPaintLeft = (stats.fadedPaintLeft ?? 0) + 1;
      } else if (!b && i < settles)
        yanks.push({
          kind: 'vanish',
          mark: k,
          frames: [i - 1, i],
          at: run[i].at,
          detail: `left at opacity ${a.o}, ${settles - i} frame(s) before the gesture settled`
        });
    }

    /* Limbo: gone for two or more frames in the middle of the gesture and
       back afterwards - in neither place. */
    let gapStart = null;
    for (let i = 0; i < run.length; i++) {
      if (!run[i].row && gapStart === null) gapStart = i;
      if (run[i].row && gapStart !== null) {
        const length = i - gapStart;
        if (gapStart > 0 && length >= 2)
          yanks.push({
            kind: 'limbo',
            mark: k,
            frames: [gapStart - 1, i],
            at: run[i].at,
            detail: `absent for ${length} frames (${run[gapStart].at}ms to ${run[i - 1].at}ms)`
          });
        gapStart = null;
      }
    }

    yanks.push(...findBloat(run, k));

    /* Arrival shape: painted at destination without travelling there.
       Gated to gesture window only.
       Two forms:
       1. Tree form: mark absent from start of scene, then present at >= VISIBLE.
       2. Opacity-step form: mark at <= GONE jumping to >= VISIBLE in one frame (rise >= 0.35/frame).
       In both forms, must hold for several frames (at least 2 subsequent frames).
       Marks that travel into place (e.g. bottom sheet rising from below the viewport)
       are animating to their destination, not arriving there unannounced. */
    if (allowArrivals) {
      const resting = run[settles]?.row ?? present.at(-1)?.row;
      /* Resting wholly beneath the opaque app nav: never on screen, so nothing
         arrives. Counted so a later sweep can tell a fix from a silenced finding. */
      const hiddenUnderNav = !!resting?.nv;
      for (let i = 1; i < run.length; i++) {
        const a = run[i - 1].row;
        const b = run[i].row;
        if (!b || b.o < VISIBLE) continue;

        const wasVisibleBefore = run.slice(0, i).some((r) => r.row && r.row.o >= VISIBLE);
        if (wasVisibleBefore) continue;

        const dt = Math.max(1, (run[i].ft ?? run[i].at ?? (i * 16)) - (run[i - 1].ft ?? run[i - 1].at ?? ((i - 1) * 16)));
        const steps = Math.max(1, dt / 16);
        const risePerFrame = (b.o - (a ? a.o : 0)) / steps;

        const treeForm = !a;
        /* A clipped mark can rise from 0.375 to 1 while its own paint stays
           fully opaque. That is a reveal, not an opacity arrival. */
        const clippedReveal = a && a.c > 0 && b.c > 0 && a.c < 1 &&
          Math.abs(a.o / a.c - b.o / b.c) < 0.1;
        /* A read taken while the mark's fade was still waiting to start holds
           its first keyframe, though the compositor may have started the fade
           a frame earlier: CI run 50179000794 read letters-save's first letter
           at 0.004 and then 0.719, the 150ms ease-out's value two frames in.
           That read says nothing about what was painted, so it starts no step.
           A mark that lands with no fade has no waiting opacity animation to
           excuse it, and one that pops to full opacity anyway is not still
           rising in the frame after. */
        const fadeWaited = a?.pa && b.o < 1 && (run[i + 1]?.row?.o ?? 0) > b.o;
        /* Across dropped frames, a mark wholly clipped in one read and showing with
           its own paint opaque in the next was uncovered by its clip, not popped in:
           span-offer-appear's era band reads 0, 0.324, 0.996 of its box at full
           cadence and 0, 0.996 when the 33ms read is missed (CI run 50224961604; 6
           of 6 passes at 4x CPU locally). Within one frame the step still counts. */
        const clipSampled = steps >= 1.5 && a && a.c === 0 && b.c > 0 && b.o / b.c >= 0.9;
        const opacityStepForm = a && !fadeWaited && !clipSampled && !clippedReveal && a.o < VISIBLE && risePerFrame >= 0.35;

        if (treeForm || opacityStepForm) {
          const holds = run[i + 1]?.row?.o >= VISIBLE && run[i + 2]?.row?.o >= VISIBLE;
          if (holds) {
            const postDeltas = deltas.filter((d) => d.i > i);
            const travel = postDeltas.reduce((sum, d) => sum + d.d, 0);
            const distFromRest = resting ? Math.hypot(b.x - resting.x, b.y - resting.y) : 0;
            const isTravelling = travel >= teleportPx || distFromRest >= teleportPx;
            if (!isTravelling && hiddenUnderNav && b.nv) {
              stats.coveredArrivals = (stats.coveredArrivals ?? 0) + 1;
              break;
            }
            if (!isTravelling) {
              yanks.push({
                kind: 'arrival',
                mark: k,
                frames: [i - 1, i],
                at: run[i].at,
                detail: a
                  ? `opacity ${a.o} to ${b.o} in one frame`
                  : `arrived at opacity ${b.o} with no transition`
              });
              break;
            }
          }
        }
      }
    }
  }
  return yanks;
}

/** A mark rendering larger than its own resting bounds for a frame or two -
 *  the third failure shape, the field-blind's own.
 *
 *  Resting is the run's most common size per axis, ties broken towards the
 *  final frame, because a mark is at its resting size for most of any
 *  scene. What separates a bloat from an animating box is the same thing
 *  that separates a teleport from a slide: the frames either side are at
 *  rest, and the run comes back. A box growing to stay grown is a layout
 *  change, not a yank; a box growing over twenty frames is an animation
 *  the scene already knows about, and either way the still-neighbour or
 *  missing-return guard suppresses it. */
function findBloat(run, k) {
  // Hidden placement can span the track before measurement without painting it.
  const rows = run.map(({ row }) => row && row.o > 0 && row.v !== false ? row : null);
  /* A row under GONE is not seen, so it cannot be the bloat, but its size still
     says where the box is in its travel. calendar-month-open's leaving week fill
     read 36x39 at opacity 0.006 on a slow runner (diag run 50190156911), and
     calendar-month-close's returning one reads 40x41 in its first seen frame. */
  const seen = (row) => !!row && row.o >= GONE;
  const presentRows = rows.filter(Boolean);
  const restingW = resting(presentRows.map((r) => r.w));
  const restingH = resting(presentRows.map((r) => r.h));
  const grew = (row) =>
    (row.h - restingH > BLOAT_PX && row.h > restingH * BLOAT_RATIO) ||
    (row.w - restingW > BLOAT_PX && row.w > restingW * BLOAT_RATIO);
  /** Deviation of the nearest present row before/after `from`, or 0 when
   *  the run ends first - an absent mark cannot be bloated. */
  const neighbourDev = (from, dir) => {
    for (let i = from + dir; i >= 0 && i < rows.length; i += dir) {
      const row = rows[i];
      if (row) return Math.max(row.w - restingW, row.h - restingH);
    }
    return 0;
  };
  /* How far from rest a neighbour can be and still say the box was travelling, scaled
     by the frames dropped between the two reads as the opacity rules scale theirs: at
     4x CPU calendar-month-close's returning fill read 38x40, then 25x33 67ms later, on
     its way to 9x24 over 300ms (CI run 50219882071). A neighbour at rest stays at 0. */
  const travelling = (from, dir) => {
    for (let i = from + dir; i >= 0 && i < rows.length; i += dir) {
      if (!rows[i]) continue;
      const dt = Math.abs((run[i].ft ?? run[i].at ?? i * 16) - (run[from].ft ?? run[from].at ?? from * 16));
      return neighbourDev(from, dir) >= BLOAT_PX / Math.max(1, dt / 16.7);
    }
    return false;
  };

  const yanks = [];
  let i = 1;
  while (i < rows.length - 1) {
    const row = rows[i];
    if (!seen(row) || !grew(row) || travelling(i, -1) || travelling(i, 1)) {
      i++;
      continue;
    }
    /* And it comes back: the run holds a present row at rest again within
       the sample, which is what makes the spike transient rather than the
       mark's new size. */
    let end = i;
    while (end < rows.length && rows[end] && (rows[end].h - restingH > BLOAT_PX || rows[end].w - restingW > BLOAT_PX))
      end++;
    if (end >= rows.length) {
      i++;
      continue;
    }
    const length = rows.slice(i, end).filter(Boolean).length;
    yanks.push({
      kind: 'bloat',
      mark: k,
      frames: [i, end],
      at: run[i].at,
      detail:
        `${restingW}x${restingH} resting, rendered ` +
        `${Math.round(rows[i].w)}x${Math.round(rows[i].h)} for ${length} frame(s)`
    });
    i = end;
  }
  return yanks;
}

/** The most common value, rounded to whole pixels so sub-pixel jitter does
 *  not split one resting size into several. Ties go to whichever candidate
 *  the run reached last, which leans the answer towards the settled end. */
function resting(values) {
  const counts = new Map();
  const lastIndex = new Map();
  values.forEach((v, i) => {
    const r = Math.round(v);
    counts.set(r, (counts.get(r) ?? 0) + 1);
    lastIndex.set(r, i);
  });
  let best = Math.round(values.at(-1) ?? 0);
  let bestCount = -1;
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && lastIndex.get(v) > lastIndex.get(best))) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/* ---------- the render detector ----------

 Moved here from yank-sweep-device.mjs when the hydration sweep needed the same instrument
 on the desktop: a cold mount is the one moment the DOM sampler cannot watch, because the
 navigation destroys the page that was sampling - but a CDP screencast keeps arriving from
 the compositor across the load, on the desktop exactly as on the phone. The thresholds and
 the arithmetic are shared so the two cameras cannot drift; what each transport does with a
 finding (evidence triples, the report) stays with the transport. */

/** Two renders of the same pixel differing by less than this are the same
 *  render: PNG is lossless, so what moves under this is jpeg-less dither
 *  and text antialiasing settling. */
export const DIFF_EPS = 12;
/** A transient has to cover this share of the frame before it is a yank
 *  and not a highlight blinking. */
export const TRANSIENT_MIN = 0.03;
/** And the neighbours have to agree with each other this much better than
 *  either agrees with the finding, or the frame is just motion - a slide
 *  changes every frame, a flash changes one. */
export const OUTLIER_MIN = 0.03;
/** A screencast frame arriving much later than its neighbours saw a
 *  different slice of time than the styles did; motion aliased across a
 *  gap reads as a teleport. Guard rather than chase. */
export const GAP_RATIO = 2.5;
/** A multi-frame dropout is a region that was visible and went blank, so
 *  the frames it vanished in sit nearer the page's own grey than both ends
 *  do, by more than the render tolerance, and have lost the structure (the
 *  grey spread) the region had before, to at most this share of it. A region
 *  that dims under a scrim, keeps its structure (content travelling
 *  through) or had none (blank at both ends) lost nothing. */
export const HOLLOW_STD_RATIO = 0.5;
/** Consecutive hollow frames a dropout needs; one is a flash, found above. */
export const HOLLOW_FRAMES = 2;
/** How far a region's mean grey must move to count as nearer the page. */
export const HOLLOW_MEAN_MARGIN = 12;
/** A blackout is a flat fill (spread under FLAT_STD) at or under this mean
 *  grey; a scrim dims content but never takes it this dark. */
export const BLACKOUT_MEAN = 16;
export const FLAT_STD = 2;
/** A sheet settling on its resting top overshoots by a few pixels and its
 *  edge, its rows and its headers all ride that move, so a box fixed to the
 *  screen sees the edge paint white and rows cross it. A box inside a sheet
 *  whose top moves by no more than this over the dropout's frames (and by
 *  more than half a pixel, so a sheet at rest never qualifies) is that
 *  settle. A wider move is the sheet travelling and covering things, which
 *  the hollow test reads on its own. */
export const SETTLE_PX = 16;

/** Painted onto the still-live old document immediately before a cold
 *  navigation (`location.assign`/`page.goto`), so the screencast frames
 *  a `Page.startScreencast` session keeps delivering across the load
 *  cannot still show that document's real content: a cold scene's first
 *  cast frame used to be the previous scene's document, then one blank
 *  frame of the new document before its first paint, and a region that
 *  happened to match across both (most often the header) read as a
 *  dropout or bloat that was never there. Two rAFs plus a
 *  settle so a compositor frame actually lands on the flat fill before
 *  the navigation tears the document down. */
const PAINT_BLANK_SENTINEL_EXPRESSION = `(() => {
  document.documentElement.style.cssText = 'background:#000 !important';
  if (document.body) document.body.style.cssText = 'visibility:hidden !important';
  return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
})()`;

/** How long to let the sentinel settle before navigating - long enough
 *  for a slower CI box's compositor to deliver a screencast frame of
 *  it, on top of the two rAFs the expression itself already waits on. */
const PRENAV_SETTLE_MS = 150;

/** Runs `PAINT_BLANK_SENTINEL_EXPRESSION` and settles, on whichever
 *  transport the caller drives - Playwright's `page.evaluate` /
 *  `page.waitForTimeout` on the desktop sweep, the raw CDP `ev` / a
 *  plain `sleep` on the device sweep. One place for the two cold-load
 *  scenes (the scene itself, the lock-gate epilogue) in both files to
 *  share, so the settle time and the sentinel can't drift apart
 *  between them. */
export async function paintBlankSentinel(evaluate, wait) {
  await evaluate(PAINT_BLANK_SENTINEL_EXPRESSION);
  await wait(PRENAV_SETTLE_MS);
}

/** A screencast frame with almost no internal contrast: the sentinel fill above, or the
 browser's own blank paint between the old and new document. Read by shape - the spread
 between its darkest and lightest pixel - rather than by matching a specific color: an
 earlier attempt matched frames against the sentinel's own average gray value, which
 collided with the persistent-storage toast's average gray landing in the same range and
 mis-dropped real content. `DIFF_EPS` is the render detector's own noise floor for "the same
 render", so anything flatter than that is read as blank rather than as painted content. */
export function isBlankGray(gray) {
  let min = 255;
  let max = 0;
  for (let i = 0; i < gray.length; i++) {
    if (gray[i] < min) min = gray[i];
    if (gray[i] > max) max = gray[i];
  }
  return max - min <= DIFF_EPS;
}

/** `Page.startScreencast` delivers whatever is on screen the instant it starts, which for a
 cold scene is still the previous scene's real, painted content - not blank at all - so a
 check that only drops frames already flat would walk straight past it and leave it in the
 analysed cast. This scans forward through whatever the old document was showing, keeps
 going while the sentinel fill is on screen, and stops the moment something else is painted
 - the new document's first real frame. Bounded, and a no-op if the sentinel never shows up
 in that window: better to leave a cast unfiltered than to mistake real hydration content
 for "still the old document" and eat it. */
const PRENAV_SCAN_LIMIT = 6;
export function dropLeadingBlankFrames(cast) {
  let i = 0;
  let sawBlank = false;
  while (i < cast.length - 1 && i < PRENAV_SCAN_LIMIT) {
    const blank = isBlankGray(grayFrame(decodePng(Buffer.from(cast[i].data, 'base64'))));
    if (blank) {
      sawBlank = true;
      i++;
      continue;
    }
    if (sawBlank) break;
    i++;
  }
  return sawBlank ? cast.slice(i) : cast;
}

const round4 = (n) => Math.round(n * 10000) / 10000;

const diffMask = (a, b) => {
  const mask = new Uint8Array(a.length);
  let changed = 0;
  for (let i = 0; i < a.length; i++)
    if (Math.abs(a[i] - b[i]) > DIFF_EPS) {
      mask[i] = 1;
      changed++;
    }
  return { mask, frac: changed / a.length };
};

/** Connected regions of a mask, 4-neighbour flood fill. Returned largest
 *  first, regions under `minArea` px dropped. */
function regions(mask, w, h, minArea) {
  const seen = new Uint8Array(mask.length);
  const out = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let stack = [i];
    seen[i] = 1;
    let area = 0;
    let x0 = w;
    let x1 = 0;
    let y0 = h;
    let y1 = 0;
    while (stack.length) {
      const p = stack.pop();
      const x = p % w;
      const y = (p / w) | 0;
      area++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const q of [p - 1, p + 1, p - w, p + w]) {
        if (q < 0 || q >= mask.length || Math.abs((q % w) - x) > 1) continue;
        if (mask[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (area >= minArea)
      out.push({ area, box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } });
  }
  return out.sort((a, b) => b.area - a.area);
}

/** The commonest grey in a frame: the page the content sits on. */
function pageGray(gray) {
  const counts = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) counts[gray[i]]++;
  let best = 0;
  for (let v = 1; v < 256; v++) if (counts[v] > counts[best]) best = v;
  return best;
}

/** Mean and standard deviation of the grey values in a box. */
function boxStats(gray, w, box) {
  let sum = 0;
  const n = box.w * box.h;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) sum += gray[y * w + x];
  const mean = sum / n;
  let sq = 0;
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) sq += (gray[y * w + x] - mean) ** 2;
  return { mean, std: Math.sqrt(sq / n) };
}

/** The bounding boxes of every sheet in each style frame, on the clock the
 *  screencast frames carry (`wallAt`), for `findPixelYanks`' edge rule. */
export function sheetSurfaces(styleFrames) {
  return styleFrames.map((f) => ({
    at: f.wallAt,
    rects: Object.values(f.rows ?? {})
      .filter((row) => /^\.sheet[.|]/.test(row.semantic) && row.v)
      .map((row) => ({ key: row.semantic, x: row.x, y: row.y, w: row.w, h: row.h }))
  }));
}

const NO_SUPPRESSED = Object.freeze({ notHollow: 0, sheetSettle: 0 });

/** Why a candidate dropout is not one, or null when it is. `from` is the
 *  frame before the region changed, `to` the frame it is back. */
function dropoutVerdict(grays, w, ats, from, to, box, surfaces) {
  const before = boxStats(grays[from], w, box);
  const after = boxStats(grays[to], w, box);
  const page = pageGray(grays[from]);
  const fromPage = Math.min(Math.abs(before.mean - page), Math.abs(after.mean - page));
  let run = 0;
  let hollow = 0;
  for (let i = from + 1; i < to; i++) {
    const mid = boxStats(grays[i], w, box);
    const collapsed = mid.std <= HOLLOW_STD_RATIO * before.std;
    /* Gone to the page, or blacked out: a flat fill unlike both ends. */
    const toPage = Math.abs(mid.mean - page) < fromPage - HOLLOW_MEAN_MARGIN;
    const toFill = mid.std <= FLAT_STD && mid.mean <= BLACKOUT_MEAN && before.mean > BLACKOUT_MEAN + HOLLOW_MEAN_MARGIN;
    const gone = collapsed && (toPage || toFill);
    run = gone ? run + 1 : 0;
    hollow = Math.max(hollow, run);
  }
  if (hollow < HOLLOW_FRAMES) return 'notHollow';
  /* The sampler reads a little after the compositor paints; widen the span by a frame. */
  const lo = ats[from] - 40;
  const hi = ats[to] + 40;
  /* Each sheet's own top over the span: two stacked sheets resting at
   * different heights are not one sheet moving. */
  const tops = new Map();
  let left = Infinity;
  let right = -Infinity;
  let floor = -Infinity;
  for (const s of surfaces ?? [])
    if (s.at >= lo && s.at <= hi)
      for (const r of s.rects) {
        const t = tops.get(r.key) ?? { min: Infinity, max: -Infinity };
        t.min = Math.min(t.min, r.y);
        t.max = Math.max(t.max, r.y);
        tops.set(r.key, t);
        left = Math.min(left, r.x);
        right = Math.max(right, r.x + r.w);
        floor = Math.max(floor, r.y + r.h);
      }
  if (tops.size) {
    const top = Math.min(...[...tops.values()].map((t) => t.min));
    const move = Math.max(...[...tops.values()].map((t) => t.max - t.min));
    if (move > 0.5 && move <= SETTLE_PX &&
        box.y >= top - 3 && box.y + box.h <= floor + 3 &&
        box.x >= left - 2 && box.x + box.w <= right + 2) return 'sheetSettle';
  }
  return null;
}

/** A frame whose content differs from both its neighbours while the
 *  neighbours agree with each other: something painted that was never
 *  meant to be on screen. The style trace can be right and the render
 *  wrong - this reads the render. */
export function findPixelYanks(grays, w, h, ats, { surfaces = [] } = {}) {
  const dts = [];
  for (let i = 1; i < grays.length; i++) dts.push(ats[i] - ats[i - 1]);
  const median = Math.max(16, dts.slice().sort((a, b) => a - b)[Math.floor(dts.length / 2)] || 16);
  const findings = [];
  const motion = [];
  /* Candidates the old detector reported that lost nothing, by reason, so a
   * fix is told apart from a silenced finding. */
  const suppressed = { ...NO_SUPPRESSED };
  const dismissed = [];
  for (let i = 1; i < grays.length - 1; i++) {
    const prev = diffMask(grays[i - 1], grays[i]);
    const next = diffMask(grays[i + 1], grays[i]);
    const skip = diffMask(grays[i + 1], grays[i - 1]);
    motion.push({ at: ats[i], prev: round4(prev.frac), next: round4(next.frac), skip: round4(skip.frac) });
    if (
      dts[i - 1] > median * GAP_RATIO ||
      dts[i] > median * GAP_RATIO
    )
      continue;
    /* Transient: changed against both neighbours, stable across them. */
    let transient = 0;
    const tmask = new Uint8Array(prev.mask.length);
    for (let p = 0; p < tmask.length; p++)
      if (prev.mask[p] && next.mask[p] && !skip.mask[p]) {
        tmask[p] = 1;
        transient++;
      }
    const frac = transient / tmask.length;
    const outlier = (prev.frac + next.frac) / 2 - 2 * skip.frac;
    if (frac < TRANSIENT_MIN || outlier < OUTLIER_MIN) continue;
    const found = regions(tmask, w, h, Math.round(0.002 * w * h));
    if (!found.length) continue;
    const top = found[0];
    const wide = top.box.w >= 0.5 * w && top.box.h >= 0.4 * h;
    findings.push({
      kind: wide || top.area >= 0.12 * w * h ? 'bloat' : 'flash',
      frame: i,
      at: Math.round(ats[i]),
      box: top.box,
      areaPct: round4(top.area / (w * h)),
      outlier: round4(outlier),
      regions: found.slice(0, 5).map((r) => ({ box: r.box, areaPct: round4(r.area / (w * h)) }))
    });
  }

  /* Multi-frame dropouts: a cohesive region visible before and after
   * that vanishes or blacks out across 2 or more consecutive frames (e.g. the
   * header dropping out during a view transition). Single-frame spikes are caught
   * above; this catches sustained dropouts. */
  for (let start = 1; start < grays.length - 2; start++) {
    const startDiff = diffMask(grays[start - 1], grays[start]);
    if (startDiff.frac < TRANSIENT_MIN) continue;

    for (let end = start + 2; end < Math.min(grays.length, start + 30); end++) {
      const endDiff = diffMask(grays[end - 1], grays[end]);
      if (endDiff.frac < TRANSIENT_MIN) continue;

      const skip = diffMask(grays[start - 1], grays[end]);
      let transient = 0;
      const tmask = new Uint8Array(startDiff.mask.length);
      for (let p = 0; p < tmask.length; p++) {
        if (startDiff.mask[p] && endDiff.mask[p] && !skip.mask[p]) {
          tmask[p] = 1;
          transient++;
        }
      }
      const frac = transient / tmask.length;
      if (frac < TRANSIENT_MIN) continue;

      // Verify region stayed changed on intermediate frames
      const mid = Math.floor((start + end) / 2);
      const midDiff = diffMask(grays[start - 1], grays[mid]);
      let midTransient = 0;
      for (let p = 0; p < tmask.length; p++) {
        if (tmask[p] && midDiff.mask[p]) midTransient++;
      }
      if (midTransient / tmask.length < TRANSIENT_MIN) continue;

      const found = regions(tmask, w, h, Math.round(0.002 * w * h));
      if (!found.length) continue;
      const top = found[0];

      // Avoid duplicate reports overlapping an already recorded dropout
      const already = findings.some(
        (f) => f.kind === 'dropout' && f.toFrame >= start && f.frame <= end
      );
      if (already) continue;

      const verdict = dropoutVerdict(grays, w, ats, start - 1, end, top.box, surfaces);
      /* The first candidate window is the one the old detector reported; a
       * wider one would be a different event (a rising sheet, say). */
      if (verdict) {
        /* Counted once per event: starts inside an already counted window
         * are the same event seen a frame later. They do not block a finding. */
        if (!dismissed.some((d) => d.to >= start && d.from <= end)) suppressed[verdict]++;
        dismissed.push({ from: start, to: end });
        break;
      }
      findings.push({
        kind: 'dropout',
        frame: start,
        toFrame: end - 1,
        span: end - start,
        at: Math.round(ats[start]),
        duration: Math.round(ats[end] - ats[start]),
        box: top.box,
        areaPct: round4(top.area / (w * h)),
        regions: found.slice(0, 5).map((r) => ({ box: r.box, areaPct: round4(r.area / (w * h)) }))
      });
      break;
    }
  }

  return { findings, motion, suppressed };
}

/* ---------- the hydration sweep's shared half ---------- */

/** Every screen the app has, as one cold mount each - the full inventory
 *  the gesture sweep never aimed at. `at` is a route (with `{yesterday}`
 *  and `{<needs>}` tokens the transports fill in: the epoch day of
 *  yesterday, and the href of a record the profile's journal actually
 *  holds); `act`, where present, is a control whose sheet is the surface
 *  under test, opened after the screen has settled; `when` names the one
 *  profile a scene can exist in (`persona` needs data the empty journal
 *  does not have, `empty` the other way round); `setup` names a
 *  transport-side prologue no plain route visit can produce. */
const HYDRATION_SCENES = [
  /* Home tab */
  { name: 'home', at: '/', is: 'the whole of Home landing cold' },
  { name: 'home-celebrate', at: '/?celebrate=1', when: 'persona', is: 'the celebration card variant of Home' },
  { name: 'coming-back', at: '/coming-back', is: 'the return surface, reached by hand' },
  { name: 'doubt', at: '/doubt', is: 'Safe space, opening on the breath (redesign ticket 47)' },
  /* `doubt-moments` and `doubt-readings` were here folded them into `/transition/letters`
     and the Look back door. Both addresses redirect now, so a scene on either would have
     hydrated the screen it points at under the wrong name - and both of those screens are
     already swept, as `letters` and `stats` below. */
  { name: 'doubt-comfort', at: '/doubt/comfort', is: "Safe space's comfort list" },
  { name: 'doubt-evidence', at: '/doubt/evidence', is: 'Good moments, the counterevidence pool' },
  { name: 'on-this-day', at: '/on-this-day', is: 'on this day and its lookbacks' },
  /* Calendar tab */
  { name: 'calendar', at: '/calendar', is: 'the heat map month' },
  { name: 'day-today', at: '/day/today', is: "today's day view" },
  { name: 'day-yesterday', at: '/day/{yesterday}', when: 'persona', is: "a full day view from the journal's past" },
  /* The editor's scale, text and tag surfaces are one EntryEditor
     component; a blank editor, a mood-seeded one and an existing entry
     opened for editing are the three mount paths it has. */
  { name: 'entry-new', at: '/entry/new/today', is: 'a fresh entry editor' },
  { name: 'entry-new-seeded', at: '/entry/new/today?seedMood=3', is: 'the editor with a mood already seeded' },
  { name: 'entry-edit', at: '/entry/{entry}', needs: 'entry', when: 'persona', is: 'an existing entry opened for editing' },
  { name: 'search', at: '/search', is: 'search and its filter sheet' },
  { name: 'search-starred', at: '/search?starred=1', is: 'the starred shelf' },
  /* Stats tab */
  { name: 'stats', at: '/stats', is: 'the look-back index, charts and all' },
  { name: 'stats-reading', at: '/stats/day-by-day', is: 'a look-back reading' },
  { name: 'body-map', at: '/body-map', is: 'the body map over its range' },
  { name: 'compare', at: '/compare', is: 'then versus now' },
  { name: 'wrapped-week', at: '/wrapped/week', when: 'persona', is: 'a wrapped week' },
  { name: 'wrapped-month', at: '/wrapped/month', when: 'persona', is: 'a wrapped month' },
  { name: 'wrapped-year', at: '/wrapped/year', when: 'persona', is: 'a wrapped year' },
  /* More hub and the Body group */
  { name: 'more', at: '/more', is: 'the hub itself' },
  { name: 'hair-removal', at: '/body/hair-removal', is: 'electrolysis and laser sessions' },
  /* Wear moved off the retired Practice prefix onto its own door. */
  { name: 'wear', at: '/body/wear', is: 'wear time tracked plainly' },
  /* Health group */
  { name: 'care', at: '/care', is: 'the care dashboard' },
  /* Personal effects moved off the retired Practice prefix onto the door it was always
     about. */
  {
    name: 'changes',
    at: '/care/changes',
    is: 'the changes-first-noticed timeline, side effects and the cycle block'
  },
  { name: 'appointments', at: '/health/appointments', is: 'the visit, its prep list and the ones behind you' },
  { name: 'in-the-room', at: '/health/appointments/in-the-room', is: 'the in-the-room card' },
  { name: 'clinician-summary', at: '/health/clinician-summary', is: 'the printable summary' },
  { name: 'cycle-events', at: '/health/cycle-events', is: 'cycle events' },
  { name: 'dilation', at: '/health/dilation', is: 'the dilation taper' },
  { name: 'surgery', at: '/health/surgery', is: 'the surgery journal' },
  { name: 'doses', at: '/care/doses', is: 'the dose log' },
  { name: 'labs', at: '/care/labs', is: 'lab results' },
  { name: 'regimen', at: '/care/regimen', is: 'the regimen editor' },
  /* Stock and exposure stopped being screens - stock is a sheet off 'care' above, and
     exposure's own figure is a line on it - so neither gets a scene of its own here any
     more (ADR-0084). */
  /* Transition group */
  { name: 'milestones', at: '/transition/milestones', is: 'the milestone rail over its list' },
  { name: 'roadmap', at: '/transition/roadmap', is: 'the roadmap checklist' },
  { name: 'letters', at: '/transition/letters', is: 'letters written to be read later' },
  { name: 'letter-detail', at: '/transition/letters/{letter}', needs: 'letter', when: 'persona', is: 'one letter, read' },
  { name: 'tryouts', at: '/transition/tryouts', is: 'presentation tryouts' },
  { name: 'tryout-detail', at: '/transition/tryouts/{tryout}', needs: 'tryout', when: 'persona', is: 'one tryout over time' },
  /* Gave procedures, appointments and progress photos screens of their own. */
  { name: 'procedure-detail', at: '/health/surgery/{procedure}', needs: 'procedure', when: 'persona', is: 'one procedure laid out' },
  { name: 'appointment-detail', at: '/health/appointments/{appointment}', needs: 'appointment', when: 'persona', is: 'one appointment laid out' },
  { name: 'progress-photos', at: '/transition/progress-photos', is: 'progress photos by pose' },
  { name: 'eras', at: '/settings/eras', is: 'named spans of a life' },
  /* The voice benchmark moved off the retired Practice prefix - to the root rather than
     under a door prefix, unlike its siblings, but still Transition's screen. Its metrics
     and memos stubs did not move (settings-route-redirects.test.ts), so they keep their
     addresses. */
  { name: 'voice', at: '/voice', is: 'the voice benchmark' },
  { name: 'voice-record', at: '/voice?tab=record', is: 'the benchmark record tab' },
  { name: 'voice-metrics', at: '/voice?metric=pitch', is: 'the metric reference' },
  { name: 'voice-memos', at: '/media/recordings', is: 'the memo browser' },
  /* Support */
  { name: 'resources', at: '/support/resources', is: 'organisations and helplines' },
  /* Media */
  { name: 'photos', at: '/media/photos', is: 'progress photos, then and now' },
  { name: 'photos-export', at: '/media/photos/export', is: 'the photo journey export' },
  { name: 'videos', at: '/media/videos', is: 'the video note browser' },
  { name: 'documents', at: '/media/documents', is: 'documents held by the journal' },
  { name: 'document-detail', at: '/media/documents/{document}', needs: 'document', when: 'persona', is: 'one document' },
  /* Settings */
  { name: 'settings', at: '/settings', is: 'preferences, three sections of them' },
  { name: 'tags', at: '/settings/tags', is: 'the tag manager' },
  { name: 'reminders', at: '/settings/reminders', is: 'the reminder list' },
  { name: 'reminders-new', at: '/settings/reminders/new', is: 'a reminder being written' },
  { name: 'reminder-detail', at: '/settings/reminders/{reminder}', needs: 'reminder', when: 'persona', is: 'one reminder, open for editing' },
  { name: 'access-mode', at: '/settings/access-mode', is: 'the access-mode chooser' },
  { name: 'passphrase', at: '/settings/passphrase', is: 'the passphrase change screen' },
  { name: 'recovery-key', at: '/settings/recovery-key', is: 'the recovery key mint and revoke' },
  { name: 'security', at: '/settings/security', is: 'the security module' },
  { name: 'body-regions', at: '/settings/body-regions', is: 'the body-region editor' },
  { name: 'dimension', at: '/settings/dimension', is: 'a custom dimension' },
  { name: 'export', at: '/settings/export', is: 'backup, restore and import' },
  { name: 'journal-book', at: '/settings/journal-book', is: 'the print of a chosen range' },
  /* No live-tiles scene: deepening merged that screen into /settings/notifications, and the
     route now client-replaces to it, so a scene pinned to the old path can only ever time
     out - the notifications scene below already covers the merged surface. */
  { name: 'notifications', at: '/settings/notifications', is: 'the notifications half of the registry' },
  { name: 'permissions', at: '/settings/permissions', is: 'what the app asks the device for' },
  { name: 'trash', at: '/settings/trash', is: 'the 30-day window' },
  { name: 'licences', at: '/settings/licences', is: 'the licence notices' },
  /* Sheets over settled screens: the sheet's own hydration is the question,
     so these wait the screen out first and then record the opening. The
     palette chooser is not among them because it is not a sheet any more:
     the eight swatches render inline on the settings screen itself, so
     that scene's cold mount is the whole of the surface, and picking one
     re-themes in place with no layout consequence, which both detectors
     are right to ignore. */
  { name: 'quick-add-fan', at: '/', act: '[data-rail-add], [data-nav-fab]', after: { selector: '[data-fan]' }, is: 'the quick add fan opening' },
  { name: 'doses-sheet', at: '/care/doses', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'the dose editor sheet' },
  { name: 'surgery-sheet', at: '/health/surgery', act: '[data-add]', after: {"selector": "[data-sheet]"}, is: 'the procedure sheet' },
  /* The two prologue scenes. Onboarding only exists before the profile
     finishes it, so the empty profile records its cold mount between the
     jump and the walk. The lock gate is a boot state no route produces:
     the persona epilogue wraps a PIN around the journal and cold-loads
     into the gate, then unwraps it again so the phone is left usable. */
  { name: 'onboarding-mount', at: '/onboarding', when: 'empty', setup: 'first-run', is: 'the first run opening over an empty journal' },
  { name: 'lock-gate', at: '/', when: 'persona', setup: 'pin', is: 'the PIN gate drawn on a cold load' }
];

/** Where each `needs` token is scraped from: the list screen that shows
 *  the detail records, and how a record's id is read off it - the href
 *  prefix of the link into its detail route, or, where the list links no
 *  detail route, the card that carries the id. One place, so the desktop
 *  and device crawlers resolve the same ids. */
export const HYDRATION_NEEDS = {
  entry: { list: '/day/today', prefix: '/entry/' },
  /* The letters list opens a letter where it sits (LetterCard, `#opened`)
     and links no detail route, so the id comes off the card. An unsealed
     one first, since the scene is a letter being read; a sealed one if
     that is all the journal has, which the detail route draws sealed. */
  letter: { list: '/transition/letters', cards: ['[data-letter]:not([data-letter-state="sealed"])', '[data-letter]'], attr: 'data-letter' },
  tryout: { list: '/transition/tryouts', prefix: '/transition/tryouts/' },
  /* On the web the list is the install-the-app empty state whatever the
     journal holds (settings/reminders: `isWeb`), so only the device can
     read an id off it. The desktop crawler skips this one by name. */
  reminder: { list: '/settings/reminders', prefix: '/settings/reminders/', androidOnly: true },
  document: { list: '/media/documents', prefix: '/media/documents/' },
  procedure: { list: '/health/surgery', prefix: '/health/surgery/' },
  /* The in-the-room card shares the prefix and is not a record. */
  appointment: { list: '/health/appointments', prefix: '/health/appointments/', skip: ['in-the-room'] }
};

/** The hydration scenes a run covers: the table above, narrowed to `only`,
 *  with the proof scene always prepended when proving. */
export function hydrationScreensFor({ prove = false, only = [] } = {}) {
  for (const name of only) if (!HYDRATION_SCENES.some((scene) => scene.name === name)) throw new Error(`unknown cold-load scene: ${name}`);
  const scenes = only.length ? HYDRATION_SCENES.filter((s) => only.includes(s.name)) : HYDRATION_SCENES;
  return prove
    ? [{ name: PROOF.scene, at: '/', is: 'five marks built to be wrong, so the arithmetic can be seen to catch them' }, ...scenes]
    : scenes;
}

/** The id of the first record a list screen shows, per its HYDRATION_NEEDS entry: off a
 card's attribute, or off the first link into the detail route - one segment after the
 prefix and not the "new" editor, so a list's own add-controls cannot pose as a record.

 Polled for `waitMs` rather than read once. The crawlers settle a list on boot and network
 idle, and its rows are a liveQuery that can answer after both; a read that finds nothing is
 only an honest "no record" once the list has had time to draw one. */
export const scrapeIdExpression = (need, { waitMs = 3000 } = {}) => `(async () => {
  const need = ${JSON.stringify(need)};
  const find = () => {
    /* In preference order: a selector list would answer in DOM order. */
    if (need.cards) {
      for (const card of need.cards) {
        const id = document.querySelector(card)?.getAttribute(need.attr);
        if (id) return id;
      }
      return null;
    }
    for (const a of document.querySelectorAll('a[href^=' + JSON.stringify(need.prefix) + ']')) {
      const id = a.getAttribute('href').slice(need.prefix.length).split(/[?#]/)[0];
      if (id && !id.includes('/') && id !== 'new' && !(need.skip ?? []).includes(id)) return id;
    }
    return null;
  };
  const until = Date.now() + ${Number(waitMs)};
  for (;;) {
    const id = find();
    if (id || Date.now() >= until) return id;
    await new Promise((r) => setTimeout(r, 100));
  }
})()`;

/** Wait for the demo bar to be idle before each jump, then wait for
 * data-demo-busy to clear after it. The bar drops clicks while busy,
 * including during navigation. A route may already be visible before
 * seeding ends. The 50ms delay only lets the clicked state flush.
 */
/*  The 60 s this wait once capped was a desktop number. The physical device
    sweep measured a persona seed at ~266 entries in ~15 minutes
    on the phone - roughly one insert every 3 s through the worker - so the
    cap now clears a 40 minute jump and only bounds a genuinely wedged bar. */
/* Today drawn *and* the boot finished. The greeting alone renders while a journal is still
    opening, so a walk that stopped at it could read a boot that went on to fail as a
    success. */
const ON_TODAY_BOOTED = `(document.querySelector('[data-app-root]')?.dataset.boot === 'ready' && !!document.querySelector('[data-home-hello]'))`;
const DEMO_BAR_IDLE = `for (let i = 0; i < 4800 && document.querySelector('[data-demo-busy]'); i++) await sleep(500);`;
const AWAIT_DEMO_JUMP = `
  await sleep(50);
  ${DEMO_BAR_IDLE}
  if (document.querySelector('[data-demo-busy]')) throw new Error('the demo jump never finished');`;

/** The demo bar's persona reset, as an expression so the desktop crawler
 *  and the device crawler drive the same control. Seeding 150 days is a
 *  second or more of writes. */
export const RESET_PERSONA_EXPRESSION = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  ${DEMO_BAR_IDLE}
  const btn = document.querySelector('[data-reset-demo]');
  if (!btn) throw new Error('no Reset demo state button on the demo bar');
  btn.click();
  ${AWAIT_DEMO_JUMP}
  return !!document.querySelector('[data-home-hello]');
})()`;

export const FILL_EVERY_FEATURE_EXPRESSION = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  ${DEMO_BAR_IDLE}
  const btn = document.querySelector('[data-fill-every-feature]');
  if (!btn) throw new Error('no Fill every feature button on the demo bar');
  btn.click();
  ${AWAIT_DEMO_JUMP}
  const ready = () => location.pathname === '/more'
    && !!document.querySelector('[data-app-root][data-boot="ready"]');
  for (let i = 0; i < 120 && !ready(); i++) await sleep(250);
  if (!ready()) throw new Error('full persona fixture did not reach More with a ready journal');
  return true;
})()`;

/** The empty profile, split where the onboarding-mount scene needs the
 *  seam: the jump itself (after which the first-run gate owns the page),
 *  and the walk that finishes the flow and leaves an onboarded journal
 *  with nothing in it. */
export const JUMP_FIRST_RUN_EXPRESSION = `(() => {
  const jump = document.querySelector('#demo-jump');
  if (!jump) throw new Error('no demo jump control');
  jump.value = 'first-run';
  jump.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`;

export const WALK_FIRST_RUN_FINISH_EXPRESSION = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /* Generous, because the jump that opens this walks markFirstRun first:
     emptying the demo journal's 150 days of deletes runs through the
     worker, which a phone serves an order of magnitude slower than the
     desktop the 15 s this used to be was tuned on. */
  for (let i = 0; i < 180 && !document.querySelector('[data-next]'); i++) await sleep(250);
  if (!document.querySelector('[data-next]')) throw new Error('the first run did not open');
  for (const step of ${JSON.stringify(SETUP_STEPS)}) {
    await sleep(500);
    if (step === 'name') {
      const name = document.querySelector('#ob-name');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(name), 'value').set.call(name, 'Ola');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    }
    /* The lock step has no foot of its own on an install that has not
       chosen an access mode yet: the AccessModeSetup module replaces
       [data-next] with its own two screens, so the walk picks the
       unlocked mode (the one with no secret to type) and confirms it,
       which is the choice a sweep journal wants anyway - nothing it
       later does should sit behind a keystore. */
    if (step === 'lock' && !document.querySelector('[data-next]') && document.querySelector('[data-access-modes]')) {
      document.querySelector('[data-list-row="unlocked"]').click();
      for (let i = 0; i < 40 && !document.querySelector('[data-access-submit]'); i++) await sleep(250);
      const submit = document.querySelector('[data-access-submit]');
      if (!submit) throw new Error('the access-mode module never offered its confirm');
      submit.click();
      for (let i = 0; i < 80 && !document.querySelector('[data-next]'); i++) await sleep(250);
    }
    if (step === 'done') break;
    document.querySelector('[data-next]').click();
    await sleep(350);
  }
  const finish = document.querySelector('[data-finish]');
  if (!finish) throw new Error('no finish control on the done step');
  finish.click();
  return true;
})()`;

/** The demo bar's theme buttons, so a cold load reads the run's theme out
 *  of the preferences the boot stamps rather than out of a stylesheet
 *  patched after the fact. */
export const DEMO_THEME_EXPRESSION = (theme) => SETTLE_PAGE_EXPRESSION(theme);

export const APPROVE_PROTECTION_EXPRESSION = (secret = 'demo') => `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = (selector) => document.querySelector('[data-current-protection] ' + selector);
  for (let i = 0; i < 100 && !document.querySelector('[data-current-protection]'); i++) await sleep(100);
  if (!document.querySelector('[data-current-protection]')) throw new Error('current protection prompt did not open');
  if (q('[data-pin-pad]')) {
    for (const digit of ${JSON.stringify(secret)}) {
      const key = q('[data-key="' + digit + '"]');
      if (!key) throw new Error('the synthetic current PIN is required');
      key.click();
      await sleep(140);
    }
  } else {
    const field = q('#current-protection-secret');
    if (field) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(secret)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    q('[data-confirm-current-protection]').click();
  }
  for (let i = 0; i < 300 && document.querySelector('[data-current-protection]'); i++) await sleep(100);
  if (document.querySelector('[data-current-protection]')) throw new Error('fresh current protection was not approved; Android requires an enrolled biometric');
  return true;
})()`;

/** The lock-gate epilogue: walk the access-mode screen into a PIN, so the
 *  next cold load has a gate to draw. The pad completes and submits itself
 *  at four digits (PinPad.svelte), so the digits are clicked and the
 *  navigation away is waited for; a mismatch surfaces as the final wait
 *  failing rather than as a silent skip. */
export const LOCK_SETUP_EXPRESSION = (pin) => `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = (s) => document.querySelector(s);
  const wait = async (s, ms = 10000) => {
    for (let i = 0; i < ms / 200 && !q(s); i++) await sleep(200);
    if (!q(s)) throw new Error('never appeared: ' + s);
  };
  const row = q('[data-list-row="pin"]');
  if (!row) throw new Error('no pin row on the access-mode screen');
  row.click();
  await wait('[data-access-continue]');
  q('[data-access-continue]').click();
  await wait('[data-pin-pad]');
  for (let entry = 0; entry < 2; entry++) {
    for (const digit of ${JSON.stringify(pin)}) {
      const key = q('[data-pin-pad] [data-key="' + digit + '"]');
      if (!key) throw new Error('no ' + digit + ' key on the pad');
      key.click();
      await sleep(140);
    }
    await sleep(800);
  }
  await ${APPROVE_PROTECTION_EXPRESSION()};
  /* Settled is either control the settings screen offers, or the
     confirmation's own navigation: after the second PIN entry the module
     can land on /settings/security itself, where the link this used to
     wait for is not on the page - the page IS it. */
  let settled = false;
  for (let i = 0; i < 50; i++) {
    if (q('a[href="/settings/security"], [data-screen-back]') || location.pathname === '/settings/security') {
      settled = true;
      break;
    }
    await sleep(200);
  }
  if (!settled) throw new Error('the PIN setup never settled on security or a way back');
  return true;
})()`;

/** And out again, so the epilogue leaves the phone or profile usable. */
export const UNLOCK_PIN_EXPRESSION = (pin) => `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const digit of ${JSON.stringify(pin)}) {
    const key = document.querySelector('[data-pin-pad] [data-key="' + digit + '"]');
    if (!key) throw new Error('no pad to unlock with');
    key.click();
    await sleep(140);
  }
  for (let i = 0; i < 40 && !(${ON_TODAY_BOOTED}); i++) await sleep(250);
  return ${ON_TODAY_BOOTED};
})()`;

/* ---------- the hydration sweep's node-side helpers ----------
 *
 * The analysis over a recorded scene is transport-independent - frames
 * are frames whether Playwright or the devtools socket gathered them -
 * so it lives here once rather than as a near-verbatim twin in each
 * crawler. What each transport keeps for itself is the driving: how a
 * navigation happens, how a sampler is started, what settling means. */

/** How many evidence triples a single run will write before the disk
 *  comes before the report. */
export const EVIDENCE_CAP = 60;

/** The style half over a hydration window: the DOM sampler's frames,
 *  read with the ticket's 24px floor rather than the gesture floor. A
 *  stray view transition (none of these scenes gesture, but a route may)
 *  is sliced off the front exactly as the gesture sweep slices its runs,
 *  so what is read is the tree that was painted. */
function findHydrationYanks(frames) {
  const active = frames.map((f, i) => (f.active ? i : -1)).filter((i) => i >= 0);
  const sliced = active.length ? frames.slice(active.at(-1) + 1) : frames;
  if (sliced.length < 2) return { yanks: [], frames: sliced.length, sampled: frames.length };
  const all = findYanks(sliced, 'rows', sliced.length - 1, HYDRATION_PX, false);
  return {
    yanks: all.filter((y) => !EXEMPT.test(y.mark)),
    frames: sliced.length,
    sampled: frames.length
  };
}

/** CDP can deliver older frames late. Keep capture order on its own clock. */
export function insertScreencastFrame(frames, frame) {
  const before = frames.findIndex((existing) => existing.at > frame.at);
  if (before === -1) frames.push(frame);
  else frames.splice(before, 0, frame);
}

export async function saveSceneCast(cast, outDir, name, label) {
  const directory = `${outDir}/${name}-${label}-cast`;
  await mkdir(directory, { recursive: true });
  const ordered = [...cast].sort((a, b) => a.at - b.at);
  const clock = ordered[0]?.at ?? 0;
  const frames = [];
  for (const [index, frame] of ordered.entries()) {
    const ms = Math.round(frame.at - clock);
    const file = `${String(index).padStart(3, '0')}-${ms}ms.png`;
    await writeFile(`${directory}/${file}`, Buffer.from(frame.data, 'base64'));
    frames.push({ index, ms, at: frame.at, file });
  }
  await writeFile(`${directory}/frames.json`, JSON.stringify(frames, null, 2));
  return { directory, frames: frames.length, clock };
}

/** The render half over the same scene's cast, with the timestamped
 *  evidence triples its findings name. The timestamp in the filename is
 *  the cast's own clock, so a PNG and the finding it belongs to cannot
 *  come apart - and both transports name them identically. */
export async function readRenderYanks(cast, outDir, name, label, cap = EVIDENCE_CAP, { allowThin = false, readyFrame = null, surfaces = [] } = {}) {
  /* Chromium may only emit a few screencast frames once a scene stops
     painting. The ready selector verifies arrival. A one-frame cast
     passes only when its painted frame matches a second cast started
     after readiness, so a stale frame cannot pass. */
  if (cast.length < 2) {
    if (cast.length === 1) {
      const first = decodePng(Buffer.from(cast[0].data, 'base64'));
      const painted = grayFrame(first);
      const ready = readyFrame && decodePng(Buffer.from(readyFrame, 'base64'));
      const matchesReady = ready && ready.width === first.width && ready.height === first.height &&
        diffMask(painted, grayFrame(ready)).frac <= 0.02;
      if (!isBlankGray(painted) && (allowThin || matchesReady)) return { cast: 1, findings: [] };
    }
    throw new Error(`only ${cast.length} screencast frames${cast.length ? ' (first frame does not match the ready screen)' : ''}`);
  }
  const decoded = cast.map((f) => {
    const png = decodePng(Buffer.from(f.data, 'base64'));
    return { png, gray: grayFrame(png), at: f.at };
  });
  const sizes = new Map();
  for (const d of decoded) {
    const k = `${d.png.width}x${d.png.height}`;
    sizes.set(k, (sizes.get(k) || 0) + 1);
  }
  let dominantKey = '';
  let maxCount = -1;
  for (const [k, count] of sizes) {
    if (count > maxCount) {
      maxCount = count;
      dominantKey = k;
    }
  }
  const [width, height] = dominantKey.split('x').map(Number);
  const uniform = decoded.filter((d) => d.png.width === width && d.png.height === height);
  if (uniform.length < 3) return { findings: [], cast: cast.length, suppressed: NO_SUPPRESSED };

  const { findings, suppressed } = findPixelYanks(
    uniform.map((d) => d.gray),
    width,
    height,
    uniform.map((d) => d.at),
    { surfaces }
  );
  let written = 0;
  for (const finding of findings) {
    if (written >= cap) break;
    const i = finding.frame;
    const endI = finding.toFrame !== undefined ? finding.toFrame + 1 : i + 1;
    for (const [suffix, index] of [
      ['a', i - 1],
      ['b', i],
      ['c', endI]
    ])
      if (cast[index])
        await writeFile(`${outDir}/${name}-${label}-${Math.round(finding.at)}ms${suffix}.png`, Buffer.from(cast[index].data, 'base64'));
    written++;
  }
  return { findings, cast: cast.length, suppressed };
}

/** The tokens a scene's route may carry, filled in from the calendar and
 *  the profile's journal. An unresolved token stays visible as itself so
 *  a skip reads as a skip in the report, not as a wrong route. */
export const fillTokens = (at, tokens) =>
  at.replace(/\{(\w+)\}/g, (_, key) => tokens[key] ?? `{${key}:unresolved}`);

/** The day the journal's "yesterday" is, in the app's own units. */
export const yesterdayEpochDay = () => Math.floor(Date.now() / 86400000) - 1;

/** One scene's console line, shaped the same on both transports so a
 *  desktop log and a device log can be read side by side. */
function describeHydrationRun(name, dom, render) {
  return `${name}: ${dom.frames} style / ${render.cast} render frames, ${dom.yanks.length} style / ${render.findings.length} render yank(s)` +
    (dom.yanks.length || render.findings.length
      ? `\n  ${[
          ...dom.yanks.map((y) => `style ${y.kind} ${y.mark} @${y.at}ms - ${y.detail}`),
          ...render.findings.map(
            (f) => `render ${f.kind} @${f.at}ms box ${f.box.w}x${f.box.h} area ${(f.areaPct * 100).toFixed(1)}%`
          )
        ].join('\n  ')}`
      : '');
}

/** A recorded scene, analysed and reported: both detectors, the frames
 *  written whenever there is a style finding to read them against, one
 *  report entry, one console line. `result` is whatever the transport's
 *  recorder gathered - `{ cast, frames }` on both ends, by construction
 *  rather than by type. */
export async function captureHydrationCoverage(read) {
  try { return { coverageProof: await read() }; }
  catch (error) { return { coverageError: String(error) }; }
}

export function requireHydrationCoverage(result, profile, theme) {
  if (result.coverageError) throw new Error(result.coverageError);
  const proof = result.coverageProof;
  if (!proof) throw new Error('missing hydration coverage proof');
  if (proof.profile !== profile) throw new Error('hydration coverage wrong profile');
  if (typeof proof.route !== 'string' || !proof.route.startsWith('/')) throw new Error('hydration coverage missing route');
  const alignment = proof.themeProof;
  if (!alignment?.selected || alignment.requested !== theme || alignment.persisted !== theme || alignment.painted !== theme || alignment.transitioning) throw new Error('hydration coverage wrong theme');
  return proof;
}

export async function pushHydrationRun(report, outDir, { name, is, profile, theme, result, href = null, dump = false }) {
  const dom = findHydrationYanks(result.frames);
  const render = await readRenderYanks(result.cast, outDir, name, `${profile}-${theme}`, EVIDENCE_CAP, { readyFrame: result.readyFrame });
  await writeFile(`${outDir}/${name}-${profile}-${theme}.frames.json`, JSON.stringify(result.frames, null, 1));
  const evidence = await saveSceneCast(result.cast, outDir, name, `${profile}-${theme}`);
  const entry = {
    scene: name,
    ...(evidence ? { evidence } : {}),
    profile,
    theme,
    is,
    ...(result.action ? { action: result.action } : {}),
    ...(result.coverageProof ? { coverageProof: result.coverageProof } : {}),
    instrument: 'rows',
    styleFrames: dom.frames,
    sampled: dom.sampled,
    cast: render.cast,
    styleYanks: dom.yanks,
    pixelFindings: render.findings
  };
  if (href) entry.href = href;
  try { requireHydrationCoverage(result, profile, theme); }
  catch (error) { entry.error = String(error); }
  report.push(entry);
  console.log(`[${profile}-${theme}] ${entry.error ? name + ": ERROR " + entry.error : describeHydrationRun(name, dom, render)}`);
  return entry;
}

export function missingPaintedProof(report) {
  const runs = report.filter((run) => run.scene === PROOF.scene);
  if (!runs.length) return ['the painted proof scene'];
  return runs.filter((run) => !(run.pixelFindings ?? []).some((finding) => finding.areaPct >= 0.05))
    .map((run) => `${run.profile}:${run.theme}:pass ${run.pass ?? 1}: camera saw no injected painted defect`);
}

/** What the proof scene owes but did not deliver, read off whichever
 *  yank field the calling report shape carries (`styleYanks` for the
 *  device and hydration reports, `yanks` for the gesture desktop). */
export function missingProofYanks(report, { checkArrival = true } = {}) {
  const scenes = report.filter((r) => r.scene === PROOF.scene);
  if (!scenes.length) return ['the proof scene'];
  return scenes.flatMap((scene) => {
    const yanks = scene.styleYanks ?? scene.yanks ?? [];
    const got = (mark, kind) =>
      yanks.some(
        (y) => y.mark.startsWith(mark) && (y.kind === kind || (kind === 'colour' && y.kind === 'color'))
      );
    const missing = [
      got(PROOF.teleport, 'teleport') ? null : `a 200px jump on ${PROOF.teleport}`,
      got(PROOF.vanish, 'vanish') ? null : `a one-frame cut on ${PROOF.vanish}`,
      got(PROOF.bloat, 'bloat') ? null : `a one-frame bloat on ${PROOF.bloat}`,
      got(PROOF.colour, 'colour') ? null : `a colour yank on ${PROOF.colour}`,
      got(PROOF.thereAndBack, 'there-and-back') ? null : `a there-and-back jump on ${PROOF.thereAndBack}`,
      checkArrival && !got(PROOF.arrival, 'arrival') ? `an unannounced arrival on ${PROOF.arrival}` : null
    ].filter(Boolean);
    const label = [scene.scene, scene.profile, scene.theme, scene.pass && `pass ${scene.pass}`].filter(Boolean).join(' ');
    return missing.map((item) => label ? `${label}: ${item}` : item);
  });
}

/** What the device runner drives, read from its argv before any adb call.
 *  `dev.engender.app` holds the real journal and the runner installs,
 *  force-stops and launches its package, so only a debug build under
 *  `dev.engender.app.test.<name>` is accepted. The forward port is the
 *  caller's own, so the run removes only that forward. */
export function deviceTargetFromArgs(args) {
  const flag = (name) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  const serial = positional.find((a) => !a.endsWith('.apk'));
  if (!serial) throw new Error('pass the device serial, e.g. node tests/tools/yank-sweep-device.mjs <serial> --package dev.engender.app.test.<name> [apk]');
  const pkg = flag('package');
  if (!pkg) throw new Error('pass --package dev.engender.app.test.<name>: the runner never drives the real app');
  if (!/^dev\.engender\.app\.test\.[a-z0-9]+$/.test(pkg))
    throw new Error(`refusing package "${pkg}": only dev.engender.app.test.<name> is accepted, dev.engender.app is never driven`);
  const port = Number(flag('port') ?? '9341');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be a TCP port, got "${flag('port')}"`);
  return { serial, pkg, port, apk: positional.find((a) => a.endsWith('.apk')) };
}
