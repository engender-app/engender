/* Unlock is a layout state change rather than navigation. Wrap it in a view
   transition so carryBlind and app.css can move the short gate field down
   to the app's 175px field, carrying the gate title while Today's sun stays
   still. data-nav selects each screen's motion.

   Cold start has no outgoing screen. Showing a gate during a mid-session
   lock stays instant; see GateScreen.svelte. */

import { tick } from 'svelte';

import { carryBlind } from './fieldBlind';
import { endScreenArrival } from './reveal';
import { holdUntilPainted } from './paintHold';
import { isReducedMotion } from './tokens';
import { platform } from '../platform';

/** What app.css keys the pattern off, the way a navigation's does. */
const PATTERN = 'open';

/** The screens whose field draws the gate's sun in the gate's corner at the gate's size:
    Today's, and Settings', which shares it (navigationTransition's `shareSun`). */
const SUN_ROUTES = new Set(['/', '/settings']);

/** An opening whose commit has not run yet, per document. Android answers the key and then
    opens the journal: two events that each end the gate as far as the drawn state knows,
    because the first is only published inside the transition. A second transition skipped
    the first, so the app cut in and the opening then replayed over the app itself. The
    later commit replaces the earlier one instead, and the one transition commits it. */
const pending = new WeakMap<Document, { commit: () => void; done: Promise<void> }>();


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
    SUN_ROUTES.has(doc.defaultView?.location.pathname ?? '');
  const blind = carryBlind(doc, { holdSun });
  const root = doc.documentElement;
  root.dataset.nav = PATTERN;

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
      blind.swap();
    }
  });

  /* `ready` rejects too when the transition is skipped, and nothing reads it
     but this. */
  /* Held at its first frame until the WebView has painted it, as a navigation is
     (navigationTransition.ts): Today's first raster lands a few frames after `ready`, and
     the compositor ran the wordmark's fade on through it while the field and the pages,
     pinned to the main thread, stood still, so the word showed on the gate's field before
     anything else had moved. */
  void transition.ready.then(() => {
    if (platform() === 'android' && !isReducedMotion()) holdUntilPainted(doc);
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
      delete root.dataset.nav;
      blind.release();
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
