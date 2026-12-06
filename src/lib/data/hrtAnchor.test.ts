import assert from 'node:assert/strict';
import { test } from 'vitest';
import { epochDayFromLocalDate, epochDayMonthsAgo } from './epochDay.ts';
import { hrtAnchor, hrtDirections, hrtStart, literatureWindowDays } from './personalEffectWindow.ts';
import type { RegimenEpisode } from './types.ts';

/* The effects timeline anchors on HRT, never on the first episode of any drug. Before it,
   the earliest episode of all anchored, so an SSRI started a year before estradiol moved
   every onset band a year early and, because sertraline names no literature table, took the
   bands away entirely. */

const E_START = epochDayFromLocalDate(new Date(2024, 0, 1));
const SSRI_START = epochDayMonthsAgo(E_START, 12);

const episode = (over: Partial<RegimenEpisode>): RegimenEpisode => ({
  id: 'x',
  drug: 'x',
  drugClass: 'other',
  ester: null,
  dose: 1,
  doseUnit: 'mg',
  route: 'oral',
  interval: 'daily',
  startEpochDay: E_START,
  endEpochDay: null,
  endReason: null,
  ...over
});

const ssri = episode({ id: 'ssri', drug: 'sertraline', drugClass: 'other', startEpochDay: SSRI_START });
const estradiol = episode({ id: 'e', drug: 'estradiol valerate', drugClass: 'hrt', startEpochDay: E_START });

test('an SSRI started before HRT leaves the onset windows counted from the HRT start', () => {
  const anchor = hrtAnchor([ssri, estradiol], null);
  assert.deepEqual(anchor, { drug: 'estradiol valerate', startEpochDay: E_START, endEpochDay: null });
  assert.equal(literatureWindowDays('breast_development', anchor!)?.onset.start, epochDayMonthsAgo(E_START, -3));
});

test('a portable HRT start date wins over the earliest HRT episode', () => {
  const set = epochDayMonthsAgo(E_START, 2);
  assert.equal(hrtAnchor([ssri, estradiol], set)?.startEpochDay, set);
  // With no HRT episode logged at all, the date still anchors; no drug means no band.
  const dateOnly = hrtAnchor([ssri], set);
  assert.deepEqual(dateOnly, { drug: '', startEpochDay: set, endEpochDay: null });
  assert.equal(literatureWindowDays('breast_development', dateOnly!), null);
});

test('no HRT episode and no date set is no anchor, whatever else was logged', () => {
  assert.equal(hrtAnchor([ssri], null), null);
  assert.equal(hrtAnchor([], null), null);
});

test('the drug a band is read against is the first HRT hormone, not an antiandrogen started before it', () => {
  const spiro = episode({ id: 's', drug: 'spironolactone', drugClass: 'hrt', startEpochDay: epochDayMonthsAgo(E_START, 1) });
  const anchor = hrtAnchor([spiro, estradiol], null);
  assert.equal(anchor?.drug, 'estradiol valerate');
  assert.equal(anchor?.startEpochDay, spiro.startEpochDay);
});

test('the HRT span ends only once every HRT episode has ended', () => {
  const end1 = epochDayMonthsAgo(E_START, -6);
  const oral = { ...estradiol, endEpochDay: end1 };
  const gel = episode({ id: 'g', drug: 'estradiol gel', drugClass: 'hrt', startEpochDay: end1 + 1 });
  assert.equal(hrtAnchor([oral, gel], null)?.endEpochDay, null);
  const end2 = epochDayMonthsAgo(E_START, -9);
  assert.equal(hrtAnchor([oral, { ...gel, endEpochDay: end2 }], null)?.endEpochDay, end2);
});

test('the directions of the HRT started by a day: estradiol feminizing, testosterone masculinizing, both when both', () => {
  const testosterone = episode({ id: 't', drug: 'testosterone gel', drugClass: 'hrt', startEpochDay: E_START });
  const day = epochDayMonthsAgo(E_START, -1);
  assert.deepEqual([...(hrtDirections([ssri, estradiol], day) ?? [])], ['feminizing']);
  assert.deepEqual([...(hrtDirections([testosterone], day) ?? [])], ['masculinizing']);
  assert.deepEqual([...(hrtDirections([estradiol, testosterone], day) ?? [])].sort(), ['feminizing', 'masculinizing']);
  // An ended episode still counts: what it changed stays changed.
  assert.deepEqual([...(hrtDirections([{ ...estradiol, endEpochDay: E_START + 30 }], day + 90) ?? [])], ['feminizing']);
});

test('no direction is read off HRT that has not started, an antiandrogen alone, or a date with no episode', () => {
  const spiro = episode({ id: 's', drug: 'spironolactone', drugClass: 'hrt' });
  assert.equal(hrtDirections([], E_START), null);
  assert.equal(hrtDirections([ssri], E_START), null);
  assert.equal(hrtDirections([spiro], E_START), null);
  assert.equal(hrtDirections([estradiol], E_START - 1), null);
});

test('HRT start is a date set by hand, else the earliest HRT start milestone, else the first HRT episode, and says which', () => {
  const later = epochDayMonthsAgo(E_START, -2);
  const milestones = [
    { id: 'm-late', epochDay: later, templateKey: 'hrt_start' },
    { id: 'm-early', epochDay: E_START - 10, templateKey: 'hrt_start' },
    { id: 'other', epochDay: E_START - 400, templateKey: 'coming_out' }
  ];
  assert.deepEqual(hrtStart([estradiol], 123, milestones), { epochDay: 123, source: { kind: 'hand' } });
  assert.deepEqual(hrtStart([estradiol], null, milestones), { epochDay: E_START - 10, source: { kind: 'milestone', id: 'm-early' } });
  assert.deepEqual(hrtStart([ssri, estradiol], null, [milestones[2]]), { epochDay: E_START, source: { kind: 'episode', id: 'e' } });
  assert.equal(hrtStart([ssri], null, [milestones[2]]), null);
});

test('episodes handed over out of start order still anchor, and start, on the earliest HRT episode', () => {
  const gel = episode({ id: 'g', drug: 'estradiol gel', drugClass: 'hrt', startEpochDay: epochDayMonthsAgo(E_START, -4) });
  assert.equal(hrtAnchor([gel, estradiol], null)?.startEpochDay, E_START);
  assert.deepEqual(hrtStart([gel, estradiol], null, []), { epochDay: E_START, source: { kind: 'episode', id: 'e' } });
});
