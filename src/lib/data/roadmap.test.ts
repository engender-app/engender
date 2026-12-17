/* The roadmap's country pack. What is under test here is the pack structure, not the
   wording: a pack holds keys and a review date, and roadmapLabels.ts turns a key into text. */

import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import {
  BUILT_IN_GOALS,
  POLISH_PACK,
  ROADMAP_PACKS,
  SOCIAL_PACK,
  LEGACY_ROADMAP_TRACKS,
  isCutTrackGoal,
  INSTITUTIONS_REVIEWED_ON,
  POLISH_INSTITUTIONS,
  institutionList,
  institutionState,
  institutionsLeft,
  keptTick,
  ownStepsLeft,
  polishSetAdded,
  socialSetAdded,
  ROADMAP_SETS,
  setsToAdd,
  withSet,
  roadmapList,
  roadmapStepsLeft,
  isBuiltInGoal,
  packKeyOf,
  socialGoalsInView,
  stepMilestone,
  TEMPLATE_STEPS,
  templateStepToTick,
  type RoadmapPack
} from './roadmap.ts';
import type { RoadmapGoalStatus } from './types.ts';

const allGoals = ROADMAP_PACKS.flatMap((pack) => pack.goals);

/* The social, presentational and medical tracks repeated other modules (milestones, voice,
   hair removal, tryouts) or were the most clinical text outside Care, so only the court
   procedure and its paperwork stay. */
test('the Polish pack holds the legal steps and nothing else', () => {
  expect(POLISH_PACK.goals.length).toBe(17);
  for (const goal of POLISH_PACK.goals) expect(goal.key.startsWith('pl-legal-')).toBe(true);
  expect(POLISH_PACK.goals[0].key).toBe('pl-legal-birth-certificate');
  expect(POLISH_PACK.goals.at(-1)!.key).toBe('pl-legal-document-set');
});

/* Goal keys have to be unique across packs, not just within one: the
   labels are one map over every bundled key, and a stored tick names a
   pack and a goal, so two packs reusing a key would read as one goal in
   the wording and two in the journal. */
test('goal keys are unique across every bundled pack, and prefixed with their pack', () => {
  const keys = allGoals.map((goal) => goal.key);
  expect(new Set(keys).size).toBe(keys.length);

  for (const pack of ROADMAP_PACKS) {
    for (const goal of pack.goals) {
      expect(goal.key.startsWith(`${pack.key}-`)).toBe(true);
    }
  }
});

/* The review date is recorded alongside the content rather than left
   implicit, because Polish gender-recognition procedure changes with
   legislation. */
test('every pack records the date its content was reviewed, as a plain ISO day', () => {
  for (const pack of ROADMAP_PACKS) {
    expect(pack.reviewedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(pack.reviewedOn))).toBe(false);
  }
});

/* Bundled and fully offline. A pack that survives a JSON round trip
   unchanged is inert data compiled into the bundle - no lazy getter, no
   promise, nothing that could reach for the network when a screen reads
   it. */
test('a pack is inert data, so reading it can never fetch anything', () => {
  expect(JSON.parse(JSON.stringify(POLISH_PACK))).toEqual(POLISH_PACK);
});

/* A second country's pack is content alone: the journal stores a tick
   against whatever pack key it is handed (roadmap.ts in journal/). */
test('a second pack satisfies the same shape without any change to it', () => {
  const stub = {
    key: 'xx',
    reviewedOn: '2026-01-31',
    goals: [{ key: 'xx-legal-first' }, { key: 'xx-legal-second' }],
    renamed: {},
    origin: 'maintainer',
    reviewers: 0
  } satisfies RoadmapPack;

  expect(roadmapList(stub, true, [], [], []).goals.map((goal) => goal.key)).toEqual(['xx-legal-first', 'xx-legal-second']);
});

test('a stored tick is cut only when it names one of the three dropped tracks', () => {
  expect(isCutTrackGoal('pl-social-tell-one-person')).toBe(true);
  expect(isCutTrackGoal('pl-presentational-voice')).toBe(true);
  expect(isCutTrackGoal('pl-medical-bloodwork')).toBe(true);
  expect(isCutTrackGoal('pl-legal-court-fee')).toBe(false);
  // A legal key an earlier pack used (the rc.1 fixture holds one) is kept.
  expect(isCutTrackGoal('pl-legal-court-file')).toBe(false);
});

