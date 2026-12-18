/* Check catalogue order, translated keys, unlocalized copy, Polish reader forms and caller
   coverage. Paraglide falls back to the base language for a message a language lacks, so a
   language still being translated may leave keys out; COMPLETE_LOCALES names the ones that
   may not. A missing generated accessor is already a type error.

   Message calls use named accessors in shipped source, including vocabulary labels.
   DEAD_ALLOW lists callers the source scan cannot see. The Polish check catches
   second-person gendered verb endings and a short list of known predicate adjectives.
   BANNED_TERMS fails any catalogue that uses a term trans people do not use about
   themselves; the stems match inflected forms and other languages' spellings. Both of
   these also read the country packs' text files in src/lib/data/packs/, by language.

   The literal count is kept per file in messages/untranslated-literals.txt. Run npm run
   check:copy -- --update after localizing a literal, and npm run check:copy -- --fix to
   restore catalogue order. */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'svelte/compiler';
import { isSerialized, pluralPart, serializeCatalogue } from './catalogue.mjs';
import { BASE_LOCALE, LOCALES } from './locales.mjs';

const BASELINE = 'messages/untranslated-literals.txt';
const PACKS = 'src/lib/data/packs';
const CATALOGUES = LOCALES.map((locale) => `messages/${locale}.json`);

/**
 * Languages whose catalogue must hold every key of the base one. A language Weblate is still
 * filling is left out: it may omit keys, which then read as the base text, but it may not hold
 * a key the base catalogue lacks. A language joins this set when its translators finish and a
 * speaker has reviewed it.
 */
const COMPLETE_LOCALES = new Set(['en', 'pl']);

/** Attributes a person reads or hears. The rest are for the machine. */
const SPOKEN_ATTRIBUTES = new Set([
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'alt',
  'placeholder',
  'title',
  // Components in this app take their copy through these two.
  'label',
  'text'
]);

/** At least one letter, in any alphabet. Separators and arrows are not copy. */
const A_WORD = /\p{L}/u;

/** Gendered second-person verb endings: "zrobiłaś", "zrobiłeś" and the conditional forms. */
const GENDERED_READER_ENDINGS = ['łaś', 'łeś', 'łabyś', 'łbyś'];

/**
 * Feminine predicate adjectives already found addressing the reader
 * directly, rather than agreeing with an ordinary feminine noun nearby
 * ("jesteś dumna" vs "wersja jest gotowa"). Kept short and literal on
 * purpose - see the file header.
 */
const GENDERED_READER_ADJECTIVES = new Set(['dumna', 'zauważona']);

/* Terms no catalogue may use. Each pattern reports the whole word or phrase it matched;
   `locales` limits a phrase to the language it belongs to. */
const BANNED_TERMS = [
  { pattern: /\p{L}*trans-?s?e(?:x|ks)u\p{L}*/giu },
  { pattern: /(?<!\p{L})trann(?:y|ie|ies)(?!\p{L})/giu },
  { pattern: /\p{L}*herma(?:ph|f)rod[iy]t\p{L}*/giu },
  { pattern: /\p{L}*trans[vw]est[iy]t\p{L}*/giu },
  { pattern: /(?<!\p{L})transgendered(?!\p{L})/giu, locales: ['en'] },
  { pattern: /(?<!\p{L})sex[- ]changes?(?!\p{L})/giu, locales: ['en'] },
  { pattern: /(?<!\p{L})biological(?:ly)? (?:male|female|man|woman|men|women|sex|boy|girl)s?(?!\p{L})/giu, locales: ['en'] },
  { pattern: /(?<!\p{L})born (?:a )?(?:man|woman|male|female|boy|girl)(?!\p{L})/giu, locales: ['en'] },
  { pattern: /(?<!\p{L})preferred pronouns?(?!\p{L})/giu, locales: ['en'] },
  { pattern: /(?<!\p{L})gender identity disorder(?!\p{L})/giu, locales: ['en'] },
  { pattern: /(?<!\p{L})zmian\p{L}* płci(?!\p{L})/giu, locales: ['pl'] }
];

