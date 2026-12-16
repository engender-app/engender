/* A pull request check on the country packs in src/lib/data/packs/. It fails any pack file
   that holds one of a few stems no pack has a reason to use, whatever the language: they are
   slurs or outdated clinical words about trans and intersex people. A pack arrives from a
   contributor form, an email or Weblate, so the pull request still opens and keeps what was
   sent; the red check tells the reviewer it is likely trolling.

   The app catalogues have their own, longer list with English and Polish phrase rules
   (BANNED_TERMS in check-copy.mjs). */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const PACKS_DIR = join(ROOT, 'src/lib/data/packs');

export const BANNED_PACK_STEMS = /transs?e(x|ks)u|tranny|herma(ph|f)rod|transvest/gi;

/**
 * Each banned stem in `text`, with the line it is on.
 * @param {string} text
 * @returns {{ line: number, word: string }[]}
 */
export function bannedPackWords(text) {
  return text.split('\n').flatMap((line, index) => [...line.matchAll(BANNED_PACK_STEMS)].map((match) => ({ line: index + 1, word: match[0] })));
}

/**
 * Every banned stem in every file under `dir`.
 * @returns {{ file: string, line: number, word: string }[]}
 */
export function packFindings(dir = PACKS_DIR) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .flatMap((entry) => {
      const file = join(entry.parentPath, entry.name);
      return bannedPackWords(readFileSync(file, 'utf8')).map((found) => ({ file: relative(ROOT, file), ...found }));
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const findings = packFindings();
  for (const { file, line, word } of findings) console.log(`FAIL ${file}:${line} holds "${word}"`);
  if (findings.length > 0) {
    console.log('A pack holds a word no pack has a reason to use. Read the pull request before merging it.');
    process.exit(1);
  }
  console.log('PASS no pack holds a banned stem');
}