/* The Polish legal steps show once the Polish set is added, in every language: the group is
   721 of the 754 words the Polish roadmap once opened with. */
test('the Polish legal steps show only once the Polish set is added', () => {
  expect(polishSetAdded([])).toBe(false);
  expect(polishSetAdded(['social'])).toBe(false);
  expect(polishSetAdded(['social', 'pl'])).toBe(true);
  expect(socialSetAdded(['social'])).toBe(true);
  expect(socialSetAdded(['pl'])).toBe(false);
});

test('adding and removing a set keeps the screen\'s order and any set this build does not know', () => {
  expect(withSet(['pl'], 'social', true)).toEqual(['social', 'pl']);
  expect(withSet(['social', 'pl'], 'pl', false)).toEqual(['social']);
  expect(withSet(withSet(['social', 'pl'], 'pl', false), 'pl', true)).toEqual(['social', 'pl']);
  expect(withSet(['de', 'pl'], 'social', true)).toEqual(['social', 'pl', 'de']);
  expect(withSet(['social'], 'social', true)).toEqual(['social']);
});

test('"Add a set of steps" lists every set not added: Social, then one per pack', () => {
  expect(ROADMAP_SETS).toEqual(['social', ...ROADMAP_PACKS.map((pack) => pack.key)]);
  expect(setsToAdd([])).toEqual(ROADMAP_SETS);
  expect(setsToAdd(['social'])).toEqual(['pl']);
  expect(setsToAdd(['pl', 'social'])).toEqual([]);
});

const CATEGORIES = [
  { id: 'k1', name: 'Coming out' },
  /* A category migration 111 made from a retired track: its
     uuid is the old track key and its name is empty until somebody gives it
     one, so the screen says the old track's name in the current language. */
  { id: 'medical', name: '' },
  { id: 'k2', name: 'Nothing here yet' }
];

const CUSTOM = [
  { id: 'c1', track: 'medical', text: 'Ask about a second opinion', status: 'unchecked' as const },
  { id: 'c2', track: 'k1', text: 'Come out to my book club', status: 'checked' as const },
  { id: 'c3', track: 'legal', text: 'Find a notary', status: 'unchecked' as const },
  { id: 'c4', track: 'k1', text: 'Tell my sister', status: 'unchecked' as const }
];

test('with the switch on, the legal group is the whole pack and the goals added to it', () => {
  const list = roadmapList(POLISH_PACK, true, CUSTOM, [], CATEGORIES);
  expect(list.goals.map((goal) => goal.key)).toEqual(POLISH_PACK.goals.map((goal) => goal.key));
  expect(list.legalGoals.map((goal) => goal.id)).toEqual(['c3']);
});

test('every category of the person shows with its own goals, an empty one included, in the order made', () => {
  const list = roadmapList(POLISH_PACK, true, CUSTOM, [], CATEGORIES);
  expect(list.categories.map(({ category, goals }) => [category.id, goals.map((goal) => goal.id)])).toEqual([
    ['k1', ['c2', 'c4']],
    ['medical', ['c1']],
    ['k2', []]
  ]);
});

test('with the switch off, no Polish step shows and the person\'s categories are untouched', () => {
  const on = roadmapList(POLISH_PACK, true, CUSTOM, [], CATEGORIES);
  const off = roadmapList(POLISH_PACK, false, CUSTOM, [], CATEGORIES);
  expect(off.goals).toEqual([]);
  expect(off.legalGoals).toEqual([]);
  expect(off.categories).toEqual(on.categories);
});

test('hidden built-in goals leave the list and the remaining count', () => {
  const key = 'pl-legal-court-fee';
  const before = roadmapList(POLISH_PACK, true, CUSTOM, [], CATEGORIES);
  const after = roadmapList(POLISH_PACK, true, CUSTOM, [key], CATEGORIES);
  expect(after.goals.some((goal) => goal.key === key)).toBe(false);
  expect(after.legalGoals).toEqual(before.legalGoals);
  expect(roadmapStepsLeft(after, () => 'unchecked')).toBe(roadmapStepsLeft(before, () => 'unchecked') - 1);
});

