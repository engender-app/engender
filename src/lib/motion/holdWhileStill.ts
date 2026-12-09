/* Pause CSS glance and blink animations inside identical-keyframe holds.
   Save the start time and restore it to resume in phase. stillHolds.ts
   supplies hold timing. Once Web Animations controls playback, Chromium
   stops applying CSS animation-play-state, so this module handles gaze too.

   Gaze pauses only the glance, and an overlay's arrived scrim
   (coverLoops.ts) both clocks, each where it stands. Home at rest
   (homeAmbient.ts) holds both too, but only at their next still pose: a
   blink or a saccade in progress finishes first, so a face never freezes
   half shut. Resume moves the clock origins by the held duration. Reduced
   motion cancels the CSS animations, and new handles are picked up when
   motion returns. Rows attach one controller per live face, including faces
   added later. */

import type { Attachment } from 'svelte/attachments';
import { isDoorActive } from '../navigation/doorActivity';
import { isBehindCover, onCoverChange, ownLoop } from './coverLoops';
import { isMoving, movingWindows, untilNextWindow, untilWindowEnds, type MovingWindow } from './stillHolds';

const NAMES = new Set(['face-glance', 'face-blink']);

/* Resume this long before a window and pause this long after it: the value is
   flat there, so the cost is a frame, and it absorbs a timer that fires late. */
const MARGIN_MS = 40;

type Tracked = {
  animation: CSSAnimation;
  windows: MovingWindow[];
  /** The timeline time the animation's iteration clock counts from. */
  origin: number;
  /** The time frozen by the row's gaze, a cover or Home at rest. */
  heldAt: number | null;
  /** Home at rest holds until a touch; a cover or the row's gaze until it lifts. */
  heldBy: 'rest' | 'cover' | 'gaze' | null;
  /** Whether this controller has it paused. */
  paused: boolean;
  timer: ReturnType<typeof setTimeout> | null;
};

const KEYFRAME_META = new Set(['offset', 'computedOffset', 'easing', 'composite']);

function windowsOf(animation: CSSAnimation): MovingWindow[] {
  const keyframes = (animation.effect as KeyframeEffect).getKeyframes();
  return movingWindows(
    keyframes.map((keyframe) => ({
      offset: (keyframe.computedOffset ?? keyframe.offset ?? 0) as number,
      value: JSON.stringify(Object.entries(keyframe).filter(([key]) => !KEYFRAME_META.has(key)))
    }))
  );
}

/* The document timeline's clock, read now rather than at the last frame:
   `document.timeline.currentTime` is the last frame's time, stale by up to
   a frame inside a timer, while performance.now() counts from the same
   origin and is current. */
const now = () => performance.now();

/** Runs the pause-while-still controller for one alive face; returns its
    teardown. */
