import { describe, expect, test } from 'vitest';
import type { PortablePreferences } from '../archive/payload';
import { PORTABLE_KEYS, PREFERENCE_DEFAULTS } from './catalogue';
import { portablePreferencePatch, portableValueForKey } from './portableShape';

/* Archive Replace writes exactly the validated keys in this patch. A key
   omitted here keeps the destination value. These tests exercise malformed
   portable input; restore.preferences-atomic.test.ts covers its real SQLite
   transaction with the journal rows. */

describe('importing the archive named in the audit (S6)', () => {
  test('keeps the device theme, palette and check-in time', () => {
    const patch = portablePreferencePatch({
      theme: '<script>',
      palette: '../x',
      checkInTime: 'never'
    } as unknown as Partial<PortablePreferences>);

    expect(patch).not.toHaveProperty('theme');
    expect(patch).not.toHaveProperty('palette');
    expect(patch).not.toHaveProperty('checkInTime');
  });

  test('a valid archive still applies every portable preference', () => {
    const archive = Object.fromEntries(PORTABLE_KEYS.map((key) => [key, PREFERENCE_DEFAULTS[key]]));

    expect(portablePreferencePatch(archive)).toEqual(archive);
  });

  test('an archive missing a key leaves it out of the patch, same as an invalid one', () => {
    expect(portablePreferencePatch({ theme: 'dark' })).toEqual({ theme: 'dark', cycleTrackingChoice: null });
  });

  test('an archive without preferences keeps device values and restores automatic cycle choice', () => {
    expect(portablePreferencePatch(undefined))
      .toEqual({ cycleTrackingChoice: null });
  });

  test('an archived cycle choice survives restore, while an older archive returns to automatic', () => {
    expect(portablePreferencePatch({ cycleTrackingChoice: false }).cycleTrackingChoice).toBe(false);
    expect(portablePreferencePatch({ cycleTrackingChoice: true }).cycleTrackingChoice).toBe(true);
    expect(portablePreferencePatch({ cycleTrackingEnabled: false } as never).cycleTrackingChoice).toBe(null);
  });

  test('an older archive with the legacy cycle opt-in on restores as an explicit yes', () => {
    expect(portablePreferencePatch({ cycleTrackingEnabled: true } as never).cycleTrackingChoice).toBe(true);
    expect(portablePreferencePatch({ cycleTrackingEnabled: true, cycleTrackingChoice: false } as never).cycleTrackingChoice)
      .toBe(false);
  });

  test('the legacy opt-in itself is no longer a key the patch carries', () => {
    expect(portablePreferencePatch({ cycleTrackingEnabled: true } as never)).not.toHaveProperty('cycleTrackingEnabled');
  });
});

