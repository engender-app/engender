/* The current local day as something a screen can react to.

   `todayEpochDay()` reads only `new Date()`, so a `$derived(todayEpochDay())` or a `const
   today = todayEpochDay()` is computed once and never again: a screen left open over
   midnight kept yesterday's greeting, tiles and unlock checks until it was reloaded.
   Reading `currentDay()` inside a `$derived`, an `$effect` or a template does subscribe,
   and the subscription wakes at the next local midnight and whenever the page becomes
   visible again - a phone asleep over midnight fires its timer late or not at all, and the
   visibility change is what catches that. A visible page also notices a zone change or clock
   jump within a few seconds (a Warsaw to Auckland switch left Home on the old day).

   Reads outside any reactive context just return today. A write must read the day when it
   happens, so those keep calling `todayEpochDay()` inline rather than a captured value
   (tests/node/journal/today-capture.test.ts). */

import { createSubscriber } from 'svelte/reactivity';
import { msUntilNextLocalMidnight, todayEpochDay, zoneKey, zoneKeyFresh } from '../data/epochDay';

/** How often a visible page checks for a zone change or clock jump. The check is one
    Date read, so it can be frequent; a jump shows within this long. */
const WATCH_MS = 5000;

/** What the local day hangs on: the day itself and the zone it was read in, the name read
    fresh so a move between two zones on one offset is found here too. */
const dayKey = () => `${todayEpochDay()}|${zoneKeyFresh()}`;

/** Calls `update` at local midnight, when the page becomes visible, and when a visible page
    finds the day or zone offset changed under it (a zone change, a clock jump), then
    re-arms the midnight timer from the new clock. Returns the cleanup. */
export function startDayWatch(update: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  let key = dayKey();
  let armedFor = NaN;
  const arm = () => {
    const now = new Date();
    const wait = msUntilNextLocalMidnight(now);
    if (now.getTime() + wait === armedFor) return;
    armedFor = now.getTime() + wait;
    clearTimeout(timer);
    timer = setTimeout(() => {
      key = dayKey();
      update();
      armedFor = NaN;
      arm();
    }, wait);
  };
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    key = dayKey();
    update();
    arm();
  };
  const poll = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    arm(); // a jump inside the day still moves midnight
    const now = dayKey();
    if (now === key) return;
    key = now;
    update();
  }, WATCH_MS);
  arm();
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    clearTimeout(timer);
    clearInterval(poll);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

const subscribe = createSubscriber(startDayWatch);

/** Today's epoch day, re-read when the local day changes. */
export function currentDay(): number {
  subscribe();
  return todayEpochDay();
}

/** The zone the device is in, re-read when it changes. Read it beside any time of day that is
    formatted for display: the day number stays the same across a same-day zone change, so
    `currentDay()` alone would not wake it. */
export function currentZone(): string {
  subscribe();
  return zoneKey();
}
