/* Provider suggestions for a free-text field: what the person has typed
   against the names the appointments list keeps. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { suggestProviders } from './providerSuggest.ts';

const names = ['Dr Nowak', 'Psycholożka, gabinet prywatny', 'Klinika Laserowa', 'Diagnostyka'];

test('two letters anywhere in a name offer it', () => {
  assert.deepEqual(suggestProviders(names, 'nowa'), ['Dr Nowak']);
  assert.deepEqual(suggestProviders(names, 'KLI'), ['Klinika Laserowa']);
});

test('one letter, or nothing, offers nothing', () => {
  assert.deepEqual(suggestProviders(names, 'd'), []);
  assert.deepEqual(suggestProviders(names, '  '), []);
  assert.deepEqual(suggestProviders(names, ''), []);
});

test('Polish letters match their plain forms', () => {
  assert.deepEqual(suggestProviders(names, 'psycholozka'), ['Psycholożka, gabinet prywatny']);
});

test('a name already typed in full is not offered back', () => {
  assert.deepEqual(suggestProviders(names, 'dr nowak'), []);
  assert.deepEqual(suggestProviders(names, ' Diagnostyka '), []);
});

test('a name offered twice is offered once, in list order', () => {
  assert.deepEqual(suggestProviders(['Lab A', 'Lab A', 'Lab B'], 'la'), ['Lab A', 'Lab B']);
});
