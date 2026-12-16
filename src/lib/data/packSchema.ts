/* The country pack schema, in one module with no imports: the types, the text keys a pack
   asks for, packProblems, and packFromSubmission, which turns what a contributor sends
   into a pack. The app, the pack tests, the issue Action and `npm run pack:import` all load
   this file (Node runs it as it is), and the landing page copies it, so nothing here may
   import anything. */

export interface PackStep {
  readonly key: string;
  readonly note?: boolean;
  readonly secondNote?: boolean;
}

export interface Pack {
  /** The country code. Every step and institution key starts with it and a dash. */
  readonly key: string;
  /** The language the source text is written in. */
  readonly source: string;
  /** Who wrote it: the app's maintainer, or contributors through the pack pipeline. */
  readonly origin: 'maintainer' | 'contributors';
  /** The day the steps were last checked against their sources, an ISO day. */
  readonly reviewedOn: string;
  /** How many native speakers checked it on `reviewedOn`. */
  readonly reviewers: number;
  readonly steps: readonly PackStep[];
  /** The offices to update after the ruling, each with a name and a note. */
  readonly institutions: readonly string[];
  readonly institutionsReviewedOn: string;
  /** Old step key to the step key that replaced it. */
  readonly renamed: Readonly<Record<string, string>>;
  /** Step and institution keys taken out on purpose, with no step to carry their ticks to.
      A tick or a filed document on one stays in the journal, unseen. Packs released before
      this list existed have none, and lostKeys reads them as retiring nothing. */
  readonly retired: readonly string[];
}

export type PackTexts = Readonly<Record<string, string>>;

