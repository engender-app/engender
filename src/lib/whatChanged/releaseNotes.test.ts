import { describe, expect, it } from 'vitest';

import { compareVersions, dueVersions, lastSeenVersion, nextSeenVersion, noteVersion } from './releaseNotes';

describe('compareVersions', () => {
  it('orders by number, not by text', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.3.0')).toBeLessThan(0);
    expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
  });

  it('reads a pre-release as its release, so a candidate shows the notes it ships with', () => {
    expect(compareVersions('1.3.0-rc.1', '1.3.0')).toBe(0);
  });
});

describe('lastSeenVersion', () => {
  it('counts a journal with no record as coming from 1.2.0, the last release without one', () => {
    expect(lastSeenVersion(null)).toBe('1.2.0');
  });

  it('keeps a stored version', () => {
    expect(lastSeenVersion('1.4.0')).toBe('1.4.0');
  });
});

describe('dueVersions', () => {
  const bundled = ['1.3.0', '1.5.0', '1.4.0', '2.0.0'];

  it('shows the notes of the release just installed', () => {
    expect(dueVersions(bundled, '1.2.0', '1.3.0')).toEqual(['1.3.0']);
  });

  it('shows nothing when the release has no notes', () => {
    expect(dueVersions(['1.3.0'], '1.3.0', '1.3.1')).toEqual([]);
  });

  it('adds the notes of a skipped release, newest first', () => {
    expect(dueVersions(bundled, '1.2.0', '1.5.0')).toEqual(['1.5.0', '1.4.0', '1.3.0']);
  });

  it('shows nothing again once the installation has seen this version', () => {
    expect(dueVersions(bundled, '1.5.0', '1.5.0')).toEqual([]);
  });

  it('never shows notes for a release newer than the build', () => {
    expect(dueVersions(bundled, '1.4.0', '1.4.2')).toEqual([]);
  });
});

describe('nextSeenVersion', () => {
  it('moves forward to the running version', () => {
    expect(nextSeenVersion('1.2.0', '1.3.0')).toBe('1.3.0');
  });

  it('never moves back, so an older build reinstalled does not replay notes later', () => {
    expect(nextSeenVersion('1.5.0', '1.4.0')).toBe('1.5.0');
  });
});

describe('noteVersion', () => {
  it('takes the version from a bundled notes path', () => {
    expect(noteVersion('./notes/1.3.0.json')).toBe('1.3.0');
  });
});
