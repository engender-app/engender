/* What the two routes into a pack pull request share: the issue form and `npm run pack:import`
   both end up here. A submission is the one JSON file the landing page produces; it is
   checked by packFromSubmission in src/lib/data/packSchema.ts (the same rules the pack tests
   run) and, when it is whole, written as packs/<cc>/. Node runs the .ts file as it is. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCountryCode, packFromSubmission, renderPackFiles } from '../src/lib/data/packSchema.ts';

export const PACKS_DIR = fileURLToPath(new URL('../src/lib/data/packs', import.meta.url));

/** The pack already in `packsDir` for this country, or undefined.
 * @param {string} packsDir
 * @param {string} cc
 * @returns {import('../src/lib/data/packSchema.ts').BundledPack | undefined}
 */
function readPack(packsDir, cc) {
  const dir = join(packsDir, cc);
  if (!existsSync(join(dir, 'pack.json'))) return undefined;
  /** @type {Record<string, Record<string, string>>} */
  const texts = {};
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.json') && name !== 'pack.json') texts[name.slice(0, -'.json'.length)] = JSON.parse(readFileSync(join(dir, name), 'utf8'));
  }
  return { pack: JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8')), texts };
}

/**
 * Check a submission and, when it is a whole pack, write packs/<cc>/ into `packsDir`.
 * Nothing is written when anything is wrong.
 * @param {string} text the submission file's text
 * @param {{ packsDir?: string, today: string }} options
 * @returns {{ ok: true, cc: string, files: string[] } | { ok: false, problems: string[] }}
 */
export function importPack(text, { packsDir = PACKS_DIR, today }) {
  let input;
  try {
    input = JSON.parse(text);
  } catch (error) {
    return { ok: false, problems: [`the file is not valid JSON (${error instanceof Error ? error.message : error})`] };
  }
  const cc = input?.pack?.key;
  const existing = isCountryCode(cc) ? readPack(packsDir, cc) : undefined;
  const result = packFromSubmission(input, existing, today);
  if ('problems' in result) return { ok: false, problems: result.problems };

  const dir = join(packsDir, result.pack.pack.key);
  mkdirSync(dir, { recursive: true });
  const files = Object.entries(renderPackFiles(result.pack));
  for (const [name, content] of files) writeFileSync(join(dir, name), content);
  return { ok: true, cc: result.pack.pack.key, files: files.map(([name]) => join(dir, name)) };
}

/** The pack file out of an issue made with the roadmap-pack form: the text under its "Pack file"
    heading, with the code fence the form adds taken off.
 * @param {string} body
 * @returns {{ text: string, problem?: undefined } | { problem: string, text?: undefined }}
 */
export function extractIssuePack(body) {
  const section = body.replace(/\r\n/g, '\n').match(/^### Pack file[ \t]*\n([\s\S]*?)(?=^### |(?![\s\S]))/m);
  if (!section) return { problem: 'The issue has no pack file section. Use the roadmap-pack form.' };
  const text = section[1]
    .trim()
    .replace(/^```(?:json)?\n/, '')
    .replace(/\n```$/, '')
    .trim();
  if (text === '' || text === '_No response_') return { problem: 'The pack file field is empty.' };
  return { text };
}

/** The issue comment for a submission that did not become a pull request.
 * @param {string[]} problems
 */
export function problemComment(problems) {
  // The lines quote the sender's own text, so take out what would mention someone or break the markup.
  const plain = (/** @type {string} */ line) => line.replace(/[@`<>]/g, '');
  return `No pull request was opened, because the pack file has these problems:\n\n${problems.map((line) => `- ${plain(line)}`).join('\n')}\n\nFix the file and open a new issue from the form. Nothing was saved.`;
}

/** The pull request that adds or changes a pack. `from` says where the file came from, for
    the reviewer: "issue #12" or "an emailed file".
 * @param {{ cc: string, from: string, closes?: number }} options
 */
export function pullRequest({ cc, from, closes }) {
  const body = [
    `Adds or changes the ${cc} pack, from ${from}. The pack file passed the pack schema; nobody has read the text yet.`,
    '',
    'Before merging:',
    '',
    '- The Language check must pass. A red check means the file holds a word no pack has a reason to use; read the whole diff.',
    '- Read the steps against their sources. Set `reviewedOn` and `reviewers` in `pack.json` to what this review covered.',
    '- Translations go through Weblate, not this pull request.',
    ...(closes ? ['', `Closes #${closes}.`] : [])
  ].join('\n');
  return { title: `Pack ${cc}: ${from}`, body };
}
