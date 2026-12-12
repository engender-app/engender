/* Reset appearance returns palette, theme, mood colours and the accessibility pack to the
   catalogue's defaults, and an undo brings back what was there. The key list is the line
   that changes with the text-size preference key. */

import { describe, expect, it } from 'vitest';
import { PREFERENCE_DEFAULTS, type PreferenceValues } from '../data/prefs/catalogue.ts';
import { APPEARANCE_KEYS, appearanceDefaults, appearanceDiffers, readAppearance, writeAppearance } from './resetAppearance.ts';

const chosen = (): PreferenceValues => ({
  ...PREFERENCE_DEFAULTS,
  palette: 'nonbinary',
  theme: 'dark',
  moodPreset: 'plum',
  a11yTextSize: 'largest',
  a11yTextSizeBoost: true,
  a11yLegibilityBoost: true,
  a11yMotionReduce: true,
  name: 'Reader',
  language: 'pl',
  launcherIconShape: 'round'
});

describe('Reset appearance', () => {
  it('puts every appearance setting on the catalogue default', () => {
    const prefs = chosen();
    writeAppearance(prefs, appearanceDefaults());
    for (const key of APPEARANCE_KEYS) expect(prefs[key], key).toBe(PREFERENCE_DEFAULTS[key]);
  });

  it('touches nothing that is not appearance', () => {
    const prefs = chosen();
    writeAppearance(prefs, appearanceDefaults());
    expect(prefs.name).toBe('Reader');
    expect(prefs.language).toBe('pl');
    expect(prefs.launcherIconShape).toBe('round');
  });

  it('is undone by writing back what it read first', () => {
    const prefs = chosen();
    const before = readAppearance(prefs);
    writeAppearance(prefs, appearanceDefaults());
    expect(appearanceDiffers(readAppearance(prefs))).toBe(false);
    writeAppearance(prefs, before);
    expect(readAppearance(prefs)).toEqual(readAppearance(chosen()));
    expect(prefs.palette).toBe('nonbinary');
    expect(prefs.a11yMotionReduce).toBe(true);
  });

  it('knows when there is nothing to reset', () => {
    expect(appearanceDiffers(readAppearance(PREFERENCE_DEFAULTS))).toBe(false);
    expect(appearanceDiffers(readAppearance({ ...PREFERENCE_DEFAULTS, moodPreset: 'amber' }))).toBe(true);
  });

  it('covers exactly the palette, theme, mood colours and the accessibility pack', () => {
    expect([...APPEARANCE_KEYS].sort()).toEqual(
      ['a11yLegibilityBoost', 'a11yMotionReduce', 'a11yTextSize', 'a11yTextSizeBoost', 'moodPreset', 'palette', 'theme']
    );
  });
});
