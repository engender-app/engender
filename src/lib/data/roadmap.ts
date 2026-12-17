/* The roadmap ships two independent groups of built-in steps: a country pack of legal and
   paperwork steps (Poland, today), and social and presentation steps. Each has its own
   visibility switch. A country pack is data in packs/<country>/, read by packs.ts; the
   social steps are app text. Both are bundled, with no network dependency or seeded rows.
   journal/roadmap.ts stores personal status and visibility.

   This file holds stable keys; vocabulary/roadmapLabels.ts supplies the wording
   (ADR-0002). Goals can be checked independently, and their order follows the usual
   procedure for display. */

import { BUNDLED_PACKS, bundledPack, bundledPackOf } from './packs';
import { POLISH_SET, SOCIAL_SET } from './roadmapSets';
import type { InstitutionChange, RoadmapGoalStatus } from './types';

interface RoadmapGoal {
  readonly key: string;
}

/* RoadmapPack stays exported only for its own test. */
export interface RoadmapPack {
  /** Prefixes every goal key in the pack, and is what a stored tick names
      the pack by. */
  readonly key: string;
  /** The day this pack's legal and procedural content was last checked
      against its sources, as an ISO day. Shown on screen: Polish
      gender-recognition procedure changes with legislation, so a reader
      needs to know how old what they are reading is. */
  readonly reviewedOn: string;
  readonly goals: readonly RoadmapGoal[];
  /** Old goal key to the key that replaced it, so a stored tick follows a
      step whose meaning changed. */
  readonly renamed: Readonly<Record<string, string>>;
  /** Who wrote it, and how many native speakers checked it on `reviewedOn`: a pack the
      contributors wrote says so in its provenance. */
  readonly origin: 'maintainer' | 'contributors';
  readonly reviewers: number;
}

/** Every pack this build bundles, in packs/. One for now: a second country is content work
    in a new folder, with no schema change. */
/* Exported for its own test and for the reviewed-on guard in
   reviewedContent.ts, which reads each pack's reviewedOn. */
export const ROADMAP_PACKS: readonly RoadmapPack[] = BUNDLED_PACKS.map(({ pack }) => ({
  key: pack.key,
  reviewedOn: pack.reviewedOn,
  goals: pack.steps.map((step) => ({ key: step.key })),
  renamed: pack.renamed,
  origin: pack.origin,
  reviewers: pack.reviewers
}));

/* The court procedure Poland runs is one procedure, the same steps and documents whichever
   direction the applicant is transitioning. Sources are in the pack's own text. */
export const POLISH_PACK: RoadmapPack = ROADMAP_PACKS.find((pack) => pack.key === 'pl')!;

const POLISH_DATA = bundledPack(POLISH_PACK.key)!.pack;

/** The key a step has now: its pack's replacement for a key it renamed, or the key itself. */
export const currentGoalKey = (goalKey: string): string => bundledPackOf(goalKey)?.pack.renamed[goalKey] ?? goalKey;

/** The keys a step had before its pack renamed it, from the pack's `renamed` map. A write
    to the step moves a tick stored under one of them onto the current key
    (journal/roadmap.ts). */
export const formerKeysOf = (renamed: Readonly<Record<string, string>>, goalKey: string): string[] =>
  Object.entries(renamed)
    .filter(([, to]) => to === goalKey)
    .map(([from]) => from);

/* The social and presentation group: eight plain steps, none of them a legal or medical
   claim, so the pack has no review date and sits outside ROADMAP_PACKS, which the
   reviewed-on guard reads. Its keys start `social-`, never `pl-social-`: isCutTrackGoal
   below drops a tick by that older prefix, and these must survive it. The person trims the
   list with each step's own "hide" and the whole set by removing it (`prefs.roadmapSets`). */
const SOCIAL_GOALS = [
  { key: 'social-family' },
  { key: 'social-friends' },
  { key: 'social-work' },
  { key: 'social-name-pronouns' },
  { key: 'social-accounts' },
  { key: 'social-clothes' },
  { key: 'social-voice' },
  { key: 'social-hair-makeup' }
] as const satisfies readonly RoadmapGoal[];

