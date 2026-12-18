/* The date line both views on Milestones print beside a milestone's day. */
import { expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { milestoneStatusLine } from './milestoneLabels.ts';
import { PREFERENCE_DEFAULTS, DEVICE_LOCAL_KEYS } from '../prefs/catalogue.ts';

test('counts down to a milestone ahead, says today, and counts years back', () => {
  expect(milestoneStatusLine({ epochDay: 20016 }, 20000)).toBe('in 16 days');
  expect(milestoneStatusLine({ epochDay: 20000 }, 20000)).toBe('today');
  expect(milestoneStatusLine({ epochDay: 20000 - 731 }, 20000)).toBe('2 years ago');
});

test('Milestones opens on the rail, and the list is a choice this installation keeps', () => {
  expect(PREFERENCE_DEFAULTS.milestonesView).toBe('timeline');
  expect(DEVICE_LOCAL_KEYS as readonly string[]).toContain('milestonesView');
  const screen = readFileSync(new URL('../../../routes/transition/milestones/+page.svelte', import.meta.url), 'utf8');
  expect(screen).toContain('key="milestones-view"');
  expect(screen).toContain("{#if view === 'list'}");
  const rail = readFileSync(new URL('../../components/MilestoneRail.svelte', import.meta.url), 'utf8');
  expect(rail).toContain('milestoneStatusLine(milestone, today)');
});
