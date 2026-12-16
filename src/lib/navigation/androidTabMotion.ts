import type { OnNavigate } from '$app/navigation';
import { ACTIVE_DOOR_CONTENT } from './doorActivity';

import { blindSettle } from '#lib/motion/blindSettle.ts';
import { EASE_OUT_CSS, NIL_OPACITY, motionDuration } from '#lib/motion/tokens.ts';
import { dropOutgoingScreens } from '#lib/motion/outgoingScreen.ts';
import { restoreScroll } from './scroll-region';
import { ui } from '#lib/stores/ui.svelte.ts';
import { beginTabArrival, endTabArrival, playAfterPaint } from '#lib/motion/screenArrival.ts';

const FIELD = `:is([data-screen-field], [data-home-field])${ACTIVE_DOOR_CONTENT}`;
const SCREEN = `[data-app-scroll-region] .screen${ACTIVE_DOOR_CONTENT}`;
let finishCurrent: (complete?: Promise<void>) => () => void = () => () => {};
let holdCurrent: (successor: Promise<void>) => void = () => {};

export function finishAndroidTab(complete?: Promise<void>): () => void {
  return finishCurrent(complete);
}

/* A navigation that starts while a tab is leaving reaches onNavigate, and so
   finishAndroidTab, only once its route has loaded. A tab is preloaded and
   lands within a frame or two, but a deep link such as Home's gear took
   ~240ms on a CI runner, long enough for the fade to end and release the
   superseded route, which then painted for five frames before the deep
   link replaced it. So the faded route waits for the newer navigation's
   onNavigate, or for that navigation to end without one. */
export function holdAndroidTab(navigation: { to: unknown; complete: Promise<void> }): void {
  if (navigation.to) holdCurrent(navigation.complete);
}

function bodyOf(screen: HTMLElement, field: HTMLElement | null): HTMLElement[] {
  return [...screen.children].flatMap((child) => {
    if (!(child instanceof HTMLElement) || child === field) return [];
    return child.contains(field) ? bodyOf(child, field) : [child];
  });
}

function animateIn(fromHeight: number, to: URL, type: string): Promise<void> | void {
  dropOutgoingScreens();
  restoreScroll(to, type);

  const field = document.querySelector<HTMLElement>(FIELD);
  const screen = field?.closest<HTMLElement>('.screen') ?? document.querySelector<HTMLElement>(SCREEN);
  if (!screen) return;

  const animations: Animation[] = [];
  function animate(element: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const animation = element.animate(frames, options);
    animations.push(animation);
    return animation;
  }

  const duration = motionDuration('--dur-slow');
  beginTabArrival();
  const toHeight = field?.getBoundingClientRect().height ?? 0;
  const delta = fromHeight - toHeight;
  const fade = motionDuration('--dur-med');
  for (const child of bodyOf(screen, field ?? null)) {
    animate(child,
      [{ opacity: 0.35, translate: `0 ${delta}px` }, { opacity: 1, translate: '0 0' }],
      { duration: fade, easing: EASE_OUT_CSS }
    );
  }

  if (!field || !field.querySelector('[data-field-blind]')) {
    playAfterPaint(screen, animations);
    return;
  }

  const settle = blindSettle({ from: fromHeight, to: toHeight });
  const height = Math.max(fromHeight, toHeight) + settle.overshoot;
  field.style.setProperty('--tab-bridge-height', `${height}px`);
  field.classList.add('is-tab-bridging');

  const easing = settle.easing.startsWith('linear(')
    ? settle.easing
    : getComputedStyle(document.documentElement).getPropertyValue(
        settle.easing.includes('soft') ? '--ease-out-soft' : '--ease-out'
      ).trim();
  const edge = animate(field,
    [{ translate: `0 ${delta}px` }, { translate: '0 0' }],
    { duration, easing }
  );

  for (const part of field.querySelectorAll<HTMLElement>('[data-field-part]')) {
    animate(part, [{ opacity: NIL_OPACITY }, { opacity: 1 }], {
      duration: motionDuration('--dur-fast'),
      delay: motionDuration('--dur-fast'),
      fill: 'backwards'
    });
  }
  field.querySelectorAll<HTMLElement>('[data-flag-sun] > i').forEach((ring, index) => {
    animate(ring, [{ scale: 0 }, { scale: 1 }], {
      duration: motionDuration('--dur-sun-open'),
      delay: index * 30,
      easing: EASE_OUT_CSS,
      fill: 'backwards'
    });
  });
  playAfterPaint(screen, animations);

  return edge.finished.then(() => {}, () => {}).finally(() => {
    field.classList.remove('is-tab-bridging');
    field.style.removeProperty('--tab-bridge-height');
  });
}

