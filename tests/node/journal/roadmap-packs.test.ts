/* The Polish pack moved from code to data in packs/pl/. A journal's ticks name pack 'pl'
   and the step keys, so ticks made before the move have to show after it. */
import { expect, it } from 'vitest';
import { journalWithBuiltIns } from '../../../src/lib/data/journal/test-support.ts';
import { BUNDLED_PACKS, type BundledPack } from '../../../src/lib/data/packs.ts';
import { POLISH_PACK, formerKeysOf, roadmapList, roadmapStepsLeft } from '../../../src/lib/data/roadmap.ts';

/* Every Polish step key as v150 ad4fe05c8 stored it, written out rather than read from the
   pack so a renamed key fails here. */
const STEP_KEYS_BEFORE_THE_MOVE = [
  'pl-legal-birth-certificate',
  'pl-legal-which-court',
  'pl-legal-court-fee',
  'pl-legal-opinions',
  'pl-legal-application',
  'pl-legal-file-it',
  'pl-legal-formal-defects',
  'pl-legal-remote-hearing',
  'pl-legal-closed-hearing',
  'pl-legal-fee-waiver',
  'pl-legal-expert',
  'pl-legal-written-reasons',
  'pl-legal-appeal',
  'pl-legal-final-copy',
  'pl-legal-new-birth-copy',
  'pl-legal-name-usc',
  'pl-legal-document-set'
];

it('a journal with every Polish step ticked shows them all ticked after the move', async () => {
  const { journal } = await journalWithBuiltIns();
  for (const key of STEP_KEYS_BEFORE_THE_MOVE) await journal.roadmap.setGoalStatus('pl', key, 'checked');

  const statuses = await journal.roadmap.getGoalStatuses(POLISH_PACK.key, POLISH_PACK.renamed);
  const list = roadmapList(POLISH_PACK, true, [], await journal.roadmap.getHiddenGoals(POLISH_PACK.key, POLISH_PACK.renamed), []);
  expect(list.goals.map((goal) => goal.key)).toEqual(STEP_KEYS_BEFORE_THE_MOVE);
  expect(list.goals.map((goal) => statuses[goal.key])).toEqual(STEP_KEYS_BEFORE_THE_MOVE.map(() => 'checked'));
  expect(roadmapStepsLeft(list, (key) => statuses[key] ?? 'unchecked')).toBe(0);
});

it("a step the pack renames keeps its tick through the pack's renamed map", async () => {
  /* The court fee reworded: a new key, and the old one in `renamed`. */
  const polish = BUNDLED_PACKS.find(({ pack }) => pack.key === 'pl')!;
  const renamedPack: BundledPack = {
    pack: {
      ...polish.pack,
      steps: polish.pack.steps.map((step) => (step.key === 'pl-legal-court-fee' ? { ...step, key: 'pl-legal-court-fee-2' } : step)),
      renamed: { 'pl-legal-court-fee': 'pl-legal-court-fee-2' }
    },
    texts: polish.texts
  };
  const { journal } = await journalWithBuiltIns();
  await journal.roadmap.setGoalStatus('pl', 'pl-legal-court-fee', 'checked');

  const { renamed } = renamedPack.pack;
  expect(await journal.roadmap.getGoalStatuses('pl', renamed)).toEqual({ 'pl-legal-court-fee-2': 'checked' });

  /* The screen's write, as it makes it. */
  expect(formerKeysOf(renamed, 'pl-legal-court-fee-2')).toEqual(['pl-legal-court-fee']);
  await journal.roadmap.setGoalStatus('pl', 'pl-legal-court-fee-2', 'not-my-path', formerKeysOf(renamed, 'pl-legal-court-fee-2'));
  expect(await journal.roadmap.getGoalStatuses('pl', renamed)).toEqual({ 'pl-legal-court-fee-2': 'not-my-path' });
  expect(await journal.roadmap.getGoalStatuses('pl')).toEqual({ 'pl-legal-court-fee-2': 'not-my-path' });
});
