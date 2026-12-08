/* A day written out after a zone change names the new zone's day. The cached Intl
   formatters used to keep the zone they were created in, so Home's heading stayed on
   "Tuesday 8 December" after the day under it moved to the 9th (break test WE-01). */
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('$lib/paraglide/runtime', () => ({ getLocale: () => 'en' }));
vi.mock('$lib/paraglide/messages', () => ({ m: {} }));

import { fmtDay } from '../../../src/lib/data/dates';
import { todayEpochDay } from '../../../src/lib/data/epochDay';

const realTz = process.env.TZ;
const restoreTz = () => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
};
afterEach(() => {
  restoreTz();
});

it('formats the local day in the zone the device is in now', () => {
  process.env.TZ = 'Pacific/Honolulu';
  const day = todayEpochDay();
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' };
  const first = fmtDay(day, opts);
  process.env.TZ = 'Pacific/Auckland';
  const next = todayEpochDay();
  expect(next).toBe(day + 1);
  expect(fmtDay(next, opts)).not.toBe(first);
});