test('steps left counts the legal group, built-ins and own goals, and not-my-path resolves one', () => {
  const list = roadmapList(POLISH_PACK, true, CUSTOM, [], CATEGORIES);
  const statuses: Record<string, RoadmapGoalStatus> = { 'pl-legal-court-fee': 'checked', 'pl-legal-appeal': 'not-my-path' };
  expect(roadmapStepsLeft(list, (key) => statuses[key] ?? 'unchecked')).toBe(POLISH_PACK.goals.length - 2 + 1);
  expect(ownStepsLeft(list.categories[0].goals)).toBe(1);
  expect(ownStepsLeft(list.categories[2].goals)).toBe(0);
});

test('only retired track keys become legacy category keys', () => {
  expect([...LEGACY_ROADMAP_TRACKS]).toEqual(['social', 'presentational', 'medical']);
});

/* The court application attaches a psychologist's and a doctor's opinion, and with the
   medical track gone no legal step named them. */
test("the legal steps name the psychologist's and doctor's opinions, just before the application", () => {
  const keys = POLISH_PACK.goals.map((goal) => goal.key) as string[];
  expect(keys).toContain('pl-legal-opinions');
  expect(keys.indexOf('pl-legal-opinions')).toBe(keys.indexOf('pl-legal-application') - 1);
});

test('the roadmap screen draws the legal group and the person\'s categories, gated by the switch', () => {
  /* Read as source rather than mounted: what is under test is where the
     screen gets its rows from. A screen filtering the pack for itself could
     show a Polish step with the switch off and no test above would notice. */
  const screen = readFileSync(new URL('../../routes/transition/roadmap/+page.svelte', import.meta.url), 'utf8');

  expect(screen).toContain('polishSetAdded(prefs.roadmapSets)');
  expect(screen).toContain('roadmapList(pack, polishShown, customGoals, hiddenGoals, categories)');
  expect(screen).toContain('journal.roadmap.addCategory(');
  expect(screen).toContain('journal.roadmap.renameCategory(');
  // Through the Undo window (deleteUndo.ts).
  expect(screen).toContain('j.roadmap.deleteCategory(');
  expect(screen).not.toContain('<Segmented');
  expect(screen).not.toContain('data-track-toggle');
  // Ticking a step offers nothing any more, so there is no switch for the offer.
  expect(screen).not.toContain('roadmapMilestoneSyncEnabled');
});

/* After the ruling every institution is updated on its own, so the generic post-ruling
   steps became a list of institutions, each moved through submitted, waiting and done with
   a date. The six that were steps keep their keys, so paper filed against one before stays
   filed against it. */
test('the post-ruling goals are now institutions, and the legal steps keep the court procedure', () => {
  const steps = POLISH_PACK.goals.map((goal) => goal.key) as string[];
  const institutions = POLISH_INSTITUTIONS.map((one) => one.key) as string[];
  expect(institutions).toEqual([
    'pl-legal-pesel',
    'pl-legal-id-card',
    'pl-legal-passport',
    'pl-legal-driving-licence',
    'pl-legal-bank',
    'pl-legal-zus-ceidg',
    'pl-legal-employer',
    'pl-legal-diplomas'
  ]);
  for (const key of institutions) expect(steps).not.toContain(key);
  expect(steps).not.toContain('pl-legal-institutions');
  expect(steps).toContain('pl-legal-final-copy');
  expect(steps).toContain('pl-legal-name-usc');
  expect(new Set([...steps, ...institutions]).size).toBe(steps.length + institutions.length);
});

test('the institution list carries its own reviewed-on day for the release guard', () => {
  expect(INSTITUTIONS_REVIEWED_ON).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(Number.isNaN(Date.parse(INSTITUTIONS_REVIEWED_ON))).toBe(false);
});

const change = (id: string, institution: string, status: string, epochDay: number) => ({ id, institution, status, epochDay, note: null });

test('an institution with no change has not started, and otherwise stands where its latest dated change put it', () => {
  expect(institutionState([])).toEqual({ status: null, epochDay: null });
  /* Read oldest first, the order the journal returns. Two on one day: the
     one written later is the later change. */
  const changes = [change('a', 'x', 'submitted', 10), change('b', 'x', 'waiting', 12), change('c', 'x', 'done', 12)];
  expect(institutionState(changes)).toEqual({ status: 'done', epochDay: 12 });
  /* A change dated back before the others is history, not the present. */
  expect(institutionState([...changes, change('d', 'x', 'submitted', 5)])).toEqual({ status: 'done', epochDay: 12 });
});

