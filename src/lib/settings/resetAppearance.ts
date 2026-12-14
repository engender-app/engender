/* Reset appearance: the settings the Appearance area of Settings holds, and what putting them
   back means. Pure over a preference object so it runs in the node tier; the page owns the
   view transition and the toast.

   APPEARANCE_KEYS is the one list of what "appearance" is. The text size is part of the
   accessibility pack: a11yTextSize is the step, and the retired a11yTextSizeBoost stays on
   the list so a reset writes it back to false too. The reader falls back to that old switch
   when there is no step row, so leaving it true would bring 112.5% back. Language and the
   launcher icon are not appearance in this sense and are left alone. */

import { PREFERENCE_DEFAULTS, type PreferenceKey, type PreferenceValues } from '../data/prefs/catalogue.ts';

export const APPEARANCE_KEYS = [
  'palette',
  'theme',
  'moodPreset',
  'a11yTextSize',
  'a11yTextSizeBoost',
  'a11yLegibilityBoost',
  'a11yMotionReduce'
] as const satisfies readonly PreferenceKey[];

export type AppearanceSnapshot = Pick<PreferenceValues, (typeof APPEARANCE_KEYS)[number]>;

export function readAppearance(prefs: AppearanceSnapshot): AppearanceSnapshot {
  return Object.fromEntries(APPEARANCE_KEYS.map((key) => [key, prefs[key]])) as AppearanceSnapshot;
}

/** What the catalogue ships with. */
export function appearanceDefaults(): AppearanceSnapshot {
  return readAppearance(PREFERENCE_DEFAULTS);
}

export function appearanceDiffers(current: AppearanceSnapshot): boolean {
  return APPEARANCE_KEYS.some((key) => current[key] !== PREFERENCE_DEFAULTS[key]);
}

export function writeAppearance(prefs: AppearanceSnapshot, next: AppearanceSnapshot): void {
  for (const key of APPEARANCE_KEYS) (prefs as Record<string, unknown>)[key] = next[key];
}