export interface BundledPack {
  readonly pack: Pack;
  /** By language; the source language is always present. */
  readonly texts: Readonly<Record<string, PackTexts>>;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The figures in a string. Only digits count: a translation that spells "7" out as
    "seven" reads as having none. */
const figuresIn = (text: string): Set<string> => new Set(text.match(/\d+/g) ?? []);

/** Every text key the pack's structure asks for, required or not, mapped to whether the
    source must hold it. */
function textKeys(pack: Pack): Map<string, boolean> {
  const keys = new Map<string, boolean>([
    ['name', true],
    ['caveat', true],
    ['markerNote', true],
    ['sources', true]
  ]);
  for (const step of pack.steps) {
    keys.set(`${step.key}.title`, true);
    keys.set(`${step.key}.note`, step.note === true);
    keys.set(`${step.key}.secondNote`, step.secondNote === true);
  }
  for (const key of pack.institutions) {
    keys.set(`${key}.name`, true);
    keys.set(`${key}.note`, true);
  }
  return keys;
}

/** What is wrong with a pack, one line each; empty when nothing is. This replaces the
    typecheck the packs had as code: a step with no title, a note flag with no note, a
    translation of text the source no longer has, or one missing a figure the source
    has. */
export function packProblems({ pack, texts }: BundledPack): string[] {
  const problems: string[] = [];
  const source = texts[pack.source];
  if (!source) return [`${pack.key}: no text file for its source language "${pack.source}"`];

  if (!isCountryCode(pack.key)) problems.push(`${pack.key}: the key is not a two-letter country code`);
  if (pack.origin !== 'maintainer' && pack.origin !== 'contributors') problems.push(`${pack.key}: origin "${pack.origin}" is neither maintainer nor contributors`);
  for (const day of [pack.reviewedOn, pack.institutionsReviewedOn]) {
    if (!ISO_DAY.test(day) || Number.isNaN(Date.parse(day))) problems.push(`${pack.key}: "${day}" is not an ISO day`);
  }
  if (!Number.isInteger(pack.reviewers) || pack.reviewers < 0) problems.push(`${pack.key}: reviewers is not a count`);

  const items = [...pack.steps.map((step) => step.key), ...pack.institutions];
  for (const [index, key] of items.entries()) {
    if (!key.startsWith(`${pack.key}-`)) problems.push(`${key}: does not start with "${pack.key}-"`);
    if (items.indexOf(key) !== index) problems.push(`${key}: listed twice`);
  }
  const steps = new Set(pack.steps.map((step) => step.key));
  for (const [from, to] of Object.entries(pack.renamed)) {
    if (steps.has(from)) problems.push(`renamed ${from}: still a step`);
    if (!steps.has(to)) problems.push(`renamed ${from}: "${to}" is not a step`);
  }
  if (!Array.isArray(pack.retired)) problems.push(`${pack.key}: retired is not a list of keys`);
  else {
    for (const [index, key] of pack.retired.entries()) {
      if (pack.retired.indexOf(key) !== index) {
        problems.push(`retired ${key}: listed twice`);
        continue;
      }
      if (items.includes(key)) problems.push(`retired ${key}: still a step or an institution`);
      if (key in pack.renamed) problems.push(`retired ${key}: also renamed`);
      if (!key.startsWith(`${pack.key}-`)) problems.push(`retired ${key}: does not start with "${pack.key}-"`);
    }
  }

  const wanted = textKeys(pack);
  for (const [id, required] of wanted) {
    if (required && !source[id]?.trim()) problems.push(`${pack.source}.json: no text for ${id}`);
  }
  for (const [language, text] of Object.entries(texts)) {
    for (const [id, value] of Object.entries(text)) {
      if (typeof value !== 'string') problems.push(`${language}.json: ${id} is not text`);
      if (language === pack.source ? !wanted.get(id) : !(id in source)) {
        problems.push(language === pack.source ? `${language}.json: pack.json asks for no ${id}` : `${language}.json: ${id} is not in the source`);
      } else if (language !== pack.source && typeof value === 'string' && typeof source[id] === 'string') {
        /* Fees, deadlines and dates are written as figures in every language, so a
           translation missing one of the source's figures is a translation of older
           wording. A translation may add figures of its own. */
        const own = figuresIn(value);
        const missing = [...figuresIn(source[id])].filter((figure) => !own.has(figure));
        if (missing.length > 0) problems.push(`${language}.json: ${id} lacks the source's ${missing.join(', ')}`);
      }
    }
  }
  return problems;
}

/** Every key `before` knew that `after` does not: a key a released pack had, which a later
    one dropped without renaming or retiring it. Journals store these keys, so each one has
    to stay known. A pack from before `retired` existed retires nothing. */
export function lostKeys(before: Pack, after: Pack): string[] {
  const known = (pack: Pack) => [...pack.steps.map((step) => step.key), ...pack.institutions, ...Object.keys(pack.renamed), ...(pack.retired ?? [])];
  const now = new Set(known(after));
  return known(before).filter((key) => !now.has(key));
}

/** A two-letter country code, which is also the folder name and every key's prefix. */
export const isCountryCode = (value: unknown): value is string => typeof value === 'string' && /^[a-z]{2}$/.test(value);

const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const MAX_STEPS = 80;
const MAX_STRING = 4000;
const PACK_FIELDS = new Set(['key', 'source', 'steps', 'institutions', 'renamed', 'retired', 'origin', 'reviewedOn', 'reviewers', 'institutionsReviewedOn']);
const STEP_FIELDS = new Set(['key', 'note', 'secondNote']);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The shape of what a contributor sent, before the pack rules look at it. Returns the
    pack's structure and its texts with the right types, or what is wrong. */
function submissionShape(input: unknown): { problems: string[] } | { pack: Record<string, unknown>; steps: PackStep[]; institutions: string[]; renamed: Record<string, string>; retired: string[]; texts: Record<string, Record<string, unknown>> } {
  if (!isRecord(input)) return { problems: ['the submission is not an object'] };
  const problems: string[] = [];
  const { pack, texts } = input;
  if (!isRecord(pack)) problems.push('"pack" is not an object');
  if (!isRecord(texts)) problems.push('"texts" is not an object');
  if (!isRecord(pack) || !isRecord(texts)) return { problems };

  for (const field of Object.keys(pack)) if (!PACK_FIELDS.has(field)) problems.push(`pack: "${field}" is not a field of a pack`);
  if (!isCountryCode(pack.key)) problems.push('pack: the key is not a two-letter country code');
  if (typeof pack.source !== 'string' || !LANGUAGE.test(pack.source)) problems.push('pack: the source is not a language code');

  const steps: PackStep[] = [];
  if (!Array.isArray(pack.steps) || pack.steps.length === 0) problems.push('pack: steps is not a list with at least one step');
  else if (pack.steps.length > MAX_STEPS) problems.push(`pack: steps has more than ${MAX_STEPS} steps`);
  else {
    for (const [index, step] of pack.steps.entries()) {
      if (!isRecord(step) || typeof step.key !== 'string') {
        problems.push(`steps[${index}] is not an object with a key`);
        continue;
      }
      for (const field of Object.keys(step)) if (!STEP_FIELDS.has(field)) problems.push(`${step.key}: "${field}" is not a field of a step`);
      for (const flag of ['note', 'secondNote']) {
        if (flag in step && typeof step[flag] !== 'boolean') problems.push(`${step.key}: ${flag} is not true or false`);
      }
      steps.push({ key: step.key, ...(step.note === true && { note: true }), ...(step.secondNote === true && { secondNote: true }) });
    }
  }

  const institutions = pack.institutions ?? [];
  if (!Array.isArray(institutions) || institutions.some((key) => typeof key !== 'string')) problems.push('pack: institutions is not a list of keys');
  const renamed = pack.renamed ?? {};
  if (!isRecord(renamed) || Object.values(renamed).some((to) => typeof to !== 'string')) problems.push('pack: renamed is not a map from old key to new key');
  const retired = pack.retired ?? [];
  if (!Array.isArray(retired) || retired.some((key) => typeof key !== 'string')) problems.push('pack: retired is not a list of keys');

  const typedTexts: Record<string, Record<string, unknown>> = {};
  for (const [language, text] of Object.entries(texts)) {
    if (!LANGUAGE.test(language)) problems.push(`texts: "${language}" is not a language code`);
    else if (!isRecord(text)) problems.push(`${language}.json is not an object`);
    else {
      typedTexts[language] = text;
      for (const [id, value] of Object.entries(text)) {
        if (typeof value !== 'string') problems.push(`${language}.json: ${id} is not text`);
        else if (value.length > MAX_STRING) problems.push(`${language}.json: ${id} is longer than ${MAX_STRING} characters`);
      }
    }
  }
  if (problems.length > 0) return { problems };
  return { pack, steps, institutions: institutions as string[], renamed: renamed as Record<string, string>, retired: retired as string[], texts: typedTexts };
}

/** What a contributor sends, as a pack: `{ pack, texts }`, where `pack` is pack.json
    without the review fields and `texts` maps a language to its flat text file. The review
    fields are set here, never taken from the sender: a new pack is dated `today` with no
    reviewers, an update keeps the dates and count it had until the merging review changes
    them, and `renamed` and `retired` keep their old entries so earlier ticks stay
    accounted for. An update (`existing` is the pack being
    changed) keeps the translations of every key the new source still has, so a step with
    a new key loses the translations of its old wording. */
export function packFromSubmission(input: unknown, existing: BundledPack | undefined, today: string): { pack: BundledPack } | { problems: string[] } {
  const shape = submissionShape(input);
  if ('problems' in shape) return shape;
  const source = shape.pack.source as string;
  if (existing && existing.pack.source !== source) return { problems: [`${existing.pack.key}: the source language is "${existing.pack.source}", not "${source}"`] };

  const texts: Record<string, PackTexts> = {};
  const sourceText = shape.texts[source];
  for (const [language, text] of Object.entries(existing?.texts ?? {})) {
    if (language === source) continue;
    texts[language] = Object.fromEntries(Object.entries(text).filter(([id]) => sourceText !== undefined && id in sourceText));
  }
  Object.assign(texts, shape.texts as Record<string, PackTexts>);

  const pack: Pack = {
    key: shape.pack.key as string,
    source,
    origin: existing?.pack.origin ?? 'contributors',
    reviewedOn: existing?.pack.reviewedOn ?? today,
    reviewers: existing?.pack.reviewers ?? 0,
    steps: shape.steps,
    institutions: shape.institutions,
    institutionsReviewedOn: existing?.pack.institutionsReviewedOn ?? today,
    renamed: { ...existing?.pack.renamed, ...shape.renamed },
    retired: [...new Set([...(existing?.pack.retired ?? []), ...shape.retired])]
  };
  const bundle: BundledPack = { pack, texts };
  const problems = packProblems(bundle);
  return problems.length > 0 ? { problems } : { pack: bundle };
}

/** The files of a pack as they sit in packs/<country>/: each file's name and its text, JSON
    with a 2-space indent and a final newline, the format Weblate is set to write. */
export function renderPackFiles({ pack, texts }: BundledPack): Record<string, string> {
  const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
  const files: Record<string, string> = { 'pack.json': json(pack) };
  for (const [language, text] of Object.entries(texts)) files[`${language}.json`] = json(text);
  return files;
}