test('the institutions show with the switch, hidden built-ins leave, and the person\'s own follow in the order made', () => {
  const own = [{ id: 'u1', name: 'Gym' }, { id: 'u2', name: 'Library' }];
  const on = institutionList(true, own, ['pl-legal-driving-licence']);
  expect(on.builtIns.map((one) => one.key)).toEqual(
    POLISH_INSTITUTIONS.map((one) => one.key).filter((key) => key !== 'pl-legal-driving-licence')
  );
  expect(on.own).toEqual(own);
  expect(institutionList(false, own, [])).toEqual({ builtIns: [], own: [] });
});

test('institutions left counts every one shown that is not done', () => {
  const list = institutionList(true, [{ id: 'u1', name: 'Gym' }], []);
  const changes = [change('a', 'pl-legal-pesel', 'done', 3), change('b', 'pl-legal-bank', 'waiting', 4), change('c', 'u1', 'done', 5)];
  expect(institutionsLeft(list, changes)).toBe(POLISH_INSTITUTIONS.length + 1 - 2);
});

/* A tick on a step that became an institution is history the institution
   does not read: it is dropped, and only a hidden flag carries over (the
   person said the step was not theirs to see). The generic "bank, insurers,
   clinic" step is gone entirely. */
test('a stored tick on a step that became an institution keeps only its hidden flag', () => {
  const tick = (goalKey: string, status: RoadmapGoalStatus, hidden: boolean) => ({ packKey: 'pl', goalKey, status, hidden });
  expect(keptTick(tick('pl-legal-court-fee', 'checked', false))).toEqual(tick('pl-legal-court-fee', 'checked', false));
  expect(keptTick(tick('pl-legal-passport', 'checked', false))).toBeNull();
  expect(keptTick(tick('pl-legal-passport', 'checked', true))).toEqual(tick('pl-legal-passport', 'unchecked', true));
  expect(keptTick(tick('pl-legal-institutions', 'unchecked', true))).toBeNull();
  expect(keptTick(tick('pl-social-tell-one-person', 'checked', false))).toBeNull();
});