describe('the surface overrides map', () => {
  test('a map of booleans is accepted', () => {
    expect(portableValueForKey('surfaceOverrides', { 'wear-timer': false })).toEqual({ 'wear-timer': false });
  });

  test('anything else is rejected, so the device keeps its own', () => {
    for (const bad of [null, [], 'off', { 'wear-timer': 'no' }, { a: null }]) {
      expect(portableValueForKey('surfaceOverrides', bad), JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('a hostile or corrupted value, key by key', () => {
  test('an invented theme is rejected', () => {
    expect(portableValueForKey('theme', '<script>')).toBeUndefined();
  });

  test('a palette outside the slug shape is rejected', () => {
    expect(portableValueForKey('palette', '../x')).toBeUndefined();
  });

  test('a check-in time outside HH:MM is rejected', () => {
    expect(portableValueForKey('checkInTime', 'never')).toBeUndefined();
  });

  test('an out-of-range check-in time is rejected, not just a non-numeric one', () => {
    expect(portableValueForKey('checkInTime', '24:00')).toBeUndefined();
    expect(portableValueForKey('checkInTime', '12:60')).toBeUndefined();
  });

  test('a type-confused value is rejected for a boolean, a number and an array key', () => {
    expect(portableValueForKey('checkInEnabled', 'true')).toBeUndefined();
    expect(portableValueForKey('hrtStartEpochDay', 'soon')).toBeUndefined();
    expect(portableValueForKey('hrtStartEpochDay', Number.NaN)).toBeUndefined();
    expect(portableValueForKey('activeScales', 'euphoria_dysphoria')).toBeUndefined();
  });

  test('preferredLabUnits rejects a value that is not an object at all', () => {
    expect(portableValueForKey('preferredLabUnits', 'pg/mL')).toBeUndefined();
    expect(portableValueForKey('preferredLabUnits', ['pg/mL'])).toBeUndefined();
    expect(portableValueForKey('preferredLabUnits', null)).toBeUndefined();
  });

  test('preferredLabUnits keeps a known unit and drops an invented one, same object', () => {
    expect(portableValueForKey('preferredLabUnits', { estradiol: 'pg/mL', testosterone: 'made-up' })).toEqual({
      estradiol: 'pg/mL'
    });
  });
});

describe('the acknowledgements', () => {
  test('an object is accepted and sanitised field by field', () => {
    expect(
      portableValueForKey('acknowledgements', { snoozes: { a: 1 }, readLetterIds: ['x'], hasEntries: 'maybe' })
    ).toEqual({ snoozes: { a: 1 }, readLetterIds: [], greetedLetterIds: [], hasEntries: null });
  });

  test('anything that is not an object is rejected, so the device keeps its own', () => {
    expect(portableValueForKey('acknowledgements', null)).toBeUndefined();
    expect(portableValueForKey('acknowledgements', ['x'])).toBeUndefined();
    expect(portableValueForKey('acknowledgements', 'x')).toBeUndefined();
  });
});

describe('a valid archive', () => {
  test('every default value passes its own key unchanged', () => {
    for (const key of PORTABLE_KEYS) {
      expect(portableValueForKey(key, PREFERENCE_DEFAULTS[key])).toEqual(PREFERENCE_DEFAULTS[key]);
    }
  });

  test('a real, non-default choice for each hand-picked field still lands', () => {
    expect(portableValueForKey('theme', 'dark')).toBe('dark');
    expect(portableValueForKey('language', 'pl')).toBe('pl');
    expect(portableValueForKey('palette', 'genderfluid')).toBe('genderfluid');
    expect(portableValueForKey('launcherIconShape', 'round')).toBe('round');
    expect(portableValueForKey('launcherIconShape', 'triangle')).toBeUndefined();
    expect(portablePreferencePatch({ palette: 'polish' })).toEqual({ palette: 'polish', cycleTrackingChoice: null });
    expect(portableValueForKey('moodPreset', 'plum')).toBe('plum');
    expect(portableValueForKey('checkInTime', '07:05')).toBe('07:05');
    expect(portableValueForKey('metricKind', 'dimension')).toBe('dimension');
  });

  test('a null answer stays null on every nullable key', () => {
    expect(portableValueForKey('metricDimension', null)).toBeNull();
    expect(portableValueForKey('journeyAnchorMilestoneId', null)).toBeNull();
    expect(portableValueForKey('hrtStartEpochDay', null)).toBeNull();
    expect(portableValueForKey('pinnedRows', null)).toBeNull();
  });
});

describe('the text size is this device only', () => {
  test('an archive that names it, in either shape, changes nothing on this device', () => {
    const patch = portablePreferencePatch({
      a11yTextSize: 'largest',
      a11yTextSizeBoost: true
    } as unknown as Partial<PortablePreferences>);
    expect(Object.keys(patch)).not.toContain('a11yTextSize');
    expect(Object.keys(patch)).not.toContain('a11yTextSizeBoost');
  });
});

describe('the added sets of steps', () => {
  test('an archive with the list restores the list', () => {
    expect(portablePreferencePatch({ roadmapSets: ['pl'] }).roadmapSets).toEqual(['pl']);
  });

  test('an older archive with the two switches restores them as sets', () => {
    expect(portablePreferencePatch({ roadmapSocialStepsShown: true, roadmapPolishStepsChoice: true } as never).roadmapSets).toEqual(['social', 'pl']);
    expect(portablePreferencePatch({ roadmapSocialStepsShown: false, roadmapPolishStepsChoice: null } as never).roadmapSets).toEqual([]);
    expect(portablePreferencePatch({ roadmapSocialStepsShown: true, roadmapPolishStepsChoice: false } as never).roadmapSets).toEqual(['social']);
    expect(portablePreferencePatch({ roadmapSocialStepsShown: true } as never)).not.toHaveProperty('roadmapSocialStepsShown');
  });

  test('an archive with neither leaves this device its own sets', () => {
    expect(portablePreferencePatch({ theme: 'dark' })).not.toHaveProperty('roadmapSets');
  });

  test('anything but a list of names is refused', () => {
    for (const bad of [null, 'pl', [1], { pl: true }]) expect(portableValueForKey('roadmapSets', bad), JSON.stringify(bad)).toBe(undefined);
  });
});