export type SocialGoalKey = (typeof SOCIAL_GOALS)[number]['key'];

export const SOCIAL_PACK = { key: 'social', goals: SOCIAL_GOALS } as const;

/** Every built-in step on the roadmap, legal then social. */
export const BUILT_IN_GOALS: readonly RoadmapGoal[] = [...POLISH_PACK.goals, ...SOCIAL_PACK.goals];

const BUILT_IN_GOAL_KEYS: ReadonlySet<string> = new Set(BUILT_IN_GOALS.map((goal) => goal.key));

export const isBuiltInGoal = (key: string): boolean => BUILT_IN_GOAL_KEYS.has(key);

const SOCIAL_GOAL_KEYS: ReadonlySet<string> = new Set(SOCIAL_GOALS.map((goal) => goal.key));

export const isSocialGoal = (key: string): key is SocialGoalKey => SOCIAL_GOAL_KEYS.has(key);

/** The pack a built-in step's tick is stored under (`roadmap_check.pack_key`). */
export const packKeyOf = (goalKey: string): string => (SOCIAL_GOAL_KEYS.has(goalKey) ? SOCIAL_PACK.key : POLISH_PACK.key);

/** Every set of steps, in the order the screen draws their groups: Social and presentation,
    then each country pack. */
export const ROADMAP_SETS: readonly string[] = [SOCIAL_SET, ...ROADMAP_PACKS.map((pack) => pack.key)];

/** The added sets with `key` added or removed. The list keeps the screen's order, and a key
    this build does not know (an archive from a newer app with another pack) stays where it
    is rather than being dropped. Removing writes nothing but this list. */
export function withSet(added: readonly string[], key: string, on: boolean): string[] {
  const kept = added.filter((one) => one !== key);
  if (!on) return kept;
  return [...ROADMAP_SETS.filter((one) => one === key || kept.includes(one)), ...kept.filter((one) => !ROADMAP_SETS.includes(one))];
}

/** The sets not added yet, which is what "Add a set of steps" lists. */
export const setsToAdd = (added: readonly string[]): string[] => ROADMAP_SETS.filter((key) => !added.includes(key));

/** Whether the Polish legal steps show: the Polish set is added. Not added in every
    language until somebody adds it; the group is 721 of the 754 words the Polish roadmap
    once opened with. */
export const polishSetAdded = (added: readonly string[]): boolean => added.includes(POLISH_SET);

/** Whether the Social and presentation set is added: by default it is. */
export const socialSetAdded = (added: readonly string[]): boolean => added.includes(SOCIAL_SET);

/** The social steps in view: none while the Social set is not added, and never one the
    person hid. Ticks stay stored either way. */
export function socialGoalsInView(added: readonly string[], hiddenGoals: readonly string[]): readonly RoadmapGoal[] {
  if (!socialSetAdded(added)) return [];
  const hidden = new Set(hiddenGoals);
  return SOCIAL_GOALS.filter((goal) => !hidden.has(goal.key));
}

/** Whether a stored tick names a goal from one of the three cut (social, presentational,
    medical). Migration 111 deleted those ticks, and a restore leaves them out of an older
    archive the same way. Matched by the track's key prefix rather than against the goals
    still bundled, so a tick naming a legal goal that a pack renamed earlier stays exactly
    as it was. */
export const isCutTrackGoal = (goalKey: string): boolean => /^pl-(social|presentational|medical)-/.test(goalKey);

/** The Polish step a milestone template names the same event as. Only `name_change` has
    one: `coming_out` and `marker_change` each match several steps, and one pick would tick
    the wrong one for somebody. */
export const TEMPLATE_STEPS: Readonly<Record<string, string>> = { name_change: 'pl-legal-name-usc' };

/** The step a milestone saved from `templateKey` offers to tick: its linked step, while
    that step is in view and unchecked. A step marked not part of the person's path is an
    answer already, so it is not asked about again. */
