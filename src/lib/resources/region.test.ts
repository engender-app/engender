/* Which country's list Resources opens on: the one the person last chose, and before they
   have chosen, the one that matches the app's language. Both lists stay one tap apart on the
   switch, so a Polish speaker abroad reaches Poland's lines, and an English speaker in
   Poland reaches theirs, in a single tap. */

import { describe, test } from 'vitest';
import assert from 'node:assert/strict';
import { PREFERENCE_DEFAULTS, DEVICE_LOCAL_KEYS, isPreferenceKey } from '../data/prefs/catalogue.ts';
import { openingRegion } from './region.ts';

describe('the list Resources opens on', () => {
  test('follows the language until a country has been chosen', () => {
    assert.equal(openingRegion(null, 'pl'), 'pl');
    assert.equal(openingRegion(null, 'en'), 'int');
  });

  test('a chosen country wins over the language, in either direction', () => {
    assert.equal(openingRegion('int', 'pl'), 'int');
    assert.equal(openingRegion('pl', 'en'), 'pl');
  });

  test('a stored value this build does not know falls back to the language', () => {
    assert.equal(openingRegion('de' as never, 'pl'), 'pl');
    assert.equal(openingRegion('de' as never, 'en'), 'int');
  });
});

describe('the remembered country', () => {
  test('is a preference that starts empty and never leaves this device', () => {
    assert.ok(isPreferenceKey('resourcesRegion'));
    assert.equal(PREFERENCE_DEFAULTS.resourcesRegion, null);
    assert.ok((DEVICE_LOCAL_KEYS as readonly string[]).includes('resourcesRegion'));
  });
});
