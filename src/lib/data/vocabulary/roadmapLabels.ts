/* Localize pack names and goal titles, with optional procedural notes. roadmap.ts contains
   stable keys without Paraglide (ADR-0002). A country pack's wording is its own text files
   (packs.ts), and the pack test catches a step with no title; the social steps are app
   text, and their exhaustive title map catches a missing one at typecheck.

   The Polish pack's reviewedOn dates its review against tranzycja.pl, Supreme Court
   resolution III CZP 6/24 of 4 March 2025, the Ombudsman's ustalenie płci guide, and
   gov.pl. Its caveats record the law as reviewed: no gender recognition statute, III CZP
   20/26 pending on whether identity alone grounds a change, and K/M as the only recorded
   marker values. Notes cover procedure, deadlines and fees. */

import { m } from '#lib/paraglide/messages.js';
import { getLocale } from '#lib/paraglide/runtime.js';
import type { Locale } from '../../i18n/locales';
import { BUNDLED_PACKS, bundledPackOf, packLanguage, packString } from '../packs';
import { INSTITUTION_STATUSES, isOneOf } from '../rowValues';
import { isSocialGoal, type LEGACY_ROADMAP_TRACKS, type SocialGoalKey } from '../roadmap';
import type { RoadmapCategory } from '../types';

type Message = (inputs?: {}, options?: { locale?: Locale }) => string;

const bundleOf = (packKey: string) => BUNDLED_PACKS.find(({ pack }) => pack.key === packKey);

const packText = (packKey: string, id: string): string => {
  const bundle = bundleOf(packKey);
  return bundle ? packString(bundle, id, getLocale()) : '';
};

/* A step's or institution's own string, found by the pack its key starts with. Null where
   the pack has none, which for a note means the step has no note. */
const itemText = (key: string, field: string): string | null => {
  const bundle = bundledPackOf(key);
  return (bundle && packString(bundle, `${key}.${field}`, getLocale())) || null;
};

const SOCIAL_TITLE: Record<SocialGoalKey, Message> = {
  'social-family': m.roadmap_goal_social_family,
  'social-friends': m.roadmap_goal_social_friends,
  'social-work': m.roadmap_goal_social_work,
  'social-name-pronouns': m.roadmap_goal_social_name_pronouns,
  'social-accounts': m.roadmap_goal_social_accounts,
  'social-clothes': m.roadmap_goal_social_clothes,
  'social-voice': m.roadmap_goal_social_voice,
  'social-hair-makeup': m.roadmap_goal_social_hair_makeup
};

/** The country a pack describes. */
export const roadmapPackName = (pack: string): string => packText(pack, 'name');

/** What a reader has to know before reading a pack: what the procedure rests on and what
    about it is unsettled. */
export const roadmapPackCaveat = (pack: string): string => packText(pack, 'caveat');

/** What values the recorded marker this pack's procedure changes can hold. Kept apart from
    the caveat so the caveat stays at two sentences. */
export const roadmapPackMarkerNote = (pack: string): string => packText(pack, 'markerNote');

/** Where the pack's content was taken from. */
export const roadmapPackSources = (pack: string): string => packText(pack, 'sources');

/** The language a pack's text shows in: the app's, or the pack's source language when the
    pack is not translated into the app's language yet. */
export const roadmapPackLanguage = (pack: string): string => {
  const bundle = bundleOf(pack);
  return bundle ? packLanguage(bundle, getLocale()) : getLocale();
};

/** What a goal asks for. */
export const roadmapGoalTitle = (goal: string): string => (isSocialGoal(goal) ? SOCIAL_TITLE[goal]() : (itemText(goal, 'title') ?? ''));

/** The procedural detail behind a goal, where it has one. */
export const roadmapGoalNote = (goal: string): string | null => itemText(goal, 'note');

/** A second, independent line for a goal whose first note is already at the two-sentence
    cap. The Polish application's points at the marker note rather than repeating it. */
export const roadmapGoalNoteSecondary = (goal: string): string | null => itemText(goal, 'secondNote');

/* The names of the cut, for the nameless categories migration 111 made out of them
   (roadmap.ts, LEGACY_ROADMAP_TRACKS). Said in the current language until somebody renames
   the category. */
const LEGACY_CATEGORY_NAME: Record<(typeof LEGACY_ROADMAP_TRACKS)[number], Message> = {
  social: m.roadmap_category_social,
  presentational: m.roadmap_category_presentational,
  medical: m.roadmap_category_medical
};

/** A category's heading: what the person named it, or a cut track's own
    name for a category migration 111 made and nobody has renamed. */
export const roadmapCategoryName = (category: RoadmapCategory): string =>
  category.name || (LEGACY_CATEGORY_NAME[category.id as keyof typeof LEGACY_CATEGORY_NAME]?.() ?? '');

/* The institutions. Every one has a note: each says who acts and on what, which is what
   somebody standing at that office needs. */

/** A built-in institution's name. */
export const roadmapInstitutionName = (key: string): string => itemText(key, 'name') ?? '';

/** What a built-in institution does with the ruling, in a sentence or two. */
export const roadmapInstitutionNote = (key: string): string => itemText(key, 'note') ?? '';

const STATUS_WORD: Record<(typeof INSTITUTION_STATUSES)[number], Message> = {
  submitted: m.roadmap_institution_status_submitted,
  waiting: m.roadmap_institution_status_waiting,
  done: m.roadmap_institution_status_done
};

/** One change's status as a word. A stored word outside the three (the
    column has no CHECK) reads as "changed", the CHECK policy's "other";
    writes and archive import both refuse one. */
export const institutionStatusWord = (status: string): string =>
  isOneOf(INSTITUTION_STATUSES, status) ? STATUS_WORD[status]() : m.roadmap_institution_status_changed();

/** Where an institution stands, as the line under its name. */
export function institutionStateLine(state: { status: string | null; epochDay: number | null }, day: (epochDay: number) => string): string {
  if (state.status === null || state.epochDay === null) return m.roadmap_institution_not_started();
  const date = day(state.epochDay);
  if (state.status === 'submitted') return m.roadmap_institution_submitted_on({ date });
  if (state.status === 'waiting') return m.roadmap_institution_waiting_since({ date });
  if (state.status === 'done') return m.roadmap_institution_done_on({ date });
  return m.roadmap_institution_changed_on({ date });
}
