import { describe, expect, test } from 'vitest';
import { claimPending, dropPending, holdPending, whenHeld } from './pendingPick';

describe('a pick that came back while the app was locked', () => {
  test('is claimed once, by the screen that asked, at the place it asked from', () => {
    holdPending('entry', '/entry/new', ['t1'], 1000);

    expect(claimPending('document', '/entry/new', 1001)).toBeNull();
    expect(claimPending('entry', '/somewhere/else', 1001)).toBeNull();
    expect(claimPending('entry', '/entry/new', 1002)).toEqual({ tokens: ['t1'], shared: false });
    expect(claimPending('entry', '/entry/new', 1003)).toBeNull();
  });

  test('goes stale after ten minutes, so an editor opened later never inherits it', () => {
    holdPending('entry', '/entry/new', ['t1'], 0);

    expect(claimPending('entry', '/entry/new', 10 * 60_000 + 1)).toBeNull();
  });

  test('a newer pick replaces an older one, and dropping clears it', () => {
    holdPending('entry', '/a', ['old'], 0);
    holdPending('entry', '/a', ['new'], 1);
    expect(claimPending('entry', '/a', 2)).toEqual({ tokens: ['new'], shared: false });

    holdPending('entry', '/a', ['x'], 3);
    dropPending();
    expect(claimPending('entry', '/a', 4)).toBeNull();
  });

  test('a share is held the same way and says it was shared', () => {
    holdPending('photos', '/media/photos', ['s1', 's2'], 0, true);
    expect(claimPending('photos', '/media/photos', 1)).toEqual({ tokens: ['s1', 's2'], shared: true });
  });

  test('tells a mounted screen that something is waiting, until it stops listening', () => {
    const heard: string[] = [];
    const stop = whenHeld(() => heard.push('held'));
    holdPending('photos', '/media/photos', ['a'], 0);
    stop();
    holdPending('photos', '/media/photos', ['b'], 1);
    expect(heard).toEqual(['held']);
    dropPending();
  });
});