export function templateStepToTick(
  templateKey: string | null,
  view: { polishShown: boolean; hiddenGoals: readonly string[]; statuses: Readonly<Record<string, RoadmapGoalStatus>> }
): string | null {
  const step = templateKey === null ? undefined : TEMPLATE_STEPS[templateKey];
  if (!step || !view.polishShown || view.hiddenGoals.includes(step)) return null;
  return (view.statuses[step] ?? 'unchecked') === 'unchecked' ? step : null;
}

/** The milestone made from a step: its `roadmapGoalKey` names the step, or a key the step's
    pack renamed to it. Nothing else links the two, so this is also what keeps a step from
    getting a second milestone through its sheet. */
export function stepMilestone<M extends { roadmapGoalKey?: string | null }>(
  milestones: readonly M[],
  goalKey: string,
  renamed: Readonly<Record<string, string>>
): M | null {
  const keys = [goalKey, ...formerKeysOf(renamed, goalKey)];
  return milestones.find((milestone) => milestone.roadmapGoalKey != null && keys.includes(milestone.roadmapGoalKey)) ?? null;
}

/** The tracks cut that a custom goal could still name. Migration 111 gave each one holding
    a goal a category whose uuid is the track key and whose name is empty, and a restore of
    an older archive does the same, so the person's own goals keep their grouping.
    roadmapLabels.ts says such a category's name in the current language until somebody
    renames it. */
export const LEGACY_ROADMAP_TRACKS = ['social', 'presentational', 'medical'] as const;

/** Where a custom goal sits: `LEGAL_GROUP` for the Polish legal steps, the
    one built-in group, or the uuid of one of the person's categories. */
export const LEGAL_GROUP = 'legal';

interface OwnGoal {
  readonly track: string;
  readonly status: RoadmapGoalStatus;
}

/** The roadmap as the screen draws it: the Polish legal group, and every
    category the person made with the goals they put in it. */
export interface RoadmapList<C, Cat> {
  /** The pack's goals still in view. Empty while the switch is off; the
      stored ticks are untouched, so switching back brings back exactly
      what was ticked. */
  readonly goals: readonly RoadmapGoal[];
  /** Goals the person added to the legal group, shown and hidden with it. */
  readonly legalGoals: readonly C[];
  /** Every category, an empty one included, in the order they were made,
      whatever the switch says: they are the person's own. */
  readonly categories: readonly { readonly category: Cat; readonly goals: readonly C[] }[];
}

export function roadmapList<C extends OwnGoal, Cat extends { readonly id: string }>(
  pack: RoadmapPack,
  shown: boolean,
  customGoals: readonly C[],
  hiddenGoals: readonly string[],
  categories: readonly Cat[]
): RoadmapList<C, Cat> {
  const hidden = new Set(hiddenGoals);
  return {
    goals: shown ? pack.goals.filter((goal) => !hidden.has(goal.key)) : [],
    legalGoals: shown ? customGoals.filter((goal) => goal.track === LEGAL_GROUP) : [],
    categories: categories.map((category) => ({
      category,
      goals: customGoals.filter((goal) => goal.track === category.id)
    }))
  };
}

/** Remaining work in the legal group, as a plain count rather than a
    fraction of the whole pack. `not-my-path` counts
    as resolved the same way `checked` does: a step somebody has ruled out
    is not one they are still on. */
export function roadmapStepsLeft<C extends OwnGoal, Cat>(
  list: RoadmapList<C, Cat>,
  statusOf: (key: string) => RoadmapGoalStatus
): number {
  return list.goals.filter((goal) => statusOf(goal.key) === 'unchecked').length + ownStepsLeft(list.legalGoals);
}

/** The same count for goals the person wrote, which carry their own tick. */
export function ownStepsLeft(goals: readonly { readonly status: RoadmapGoalStatus }[]): number {
  return goals.filter((goal) => goal.status === 'unchecked').length;
}

/* Name and document changes, per institution.
   After the ruling every institution is updated on its own, and one of
   them can take months: the Ombudsman documents a diploma from a closed
   university that was passed from the kuratorium to the ministry to the
   state archive, none of which would reissue it. So the
   post-ruling steps that each named an office (a new PESEL, the ID card,
   the passport, the driving licence, ZUS, the diplomas, and one step for
   "bank, insurers, clinic, phone operator") became a list of institutions,
   each moved through submitted, waiting and done on the days it happened.

   The six that were steps keep their goal keys, so a document filed
   against "the driving licence" before is filed against the driving
   licence still, with no migration of the link. `pl-legal-zus-ceidg` is
   NFZ and ZUS now; the key is only a name. Bank and employer are new.
   The list and its wording are in the pack. */