function holdFaceWhileStill(face: SVGSVGElement, home: HTMLElement | null): () => void {
  const tracked = new Map<CSSAnimation, Tracked>();
  let stopped = false;
  let frame: number | null = null;

  /* What the steps ask of an animation is answered without a style recalc. A CSS
     animation's playState, like the face's getAnimations(), brings the document's style up
     to date first, and the steps run on timers whenever a hold starts or ends. A cancelled
     animation has no current time: one whose element left the document is cancelled at
     once, and one whose animation-name went is cancelled at the next recalc, landing over
     whatever a step did meanwhile. A running one has a start time; paused, by this
     controller or by the gaze's animation-play-state, it has none. */
  const live = (animation: CSSAnimation) => animation.currentTime !== null;
  const isPaused = (entry: Tracked) => entry.paused || entry.animation.startTime === null;
  const pause = (entry: Tracked, at: number) => {
    entry.animation.pause();
    entry.animation.currentTime = at;
    entry.paused = true;
  };
  const resume = (entry: Tracked) => {
    entry.animation.startTime = entry.origin;
    entry.paused = false;
  };

  const timing = (animation: CSSAnimation) => {
    const computed = animation.effect!.getComputedTiming();
    return { duration: Number(computed.duration), delay: Number(animation.effect!.getTiming().delay ?? 0) };
  };

  /* What holds a clock where it stands right now, if anything. */
  const standingHold = (entry: Tracked): 'cover' | 'gaze' | null =>
    isBehindCover(face) ? 'cover'
      : entry.animation.animationName === 'face-glance' && face.classList.contains('is-held') ? 'gaze'
      : null;
  const atRest = () => home?.dataset.homeAmbient === 'still';

  function hold(entry: Tracked, by: 'rest' | 'cover' | 'gaze', at?: number) {
    const { animation } = entry;
    if (entry.heldAt === null) {
      /* Where the running glance is now, not where this controller last
         paused it: a glance already paused inside a hold has a current time
         frozen at the start of that hold, and resuming from there would
         move its phase on by the whole hold as well as by the gaze. */
      entry.heldAt = at ?? (!isPaused(entry) && typeof animation.currentTime === 'number'
        ? animation.currentTime
        : now() - entry.origin);
      pause(entry, entry.heldAt);
    }
    entry.heldBy = by;
  }

  function step(entry: Tracked) {
    entry.timer = null;
    if (stopped) return;
    const { animation } = entry;
    if (!live(animation)) {
      tracked.delete(animation);
      return;
    }
    const standing = standingHold(entry);
    if (standing) {
      hold(entry, standing);
      return; // released by the gaze or cover observer
    }
    if (entry.heldAt !== null) {
      if (entry.heldBy === 'rest' && atRest()) return; // released by Home's observer
      entry.origin = now() - entry.heldAt;
      entry.heldAt = null;
      entry.heldBy = null;
      resume(entry);
    }
    const { duration, delay } = timing(animation);
    if (!(duration > 0)) return;
    const elapsed = now() - entry.origin;
    if (isMoving(elapsed, duration, delay, entry.windows, MARGIN_MS)) {
      if (isPaused(entry)) resume(entry);
      entry.timer = setTimeout(() => step(entry), untilWindowEnds(elapsed, duration, delay, entry.windows, MARGIN_MS) + 1);
    } else if (atRest()) {
      /* A still pose: Home at rest keeps it until the next touch. */
      hold(entry, 'rest', elapsed);
    } else {
      /* Paused at the exact time it would show now, inside the hold. */
      if (!isPaused(entry)) pause(entry, elapsed);
      entry.timer = setTimeout(() => step(entry), untilNextWindow(elapsed, duration, delay, entry.windows, MARGIN_MS));
    }
  }

  async function track(animation: CSSAnimation) {
    if (stopped || tracked.has(animation)) return;
    await animation.ready.catch(() => undefined);
    if (stopped || tracked.has(animation) || !live(animation) || animation.startTime === null) return;
    const entry: Tracked = {
      animation,
      windows: windowsOf(animation),
      origin: animation.startTime as number,
      heldAt: null,
      heldBy: null,
      paused: false,
      timer: null
    };
    ownLoop(animation);
    tracked.set(animation, entry);
    step(entry);
  }

  const scan = () => {
    if (stopped) return;
    for (const animation of face.getAnimations({ subtree: true })) {
      if (animation instanceof CSSAnimation && NAMES.has(animation.animationName)) void track(animation);
    }
  };
  const scheduleScan = () => {
    if (stopped || frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      scan();
    });
  };

  /* Gaze holds only the glance. A cover and Home at rest hold both clocks. */
  const onHold = () => {
    for (const entry of tracked.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      step(entry);
    }
    scan();
  };
  const classes = new MutationObserver(onHold);
  classes.observe(face, { attributes: true, attributeFilter: ['class'] });
  const ambient = home ? new MutationObserver(onHold) : null;
  if (home) ambient?.observe(home, { attributes: true, attributeFilter: ['data-home-ambient'] });
  const unwatchCover = onCoverChange(onHold);

  /* Motion preference changes add or remove the animations themselves. */
  const motion = new MutationObserver(scheduleScan);
  motion.observe(document.documentElement, { attributes: true, attributeFilter: ['data-a11y-motion'] });
  const media = matchMedia('(prefers-reduced-motion: reduce)');
  const onMedia = scheduleScan;
  media.addEventListener('change', onMedia);

  /* The CSS animations exist once the face's style has been computed. */
  scheduleScan();

  return () => {
    stopped = true;
    if (frame !== null) cancelAnimationFrame(frame);
    classes.disconnect();
    ambient?.disconnect();
    unwatchCover();
    motion.disconnect();
    media.removeEventListener('change', onMedia);
    for (const entry of tracked.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    tracked.clear();
  };
}

const FACE = 'svg.mood-face.is-alive';

/** Every alive face inside the row this is attached to, including faces that
    appear in it later. */
export const holdFacesWhileStill: Attachment<HTMLElement> = (row) => {
  const faces = new Map<SVGSVGElement, () => void>();
  const home = row.closest<HTMLElement>('[data-home-ambient]');
  const sync = () => {
    const present = new Set(isDoorActive(row) ? row.querySelectorAll<SVGSVGElement>(FACE) : []);
    for (const face of present) if (!faces.has(face)) faces.set(face, holdFaceWhileStill(face, home));
    for (const [face, stop] of faces) {
      if (!present.has(face)) {
        stop();
        faces.delete(face);
      }
    }
  };
  sync();
  const children = new MutationObserver(sync);
  children.observe(row, { childList: true, subtree: true });
  const door = row.closest('[data-retained-door]');
  const activity = door ? new MutationObserver(sync) : null;
  if (door) activity?.observe(door, { attributes: true, attributeFilter: ['data-retained-active'] });
  return () => {
    children.disconnect();
    activity?.disconnect();
    for (const stop of faces.values()) stop();
    faces.clear();
  };
};
