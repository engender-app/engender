/* Keep the first frame until boot and the destination screen are ready.
   app.html keeps the mark still and crossfades the app over the same
   body background. Waiting for the destination avoids fading to an
   empty page while first-run navigation starts.

   Wait for held reads and three fast frames before fading. Android also
   waits for the arrivals those reads start, apart from the flag sun's
   entrance; on the web they play during the fade. The WebView's first
   GPU work can stall the transition.
   A cap covers a hidden tab or a device that never settles. answerSplash
   uses a timer so cleanup also runs when transitionend never fires. */

import { afterQuickFrames } from './motion/quickFrames';
import { isNative } from './platform';

/** Longer than the slowest handover in app.html. */
const REMOVE_AFTER_MS = 800;
/** The mark's own fade before a gate (app.html, `.is-leaving-mark`), and a frame more. */
const MARK_OUT_MS = 280;
const GATE = '[data-app-root] [data-gate-frame]';
/** The gate's edge travel (--dur-slow) and its settle, with room to spare. */
const GATE_ARRIVAL_MS = 700;
/** Three, because Home kept compiling pipelines over several frames after
    its reads answered (motion/quickFrames.ts says what counts as quick). */
const QUICK_FRAMES = 3;
const HOLD_CAP_MS = 2500;
/** The flag sun opens ring by ring for over a second, behind the content.
    The mark does not wait for it, so the rings finish in view. */
const UNHELD_ARRIVAL = '[data-flag-sun]';
const HELD_READS = '[data-app-root] [data-read-reserve-hold], [data-app-root] [data-gate-skeleton]';

/** Whether the first frame may hand over: boot has answered, and the
    layout is not between screens on the way to onboarding. */
export function splashMayLeave(bootStatus: string, redirecting: boolean): boolean {
  return bootStatus !== 'booting' && !redirecting;
}

export function answerSplash(doc: Document = document): void {
  const splash = doc.getElementById('splash');
  /* No first frame to cross with: the screen must not stay held under it. */
  if (!splash) {
    delete doc.documentElement.dataset.splash;
    return;
  }
  if (splash.classList.contains('is-answered')) return;
  splash.classList.add('is-answered');
  const view = doc.defaultView;
  if (view) whenSettled(doc, view, () => leave(doc, splash));
  else leave(doc, splash);
}

function leave(doc: Document, splash: HTMLElement): void {
  /* A gate makes its own entrance, so the two never share the screen: the mark fades off the
     ground first, with the gate shown under it at full opacity but held closed (screens.css,
     html[data-splash] .screen-gate), and only once the mark is gone does the field open from
     the top with the page riding its edge. A crossfade put the whole gate at its destination
     as one translucent layer, under a mark still leaving. */
  if (doc.querySelector(GATE)) {
    splash.classList.add('is-leaving-mark');
    doc.documentElement.dataset.splash = 'gate';
    setTimeout(() => {
      splash.remove();
      delete doc.documentElement.dataset.splash;
      doc.documentElement.dataset.gateArriving = '';
      setTimeout(() => delete doc.documentElement.dataset.gateArriving, GATE_ARRIVAL_MS);
    }, MARK_OUT_MS);
    return;
  }
  splash.classList.add('is-leaving');
  doc.documentElement.dataset.splash = 'leaving';
  setTimeout(() => {
    splash.remove();
    delete doc.documentElement.dataset.splash;
  }, REMOVE_AFTER_MS);
}

/** The first frame has been taken out. For a gate that is the moment its field starts to open
    (leave() sets data-gate-arriving in the same task), so the mark is gone and the gate is
    on its way in. */
export function splashRemoved(doc: Document): boolean {
  return !doc.getElementById('splash');
}

/** Resolves once `splashRemoved` (or after `capMs`, for a hidden tab that never hands over:
    the hold cap and the mark's fade). The Android gate waits on it before it fires
    Keystore's prompt, so the prompt does not open over the mark. It does not wait for the
    gate's opening to finish: the whole wait would be another 700ms on every cold start,
    where waiting only for the mark costs about 0.3s over firing at once. Polled rather
    than observed: a handover ends in a timer anyway, and this runs once per cold start. */
export function splashGone(doc: Document = document, capMs = HOLD_CAP_MS + MARK_OUT_MS): Promise<void> {
  return new Promise((resolve) => {
    const started = Date.now();
    const poll = () => {
      if (splashRemoved(doc) || Date.now() - started >= capMs) resolve();
      else setTimeout(poll, 40);
    };
    poll();
  });
}

/** The web lets the arrivals play as the screen fades in. Android waits
    for them: with a full Home its WebView dropped frames inside the fade
    when they overlapped it, gaps of 18 and 34 ms in 2 of 5 cold starts
    against 11 ms at most with the wait. */
function whenSettled(doc: Document, view: Window, go: () => void): void {
  const busy = isNative() ? () => stillArriving(doc) : () => !!doc.querySelector(HELD_READS);
  afterQuickFrames(view, go, { count: QUICK_FRAMES, capMs: HOLD_CAP_MS, busy });
}

/** A held read, or a finite animation still running on the screen; loops
    such as a skeleton's sweep never end, so they do not count, and neither
    does the flag sun's entrance. */
export function stillArriving(doc: Document): boolean {
  if (doc.querySelector(HELD_READS)) return true;
  const root = doc.querySelector('[data-app-root]');
  return !!root
    ?.getAnimations({ subtree: true })
    .some(
      (animation) =>
        animation.playState === 'running' &&
        animation.effect?.getComputedTiming().endTime !== Infinity &&
        !(animation.effect as KeyframeEffect | null)?.target?.closest(UNHELD_ARRIVAL)
    );
}
