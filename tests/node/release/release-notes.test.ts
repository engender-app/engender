/* What a release is allowed to say about itself. The four
   call-outs are the ones a person needs before installing: whether the
   database schema moved, whether the Archive format moved, whether anything
   about encryption has to migrate, and how old a version this release can
   still update from. A release with an empty answer to one of those is a
   release nobody can decide about, so the pipeline refuses it rather than
   publishing notes that quietly skip it. */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { androidVersionCode } from '../../../scripts/android-version.mjs';
import { REQUIRED_CALL_OUTS, extractReleaseNotes, validateStableReleaseNotes } from '../../../scripts/release-notes.mjs';

/** A changelog section with every call-out answered. */
const complete = (version: string, answer = 'none') =>
  [
    `## ${version}`,
    '',
    'Prose a person reads first.',
    '',
    ...REQUIRED_CALL_OUTS.map((label) => `- ${label}: ${answer}`),
    ''
  ].join('\n');

const changelog = (...sections: string[]) => ['# Changelog', '', ...sections].join('\n');

describe('extractReleaseNotes', () => {
  it('returns the section for the version being released', () => {
    const notes = extractReleaseNotes(changelog(complete('1.2.3')), '1.2.3');
    expect(notes).toContain('Prose a person reads first.');
    expect(notes).toContain('- Schema changes: none');
  });

  it('stops at the next release and does not carry its notes along', () => {
    const notes = extractReleaseNotes(changelog(complete('1.2.3', 'the new one'), complete('1.2.2', 'the old one')), '1.2.3');
    expect(notes).toContain('the new one');
    expect(notes).not.toContain('the old one');
  });

  it('leaves the heading out, since the release already carries the version', () => {
    expect(extractReleaseNotes(changelog(complete('1.2.3')), '1.2.3')).not.toContain('## 1.2.3');
  });

  it('reads a heading with a date after the version', () => {
    const dated = complete('1.2.3').replace('## 1.2.3', '## 1.2.3 - 2026-09-01');
    expect(extractReleaseNotes(changelog(dated), '1.2.3')).toContain('Prose a person reads first.');
  });

  it('refuses a version with no section of its own', () => {
    // Including the case the tag was cut before the Unreleased heading was
    // renamed, which is the way this fails in practice.
    const unreleased = complete('1.2.3').replace('## 1.2.3', '## Unreleased');
    expect(() => extractReleaseNotes(changelog(unreleased), '1.2.3')).toThrow(/no section for 1\.2\.3/i);
  });

  it('refuses a section that skips a call-out', () => {
    const missing = complete('1.2.3').replace('- Archive format changes: none\n', '');
    expect(() => extractReleaseNotes(changelog(missing), '1.2.3')).toThrow(/Archive format changes/);
  });

  it('refuses a call-out with nothing after the colon', () => {
    // An unanswered call-out reads as an answered one at a glance, which is
    // worse than a missing line.
    const blank = complete('1.2.3').replace('- Security migrations: none', '- Security migrations:');
    expect(() => extractReleaseNotes(changelog(blank), '1.2.3')).toThrow(/Security migrations/);
  });

  it('accepts a call-out answered at length rather than with "none"', () => {
    const real = complete('1.2.3', 'schema 4 adds the lab-result table; the migration runs on first open');
    expect(extractReleaseNotes(changelog(real), '1.2.3')).toContain('lab-result table');
  });

  it('names every missing call-out at once rather than one per attempt', () => {
    const bare = ['## 1.2.3', '', 'Prose only.', ''].join('\n');
    const error = (() => {
      try {
        extractReleaseNotes(changelog(bare), '1.2.3');
      } catch (e) {
        return (e as Error).message;
      }
    })();
    for (const label of REQUIRED_CALL_OUTS) expect(error).toContain(label);
  });
});