export const POLISH_INSTITUTIONS: readonly RoadmapGoal[] = POLISH_DATA.institutions.map((key) => ({ key }));

/** The day the institution notes were last checked against their sources,
    as an ISO day. Its own date rather than the pack's: the court steps were
    checked on POLISH_PACK.reviewedOn and the institutions later, and the
    reviewed-on guard warns on each by its own
    age. */
export const INSTITUTIONS_REVIEWED_ON = POLISH_DATA.institutionsReviewedOn;

/** The step that said "bank, insurers, clinic, phone operator" in one line,
    which the institution list replaces with one row per institution. */
const RETIRED_INSTITUTIONS_STEP = 'pl-legal-institutions';

const INSTITUTION_KEYS: ReadonlySet<string> = new Set(POLISH_INSTITUTIONS.map((one) => one.key));

export const isBuiltInInstitution = (key: string): boolean => INSTITUTION_KEYS.has(key);

interface StoredTick {
  readonly packKey: string;
  readonly goalKey: string;
  /** A string rather than RoadmapGoalStatus: an archive's tick is read as
      whatever word it carries. */
  readonly status: string;
  readonly hidden: boolean;
}

/** What is left of a stored tick once has run: the same rule migration 114 applies to the
    journal and a restore applies to an older archive. A tick on a cut track goes, and so
    does one on the retired "bank, insurers, clinic" step. A tick on a step that became an
    institution goes too, since an institution moves by dated changes and a tick has no date
    to give one; only its hidden flag stays, because the person said that row was not theirs
    to see. Every other tick is kept as it was. */
export function keptTick<T extends StoredTick>(tick: T): T | null {
  if (isCutTrackGoal(tick.goalKey) || tick.goalKey === RETIRED_INSTITUTIONS_STEP) return null;
  if (!isBuiltInInstitution(tick.goalKey)) return tick;
  return tick.hidden ? { ...tick, status: 'unchecked' } : null;
}

/** Where one institution stands: the status its latest change gave it and
    the day of that change, or nulls while nothing has been recorded.
    "Latest" is by the day the change happened, then by the order it was
    written, so a change dated back is history and does not move the
    present. `changes` are this institution's, oldest first. */
export function institutionState(changes: readonly Pick<InstitutionChange, 'status' | 'epochDay'>[]): {
  status: string | null;
  epochDay: number | null;
} {
  let latest: Pick<InstitutionChange, 'status' | 'epochDay'> | null = null;
  for (const one of changes) if (latest === null || one.epochDay >= latest.epochDay) latest = one;
  return latest ? { status: latest.status, epochDay: latest.epochDay } : { status: null, epochDay: null };
}

/** The institutions as the screen draws them: the built-ins still in view
    and the ones the person added, in the order they were added. All of it
    sits behind the "Polish legal steps" switch, so with it off the list is
    empty and nothing stored changes. */
export function institutionList<Own>(
  shown: boolean,
  own: readonly Own[],
  hiddenGoals: readonly string[]
): { builtIns: readonly RoadmapGoal[]; own: readonly Own[] } {
  if (!shown) return { builtIns: [], own: [] };
  const hidden = new Set(hiddenGoals);
  return { builtIns: POLISH_INSTITUTIONS.filter((one) => !hidden.has(one.key)), own };
}

/** How many institutions shown are not done yet, a plain count like
    roadmapStepsLeft's. */
export function institutionsLeft(
  list: { builtIns: readonly RoadmapGoal[]; own: readonly { readonly id: string }[] },
  changes: readonly InstitutionChange[]
): number {
  const ids = [...list.builtIns.map((one) => one.key), ...list.own.map((one) => one.id)];
  return ids.filter((id) => institutionState(changes.filter((one) => one.institution === id)).status !== 'done').length;
}
