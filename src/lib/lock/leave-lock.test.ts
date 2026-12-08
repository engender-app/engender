/* Lock timing at the seam watchLock() hands its leave events to, with a fake clock and a
   fake document, since the node tier has neither a page to hide nor a minute to wait. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from 'vitest';
import type { LockAfter } from '../data/prefs/catalogue.ts';
import { watchLeave } from './leave-lock.ts';

function harness(lockAfter: LockAfter, { android = false, withLifecycle = true } = {}) {
  let clock = 1_000_000;
  let mono = 5_000;
  let locks = 0;
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const lifecycle = new EventTarget();
  const timing = { value: lockAfter };
  const native: { __lockOnLeaveFromNative?: (ownScreen?: boolean, elapsed?: number) => void; __lockOnReturnFromNative?: (elapsed?: number) => void } = {};
  const stop = watchLeave({
    page,
    lifecycle: withLifecycle ? lifecycle : undefined,
    native: android ? native : undefined,
    lockAfter: () => timing.value,
    lock: () => void locks++,
    now: () => clock,
    monotonic: () => mono
  });
  const show = (state: DocumentVisibilityState) => {
    page.visibilityState = state;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  return {
    timing,
    history: (type: string, persisted = true) => lifecycle.dispatchEvent(Object.assign(new Event(type), { persisted })),
    stop,
    locks: () => locks,
    hide: () => show('hidden'),
    reveal: () => show('visible'),
    nativeLeave: () => native.__lockOnLeaveFromNative?.(),
    ownScreenLeave: () => native.__lockOnLeaveFromNative?.(true),
    nativeReturn: () => native.__lockOnReturnFromNative?.(),
    wait: (ms: number) => void ((clock += ms), (mono += ms)),
    setClock: (ms: number) => void (clock = ms),
    /** Android's elapsed realtime, which the user cannot set. */
    nativeReturnAt: (elapsed: number) => native.__lockOnReturnFromNative?.(elapsed),
    nativeLeaveAt: (elapsed: number) => native.__lockOnLeaveFromNative?.(false, elapsed)
  };
}

test('immediately locks the moment the page is hidden, before anything comes back', () => {
  const app = harness('immediately');
  app.hide();
  expect(app.locks()).toBe(1);
});

test('native Recents counts an absence while the document stays visible', () => {
  const app = harness('one-minute', { android: true });
  app.nativeLeave();
  app.wait(59_000);
  app.nativeReturn();
  expect(app.locks()).toBe(0);
  app.nativeLeave();
  app.wait(61_000);
  expect(app.locks()).toBe(0);
  app.nativeReturn();
  expect(app.locks()).toBe(1);
});

test('native Recents follows Immediately, five minutes and restart', () => {
  const immediate = harness('immediately', { android: true });
  immediate.nativeLeave();
  expect(immediate.locks()).toBe(1);
  for (const timing of ['five-minutes', 'restart'] as const) {
    const app = harness(timing, { android: true });
    app.nativeLeave();
    app.wait(301_000);
    app.nativeReturn();
    expect(app.locks()).toBe(timing === 'restart' ? 0 : 1);
  }
});

test('on Android a hidden page is not a leave: the activity says when the app left', () => {
  /* A picker, the camera and a permission dialog all cover the WebView and
     hide the page without the person leaving the app. Only the activity can
     tell those apart from Home or Recents (MainActivity's own-system-UI
     window), so on Android the page's visibility decides nothing. */
  const app = harness('immediately', { android: true });
  app.hide();
  app.reveal();
  expect(app.locks()).toBe(0);
  app.nativeLeave();
  expect(app.locks()).toBe(1);
});

test('under immediately, a screen the app opened itself is a minute of grace, not a lock', () => {
  /* A photo picker, the camera, a folder picker or a permission dialog. The
     activity cannot see Home or Recents pressed on a screen it does not own,
     so the time spent there still counts: a picker left open for longer
     than a minute is treated as the person having gone. */
  const app = harness('immediately', { android: true });
  app.ownScreenLeave();
  expect(app.locks()).toBe(0);
  app.wait(59_000);
  app.nativeReturn();
  expect(app.locks()).toBe(0);
  app.ownScreenLeave();
  app.wait(61_000);
  app.nativeReturn();
  expect(app.locks()).toBe(1);
});

test('a real leave from inside one of the app\'s own screens still locks at once', () => {
  /* The screen going off while a picker is up reaches the activity, and is
     leaving whatever is on top. */
  const app = harness('immediately', { android: true });
  app.ownScreenLeave();
  app.nativeLeave();
  expect(app.locks()).toBe(1);
});

