import assert from 'node:assert/strict';
import { test } from 'vitest';
import { boundMode, nearestMilestone, pickedMilestone } from './eraBound';

const newestFirst = [
  { id: 'c', epochDay: 300 },
  { id: 'b2', epochDay: 200 },
  { id: 'b1', epochDay: 200 },
  { id: 'a', epochDay: 100 }
];

test('a bound reads as open, a milestone, or a date', () => {
  assert.equal(boundMode(newestFirst, null), 'open');
  assert.equal(boundMode(newestFirst, 200), 'milestone');
  assert.equal(boundMode(newestFirst, 201), 'day');
  assert.equal(boundMode([], 200), 'day');
});

test('two milestones on one day: the tapped one is picked, else the first, never both', () => {
  assert.equal(pickedMilestone(newestFirst, 200, null)?.id, 'b2');
  assert.equal(pickedMilestone(newestFirst, 200, 'b1')?.id, 'b1');
  // A tap on a milestone the bound no longer holds names nothing.
  assert.equal(pickedMilestone(newestFirst, 300, 'b1')?.id, 'c');
  assert.equal(pickedMilestone(newestFirst, 250, null), null);
  assert.equal(pickedMilestone(newestFirst, null, 'c'), null);
});

test('switching to Milestone lands on the nearest milestone, else the newest', () => {
  assert.equal(nearestMilestone(newestFirst, 290)?.id, 'c');
  assert.equal(nearestMilestone(newestFirst, 120)?.id, 'a');
  assert.equal(nearestMilestone(newestFirst, null)?.id, 'c');
  assert.equal(nearestMilestone([], 120), null);
});
