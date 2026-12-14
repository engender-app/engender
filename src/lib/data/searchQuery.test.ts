/* Turning what someone typed into something searchable (ADR-0005). Two
   halves that deliberately do not share semantics: notes go through FTS5,
   which matches whole tokens by prefix, while tag labels are matched as a
   folded substring over tens of mirrored rows - which is what the demo
   store already did, so the shipped behaviour does not move. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { ftsMatchExpression, matchWindow, noteExcerpt, tagIdsMatching } from './searchQuery.ts';

test('quotes each token and matches it by prefix', () => {
  assert.equal(ftsMatchExpression('coffee'), '"coffee"*');
  assert.equal(ftsMatchExpression('coffee marta'), '"coffee"* AND "marta"*');
});

test('folds before building, so query and index meet on the same letters', () => {
  assert.equal(ftsMatchExpression('ŁÓŻKO'), '"lozko"*');
  assert.equal(ftsMatchExpression('łóżko'), ftsMatchExpression('lozko'));
  assert.equal(ftsMatchExpression('Zażółć Gęślą'), '"zazolc"* AND "gesla"*');
});

test('a letter the fold does not cover stays inside its word', () => {
  /* The fold covers Polish and the Western European forms it inherited, not
     every letter anyone can type. What it leaves alone must still reach FTS5
     as one token: FTS5's own tokenizer folds ü to u on both the index and the
     query side, so "müller" finds it - but only if the query arrives as one
     word. Splitting on the unfolded letter yields "m" AND "ller", which
     misses the very word it was typed to find. */
  assert.equal(ftsMatchExpression('Müller'), '"müller"*');
  assert.equal(ftsMatchExpression('naïve idea'), '"naïve"* AND "idea"*');
  assert.equal(ftsMatchExpression('Straße'), '"straße"*');
  // Cyrillic and CJK are not folded either, and must not be shredded.
  assert.equal(ftsMatchExpression('привет'), '"привет"*');
});

test('nothing to search for is null, not an empty expression', () => {
  // A bare '' reaches FTS5 as a syntax error, and '""*' matches nothing
  // while still costing a round trip to the worker.
  for (const q of ['', '   ', '...', '*', '((', '"']) {
    assert.equal(ftsMatchExpression(q), null, `expected null for ${JSON.stringify(q)}`);
  }
});

test('FTS5 operators arrive as literal words, never as syntax', () => {
  // Someone searching for "not" means the word. Quoting is what keeps a
  // typed OR, NEAR or stray parenthesis from either changing the query's
  // meaning or throwing from the driver.
  assert.equal(ftsMatchExpression('NOT coffee'), '"not"* AND "coffee"*');
  assert.equal(ftsMatchExpression('a OR b'), '"a"* AND "or"* AND "b"*');
  assert.equal(ftsMatchExpression('NEAR(x y)'), '"near"* AND "x"* AND "y"*');
  assert.equal(ftsMatchExpression('marta*'), '"marta"*');
  assert.equal(ftsMatchExpression('he said "hi"'), '"he"* AND "said"* AND "hi"*');
});

const tags = [
  { id: 'e-happy', label: 'happy' },
  { id: 'e-hopeful', label: 'hopeful' },
  { id: 'a-therapy', label: 'therapy' },
  { id: 'u1', label: 'Ćwiczenia rano' }
];

test('matches tag labels through the same folding', () => {
  assert.deepEqual(tagIdsMatching('hopeful', tags), ['e-hopeful']);
  assert.deepEqual(tagIdsMatching('cwiczenia', tags), ['u1']);
  assert.deepEqual(tagIdsMatching('ĆWICZ', tags), ['u1']);
});

test('a tag label matches on any substring, not only its start', () => {
  // The demo store's behaviour, kept: labels are short and there are tens
  // of them, so mid-word is affordable here in a way it is not in FTS5.
  assert.deepEqual(tagIdsMatching('rano', tags), ['u1']);
  assert.deepEqual(tagIdsMatching('happ', tags), ['e-happy']);
});

test('no query means no tag matches', () => {
  assert.deepEqual(tagIdsMatching('', tags), []);
  assert.deepEqual(tagIdsMatching('   ', tags), []);
});

test('a query matching nothing yields no ids', () => {
  assert.deepEqual(tagIdsMatching('pierogi', tags), []);
});

/* The window a hit shows: the third thing a
   search needs, at the other end from the two above. */