/**
 * Polish keys the reader check flags wrongly: the word agrees with a noun in the
 * sentence, not with the reader. Every entry needs a reason.
 */
const GENDERED_ALLOW = new Map([
  ['effects_axis_summary_one', '"zauważona" agrees with "zmiana", the counted change']
]);

/**
 * Catalogue keys the text scan below cannot see a caller for, kept anyway.
 * Every entry needs a reason, the way the CSS ratchet's `SHARED` set does.
 */
const DEAD_ALLOW = new Map();

/**
 * Files the literal ratchet does not read, and why. Every entry needs a
 * reason, the way DEAD_ALLOW above and the CSS ratchet's `SHARED` set do.
 *
 * The ratchet is a rule about screens, and a screen's literal is text a
 * reader can end up looking at. DemoBar is not one: it is the review-only
 * control strip, `__DEMO__` compiles it out of a production build, and
 * verify-build.mjs greps the emitted JavaScript and CSS to prove its copy is
 * not in there. Recorded rather than exempt, which is when the cost showed:
 * the count had climbed 15 -> 16 on a demo control added by another ticket,
 * and a ratchet that turns "add a jump button" into "re-record a copy
 * baseline" is asking sessions to update a number nobody reads instead of
 * catching copy a reader could see.
 */
const UNSCANNED = new Map([
  [
    'src/lib/components/DemoBar.svelte',
    'review-only, compiled out of production builds - verify-build.mjs proves its copy never ships'
  ]
]);

/**
 * Keys one catalogue has and the other does not, in both directions.
 *
 * @param {Record<string, unknown>} en
 * @param {Record<string, unknown>} pl
 * @returns {string[]}
 */
export function catalogueProblems(en, pl) {
  return missingKeyFindings(en, pl, 'pl', true).map(({ message }) => message);
}

/** The messages a catalogue holds: a plural group counts once, under its base key.
 * @param {Record<string, unknown>} catalogue @returns {string[]} */
function messageKeys(catalogue) {
  return [...new Set(Object.keys(catalogue).map((key) => pluralPart(key).base))];
}

/** @param {Record<string, unknown>} base @param {Record<string, unknown>} other
 * @param {string} locale the language of `other`
 * @param {boolean} complete whether it may not leave a key out */
function missingKeyFindings(base, other, locale, complete) {
  const enKeys = messageKeys(base);
  const plKeys = messageKeys(other);

  return [
    ...(complete ? enKeys.filter((key) => !plKeys.includes(key)).map((key) => ({ key, message: `${key} is missing from messages/${locale}.json` })) : []),
    ...plKeys.filter((key) => !enKeys.includes(key)).map((key) => ({ key, message: `${key} is missing from messages/${BASE_LOCALE}.json` }))
  ];
}

/** Per-language key findings for every catalogue against the base one.
 * @param {Record<string, Record<string, unknown>>} catalogues by language */
export function localeKeyFindings(catalogues) {
  return Object.entries(catalogues).filter(([locale]) => locale !== BASE_LOCALE).flatMap(([locale, catalogue]) =>
    missingKeyFindings(catalogues[BASE_LOCALE], catalogue, locale, COMPLETE_LOCALES.has(locale)));
}

/**
 * Catalogues whose text is not what scripts/catalogue.mjs would write: keys
 * out of order, or the formatting drifted. Sorted keys are what keep parallel
 * branches from colliding on the same spot at the end of the file.
 *
 * @param {Record<string, string>} texts  file path to file contents
 * @returns {string[]}
 */
export function catalogueOrderProblems(texts) {
  return Object.entries(texts)
    .filter(([, text]) => !isSerialized(text))
    .map(([file]) => `${file} is not in serializer order. Run \`npm run check:copy -- --fix\`.`);
}

/**
 * Rewrites, in place, each catalogue that is not in serializer order.
 *
 * @param {string[]} files
 */