describe('the What changed notes every release owes', () => {
  /* From 1.3.0 every release ships notes in English and Polish. Cutting the tag and the release
     workflow require them; the plain run only checks a file that exists, because 1.3.0's own
     notes are written late in its changelog ticket. */
  const files = (record: Record<string, unknown>) => (version: string) => (version in record ? JSON.stringify(record[version]) : null);
  const both = { '1.4.0': { en: ['Saved questions are gone.'], pl: ['Zapisanych pytań już nie ma.'] } };
  const failure = (version: string, requireNotes: boolean, notes: (version: string) => string | null) => {
    try {
      extractReleaseNotes(changelog(complete(version)), version, { readNotes: notes, requireNotes });
    } catch (e) {
      return (e as Error).message;
    }
    return '';
  };
  const bad: Record<string, string | null> = {
    'empty pl': JSON.stringify({ en: ['Gone.'], pl: [] }),
    'blank en': JSON.stringify({ en: [' '], pl: ['Nie ma.'] }),
    'unequal': JSON.stringify({ en: ['One.', 'Two.'], pl: ['Raz.'] }),
    'announce true': JSON.stringify({ en: ['Gone.'], pl: ['Nie ma.'], announce: true }),
    'announce as text': JSON.stringify({ en: ['Gone.'], pl: ['Nie ma.'], announce: 'false' }),
    'not JSON': '{ nope',
    'a bare list': '[]',
    'null': 'null'
  };

  it('requires the file when the tag is cut, and names it', () => {
    expect(failure('1.4.0', true, files({}))).toMatch(/src\/lib\/whatChanged\/notes\/1\.4\.0\.json/);
    expect(failure('1.3.0', true, files({}))).toMatch(/1\.3\.0\.json/);
  });

  it('passes at tag time with notes in both languages, whatever the call-outs say', () => {
    expect(failure('1.4.0', true, files(both))).toBe('');
  });

  it('passes notes in English alone: another language reads them as written', () => {
    expect(failure('1.4.0', true, () => JSON.stringify({ en: ['Gone.'] }))).toBe('');
  });

  it('passes a release that asks Today not to announce it', () => {
    expect(failure('1.4.0', true, () => JSON.stringify({ en: ['Gone.'], pl: ['Nie ma.'], announce: false }))).toBe('');
  });

  it('does not require the file in the plain run', () => {
    expect(failure('1.4.0', false, files({}))).toBe('');
  });

  for (const [name, text] of Object.entries(bad)) {
    it(`refuses a notes file that is ${name}, in both modes`, () => {
      for (const requireNotes of [true, false]) expect(failure('1.4.0', requireNotes, () => text), name).toMatch(/1\.4\.0\.json/);
    });
  }

  it('looks a pre-release up by the notes of the release it becomes', () => {
    const run = (notes: (version: string) => string | null) =>
      extractReleaseNotes(changelog(complete('1.4.0-rc.1')), '1.4.0-rc.1', { readNotes: notes, requireNotes: true });
    const seen: string[] = [];
    expect(() => run((v) => (seen.push(v), files(both)(v)))).not.toThrow();
    expect(seen).toEqual(['1.4.0']);
    expect(() => run(files({}))).toThrow(/notes\/1\.4\.0\.json/);
  });

  it('leaves releases before 1.3.0 alone', () => {
    expect(failure('1.2.0', true, files({}))).toBe('');
  });

  it('passes the real 1.3.0 section in the plain run', () => {
    const output = execFileSync(process.execPath, ['scripts/release-notes.mjs', '1.3.0'], { encoding: 'utf8' });
    expect(output).toContain('- Schema changes: none');
  });

  it('fails the CLI for 1.3.0 with --require-notes until its notes file exists', () => {
    const run = () => execFileSync(process.execPath, ['scripts/release-notes.mjs', '1.3.0', '--require-notes'], { encoding: 'utf8', stdio: 'pipe' });
    if (existsSync('src/lib/whatChanged/notes/1.3.0.json')) expect(run).not.toThrow();
    else expect(run).toThrow(/1\.3\.0\.json/);
  });

  it('is demanded by the tag script and the release workflow', () => {
    expect(readFileSync('scripts/cut-release-tag.mjs', 'utf8')).toMatch(/requireNotes:\s*true/);
    expect(readFileSync('.github/workflows/release.yml', 'utf8')).toMatch(/release-notes\.mjs --require-notes/);
  });
});

