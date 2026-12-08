/* Animate the field as a viewport-height paint layer with a moving
   clip. Snapshot the outgoing field content as fp-a-* and incoming
   content as fp-b-* so items fade on their own. Give each sun ring a
   name so the stylesheet can close the rings outermost first.

   Hand off the blind's view-transition-name between captures. The
   outgoing node can still be in the DOM when the next screen mounts,
   and Chromium aborts on duplicate names. Clear the inline styles
   after the transition so the field stops creating a stacking context. */

import { ACTIVE_DOOR_CONTENT } from '../navigation/doorActivity';
import { blindSettle, EASE_OUT_SOFT_VAR } from './blindSettle';

/* Every box that measures a field, so the blind is one object across every navigation the
   app makes. Setup's own field was missing from this list, which meant the outgoing side of
   setup's handover contributed nothing: the blind opened from no height at all while
   setup's field crossfaded away inside the screen's snapshot, so what a person saw at the
   end of setup was one field fading out and another appearing.

   The gates joined it the same way one ticket later, and the change they need is not only
   this line: a gate is not a route, so there is no navigation for the layout to catch.
   $lib/motion/appOpening is what runs this carry when the secret is accepted. */
const FIELD = `:is([data-screen-field], [data-home-field], [data-setup-field], [data-gate-field])${ACTIVE_DOOR_CONTENT}`;
const REGION = '[data-app-scroll-region]';
const BLIND = '[data-field-blind]';
const PART = '[data-field-part]';
const RING = '[data-flag-sun] > i';

/** The blind itself, which is one object on both sides of a navigation. */
const BLIND_NAME = 'blind';

/** The field, named only to contain what is painted on it: `view-transition-group: contain`
    plus `overflow: clip` on `::view-transition-group-children(field)` (components.css) is
    Chrome's own answer to a promoted child ignoring its ancestor's overflow: hidden -
    confirmed against the W3C spec and Chrome's own docs, which name this exact symptom
    ("becomes unbounded and can freely move across the entire viewport"), shipped stable
    since Chrome 140. The field's own capture is hidden rather than left to crossfade
    (components.css again): naming it for containment must not reintroduce the whole-field
    photograph split this file apart to stop ("the smear"). */
const FIELD_NAME = 'field';

/** A capture bound generous enough for every real field's height, not a measurement of any
    one of them - see the comment where it is used. Home's is the tallest measured; 260
    leaves a 21px margin rather than the 161px the first attempt at this left, which at this
    phone's 2.625 device pixel ratio was itself most of the glitch's visible height. */
const BLIND_CAPTURE_MAX = 260;
/** What the capture keeps below a field taller than that: the settle's 8px of
    overshoot and a little more. */
const BLIND_CAPTURE_ROOM = 40;

/** How far a thing painted on the field travels as it leaves or arrives, on top of the ride
    it takes with the blind. Under the field's own 16px of bottom padding, so an element
    travelling towards the edge cannot reach it: nothing painted on the blind ever sticks
    out of it.

    Exported because `fieldPart` in navigation.ts writes the same distance as a var()
    fallback, for the frame before this module has published one - and a second literal
    there would be a second source of truth for one number. */
export const PART_TRAVEL = 12;

/* Which carry owns the variables on the root. A navigation superseded by
   another leaves its own `release` to run late, and a late release used to
   take the newer navigation's numbers off the root with it - which leaves
   the blind's clip reading its own fallbacks, `inset(0 0 100vh 0)`, and the
   field simply absent for the length of the transition. Only the carry that
   published them may remove them. */
let current: BlindCarry | null = null;

/* The newest carry made, which owns every name and variable while it lives. A navigation
   that lands on another one skips it, and the skipped transition's `finished` settles the
   moment the new one starts - before the new one has captured its outgoing side. Its late
   release took the names off the very elements the new carry had just named, so the new
   transition had no outgoing blind, field or type: the edge stood at its destination from
   its first frame while the incoming type rode in from the old one, up to 12px below it.
   Only the newest carry may name, or give names back. */
let latest: BlindCarry | null = null;

export interface CarryOptions {
  /** The incoming screen is about to be scrolled by a restore that has not
      begun. The restore is eased and waits for the rows to arrive, so when
      the incoming field is measured the region is still at the top, the
      field is named as if it would stay there, and then the live screen
      scrolls it up out of the window under its own parts: the month strip
      hung 30px below a 65px sliver of blue on a return to a Journal that had
      been scrolled to its foot, and the type was up to 700px from the edge
      it was riding. A screen that is going to be scrolled
      contributes no field, exactly as one that already is. */
  restoring?: boolean;

