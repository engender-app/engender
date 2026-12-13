import { test } from 'vitest';
import assert from 'node:assert/strict';
import type { Tag, TagGroup } from './types';
import { addTargets, chipCount, findInGroups, nameShown, recentTags, showsFind } from './tagFind';

const tag = (id: string, label: string, extra: Partial<Tag> = {}): Tag => ({ id, label, builtIn: true, hidden: false, ...extra });
const group = (key: string, tags: Tag[], extra: Partial<TagGroup> = {}): TagGroup => ({ key, name: key, enabled: true, builtIn: true, tags, ...extra });

const gender = group('gender', [tag('g-soc-eu', 'social euphoria'), tag('g-misgendered', 'misgendered')]);
const emotions = group('emotions', [tag('e-sad', 'sad'), tag('e-lonely', 'lonely'), tag('e-calm', 'calm'), tag('own', 'Łódź trip', { builtIn: false })]);

test('typing narrows every group to the tags whose names hold it, folded, and drops empty groups', () => {
  assert.deepEqual(
    findInGroups([gender, emotions], 'LON').map((g) => [g.key, g.tags.map((t) => t.id)]),
    [['emotions', ['e-lonely']]]
  );
  assert.deepEqual(findInGroups([gender, emotions], 'lodz').map((g) => g.tags.map((t) => t.id)), [['own']]);
  assert.deepEqual(findInGroups([gender, emotions], 'eu').map((g) => g.key), ['gender']);
  assert.deepEqual(findInGroups([gender, emotions], '   '), []);
});

test('a name is shown when a tag already carries it, whatever its case', () => {
  assert.equal(nameShown([gender, emotions], ' Lonely '), true);
  assert.equal(nameShown([gender, emotions], 'lone'), false);
  assert.equal(nameShown([gender, emotions], ''), false);
});

test('a finer emotion word is a chip only when its family is not in the group', () => {
  const families = group('emotions', [tag('e-sad', 'sad'), tag('e-lonely', 'lonely'), tag('e-calm', 'calm'), tag('e-hopeful', 'hopeful')]);
  // sad holds lonely; calm and its words are not here; hopeful's family (happy) is missing, so it stands.
  assert.equal(chipCount([families], true), 3);
  assert.equal(chipCount([families], false), 4);
});

test('the find row and the recent row come with more than twelve chips', () => {
  const twelve = group('activities', Array.from({ length: 12 }, (_, i) => tag(`a${i}`, `a${i}`)));
  assert.equal(showsFind([twelve], false), false);
  const thirteen = group('activities', Array.from({ length: 13 }, (_, i) => tag(`a${i}`, `a${i}`)));
  assert.equal(showsFind([thirteen], false), true);
});

test('recent tags keep the journal order and only the tags the picker shows', () => {
  assert.deepEqual(
    recentTags(['e-calm', 'gone', 'g-soc-eu'], [gender, emotions]).map((t) => t.id),
    ['e-calm', 'g-soc-eu']
  );
});

test('a new tag goes to an enabled group the picker shows or to an own group still empty', () => {
  const imported = group('imported', []);
  const off = group('off', [tag('x', 'x')], { enabled: false });
  const mine = group('mine', [], { builtIn: false });
  const hiddenOnly = group('hiddenOnly', [tag('h', 'h', { hidden: true })]);
  assert.deepEqual(
    addTargets([gender, imported, off, mine, hiddenOnly, emotions]).map((g) => g.key),
    ['gender', 'mine', 'emotions']
  );
});
