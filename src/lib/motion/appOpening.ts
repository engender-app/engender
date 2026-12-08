/* Unlock is a layout state change rather than navigation. Wrap it in a view
   transition so carryBlind and app.css can move the short gate field down
   to the app's 175px field, carrying the gate title while Today's sun stays
   still. data-nav selects each screen's motion.

   Cold start has no outgoing screen. Showing a gate during a mid-session
   lock stays instant; see GateScreen.svelte. */

import { tick } from 'svelte';

import { CARRIED_RINGS, carryBlind, sunRingsIn } from './fieldBlind';
import { todaysSunScreen } from './flagSun';
import { endScreenArrival } from './reveal';
import { holdUntilPainted } from './paintHold';
import { BELOW } from './stepBlind';
import { EASE_OUT_CSS, isReducedMotion, motionDuration } from './tokens';
import { platform } from '../platform';

/** What app.css keys the pattern off, the way a navigation's does. */
const PATTERN = 'open';

/** An opening whose commit has not run yet, per document. Android answers the key and then
    opens the journal: two events that each end the gate as far as the drawn state knows,
    because the first is only published inside the transition. A second transition skipped
    the first, so the app cut in and the opening then replayed over the app itself. The
    later commit replaces the earlier one instead, and the one transition commits it. */
const pending = new WeakMap<Document, { commit: () => void; done: Promise<void> }>();

/** The opening on screen, per document, which a lock reads before it ends it. */
const running = new WeakMap<Document, ViewTransition>();

/** What a lock found of an opening it ended: the gate comes back from there. */
export interface InterruptedOpening {
  /** The field's edge as drawn, in px. */
  edge: number | null;
  /** How far the gate's page had faded, 1 to 0. */
  page: number;
  /** How far each of the gate's rings had closed, by its index in `sunRingsIn`; absent
      where it had not. */
  rings: Record<number, number>;
}
/** Per document, as `running` is: read by a lock, taken by the gate that lock mounts. */
const interrupted = new WeakMap<Document, InterruptedOpening>();


/**
 * Commits a state change that ends a gate, as a movement into the app.
 *
 * `commit` is called exactly once either way, so a browser without view
 * transitions - and a server, where there is no document at all - gets the
 * same state change without the animation, which is the same substitute
 * reduced motion asks for.
 *
 * Hands back a promise that settles when the opening is over, which is what
 * a caller holding "the app is opening" reads - the surfaces whose own reads
 * answer during it wait for that rather than arriving in a frame the browser
 * is not painting (see `ui.appOpening`). Nothing waits on it before the app
 * is open: `commit` has already run by then, which is what keeps "nothing
 * added delays a person typing a correct secret" true by construction.
 */