test('a short hit is shown whole, split at the match', () => {
  assert.deepEqual(matchWindow('coffee with Marta', 'marta'), {
    before: 'coffee with ',
    match: 'Marta',
    after: ''
  });
});

test('the match is shown as it was written, not as it was folded', () => {
  // The query folds and the text does not: someone who wrote "łóżko" sees
  // "łóżko" back, which is the whole reason the slice happens on the
  // original string.
  assert.deepEqual(matchWindow('Spałem w łóżko do południa', 'lozko'), {
    before: 'Spałem w ',
    match: 'łóżko',
    after: ' do południa'
  });
});

test('long text is clipped around the match, with an ellipsis where it was cut', () => {
  const window = matchWindow(`${'a'.repeat(200)} therapy ${'b'.repeat(200)}`, 'therapy');
  assert.ok(window);
  assert.ok(window.before.startsWith('…'), 'the run before the match should be marked as clipped');
  assert.ok(window.after.endsWith('…'), 'the run after the match should be marked as clipped');
  assert.equal(window.match, 'therapy');
  // A row's worth, not a paragraph.
  assert.ok(window.before.length + window.match.length + window.after.length < 160);
});

test('a query the text does not hold has no window', () => {
  assert.equal(matchWindow('coffee with Marta', 'pierogi'), null);
  assert.equal(matchWindow('coffee with Marta', '  '), null);
});

/* The excerpt an entry's result shows: the stretch of the note round the words the search
   matched, with those words marked. Matched the way the entry index matches (every typed
   word as a whole-word prefix, folded), not as one phrase, since a note that holds
   "coffee" in one sentence and "marta" in another is still a hit for "coffee marta". */

const joined = (parts: { text: string }[] | null) => parts?.map((p) => p.text).join('');
const markedOf = (parts: { text: string; marked: boolean }[] | null) =>
  parts?.filter((p) => p.marked).map((p) => p.text);

test('a word deep in a long note is in the excerpt and marked', () => {
  const note = `${'The morning was slow and I kept walking round the flat. '.repeat(8)}Then therapy went better than I feared. ${'Afterwards I cooked and slept early. '.repeat(8)}`;
  const parts = noteExcerpt(note, 'therapy');
  assert.ok(parts);
  assert.deepEqual(markedOf(parts), ['therapy']);
  assert.ok(joined(parts)!.length < 200, 'a row\'s worth, not the paragraph');
  assert.ok(joined(parts)!.startsWith('…') && joined(parts)!.endsWith('…'));
});

test('a Polish word found through the fold is marked as it was written', () => {
  const parts = noteExcerpt('Dzisiaj w łóżku do południa, potem spacer.', 'lozku');
  assert.deepEqual(markedOf(parts), ['łóżku']);
  assert.equal(joined(parts), 'Dzisiaj w łóżku do południa, potem spacer.');
  assert.deepEqual(markedOf(noteExcerpt('Zażółć gęślą jaźń', 'ZAZOLC gesla')), ['Zażółć', 'gęślą']);
});

test('a typed word marks every word it starts, never the middle of one', () => {
  assert.deepEqual(markedOf(noteExcerpt('therapy, then another Therapist and a therapeutic walk', 'ther')), [
    'therapy',
    'Therapist',
    'therapeutic'
  ]);
  assert.equal(noteExcerpt('an erapy of the mind', 'rapy'), null);
});

test('every typed word is marked, wherever each one sits', () => {
  const parts = noteExcerpt('Coffee early. Later I saw Marta at the station.', 'marta coffee');
  assert.deepEqual(markedOf(parts), ['Coffee', 'Marta']);
});

test('a note that holds none of the words has no excerpt, so the row shows it as it stands', () => {
  assert.equal(noteExcerpt('coffee with Marta', 'pierogi'), null);
  assert.equal(noteExcerpt('coffee with Marta', '  ... '), null);
  assert.equal(noteExcerpt('', 'coffee'), null);
});

test('the excerpt starts and ends on whole words', () => {
  const note = `${'alpha beta gamma delta '.repeat(20)}needle ${'epsilon zeta eta theta '.repeat(20)}`;
  const text = joined(noteExcerpt(note, 'needle'))!;
  const body = text.slice(1, -1).trim();
  for (const word of body.split(' ')) assert.ok(/^[a-z]+$/.test(word), `"${word}" is cut`);
});