test('the timed choices count time on the app\'s own screens like any other absence', () => {
  const app = harness('five-minutes', { android: true });
  app.ownScreenLeave();
  app.wait(4 * 60_000);
  app.nativeReturn();
  expect(app.locks()).toBe(0);
  app.ownScreenLeave();
  app.wait(5 * 60_000 + 1_000);
  app.nativeReturn();
  expect(app.locks()).toBe(1);
});

test('the grace ends with the return, so the next leave is judged on its own', () => {
  const app = harness('immediately', { android: true });
  app.ownScreenLeave();
  app.nativeReturn();
  app.nativeLeave();
  expect(app.locks()).toBe(1);
});

test('stopping removes native leave and return hooks', () => {
  const app = harness('immediately', { android: true });
  app.stop();
  app.nativeLeave();
  expect(app.locks()).toBe(0);
});

test('after a minute, 59 seconds away does not lock', () => {
  const app = harness('one-minute');
  app.hide();
  app.wait(59_000);
  app.reveal();
  expect(app.locks()).toBe(0);
});

test('after a minute, 61 seconds away locks on the way back, not while hidden', () => {
  const app = harness('one-minute');
  app.hide();
  app.wait(61_000);
  expect(app.locks()).toBe(0);
  app.reveal();
  expect(app.locks()).toBe(1);
});

test('after five minutes counts five minutes, not one', () => {
  const app = harness('five-minutes');
  app.hide();
  app.wait(4 * 60_000);
  app.reveal();
  expect(app.locks()).toBe(0);
  app.hide();
  app.wait(5 * 60_000 + 1_000);
  app.reveal();
  expect(app.locks()).toBe(1);
});

test('only on a restart never locks mid-session, however long it was away', () => {
  const app = harness('restart');
  app.hide();
  app.wait(24 * 60 * 60_000);
  app.reveal();
  expect(app.locks()).toBe(0);
});

test('each absence is counted on its own, so short trips do not add up', () => {
  const app = harness('one-minute');
  for (let trip = 0; trip < 3; trip++) {
    app.hide();
    app.wait(40_000);
    app.reveal();
  }
  expect(app.locks()).toBe(0);
});

test('the timing is read on the way back, so a change made elsewhere applies at once', () => {
  const app = harness('restart');
  app.hide();
  app.wait(90_000);
  app.timing.value = 'one-minute';
  app.reveal();
  expect(app.locks()).toBe(1);
});

test('a clock turned back while away counts as too long rather than no time at all', () => {
  /* Wall-clock rather than a monotonic one because a suspended WebView's
     monotonic clock can stop with the device, and the check on return is
     the only one there is. The price is a clock that can be moved, and
     moving it back must not be a way to skip the lock. */
  const app = harness('five-minutes');
  app.hide();
  app.setClock(0);
  app.reveal();
  expect(app.locks()).toBe(1);
});

test('a return with no absence recorded does not lock', () => {
  const app = harness('one-minute');
  app.reveal();
  expect(app.locks()).toBe(0);
});

test('stopping removes the listener', () => {
  const app = harness('immediately');
  app.stop();
  app.hide();
  expect(app.locks()).toBe(0);
});