export function openApp(
  commit: () => void,
  doc: Document | undefined = globalThis.document
): Promise<void> {
  if (!doc?.startViewTransition) {
    commit();
    return Promise.resolve();
  }
  const waiting = pending.get(doc);
  if (waiting) {
    waiting.commit = commit;
    return waiting.done;
  }

  /* Before the old side is captured, and released when the transition is
     over: see $lib/motion/fieldBlind for why the name is handed over rather
     than written as a rule. */
  /* An unlock without disguise draws Today's own sun, at Today's size in Today's corner.
     Held, its rings stay unnamed on both sides and ride each side's blind capture, so the
     two photographs of the sun are the same picture in the same place and the field opens
     around one sun - rather than the gate's closing ring by ring while Today's opens. Read
     before the gate goes.

     Only where the unlock lands on a screen that draws that sun, though: the incoming blind
     paints over the gate's, so on Journal, Look back or the editor a held sun was gone on
     the opening's first frame and the field shrank plain. There the gate's rings are named
     and close outermost first, as they do when Today is left for one of those screens. A
     lock keeps the address it was taken on, so the address is the landing. */
  const holdSun =
    !!doc.querySelector('[data-gate-frame][data-gate-sun]') &&
    todaysSunScreen(doc.defaultView?.location.pathname) !== null;
  /* Reduced motion gives up the movement and keeps a crossfade, the app's substitute for
     every movement it drops: the settled gate into the settled app, once, as one picture over
     --dur-crossfade. With the blind carried and its durations clamped to 1ms, the field cut
     to Today's, Today's tab bar and wordmark stood on the gate's pad, and the root, screen and
     field-part fades that the clamp cannot reach ran one after another for about 200ms. So
     nothing is carried or named: app.css turns every name off under data-open-reduce. */
  const reduce = isReducedMotion(doc);
  const blind = reduce ? null : carryBlind(doc, { holdSun });
  const root = doc.documentElement;
  /* The colour the gate's field is painted, read before the commit can change it: a
     disguised gate is grey and the app it opens onto wears the flag. */
  const fromField = fieldColour(doc, doc.querySelector<HTMLElement>('[data-gate-frame] [data-field-blind]'));
  root.dataset.nav = PATTERN;
  if (reduce) root.dataset.openReduce = '';

  const opening = { commit, done: Promise.resolve() };
  pending.set(doc, opening);
  const transition = doc.startViewTransition(async () => {
    try {
      pending.delete(doc);
      opening.commit();
      /* The gate is gone and the app has mounted, so the new side can be
         measured where it will be drawn. Before the new capture, which is
         what this callback resolving hands the browser. */
      await tick();
    } finally {
      blind?.swap();
    }
    if (!blind) return;
    /* The field is one surface, so a field that changes colour on the way in changes it
       smoothly: the gate's colour stays under the incoming blind while that fades in over
       it (app.css, data-open-tint). As two photographs the new one was simply on top, so a
       disguised unlock turned the field from grey to the flag in one frame. */
    const toField = fieldColour(
      doc,
      [...doc.querySelectorAll<HTMLElement>('[data-field-blind]')].find((el) => el.style?.viewTransitionName === 'blind') ?? null
    );
    if (fromField && toField && fromField !== toField) {
      root.style.setProperty('--open-field-from', fromField);
      root.dataset.openTint = '';
    }
  });
  running.set(doc, transition);

  /* `ready` rejects too when the transition is skipped, and nothing reads it
     but this. */
  /* Held at its first frame until the WebView has painted it, as a navigation is
     (navigationTransition.ts): Today's first raster lands a few frames after `ready`, and
     the compositor ran the wordmark's fade on through it while the field and the pages,
     pinned to the main thread, stood still, so the word showed on the gate's field before
     anything else had moved. */
  /* Reduced motion's crossfade is held too: 120ms is about one late raster, and the whole of
     it could otherwise pass on frames the WebView never showed. */
  void transition.ready.then(() => {
    if (platform() === 'android') holdUntilPainted(doc);
  }, () => {});
  opening.done = transition.finished
    /* A transition superseded by another - a lock landing on the frame the
       app opened, which an immediate lock can genuinely do - rejects rather than
       resolves, and that is not a failure. Swallowed here for the reason the
       layout swallows a superseded navigation's: one unhandled rejection per
       aborted transition buries a real one, and the walkthrough fails a whole
       run on it. */
    .catch(() => {})
    .finally(() => {
      if (running.get(doc) === transition) running.delete(doc);
      delete root.dataset.nav;
      delete root.dataset.openTint;
      delete root.dataset.openReduce;
      root.style.removeProperty('--open-field-from');
      blind?.release();
      /* The screen has stopped moving, so anything that lands from here on
         is a change within it rather than part of it arriving. Said out loud
         because this arrival outlasts the arrival window by more than twice
         its length, and the boot marks a fresh one part-way through it when
         the journal finishes opening: without this the first panel to answer
         after the app opened appeared in a single frame (reveal.ts's
         `endScreenArrival`). */
      endScreenArrival();
    });
  return opening.done;
}