test('the roadmap screen draws the institutions under the same switch, from the shared list', () => {
  const screen = readFileSync(new URL('../../routes/transition/roadmap/+page.svelte', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../../routes/transition/roadmap/Institutions.svelte', import.meta.url), 'utf8');
  expect(screen).toContain('<Institutions');
  expect(screen).toContain('shown={polishShown}');
  expect(panel).toContain('institutionList(shown, own, hiddenGoals)');
  expect(panel).toContain('journal.roadmap.addInstitutionChange(');
  expect(panel).toContain('<LinkedDocuments kind="goal" {id} role={roleAt(activeFlag.roles, 1)} />');
});

/* Pre-release human a built-in social and presentation group beside the Polish legal one.
   It is not Polish content, so it is a pack of its own: a tick names pack 'social', and
   nothing here carries a review date because nothing in it is a legal claim. */
test('the social group is eight plain steps in a pack of its own, named like no cut track', () => {
  expect(SOCIAL_PACK.key).toBe('social');
  expect(SOCIAL_PACK.goals.length).toBe(8);
  for (const goal of SOCIAL_PACK.goals) {
    expect(goal.key.startsWith('social-')).toBe(true);
    // isCutTrackGoal drops ticks by key prefix: a new step must never match it.
    expect(isCutTrackGoal(goal.key)).toBe(false);
  }
  expect(ROADMAP_PACKS.some((pack) => (pack.key as string) === SOCIAL_PACK.key)).toBe(false);
});

test('every built-in goal key is unique across the legal and social groups, and maps back to its pack', () => {
  const keys = BUILT_IN_GOALS.map((goal) => goal.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys.length).toBe(POLISH_PACK.goals.length + SOCIAL_PACK.goals.length);
  expect(packKeyOf('pl-legal-court-fee')).toBe('pl');
  expect(packKeyOf('social-family')).toBe('social');
  expect(isBuiltInGoal('social-voice')).toBe(true);
  expect(isBuiltInGoal('pl-legal-appeal')).toBe(true);
  expect(isBuiltInGoal('pl-social-tell-one-person')).toBe(false);
});

test('a stored tick on a social step is kept whole, hidden flag included', () => {
  const tick = { packKey: 'social', goalKey: 'social-family', status: 'checked', hidden: true };
  expect(keptTick(tick)).toEqual(tick);
});

test('the social group shows with its set, hidden steps leave it, and the count follows', () => {
  expect(socialGoalsInView([], []).length).toBe(0);
  expect(socialGoalsInView(['pl'], []).length).toBe(0);
  expect(socialGoalsInView(['social'], []).map((goal) => goal.key)).toEqual(SOCIAL_PACK.goals.map((goal) => goal.key));
  const trimmed = socialGoalsInView(['social'], ['social-voice', 'pl-legal-appeal']);
  expect(trimmed.some((goal) => goal.key === 'social-voice')).toBe(false);
  expect(trimmed.length).toBe(SOCIAL_PACK.goals.length - 1);
});

test('the roadmap screen draws the social group from its set, with no switch rows', () => {
  const screen = readFileSync(new URL('../../routes/transition/roadmap/+page.svelte', import.meta.url), 'utf8');
  expect(screen).toContain('socialGoalsInView(prefs.roadmapSets, hiddenGoals)');
  expect(screen).not.toContain('<Switch');
  expect(screen).not.toContain('data-roadmap-polish-steps');
  expect(screen).toContain('data-roadmap-social');
});

/* One link only: coming_out and marker_change each name several steps, so any one pick
   would tick the wrong step for somebody, and the other templates name no step. */
test('only the name change template is tied to a step, the USC decision', () => {
  expect(TEMPLATE_STEPS).toEqual({ name_change: 'pl-legal-name-usc' });
  const polish = POLISH_PACK.goals.map((goal) => goal.key) as string[];
  for (const step of Object.values(TEMPLATE_STEPS)) expect(polish).toContain(step);
});

test('a template milestone offers its step only while the step is in view and unchecked', () => {
  const view = { polishShown: true, hiddenGoals: [] as string[], statuses: {} as Record<string, RoadmapGoalStatus> };
  expect(templateStepToTick('name_change', view)).toBe('pl-legal-name-usc');
  expect(templateStepToTick('name_change', { ...view, statuses: { 'pl-legal-name-usc': 'checked' } })).toBe(null);
  expect(templateStepToTick('name_change', { ...view, statuses: { 'pl-legal-name-usc': 'not-my-path' } })).toBe(null);
  expect(templateStepToTick('name_change', { ...view, hiddenGoals: ['pl-legal-name-usc'] })).toBe(null);
  expect(templateStepToTick('name_change', { ...view, polishShown: false })).toBe(null);
  for (const other of ['coming_out', 'marker_change', 'hrt_start', 'surgery', 'presenting_publicly']) {
    expect(templateStepToTick(other, view), other).toBe(null);
  }
  expect(templateStepToTick(null, view)).toBe(null);
});

/* A step's sheet shows the milestone made from it. One made before the pack renamed the
   step names the old key, and is still that step's. */
test("a step finds its milestone, under the step's key or one its pack renamed from", () => {
  const made = { id: 'ms-1', roadmapGoalKey: 'pl-legal-name-usc' };
  const older = { id: 'ms-2', roadmapGoalKey: 'pl-legal-old-name' };
  const unrelated = { id: 'ms-3', roadmapGoalKey: null };
  expect(stepMilestone([unrelated, made], 'pl-legal-name-usc', {})).toBe(made);
  expect(stepMilestone([unrelated, older], 'pl-legal-name-usc', { 'pl-legal-old-name': 'pl-legal-name-usc' })).toBe(older);
  expect(stepMilestone([unrelated, older], 'pl-legal-name-usc', {})).toBe(null);
  expect(stepMilestone([], 'pl-legal-name-usc', {})).toBe(null);
});

/* A country set opens with its provenance, and a pack the contributors wrote says so with
   how many native speakers checked it and when. */
test('the Polish group carries its provenance, and a contributors pack names its reviewers', () => {
  const screen = readFileSync(new URL('../../routes/transition/roadmap/+page.svelte', import.meta.url), 'utf8');
  const legal = screen.slice(screen.indexOf('data-roadmap-legal'), screen.indexOf('<Institutions', screen.indexOf('data-roadmap-legal')));
  expect(legal).toContain('data-roadmap-pack-toggle');
  expect(legal).toContain("{#if pack.origin === 'contributors'}");
  expect(legal).toContain('m.roadmap_pack_contributors({ count: pack.reviewers, date: reviewedLabel })');
  expect(POLISH_PACK.origin).toBe('maintainer');
});