  /** The one navigation where the sun is the same object at the same size on
      both sides, and so must not be drawn twice.

      Setup's finish: the sun has grown one step's worth
      per step and arrives at exactly the scale Home draws it at, which is
      what rule 12 means by "one object at one size rather than two suns".
      Named per side, its rings would close outermost-first and open again
      outermost-first, which is the app's own mark flickering at the moment
      the app opens. Left unnamed they stay inside each screen's snapshot and
      crossfade with it, and two identical images crossfading is a sun
      standing still while the field closes around it. */
  holdSun?: boolean;

  /** Today and Settings keep one sun above the moving curtain. */
  shareSun?: boolean;
}

export interface BlindCarry {
  /** After the incoming screen has mounted, before it is captured. */
  swap(): void;
  /** Once the transition has finished, either way. */
  release(): void;
}

interface Side {
  height: number;
  scrollTravel: number;
  scrolled: boolean;
  named: HTMLElement[];
}

/**
 * Names one navigation's blind, the elements painted on it and the sun's
 * rings, and publishes what the stylesheet needs to move them.
 *
 * Call before `startViewTransition`, `swap()` inside the update callback
 * once the outgoing screen is gone, and `release()` when the transition
 * settles. Never returns null: a screen with no field is the blind's limit
 * case - closed to nothing - and the other side still has an edge to move.
 */
export function carryBlind(doc: Document = document, options: CarryOptions = {}): BlindCarry {
  const root = doc.documentElement;
  /* Read before anything is named or started: starting a transition skips the
     one in flight, and its pseudo elements are gone with it. */
  const flight = current ? inFlight(doc) : null;
  const before = name(doc, 'a', undefined, options);
  /* Where the edge is drawn, when a navigation lands on one that has not
     finished. The DOM is already the earlier navigation's
     destination, so `before.height` is where that edge was going; starting
     from it takes the edge from wherever it had got to, to there, in the one
     frame the earlier transition is skipped - a 43px yank of the blue with
     the type on it. The new transition starts from what was on screen. */
  const fromEdge = flight?.edge ?? before.height;
  /* Published here, not only in swap(). The browser captures the outgoing side, and the
     blind-slide animation attaches to it, the instant startViewTransition is called - which
     is before swap() ever runs, since that only fires once the incoming screen has mounted.
     Until now that left --blind-from unset for that whole window, so blind-slide's own
     fallback (var(--blind-from, 0px)) played the outgoing side's "from" keyframe as fully
     clipped away rather than as its real height - the glitch - until swap() corrected it a
     moment later, which is the teleport: the animation's start suddenly moving out from
     under it. --blind-to is set to the same value rather than left unset for the same
     reason; swap() overwrites both the instant it knows the real pair. */
  root.style.setProperty('--blind-from', `${fromEdge}px`);
  root.style.setProperty('--blind-to', `${fromEdge}px`);
  /* The outgoing type was photographed at the DOM's resting positions, which
     are the edge's old destination's; it starts as far from there as the edge
     is (app.css, blind-lead). */
  root.style.setProperty('--blind-lead-from', `${fromEdge - before.height}px`);
  /* What each part and ring of the earlier navigation had reached, which the
     new outgoing side starts from instead of from full. */
  for (const [property, value] of Object.entries(flight?.carried ?? {})) {
    root.style.setProperty(property, value);
  }
  let after: Side | null = null;

  const carry: BlindCarry = {
    swap() {
      if (latest !== carry) return;
      release(before);
      after = name(doc, 'b', before, options);
      for (const [property, value] of Object.entries(
        blindVariables({ from: fromEdge, to: after.height })
      )) {
        root.style.setProperty(property, value);
      }
      if (after.scrolled && before.height > 0) {
        root.dataset.blindScroll = 'exit';
        root.style.setProperty('--blind-delta', `${before.scrollTravel}px`);
      } else if (before.scrolled && after.height > 0) {
        root.dataset.blindScroll = 'enter';
        root.style.setProperty('--blind-delta', `${-after.scrollTravel}px`);
      } else delete root.dataset.blindScroll;
      /* An edge may overshoot above the window when closing to nothing.
         A whole field travelling into or out of view must stay monotonic. */
      if (root.dataset.blindScroll) root.style.setProperty('--blind-ease', EASE_OUT_SOFT_VAR);
      current = carry;
    },
    release() {
      if (latest !== carry) return;
      release(before);
      if (after) release(after);
      if (current !== carry) return;
      current = null;
      delete root.dataset.blindScroll;
      for (const property of VARIABLES) root.style.removeProperty(property);
      for (const property of carriedProperties()) root.style.removeProperty(property);
    }
  };

  latest = carry;
  return carry;
}

