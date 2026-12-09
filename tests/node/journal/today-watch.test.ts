/* Home's day follows a zone change or a clock jump while the page stays visible.
   The midnight timer and visibilitychange alone left the heading on the old day
   (break test WE-01). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentZone, startDayWatch } from '../../../src/lib/stores/today.svelte';
import { todayEpochDay } from '../../../src/lib/data/epochDay';

const realTz = process.env.TZ;
const restoreTz = () => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
};
let visibility: string;
const listeners = new Map<string, () => void>();

beforeEach(() => {
  process.env.TZ = 'Europe/Warsaw';
  visibility = 'visible';
  listeners.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T21:00:00Z')); // 22:00 Warsaw, 10:00 next day Auckland
  vi.stubGlobal('document', {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type)
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  restoreTz();
});

describe('startDayWatch', () => {
  it('wakes on an offset change that keeps the same day, and currentZone reads fresh', () => {
    process.env.TZ = 'Europe/Warsaw';
    vi.setSystemTime(new Date('2026-12-08T10:00:00Z')); // 11:00 Warsaw
    const update = vi.fn();
    const stop = startDayWatch(update);
    const day = todayEpochDay();
    const zone = currentZone();
    process.env.TZ = 'Europe/London'; // 10:00, same day
    vi.advanceTimersByTime(10_000);
    expect(todayEpochDay()).toBe(day);
    expect(update).toHaveBeenCalledTimes(1);
    expect(currentZone()).not.toBe(zone);
    stop();
  });

  /* zoneKey() reads the zone's name again only when the offset moves or the watch asks, so a
     move between two zones on one offset is this poll's to find. */
  it('wakes on a move to another zone on the same offset, and currentZone names it', () => {
    const update = vi.fn();
    const stop = startDayWatch(update);
    expect(currentZone()).toMatch(/^Europe\/Warsaw\|/);
    process.env.TZ = 'Europe/Berlin';
    vi.advanceTimersByTime(10_000);
    expect(update).toHaveBeenCalledTimes(1);
    expect(currentZone()).toMatch(/^Europe\/Berlin\|/);
    stop();
  });

  it('wakes when the zone changes while visible', () => {
    const update = vi.fn();
    const stop = startDayWatch(update);
    const before = todayEpochDay();
    process.env.TZ = 'Pacific/Auckland';
    vi.advanceTimersByTime(10_000);
    expect(todayEpochDay()).toBe(before + 1);
    expect(update).toHaveBeenCalledTimes(1);
    stop();
  });

  it('wakes when the clock jumps a day forward and re-arms midnight from the new time', () => {
    const update = vi.fn();
    const stop = startDayWatch(update);
    vi.setSystemTime(new Date('2026-12-09T21:00:00Z'));
    vi.advanceTimersByTime(10_000);
    expect(update).toHaveBeenCalledTimes(1);
    // next midnight (Warsaw) is 2h after the jump; the old timer was ~2h from the old time
    vi.advanceTimersByTime(2 * 3600_000);
    expect(update).toHaveBeenCalledTimes(2);
    stop();
  });

  it('stays quiet while nothing changes', () => {
    const update = vi.fn();
    const stop = startDayWatch(update);
    vi.advanceTimersByTime(60 * 60_000);
    expect(update).not.toHaveBeenCalled();
    stop();
  });

  it('still wakes at midnight and on return to visible', () => {
    const update = vi.fn();
    const stop = startDayWatch(update);
    vi.advanceTimersByTime(2 * 3600_000 + 1000);
    expect(update).toHaveBeenCalledTimes(1);
    listeners.get('visibilitychange')!();
    expect(update).toHaveBeenCalledTimes(2);
    stop();
  });

  it('stops everything on cleanup', () => {
    const update = vi.fn();
    startDayWatch(update)();
    process.env.TZ = 'Pacific/Auckland';
    vi.advanceTimersByTime(24 * 3600_000);
    expect(update).not.toHaveBeenCalled();
  });
});