export function animateAndroidTab(
  navigation: OnNavigate,
  releasePrevious = finishCurrent(navigation.complete)
): Promise<void> {
  ui.tabMoving = true;
  const outgoing: Animation[] = [];
  let releaseNavigation = () => {};
  const finish = (complete?: Promise<void>) => {
    const departing = outgoing.splice(0);
    const cancel = () => { for (const animation of departing) animation.cancel(); };
    if (complete) {
      /* Hold the visible opacity for the successor's fade or snapshot.
         Cancelling now would restore full ink between rapid taps. */
      for (const animation of departing) animation.pause();
      void complete.then(cancel, cancel);
    } else cancel();
    if (!complete) releaseNavigation();
    if (finishCurrent === finish) {
      endTabArrival();
      ui.tabMoving = false;
      finishCurrent = () => () => {};
      holdCurrent = () => {};
    }
    return releaseNavigation;
  };
  finishCurrent = finish;
  let held = false;
  let faded: Promise<unknown> = Promise.resolve();
  holdCurrent = (successor) => {
    held = true;
    const resume = () => faded.then(() => { if (finishCurrent === finish) releaseNavigation(); });
    void successor.then(resume, resume);
  };
  const fromField = document.querySelector<HTMLElement>(FIELD);
  const fromHeight = fromField
    ? fromField.getBoundingClientRect().height + parseFloat(getComputedStyle(fromField).translate.split(' ')[1] ?? '0')
    : 0;
  const screen = fromField?.closest<HTMLElement>('.screen') ?? document.querySelector<HTMLElement>(SCREEN);
  if (screen) {
    /* Keep the live page until its content has left. The blind stays solid
       for the incoming field's bridge; no journal copy outlives a gate. */
    const blind = fromField?.querySelector<HTMLElement>('[data-field-blind]') ?? null;
    const content = bodyOf(screen, blind);
    for (const element of content) {
      outgoing.push(element.animate([{ opacity: getComputedStyle(element).opacity }, { opacity: 0 }], {
        duration: motionDuration('--dur-fast'),
        easing: EASE_OUT_CSS,
        fill: 'forwards'
      }));
    }
    const style = getComputedStyle(document.documentElement);
    blind?.querySelectorAll<HTMLElement>('[data-flag-sun] > i').forEach((ring, index) => {
      outgoing.push(ring.animate([{ scale: getComputedStyle(ring).scale }, { scale: 0 }], {
        duration: motionDuration('--dur-fast'),
        delay: index * parseFloat(style.getPropertyValue('--stagger-ring')),
        easing: style.getPropertyValue('--ease-in-out').trim(),
        fill: 'forwards'
      }));
    });
  }
  return new Promise((resolve) => {
    releaseNavigation = () => { releasePrevious(); resolve(); };
    faded = Promise.all(outgoing.map((animation) => animation.finished.catch(() => {})));
    void faded.then(() => { if (!held) releaseNavigation(); });
    void navigation.complete.then(() => {
      for (const animation of outgoing) animation.cancel();
      if (finishCurrent === finish && navigation.to) return animateIn(fromHeight, navigation.to.url, navigation.type);
    }).then(() => finish(), () => finish());
  });
}
