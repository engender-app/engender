/* The sets of steps a person has added to Transition steps, and the one-time carry-over
   from the two switches they replace. */
import { expect, test } from 'vitest';
import { POLISH_SET, SOCIAL_SET, setsFromSwitches } from './roadmapSets.ts';

test('the old switches become sets: Social shown adds Social, a Polish yes adds Polish', () => {
  expect(setsFromSwitches(true, true)).toEqual([SOCIAL_SET, POLISH_SET]);
  expect(setsFromSwitches(true, false)).toEqual([SOCIAL_SET]);
  expect(setsFromSwitches(false, true)).toEqual([POLISH_SET]);
});

test('a null or false Polish choice adds nothing, and Social never switched is shown', () => {
  expect(setsFromSwitches(undefined, null)).toEqual([SOCIAL_SET]);
  expect(setsFromSwitches(undefined, undefined)).toEqual([SOCIAL_SET]);
  expect(setsFromSwitches(false, null)).toEqual([]);
  expect(setsFromSwitches(false, false)).toEqual([]);
});
