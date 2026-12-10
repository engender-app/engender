/* The catalogue serializer: sorted keys so parallel branches stop
   colliding, a plural group's forms kept together, and the formatting the
   files already use. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isSerialized, pluralPart, serializeCatalogue } from '../../../scripts/catalogue.mjs';

describe('serializeCatalogue', () => {
  it('sorts the keys', () => {
    const text = serializeCatalogue({ zebra: 'z', apple: 'a', mango: 'm' });
    expect(Object.keys(JSON.parse(text))).toEqual(['apple', 'mango', 'zebra']);
  });

  it('sorts by code unit, so an underscore key sorts after a digit and before a letter', () => {
    const text = serializeCatalogue({ b_2: '', b2: '', b_a: '' });
    expect(Object.keys(JSON.parse(text))).toEqual(['b2', 'b_2', 'b_a']);
  });

  it('indents two spaces and ends with one newline', () => {
    expect(serializeCatalogue({ a: 'A' })).toBe('{\n  "a": "A"\n}\n');
  });

  it("keeps a plural group's forms together, in CLDR order, at its base key's place", () => {
    const text = serializeCatalogue({
      n_days_other: '', n_days_left: '', n_days_many: '', n_days: '', n_day: '', n_days_one: '', n_days_few: ''
    });
    expect(Object.keys(JSON.parse(text))).toEqual(
      ['n_day', 'n_days', 'n_days_one', 'n_days_few', 'n_days_many', 'n_days_other', 'n_days_left']);
  });

  it('leaves the real catalogues as they are', () => {
    for (const locale of ['en', 'pl']) expect(isSerialized(readFileSync(`messages/${locale}.json`, 'utf8')), locale).toBe(true);
  });
});

describe('pluralPart', () => {
  it('splits a plural form from its base and leaves a plain key whole', () => {
    expect(pluralPart('n_days_few')).toEqual({ base: 'n_days', category: 'few' });
    expect(pluralPart('n_days_left')).toEqual({ base: 'n_days_left', category: null });
  });
});

describe('isSerialized', () => {
  it('fails an unsorted catalogue, passes the same one after serializing', () => {
    const unsorted = '{\n  "b": "B",\n  "a": "A"\n}\n';
    expect(isSerialized(unsorted)).toBe(false);
    expect(isSerialized(serializeCatalogue(JSON.parse(unsorted)))).toBe(true);
  });

  it('fails a sorted catalogue with a missing trailing newline', () => {
    expect(isSerialized('{\n  "a": "A"\n}')).toBe(false);
  });
});
