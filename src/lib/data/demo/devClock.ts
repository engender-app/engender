/* The demo bar's day offset, for development builds only. Moves the app's
   whole sense of "now" by whole calendar days, so a date-dependent screen can
   be looked at without reseeding the journal or changing the device clock.

   Date is replaced rather than each caller changed: the app reads the clock
   in a hundred places and a screen added tomorrow would otherwise miss the
   offset. The offset lives in localStorage and is read before the app starts
   (hooks.client.ts), so a change takes a reload, the way the jumps that need a
   boot already do. Web Workers keep the real clock.

   Nothing outside `__DEMO__ && !__PUBLIC_DEMO__` may import this module, which
   is what keeps it out of a release and the hosted demo (see devTools.test.ts
   and the bundle greps in verify-build.mjs and public-demo-check.mjs). */

export const DEV_CLOCK_KEY = 'engender-dev-clock-days';

/** The saved offset in days, 0 when none is saved or the value is not a whole number. */
export function readDevClockDays(storage: Pick<Storage, 'getItem'> = localStorage): number {
  const days = Number(storage.getItem(DEV_CLOCK_KEY));
  return Number.isInteger(days) ? days : 0;
}

/** Saves the offset, or forgets it at 0 so the real clock is back on the next load. */
export function saveDevClockDays(days: number, storage: Pick<Storage, 'setItem' | 'removeItem'> = localStorage): void {
  if (days === 0) storage.removeItem(DEV_CLOCK_KEY);
  else storage.setItem(DEV_CLOCK_KEY, String(days));
}

/** Installs the saved offset on `scope.Date`. Does nothing at 0. Returns what it
    did so the bar can show it and a test can undo it. */
export function installDevClock(
  storage: Pick<Storage, 'getItem'> = localStorage,
  scope: { Date: DateConstructor } = globalThis
): { days: number; restore: () => void } {
  const days = readDevClockDays(storage);
  if (days === 0) return { days, restore: () => {} };
  const RealDate = scope.Date;
  /* Calendar days, not 86 400 000 ms steps, so the time of day survives a DST change. */
  const shiftedNow = () => {
    const moved = new RealDate(RealDate.now());
    moved.setDate(moved.getDate() + days);
    return moved.getTime();
  };
  /* A proxy rather than a subclass: `Date()` without `new`, `instanceof Date` and the
     statics (UTC, parse) all keep working. */
  scope.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length === 0 ? [shiftedNow()] : args, newTarget),
    get: (target, key) => (key === 'now' ? shiftedNow : Reflect.get(target, key, target))
  });
  return { days, restore: () => { scope.Date = RealDate; } };
}
