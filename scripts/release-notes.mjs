/* The release notes for one version, read out of CHANGELOG.md. The release pipeline calls this before it builds anything, so a tag
   with no notes fails while nothing has been published yet.

   Four call-outs are required, and they are the four a person needs before
   installing: whether the database schema moved, whether the Archive format
   moved, whether anything about encryption has to migrate, and how old a
   version this release can still update from. "none" is a fine answer.
   Nothing at all is not, because a skipped line reads like an answered one.

   From 1.3.0 a section whose schema or Archive answer is not "none" must also have
   What changed notes (src/lib/whatChanged/notes/<version>.json, English and Polish)
   or a "- What changed notes: none needed, <reason>" line.

   Run it directly - `node scripts/release-notes.mjs [version]` - to print
   what the release would say. Without an argument it asks
   scripts/app-version.mjs what this checkout is, the same way the pipeline
   does, so the notes and the bundle cannot end up describing different
   versions. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { appVersion } from './app-version.mjs';
import { latestSchemaVersion } from './release-schema.mjs';

/** The lines a release section has to answer, exactly as they are written. */
export const REQUIRED_CALL_OUTS = [
  'Schema changes',
  'Archive format changes',
  'Security migrations',
  'Minimum supported version'
];

/** The optional line a release uses to say its schema or Archive change needs no What changed sheet. */
export const NO_NOTES_LABEL = 'What changed notes';

/** The first release held to the What changed rule. Earlier ones shipped before the sheet existed. */
const FIRST_ENFORCED = '1.3.0';

/** @param {string} version */
const notesPath = (version) => `src/lib/whatChanged/notes/${version}.json`;

/** @param {string} version */
const defaultReadNotes = (version) => {
  const file = fileURLToPath(new URL(`../${notesPath(version)}`, import.meta.url));
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

/** @param {string} version @param {string} floor */
const atLeast = (version, floor) => {
  const [a, b] = [version, floor].map((v) => v.split(/[-+]/, 1)[0].split('.').map((n) => Number(n) || 0));
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
};

/** The text after the colon of a call-out line, or null when the section has no such line.
 * @param {string} notes @param {string} label */
function callOut(notes, label) {
  const line = notes.split('\n').find((text) => text.trim().toLowerCase().startsWith(`- ${label.toLowerCase()}:`));
  return line ? line.slice(line.indexOf(':') + 1).trim() : null;
}

/** @param {string} answer */
const isNone = (answer) => /^none\b/i.test(answer);

/**
 * A release that moves the schema or the Archive format owes the What changed sheet its notes,
 * in both languages with the same number of paragraphs, unless it says in a
 * "- What changed notes: none needed, <reason>" line that nothing a person can see goes away.
 * A notes file that exists is checked whatever the call-outs say.
 *
 * @param {string} notes
 * @param {string} version
 * @param {(version: string) => string | null} readNotes
 */
function checkWhatChangedNotes(notes, version, readNotes) {
  const statement = callOut(notes, NO_NOTES_LABEL);
  if (statement !== null && !(/^none needed/i.test(statement) && statement.slice('none needed'.length).replace(/^[\s,;:.-]+/, ''))) {
    throw new Error(
      `The ${version} "${NO_NOTES_LABEL}" line needs a reason: "- ${NO_NOTES_LABEL}: none needed, <why nothing a person can see is removed>."`
    );
  }
  const stated = statement !== null;

  const raw = readNotes(version);
  const moved = ['Schema changes', 'Archive format changes'].filter((label) => !isNone(callOut(notes, label) ?? ''));
  if (raw === null) {
    if (moved.length && !stated) {
      throw new Error(
        `${version} changes ${moved.join(' and ')} but has no What changed notes. Add ${notesPath(version)} ` +
          `with "en" and "pl" paragraphs, or add "- ${NO_NOTES_LABEL}: none needed, <reason>" to the changelog section.`
      );
    }
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${notesPath(version)} is not valid JSON.`);
  }
  for (const language of ['en', 'pl']) {
    const list = parsed?.[language];
    if (!Array.isArray(list) || !list.length || list.some((p) => typeof p !== 'string' || !p.trim())) {
      throw new Error(`${notesPath(version)} needs at least one paragraph of text in "${language}".`);
    }
  }
  if (parsed.en.length !== parsed.pl.length) {
    throw new Error(
      `${notesPath(version)} must hold the same number of paragraphs in both languages (en ${parsed.en.length}, pl ${parsed.pl.length}).`
    );
  }
}

/**
 * The body of the section a release names, without its heading.
 *
 * @param {string} changelog  the whole CHANGELOG.md
 * @param {string} version    the public version name being released
 * @param {{ readNotes?: (version: string) => string | null }} [options]  how to read a version's notes file (text, or null when absent)
 * @returns {string}
 * @throws when there is no section for that version, or it skips a call-out
 */
export function extractReleaseNotes(changelog, version, { readNotes = defaultReadNotes } = {}) {
  const lines = changelog.split('\n');
  // The first token of the heading is the version; anything after it, a date
  // most likely, is the author's business.
  const start = lines.findIndex((line) => line.startsWith('## ') && line.slice(3).trim().split(/\s+/)[0] === version);
  if (start === -1) {
    throw new Error(
      `CHANGELOG.md has no section for ${version}. Add a "## ${version}" heading, ` +
        'or rename the Unreleased one if that is what this tag releases.'
    );
  }

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  const notes = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();

  const unanswered = REQUIRED_CALL_OUTS.filter((label) => {
    const line = notes.split('\n').find((text) => text.trim().toLowerCase().startsWith(`- ${label.toLowerCase()}:`));
    return !line || !line.slice(line.indexOf(':') + 1).trim();
  });
  if (unanswered.length) {
    throw new Error(
      `The ${version} notes in CHANGELOG.md answer nothing for: ${unanswered.join(', ')}. ` +
        'Write "none" where that is the answer.'
    );
  }

  if (atLeast(version, FIRST_ENFORCED)) checkWhatChangedNotes(notes, version, readNotes);

  if (version === '1.0.0') {
    const schema = latestSchemaVersion();
    const rendered = notes.replaceAll('{{schema}}', String(schema));
    validateStableReleaseNotes(rendered, schema);
    return rendered;
  }
  return notes;
}

/**
 * @param {string} notes
 * @param {number} schema
 */
export function validateStableReleaseNotes(notes, schema) {
  const expected = `- Schema changes: this release uses schema ${schema}. Journals from 1.0.0-rc.1 start at schema 88 and migrate forward on first open.`;
  if (!notes.split('\n').includes(expected)) {
    throw new Error(`The 1.0.0 release notes must describe candidate schema ${schema} and rc.1 schema 88.`);
  }
  if (!notes.split('\n').includes('- Minimum supported version: 1.0.0-rc.1.')) {
    throw new Error('The 1.0.0 release notes must support updates from 1.0.0-rc.1.');
  }
  if (!notes.includes('Pre-squash development journals are not supported; export text or PDF from the old build before starting a new journal.')) {
    throw new Error('The 1.0.0 release notes must retain the pre-squash development journal policy.');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = process.argv[2] ?? appVersion();
  try {
    console.log(extractReleaseNotes(readFileSync('CHANGELOG.md', 'utf8'), version));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