/** A field's sun rings, in the order the carry names them (`sun-a-0` is the first), so
    anything that maps a ring's name back to its element maps it the same way. */
export function sunRingsIn(field: ParentNode): HTMLElement[] {
  return [...field.querySelectorAll<HTMLElement>(RING)];
}

/** How many of each name the stylesheet has a starting-point rule for. */
export const CARRIED_PARTS = 12;
export const CARRIED_RINGS = 8;
const partKey = (i: number) => `--fp-o-${i}`;
const ringKey = (i: number) => `--sun-s-${i}`;
const thousandths = (n: number) => Math.round(n * 1000) / 1000;
const carriedProperties = () => [
  ...Array.from({ length: CARRIED_PARTS }, (_, i) => partKey(i)),
  ...Array.from({ length: CARRIED_RINGS }, (_, i) => ringKey(i))
];

/**
 * What a navigation that has not finished is showing: the edge as drawn, and
 * how far each printed part has faded in and each ring opened, so the one
 * that replaces it can start from there. Read off the pseudo elements, which
 * are the only place that knows.
 */
function inFlight(doc: Document): { edge: number | null; carried: Record<string, string> } | null {
  const win = doc.defaultView;
  if (!win) return null;
  const root = doc.documentElement;
  /* A scrolled side has no field group to read; its travel is the whole
     field moving and the earlier rules already own it. */
  if (root.dataset.blindScroll) return null;
  const read = (pseudo: string) => win.getComputedStyle(root, pseudo);
  const px = (value: string) => {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : null;
  };
  const edge = px(read('::view-transition-group(field)').height);
  const carried: Record<string, string> = {};
  for (let i = 0; i < CARRIED_PARTS; i++) {
    if (px(read(`::view-transition-group(fp-b-${i})`).height) === null) continue;
    const opacity = Number(read(`::view-transition-new(fp-b-${i})`).opacity);
    if (Number.isFinite(opacity) && opacity < 1) carried[partKey(i)] = String(thousandths(opacity));
  }
  for (let i = 0; i < CARRIED_RINGS; i++) {
    if (px(read(`::view-transition-group(sun-b-${i})`).height) === null) continue;
    const scale = Number(read(`::view-transition-new(sun-b-${i})`).scale);
    if (Number.isFinite(scale) && scale < 1) carried[ringKey(i)] = String(thousandths(scale));
  }
  return edge === null && !Object.keys(carried).length ? null : { edge, carried };
}

/** The six a moving edge publishes. Exported so whoever publishes them can
    also give them back: a navigation's carry does it in `release`, and
    setup's own action does it when the screen is destroyed. */
export const VARIABLES = [
  '--blind-lead-from',
  '--blind-from',
  '--blind-to',
  '--blind-delta',
  '--blind-ease',
  '--part-travel'
];

/**
 * What one edge moving from `from` to `to` is worth, as the six custom
 * properties the stylesheet moves everything with.
 *
 * A navigation publishes them on the root, where a view transition's pseudo
 * elements are the only thing that can read them. Setup's step machine
 * publishes the same six on its own screen element instead: a step change is not a navigation, so it moves real elements
 * rather than photographs of them, and the arithmetic of how far and on
 * which curve is the same question either way. One owner, so the two can
 * never disagree about which way a part travels.
 */
export function blindVariables({
  from,
  to
}: {
  from: number;
  to: number;
}): Record<string, string> {
  const settle = blindSettle({ from, to });
  return {
    '--blind-from': `${from}px`,
    '--blind-to': `${to}px`,
    /* What the incoming content starts offset by, so it arrives with the
       edge rather than waiting under it: positive where the blind is
       closing, since the content starts where the taller field's edge was
       and travels up to its own place. */
    '--blind-delta': `${from - to}px`,
    '--blind-ease': settle.easing,
    /* Which way the things painted on the field leave and arrive: with the blind, so on a
       blind being pulled down the old text drops and the new comes from above, and on one
       being pulled up they both go the other way. */
    '--part-travel': `${to > from ? PART_TRAVEL : -PART_TRAVEL}px`
  };
}

/** Names one side's field and measures it. `skip` is the side already
    named, which can still be in the DOM when the incoming one is looked
    for. */
