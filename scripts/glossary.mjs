/* The Weblate glossary, messages/glossary/pl.tbx, written from
   messages/lexicon.json. The lexicon is the one place terms are decided:
   the strings server rewrites this file whenever it saves the lexicon, and
   tests/node/i18n/glossary.test.ts fails when the committed file is stale.
   Weblate keeps the other languages' glossaries beside it; only pl.tbx
   comes from here.

   Each term is one TBX entry with Weblate's `terminology` flag, so Weblate
   copies it into every language's glossary: the English singular (or the
   phrase), the Polish nominative, and the explanation as the source
   explanation. The maintainer's `note` stays out. An untranslatable term
   is marked read-only the way Weblate reads it from TBX.

   CLI: node scripts/glossary.mjs */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const GLOSSARY_FILE = 'messages/glossary/pl.tbx';

const escape = (/** @type {string} */ text) => text
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The word a glossary shows for one side of a term.
 * @param {any} term @param {'en' | 'pl'} locale */
const headword = (term, locale) => term.kind === 'noun'
  ? term[locale].forms[locale === 'en' ? 'sg' : 'nom.sg']
  : term[locale].forms.base;

/** @param {any} term @param {'en' | 'pl'} locale */
const langSet = (term, locale) =>
  `        <langSet xml:lang="${locale}"><tig><term>${escape(headword(term, locale))}</term></tig></langSet>\n`;

/** @param {{ terms: any[] }} lexicon @returns {string} the file's text */
export function glossaryTbx(lexicon) {
  const entries = lexicon.terms.map((term) =>
    `      <termEntry id="${escape(term.id)}" weblate-flags="terminology">\n` +
    (term.explanation ? `        <descrip>${escape(term.explanation)}</descrip>\n` : '') +
    (term.untranslatable ? '        <descrip type="Translation needed">No</descrip>\n' : '') +
    langSet(term, 'en') +
    (headword(term, 'pl') ? langSet(term, 'pl') : '') +
    '      </termEntry>\n').join('');
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<martif type="TBX" xml:lang="en">\n' +
    '  <martifHeader>\n' +
    '    <fileDesc><sourceDesc><p>Generated from messages/lexicon.json by scripts/glossary.mjs. Change the lexicon, not this file.</p></sourceDesc></fileDesc>\n' +
    '  </martifHeader>\n' +
    '  <text>\n' +
    '    <body>\n' +
    entries +
    '    </body>\n' +
    '  </text>\n' +
    '</martif>\n';
}

/** @param {string} root @param {{ terms: any[] }} lexicon */
export function writeGlossary(root, lexicon) {
  const file = join(root, GLOSSARY_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, glossaryTbx(lexicon));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  writeGlossary(root, JSON.parse(readFileSync(join(root, 'messages/lexicon.json'), 'utf8')));
  console.log(`Wrote ${GLOSSARY_FILE}.`);
}