/**
 * Reads what an opening still running is showing, for a lock that is about to end it.
 *
 * A lock unmounts the app the opening is fading in, and the browser ends a transition whose
 * incoming elements have gone, so the opening stops on the next frame wherever it had got
 * to. The gate it locks onto was drawn at rest, so the gate's page, faded nearly out, came
 * back whole in one frame and the field's edge jumped 14px back to the gate's. Read here,
 * before the lock commits, the gate takes it (`takeInterruptedOpening`) and returns from
 * what was on screen. Nothing is read where no opening is running, which is every lock but
 * one that lands inside an unlock's first half second.
 */
export function interruptOpening(doc: Document | undefined = globalThis.document): void {
  if (!doc) return;
  interrupted.delete(doc);
  const win = doc.defaultView;
  if (!win || !running.has(doc) || doc.documentElement.dataset.nav !== PATTERN) return;
  const read = (pseudo: string) => win.getComputedStyle(doc.documentElement, pseudo);
  const number = (value: string) => {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : null;
  };
  const rings: Record<number, number> = {};
  for (let i = 0; i < CARRIED_RINGS; i++) {
    if (number(read(`::view-transition-group(sun-a-${i})`).height) === null) continue;
    const scale = number(read(`::view-transition-old(sun-a-${i})`).scale);
    if (scale !== null && scale < 1) rings[i] = scale;
  }
  const edge = number(read('::view-transition-group(field)').height);
  const page = Math.min(1, Math.max(0, number(read('::view-transition-old(screen)').opacity) ?? 1));
  /* Pseudo elements that answer nothing are a transition the browser has already ended
     (a page going hidden ends it), and then there is nothing on screen to return from: the
     gate arrives as any gate does. */
  if (edge === null && page === 1 && !Object.keys(rings).length) return;
  interrupted.set(doc, { edge, page, rings });
}

/** What `interruptOpening` read for this document, once. Every gate that mounts takes it,
    whether or not it uses it, so nothing a lock read outlives the gate it was read for. */
export function takeInterruptedOpening(doc: Document | undefined = globalThis.document): InterruptedOpening | null {
  if (!doc) return null;
  const taken = interrupted.get(doc) ?? null;
  interrupted.delete(doc);
  return taken;
}

/**
 * Brings a gate back from what an interrupted opening was showing: the page under the field
 * fades back in from how far it had faded, and any ring the opening had closed part way
 * opens again from there, both on --dur-fast. The field's edge is `blindEdge`'s, given
 * `from.edge` as where it starts.
 */
export function resumeFromOpening(frame: ParentNode, from: InterruptedOpening): void {
  const options = { duration: motionDuration('--dur-fast'), easing: EASE_OUT_CSS };
  if (from.page < 1) frame.querySelector<HTMLElement>(BELOW)?.animate({ opacity: [from.page, 1] }, options);
  sunRingsIn(frame).forEach((ring, i) => {
    if (i in from.rings) ring.animate({ scale: [from.rings[i], 1] }, options);
  });
}

/** A field paint's computed colour, or null where there is none to read. */
function fieldColour(doc: Document, paint: HTMLElement | null): string | null {
  if (!paint) return null;
  return doc.defaultView?.getComputedStyle(paint).backgroundColor || null;
}

/**
 * Commits a boot failure over the screen that was drawn while it booted, or a
 * retry leaving one.
 *
 * A cold start renders the route while the journal opens, so Today is on
 * screen by the time an open can fail, and the failure replaces it with the
 * notice alone; a retry puts the route back. As bare state changes those were
 * one screen gone and the other there in the same frame. This runs them as
 * the tabs' fade-through instead: one screen settles out, the other comes in,
 * and the notice, which is outside the named screen, crossfades in the root
 * group.
 */
export function crossBootFailure(
  commit: () => void,
  doc: Document | undefined = globalThis.document
): Promise<void> {
  if (!doc?.startViewTransition) {
    commit();
    return Promise.resolve();
  }
  const root = doc.documentElement;
  root.dataset.nav = 'fade-through';
  const transition = doc.startViewTransition(async () => {
    commit();
    await tick();
  });
  /* Superseded rejects rather than resolves, as for openApp above, `ready`
     included. */
  void transition.ready.catch(() => {});
  return transition.finished.catch(() => {}).finally(() => {
    delete root.dataset.nav;
  });
}
