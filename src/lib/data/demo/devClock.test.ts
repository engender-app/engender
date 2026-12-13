/* The development bar's day offset moves the app's "today" and nothing else. */

import { afterEach, test } from 'vitest';
import assert from 'node:assert/strict';
import { DEV_CLOCK_KEY, installDevClock, readDevClockDays, saveDevClockDays } from './devClock.ts';
import { todayEpochDay } from '../epochDay.ts';

const storeWith = (value: string | null) => ({ getItem: (key: string) => (key === DEV_CLOCK_KEY ? value : null) });
const RealDate = globalThis.Date;
let restore = () => {};
afterEach(() => {
  restore();
  globalThis.Date = RealDate;
});

test('an offset of 35 days moves todayEpochDay by 35, the screen date every date-dependent read starts from', () => {
  const before = todayEpochDay();
  ({ restore } = installDevClock(storeWith('35')));
  assert.equal(todayEpochDay(), before + 35);
  assert.equal(new Date().getHours(), new RealDate().getHours(), 'the time of day stays');
  restore();
  assert.equal(todayEpochDay(), before);
});

test('a negative offset moves back, and Date.now follows the same offset as new Date()', () => {
  const before = todayEpochDay();
  ({ restore } = installDevClock(storeWith('-10')));
  assert.equal(todayEpochDay(), before - 10);
  assert.ok(Math.abs(Date.now() - new Date().getTime()) < 1000);
});

test('dates given explicitly, the statics and instanceof are untouched', () => {
  ({ restore } = installDevClock(storeWith('7')));
  assert.equal(new Date(2020, 0, 15).getDate(), 15);
  assert.equal(new Date('2020-02-03T00:00:00Z').getTime(), RealDate.UTC(2020, 1, 3));
  assert.equal(Date.UTC(2020, 1, 3), RealDate.UTC(2020, 1, 3));
  assert.ok(new Date() instanceof RealDate);
  assert.equal(typeof Date(), 'string');
});

test('no saved offset, or a value that is not a whole number, leaves the real clock', () => {
  for (const value of [null, '0', '', 'soon', '1.5']) {
    const installed = installDevClock(storeWith(value));
    assert.equal(installed.days, 0);
    assert.equal(globalThis.Date, RealDate);
  }
});

test('saving 0 forgets the offset', () => {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
  saveDevClockDays(12, storage);
  assert.equal(readDevClockDays(storage), 12);
  saveDevClockDays(0, storage);
  assert.equal(kept.size, 0);
});