function name(doc: Document, side: 'a' | 'b', skip?: Side, options: CarryOptions = {}): Side {
  const fields = [...doc.querySelectorAll<HTMLElement>(FIELD)];
  const field = skip ? fields.find((el) => !skip.named.includes(el)) : fields[0];
  if (!field) return { height: 0, scrollTravel: 0, scrolled: false, named: [] };

  /* A scrolled field is already above the window. Naming its blind or
     printed parts would pull their off-screen captures into the transition.
     The visible side instead travels by its full height (app.css). */
  const region = doc.querySelector<HTMLElement>(REGION);
  const scrolled = (region?.scrollTop ?? 0) > 1 || (side === 'b' && !!options.restoring);
  if (scrolled) return { height: 0, scrollTravel: 0, scrolled: true, named: [] };
  const named: HTMLElement[] = [field];
  const box = field.getBoundingClientRect();
  const height = box.height;
  /* The field starts below the status bar; its bottom must reach the scroll
     viewport's top before the outgoing capture disappears. */
  const scrollTravel = height + Math.max(0, box.top - (region?.getBoundingClientRect().top ?? 0));
  /* Nest the blind under its named group so its larger snapshot
     keeps a clipping ancestor. Field parts fade in independent groups.
     Nesting them would let a departing title remain visible behind
     incoming content.

     Sun rings have their own clip and paint above the field and its
     parts. Keep them outside the field group to preserve that order.
     Use nearest to find the ancestor without naming it directly. */
  const take = (el: HTMLElement | null, as: string, nest = false) => {
    if (!el) return;
    el.style.viewTransitionName = as;
    if (nest) el.style.setProperty('view-transition-group', 'nearest');
    named.push(el);
  };

  /* Name the field as a container so its overflow clip survives promotion of its children. `components.css` suppresses the container's crossfade so the blind supplies the background.

     Skip the collapsed header's blind. It is 350px wide and inset 20px, so sharing its box would shift the other blind sideways. When a screen contributes no blind, the opposite blind closes to nothing. */
  if (height > 0) {
    field.style.viewTransitionName = FIELD_NAME;
    field.style.setProperty('view-transition-group', 'contain');
    const blind = field.querySelector<HTMLElement>(BLIND);
    /* The browser captures the blind without its ancestor's overflow clip, so a viewport-height blind briefly covers the whole screen. Keep enough pixels for the reveal on either side. Each side is captured before both heights are known, and clipping to the shorter side starves the reveal. The tallest measured field is 239px. Viewports below 360px shrink it further. */
    /* Never less than this side's own field, and its swell: setup's last
       step is 290px tall with a two-line title, and the capture cut it at
       260, so the blue ended 14px above the type printed on it for the first
       frames of the handover to Today. */
    const capture = Math.max(BLIND_CAPTURE_MAX, Math.ceil(height) + BLIND_CAPTURE_ROOM);
    /* Not on an outgoing blind that already clips itself to its edge (a gate's or setup's
       paint, stepBlind). The bound is written on the live element, and the outgoing side is
       still on screen while the browser photographs it and runs the update: on the unlock
       that was 85 to 800ms of the gate's pink standing 260px tall over the gate's own last
       line. The outgoing picture needs no more than its own edge: where the edge travels
       past it, the incoming blind, the same colour, is under the same clip. */
    const clipsItself = side === 'a' && !!blind && (doc.defaultView?.getComputedStyle(blind).clipPath ?? 'none') !== 'none';
    if (blind && !clipsItself) blind.style.clipPath = `inset(0 0 calc(100vh - ${capture}px) 0 round 0 0 var(--r-block) var(--r-block))`;
    take(blind, BLIND_NAME, true);
  }
  field.querySelectorAll<HTMLElement>(PART).forEach((el, i) => take(el, `fp-${side}-${i}`, true));
  if (!options.holdSun) {
    sunRingsIn(field).forEach((el, i) => {
      /* The field clips its sun at rest. Named, a ring is cut by the field's
         group instead - except while a scrolled side has switched that clip
         off, where the whole field arrives from above and a small field's
         sun (Settings': 175px of ring in 154px of field) hung 21 to 71px
         below the blue until the transition let go and cut it in one frame.
         The cut travels in the ring's own clip, which is in its
         capture and rides with it. */
      if (options.shareSun) {
        take(el, `sun-shared-${i}`);
        el.style.setProperty('view-transition-group', 'normal');
        el.style.setProperty('view-transition-class', 'sun-shared-ring');
      } else {
        const cut = Math.round((el.getBoundingClientRect?.().bottom ?? 0) - box.bottom);
        if (cut > 0) el.style.clipPath = `inset(50% 50% ${cut}px 0)`;
        take(el, `sun-${side}-${i}`, true);
      }
    });
  }

  return { height, scrollTravel, scrolled: false, named };
}

function release(side: Side) {
  for (const el of side.named) {
    el.style.viewTransitionName = '';
    el.style.removeProperty('view-transition-group');
    el.style.removeProperty('view-transition-class');
    if (el.style.clipPath) el.style.clipPath = '';
  }
}