export function fixCatalogues(files) {
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    if (!isSerialized(text)) writeFileSync(file, serializeCatalogue(JSON.parse(text)));
  }
}

/**
 * Polish strings that gender the reader: a word ending in "-łaś" (the
 * feminine second-person past-tense clitic, e.g. "czułaś", "zapisałaś") or
 * a known feminine predicate adjective aimed at the reader.
 *
 * @param {Record<string, unknown>} pl
 * @returns {string[]}
 */
export function genderedReaderProblems(pl) {
  return genderedReaderFindings(pl).map(({ message }) => message);
}

/**
 * @param {Record<string, unknown>} pl
 * @param {string} [file] where the strings are, for the message
 */
function genderedReaderFindings(pl, file = 'messages/pl.json') {
  const problems = [];
  for (const [key, value] of Object.entries(pl)) {
    if (typeof value !== 'string' || GENDERED_ALLOW.has(key)) continue;
    const words = value.match(/\p{L}+/gu) ?? [];
    for (const word of words) {
      const lower = word.toLowerCase();
      if (GENDERED_READER_ENDINGS.some((ending) => lower.endsWith(ending)) || GENDERED_READER_ADJECTIVES.has(lower)) {
        problems.push({ key, message: `${key} genders the reader: "${word}" in ${file}` });
      }
    }
  }
  return problems;
}

/**
 * Catalogue strings that use a term from BANNED_TERMS, one problem per match.
 *
 * @param {Record<string, Record<string, unknown>>} catalogues by locale
 * @param {(locale: string) => string} [fileOf] where a locale's strings are, for the message
 * @returns {string[]}
 */
export function bannedTermProblems(catalogues, fileOf = (locale) => `messages/${locale}.json`) {
  const problems = [];
  for (const [locale, catalogue] of Object.entries(catalogues)) {
    for (const [key, value] of Object.entries(catalogue)) {
      if (typeof value !== 'string') continue;
      for (const { pattern, locales } of BANNED_TERMS) {
        if (locales && !locales.includes(locale)) continue;
        for (const [term] of value.matchAll(pattern)) {
          problems.push(`${key} uses "${term}", a banned term, in ${fileOf(locale)}`);
        }
      }
    }
  }
  return problems;
}

/**
 * The reader and banned-term rules over every country pack's text files. A text file is
 * named for its language (`pl.json`, `en.json`); `pack.json` holds structure, not text.
 *
 * @param {string} [dir]
 * @returns {string[]}
 */
export function packCopyProblems(dir = PACKS) {
  const problems = [];
  for (const country of readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
    for (const name of readdirSync(join(dir, country.name))) {
      if (name === 'pack.json' || !name.endsWith('.json')) continue;
      const file = `${dir}/${country.name}/${name}`;
      const locale = name.slice(0, -'.json'.length);
      const text = JSON.parse(readFileSync(file, 'utf8'));
      if (locale === 'pl') problems.push(...genderedReaderFindings(text, file).map(({ message }) => message));
      problems.push(...bannedTermProblems({ [locale]: text }, () => file));
    }
  }
  return problems;
}

/**
 * Every `m.<key>` / `messages.<key>` identifier called anywhere in the given
 * files, read as plain text rather than parsed - see the file header for why
 * that is sound here.
 *
 * @param {string[]} files
 * @returns {Set<string>}
 */
export function collectReferencedKeys(files) {
  return new Set(collectReferenceSites(files).keys());
}

/** @param {string[]} files @returns {Map<string, { file: string, line: number }[]>} */
export function collectReferenceSites(files) {
  const sites = new Map();
  const pattern = /\b(?:m|messages)\.([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const [index, line] of lines.entries()) {
      for (const match of line.matchAll(pattern)) {
        if (!sites.has(match[1])) sites.set(match[1], []);
        sites.get(match[1]).push({ file, line: index + 1 });
      }
    }
  }
  return sites;
}

/** The shipped source files whose calls count as using a key.
 * @param {string} root @returns {string[]} */