test('focus leaving a still-visible window is not a leave: watchLock has no blur listener', () => {
  /* The desktop half of the acceptance: clicking another window beside the
     diary used to lock it. visibilitychange does not fire for that, so the
     whole guarantee is that nothing listens for focus loss any more. A
     source read, because the node tier cannot mount the Svelte store that
     owns the listeners. */
  const source = readFileSync(fileURLToPath(new URL('../stores/lock.svelte.ts', import.meta.url)), 'utf8');
  expect(source).not.toMatch(/['"]blur['"]/);
  expect(source).not.toMatch(/['"]focusout['"]/);
});


test('persisted history restoration checks elapsed leave policy before visibility returns', () => {
  const app = harness('one-minute');
  app.history('pagehide');
  app.wait(61_000);
  app.history('pageshow');
  expect(app.locks()).toBe(1);
  app.reveal();
  expect(app.locks()).toBe(1);
});

test('persisted history follows immediate and restart policies without changing native ownership', () => {
  const immediate = harness('immediately');
  immediate.history('pagehide');
  expect(immediate.locks()).toBe(1);
  const restart = harness('restart');
  restart.history('pagehide'); restart.wait(600_000); restart.history('pageshow');
  expect(restart.locks()).toBe(0);
  const native = harness('immediately', { android: true });
  native.history('pagehide'); native.history('pageshow');
  expect(native.locks()).toBe(0);
  immediate.stop(); immediate.history('pagehide');
  expect(immediate.locks()).toBe(1);
});


test('ordinary history events do not create or consume an absence', () => {
  const immediate = harness('immediately');
  immediate.history('pagehide', false);
  expect(immediate.locks()).toBe(0);
  const app = harness('one-minute');
  app.hide();
  app.wait(61_000);
  app.history('pageshow', false);
  expect(app.locks()).toBe(0);
  app.history('pageshow');
  expect(app.locks()).toBe(1);
});

test('a disposed history watcher cannot lock on a later return', () => {
  const app = harness('one-minute');
  app.hide();
  app.stop();
  app.wait(61_000);
  app.history('pageshow');
  expect(app.locks()).toBe(0);
});

test('restart remains unlocked when the clock moves backwards during an absence', () => {
  const app = harness('restart');
  app.hide();
  app.setClock(0);
  app.reveal();
  expect(app.locks()).toBe(0);
});

test('visibility watching and disposal need no history target', () => {
  const app = harness('one-minute', { withLifecycle: false });
  app.hide();
  app.wait(60_000);
  app.reveal();
  expect(app.locks()).toBe(1);
  app.hide();
  app.stop();
  app.wait(60_000);
  app.reveal();
  expect(app.locks()).toBe(1);
});

test.each(['own-first', 'real-first'] as const)('mixed native leaves lose own-screen grace: %s', (order) => {
  const app = harness('five-minutes', { android: true });
  if (order === 'own-first') { app.ownScreenLeave(); app.nativeLeave(); }
  else { app.nativeLeave(); app.ownScreenLeave(); }
  app.timing.value = 'immediately';
  app.wait(10_000);
  app.nativeReturn();
  expect(app.locks()).toBe(1);
});

test('successive own-screen leaves keep grace and preserve the first leave time', () => {
  const app = harness('immediately', { android: true });
  app.ownScreenLeave();
  app.wait(30_000);
  app.ownScreenLeave();
  app.nativeReturn();
  expect(app.locks()).toBe(0);
  app.ownScreenLeave();
  app.wait(59_000);
  app.ownScreenLeave();
  app.wait(1000);
  app.nativeReturn();
  expect(app.locks()).toBe(1);
});

/* Android covers its window on the way out when a leave locks at once, and the page takes
   the cover off after every return the activity reports, once the lock for that return has
   been decided. */
test('tells the page about every native return, after the lock has been decided', () => {
  let clock = 1_000_000;
  const events: string[] = [];
  const native: { __lockOnLeaveFromNative?: (ownScreen?: boolean) => void; __lockOnReturnFromNative?: () => void } = {};
  watchLeave({
    page: Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState }),
    native,
    lockAfter: () => 'one-minute',
    lock: () => void events.push('lock'),
    returned: () => void events.push('returned'),
    now: () => clock
  });
  native.__lockOnLeaveFromNative?.();
  clock += 61_000;
  native.__lockOnReturnFromNative?.();
  native.__lockOnReturnFromNative?.();
  expect(events).toEqual(['lock', 'returned', 'returned']);
});

test.each(['one-minute', 'five-minutes'] as const)(
  '%s still locks when the wall clock is set back by less than the absence',
  (timing) => {
    const limit = timing === 'one-minute' ? 60_000 : 300_000;
    const app = harness(timing);
    app.hide();
    app.wait(limit + 43_000);
    app.setClock(1_000_000 + limit - 27_000);
    app.reveal();
    expect(app.locks()).toBe(1);
  }
);

test('on Android the activity\'s elapsed realtime decides, whatever the wall clock says', () => {
  const app = harness('one-minute', { android: true });
  app.nativeLeaveAt(100_000);
  app.wait(103_000);
  app.setClock(1_000_000 + 33_000);
  app.nativeReturnAt(100_000 + 103_000);
  expect(app.locks()).toBe(1);
});

test('a short absence stays unlocked on every clock', () => {
  const app = harness('one-minute', { android: true });
  app.nativeLeaveAt(100_000);
  app.wait(30_000);
  app.nativeReturnAt(130_000);
  expect(app.locks()).toBe(0);
});

test.each([
  ['30 s with the wall clock set back 35 s', 30_000, -35_000, 1],
  ['30 s, nothing touched', 30_000, 0, 0],
  ['62 s with the wall clock set forward only 10 s', 62_000, 10_000 - 62_000, 1]
])('own-screen grace, %s', (_name, away, skew, locked) => {
  const app = harness('immediately', { android: true });
  app.ownScreenLeave();
  app.wait(away);
  app.setClock(1_000_000 + away + skew);
  app.nativeReturn();
  app.stop();
  expect(app.locks()).toBe(locked);
});

test('a leave without Android\'s reading and a return with one compares only wall clocks', () => {
  const app = harness('one-minute', { android: true });
  app.ownScreenLeave();
  app.wait(30_000);
  app.nativeReturnAt(900_000_000);
  app.stop();
  expect(app.locks()).toBe(0);
});
