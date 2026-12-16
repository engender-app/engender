/* A day written out after a zone change names the new zone's day. The cached Intl
   formatters used to keep the zone they were created in, so Home's heading stayed on
   "Tuesday 8 December" after the day under it moved to the 9th (break test WE-01). */
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('#lib/paraglide/runtime.js', () => ({ getLocale: () => 'en' }));
vi.mock('#lib/paraglide/messages.js', () => ({ m: {} }));

import { fmtDay } from '../../../src/lib/data/dates';
import { todayEpochDay, zoneKey } from '../../../src/lib/data/epochDay';

const realTz = process.env.TZ;
const restoreTz = () => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
};
afterEach(() => {
  restoreTz();
  vi.unstubAllGlobals();
});

/* Auckland in December is 23 hours ahead of Honolulu, so for the hour after
   Honolulu's midnight (10:00 to 11:00 UTC) both are on the same date. The
   clock is pinned outside that hour. */
it('formats the local day in the zone the device is in now', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-08T20:00:00Z'));
    process.env.TZ = 'Pacific/Honolulu';
    const day = todayEpochDay();
    const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
    const first = fmtDay(day, opts);
    process.env.TZ = 'Pacific/Auckland';
    const next = todayEpochDay();
    expect(next).toBe(day + 1);
    expect(fmtDay(next, opts)).not.toBe(first);
  } finally {
    vi.useRealTimers();
  }
});

/* zoneKey() keys the formatter cache, and it used to build an Intl.DateTimeFormat() of its own
   to read the zone's name: 38.5 us a date against 0.9 us for the cached format it guards, 20 ms
   of Journal's mount and 33 ms of Photos' at 4x CPU. */
it('builds no formatter per date it writes', () => {
  process.env.TZ = 'Europe/Warsaw';
  const day = todayEpochDay();
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
  fmtDay(day, opts);
  let built = 0;
  const Real = Intl.DateTimeFormat;
  const counted = new Proxy(Real, {
    apply: (target, self, args) => (built++, Reflect.apply(target, self, args)),
    construct: (target, args) => (built++, Reflect.construct(target, args))
  });
  vi.stubGlobal('Intl', { ...Intl, DateTimeFormat: counted });
  for (let i = 0; i < 100; i++) fmtDay(day - (i % 3), opts);
  expect(built).toBe(0);
  process.env.TZ = 'Pacific/Auckland';
  expect(zoneKey()).toMatch(/^Pacific\/Auckland\|/);
});

/* With nothing watching the day, a move between two zones on one offset still reaches the
   key within a second. */
it('names a zone on the same offset within a second', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-08T10:00:00Z'));
    process.env.TZ = 'Europe/Warsaw';
    expect(zoneKey()).toMatch(/^Europe\/Warsaw\|/);
    process.env.TZ = 'Europe/Berlin';
    vi.setSystemTime(new Date('2026-12-08T10:00:01.500Z'));
    expect(zoneKey()).toMatch(/^Europe\/Berlin\|/);
  } finally {
    vi.useRealTimers();
  }
});