/* 1.1.0 shipped at schema 125. Its notes are history, so they are checked against the
   schema it shipped with, not the latest one: a later migration does not make them wrong. */
const SCHEMA_1_1_0 = 125;

describe('published stable release notes', () => {
  it('states the actual candidate schema in the section used by publication', () => {
    const output = execFileSync(process.execPath, ['scripts/release-notes.mjs', '1.1.0'], { encoding: 'utf8' });
    const schema = SCHEMA_1_1_0;
    validateStableReleaseNotes(output.trim(), schema);
    expect(output).not.toContain('{{schema}}');
    expect(output).toContain(`this release uses schema ${schema}.`);
    expect(output).toContain('1.0.0-rc.1 start at schema 88');
  });

  it('rejects stale schema and minimum-version facts in published output', () => {
    const output = extractReleaseNotes(readFileSync('CHANGELOG.md', 'utf8'), '1.1.0');
    const schema = SCHEMA_1_1_0;
    expect(() => validateStableReleaseNotes(output.replace(`uses schema ${schema}`, 'uses schema 86'), schema))
      .toThrow(/candidate schema/);
    expect(() => validateStableReleaseNotes(output.replace('- Minimum supported version: 1.0.0-rc.1.', '- Minimum supported version: 1.0.0.'), schema))
      .toThrow(/support updates/);
    expect(() => validateStableReleaseNotes(output, schema + 1)).toThrow(/candidate schema/);
  });

  it('refuses stale facts in a 1.0.0 section', () => {
    const notes = readFileSync('CHANGELOG.md', 'utf8').replace('## 1.1.0\n', '## 1.0.0\n');
    expect(() => extractReleaseNotes(notes.replace(/this release uses schema \d+/, 'this release uses schema 86'), '1.0.0'))
      .toThrow(/candidate schema/);
    expect(() => extractReleaseNotes(notes.replace('## 1.0.0\n', '## 1.0.1\n'), '1.0.0'))
      .toThrow(/no section for 1\.0\.0/);
  });
});

describe('the 1.1.0 notes describe what ships', () => {
  const notes = () => extractReleaseNotes(readFileSync('CHANGELOG.md', 'utf8'), '1.1.0');
  const removed = [
    'Measurements and sizes', 'hormone curve', 'Affirmations', 'See this',
    'journaling pause', 'Saved questions', 'counterevidence snapshots', 'Words reading',
    'Highest days', 'Wrapped share card', 'On this day notifications', 'roadmap', 'presentation step',
    'garment', 'reference pitch bands', 'Day One', 'TransTracks', 'Track & Graph', 'Pixels',
    'old addresses', 'automatic archiving', 'Disguise inside the unlocked app'
  ];

  it('has no Unreleased section left beside the 1.1.0 one', () => {
    expect(readFileSync('CHANGELOG.md', 'utf8')).not.toMatch(/^## Unreleased/m);
  });

  it('names every removed area and says to export an archive first', () => {
    const text = notes().replace(/\s+/g, ' ');
    for (const area of removed) expect(text, area).toContain(area);
    expect(text).toMatch(/Export an encrypted backup from rc\.1 first/);
  });

  it('does not offer a removed area as a feature', () => {
    expect(notes()).not.toMatch(/lab results, appointments and measurements/);
    expect(notes()).not.toMatch(/Day One imports use/);
  });

  it('carries the same removal advice in both store changelogs', () => {
    const code = androidVersionCode('1.1.0');
    const en = readFileSync(`fastlane/metadata/android/en-US/changelogs/${code}.txt`, 'utf8');
    const pl = readFileSync(`fastlane/metadata/android/pl-PL/changelogs/${code}.txt`, 'utf8');
    expect(en).toMatch(/removes some records, including saved templates, tally counts and hair staging/);
    expect(en).toMatch(/Export an encrypted backup in 1\.0\.0-rc\.1 before updating/);
    expect(pl).toMatch(/usuwa m\.in\. szablony wpisów, liczniki genderowania i samooceny włosów/);
    expect(pl).toMatch(/Przed aktualizacją z 1\.0\.0-rc\.1 wyeksportuj zaszyfrowaną kopię/);
  });
});