export function copySourceFiles(root = process.cwd()) {
  return execFileSync('git', ['ls-files', '-z', 'src'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter((file) => /\.(svelte|ts|js)$/.test(file)).map((file) => resolve(root, file)).filter(existsSync);
}

/**
 * Catalogue keys no file calls by name and DEAD_ALLOW does not explain.
 *
 * @param {Record<string, unknown>} catalogue
 * @param {Set<string>} referenced
 * @param {Map<string, string>} allowList
 * @returns {string[]}
 */
export function deadKeyProblems(catalogue, referenced, allowList) {
  return deadKeyFindings(catalogue, referenced, allowList).map(({ message }) => message);
}

/** @param {Record<string, unknown>} catalogue @param {Set<string>} referenced
 * @param {Map<string, string>} allowList */
function deadKeyFindings(catalogue, referenced, allowList) {
  return messageKeys(catalogue)
    .filter((key) => !referenced.has(key) && !allowList.has(key))
    .map((key) => ({ key, message: `${key} is in the catalogues but nothing calls m.${key} or messages.${key}` }));
}

/** Per-key findings: missing in one language, gendering the reader, or uncalled.
 * @param {Record<string, unknown>} en @param {Record<string, unknown>} pl
 * @param {Set<string>} referenced @returns {{ key: string, message: string }[]} */
export function catalogueFindings(en, pl, referenced) {
  return [
    ...missingKeyFindings(en, pl, 'pl', true),
    ...genderedReaderFindings(pl),
    ...deadKeyFindings({ ...en, ...pl }, referenced, DEAD_ALLOW)
  ];
}

/**
 * User-facing text written straight into a Svelte file's markup, from the
 * parsed template rather than by pattern-matching the source: a template
 * knows the difference between a text node, an expression, a comment and the
 * script block, and a regular expression over the file does not.
 *
 * @param {string} source
 * @returns {{ text: string, attribute: string | null, line: number }[]}
 */
export function findLiterals(source) {
  /** @type {{ text: string, attribute: string | null, line: number }[]} */
  const found = [];
  // The script and style blocks hang off the root separately from the
  // template, so walking the template alone never reaches them.
  const { fragment } = parse(source, { modern: true });
  /** @type {(offset: number) => number} */
  const lineOf = (offset) => source.slice(0, offset).split('\n').length;

  /** @type {(node: unknown, attribute: string | null) => void} */
  const walk = (node, attribute) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return void node.forEach((child) => walk(child, attribute));

    const { type } = /** @type {{ type?: string }} */ (node);
    if (type === 'Text') {
      const { data, start } = /** @type {{ data: string, start: number }} */ (node);
      const text = data.trim();
      if (text && A_WORD.test(text)) found.push({ text, attribute, line: lineOf(start) });
      return;
    }
    // An expression is code, and a comment is for whoever reads the file.
    // `style:--x="{n}px"` parses to a StyleDirective whose value is the same
    // mixed text+expression shape as an attribute's, so its trailing "px" is
    // CSS, not something anyone reads.
    if (type === 'ExpressionTag' || type === 'Comment') return;
    if (type === 'StyleDirective') return;
    if (type === 'Attribute') {
      const { name, value } = /** @type {{ name: string, value: unknown }} */ (node);
      if (SPOKEN_ATTRIBUTES.has(name)) walk(value, name);
      return;
    }

    for (const value of Object.values(node)) walk(value, attribute);
  };

  walk(fragment, null);
  return found;
}

/**
 * How the counts differ from the record, in either direction.
 *
 * @param {Record<string, number>} counts    what the files hold now
 * @param {Record<string, number>} baseline  what the record says
 * @returns {string[]}
 */
export function ratchetProblems(counts, baseline) {
  const problems = [];
  for (const file of [...new Set([...Object.keys(counts), ...Object.keys(baseline)])].sort()) {
    const now = counts[file] ?? 0;
    const recorded = baseline[file] ?? 0;
    if (now > recorded) {
      problems.push(
        `${file} has ${now} user-facing literal(s) outside the catalogues, up from ${recorded}. ` +
          'Add the new copy to messages/en.json and messages/pl.json.'
      );
    } else if (now < recorded) {
      problems.push(
        `${file} is down to ${now} from ${recorded}. Run \`node scripts/check-copy.mjs --update\` ` +
          'so the count cannot climb back.'
      );
    }
  }
  return problems;
}

/** The record, as a file. Sorted by path, so a diff shows only real movement. */
function readBaseline() {
  /** @type {Record<string, number>} */
  const baseline = {};
  for (const line of readFileSync(BASELINE, 'utf8').split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [count, file] = line.trim().split(/\s+/);
    baseline[file] = Number(count);
  }
  return baseline;
}

/** @param {Record<string, number>} counts */
function writeBaseline(counts) {
  const header = [
    '# Screens with user-facing text written straight into the markup instead of',
    '# coming from messages/en.json and messages/pl.json, and how many literals',
    '# each one still has. Checked on every pull request by scripts/check-copy.mjs:',
    '# a count may not go up, and one that goes down is recorded here with',
    '# `node scripts/check-copy.mjs --update`.',
    '#',
    '# Phase 0 and phase 1 left these behind, and tickets 19 and 23 work them',
    '# down. Files the ratchet does not read at all are named in the script,',
    "# under UNSCANNED, each with the reason it is not a screen's copy.",
    ''
  ];
  const lines = Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, count]) => `${count} ${file}`);
  writeFileSync(BASELINE, [...header, ...lines, ''].join('\n'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const refFiles = copySourceFiles();
  const files = refFiles.map((file) => relative(process.cwd(), file))
    .filter((file) => file.endsWith('.svelte') && !UNSCANNED.has(file));

  /** @type {Record<string, number>} */
  const counts = {};
  for (const file of files) {
    const literals = findLiterals(readFileSync(file, 'utf8'));
    if (literals.length) counts[file] = literals.length;
  }

  if (process.argv.includes('--update')) {
    writeBaseline(counts);
    console.log(`Recorded ${Object.values(counts).reduce((a, b) => a + b, 0)} literal(s) in ${BASELINE}`);
    process.exit(0);
  }

  if (process.argv.includes('--fix')) fixCatalogues(CATALOGUES);

  const catalogues = Object.fromEntries(LOCALES.map((locale) => [locale, JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'))]));
  const referenced = collectReferencedKeys(refFiles);
  const problems = [
    ...catalogueOrderProblems(Object.fromEntries(CATALOGUES.map((file) => [file, readFileSync(file, 'utf8')]))),
    ...ratchetProblems(counts, readBaseline()),
    ...localeKeyFindings(catalogues).map(({ message }) => message),
    ...genderedReaderFindings(catalogues.pl ?? {}).map(({ message }) => message),
    ...bannedTermProblems(catalogues),
    ...packCopyProblems(),
    ...deadKeyFindings(Object.assign({}, ...Object.values(catalogues)), referenced, DEAD_ALLOW).map(({ message }) => message)
  ];

  for (const problem of problems) console.log('FAIL', problem);
  if (problems.length) {
    console.log(`\n${problems.length} FAILURE(S)`);
    process.exit(1);
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`PASS every catalogue is in serializer order (${LOCALES.join(', ')})`);
  console.log(`PASS no catalogue holds a key the base one lacks, and ${[...COMPLETE_LOCALES].join(', ')} hold every key`);
  console.log(
    `PASS no new user-facing literals (${total} known, in ${Object.keys(counts).length} file(s), ` +
      `${UNSCANNED.size} file(s) not scanned)`
  );
  console.log('PASS no Polish string genders the reader, in the catalogues or the packs');
  console.log(`PASS no catalogue or pack uses a banned term (${BANNED_TERMS.length} patterns)`);
  console.log(`PASS no catalogue key sits with no caller (${referenced.size} referenced, ${DEAD_ALLOW.size} allow-listed)`);
}
