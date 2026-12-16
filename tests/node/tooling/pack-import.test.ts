/* The two routes into a pack pull request, the issue form and the emailed file, share
   importPack. These tests run it against a temporary copy of the packs folder. */
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { bannedPackWords, packFindings } from '../../../scripts/check-packs.mjs';
import { extractIssuePack, importPack, problemComment } from '../../../scripts/pack-import-lib.mjs';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'pack-import-'));
  cpSync(new URL('../../../src/lib/data/packs/pl', import.meta.url), join(dir, 'pl'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true }));

const french = (extra: Record<string, string> = {}) =>
  JSON.stringify({
    pack: { key: 'fr', source: 'fr', steps: [{ key: 'fr-legal-request', note: true }] },
    texts: {
      fr: {
        name: 'France',
        caveat: 'Un résumé.',
        markerNote: 'Vérifiez.',
        sources: 'Code civil',
        'fr-legal-request.title': 'Déposer la demande',
        'fr-legal-request.note': 'Au tribunal.',
        ...extra
      }
    }
  });

const form = (value: string) => `### Country\n\nFrance\n\n### Pack file\n\n\`\`\`json\n${value}\n\`\`\`\n\n### Anything else\n\n_No response_`;

it('writes packs/<cc>/ with the files of a valid submission', () => {
  const result = importPack(french(), { packsDir: dir, today: '2027-01-05' });
  expect(result).toMatchObject({ ok: true, cc: 'fr' });
  expect(readdirSync(join(dir, 'fr')).sort()).toEqual(['fr.json', 'pack.json']);
  expect(JSON.parse(readFileSync(join(dir, 'fr', 'pack.json'), 'utf8'))).toMatchObject({ origin: 'contributors', reviewedOn: '2027-01-05', reviewers: 0 });
  expect(readFileSync(join(dir, 'fr', 'fr.json'), 'utf8')).toMatch(/^\{\n {2}"name": "France",/);
});

it('writes nothing and names the problem for a malformed submission', () => {
  const missing = JSON.parse(french());
  delete missing.texts.fr['fr-legal-request.title'];
  const result = importPack(JSON.stringify(missing), { packsDir: dir, today: '2027-01-05' });
  expect(result).toEqual({ ok: false, problems: ['fr.json: no text for fr-legal-request.title'] });
  expect(existsSync(join(dir, 'fr'))).toBe(false);
  expect(problemComment('problems' in result ? result.problems : [])).toMatch(/fr-legal-request\.title/);
});

it('says so when the text is not JSON', () => {
  expect(importPack('{ "pack": ', { packsDir: dir, today: '2027-01-05' })).toMatchObject({ ok: false, problems: [expect.stringMatching(/is not valid JSON/)] });
});

it('does not read or write outside the packs folder for a hostile key', () => {
  const sent = JSON.parse(french());
  sent.pack.key = '../pl';
  const result = importPack(JSON.stringify(sent), { packsDir: dir, today: '2027-01-05' });
  expect(result.ok).toBe(false);
  expect(readdirSync(dir)).toEqual(['pl']);
});

it('changes an existing pack and keeps the translations of unchanged steps', () => {
  const pl = join(dir, 'pl');
  const sent = { pack: JSON.parse(readFileSync(join(pl, 'pack.json'), 'utf8')), texts: { pl: JSON.parse(readFileSync(join(pl, 'pl.json'), 'utf8')) } };
  sent.texts.pl.name = 'Polska, zmieniona';
  const before = readFileSync(join(pl, 'en.json'), 'utf8');
  expect(importPack(JSON.stringify(sent), { packsDir: dir, today: '2027-01-05' })).toMatchObject({ ok: true, cc: 'pl' });
  expect(JSON.parse(readFileSync(join(pl, 'pl.json'), 'utf8')).name).toBe('Polska, zmieniona');
  expect(readFileSync(join(pl, 'en.json'), 'utf8')).toBe(before);
});

it('opens a pack holding a banned stem, so the language check can fail it', () => {
  const result = importPack(french({ caveat: 'Pour chaque transsexuel.' }), { packsDir: dir, today: '2027-01-05' });
  expect(result.ok).toBe(true);
  expect(packFindings(dir).map(({ file, word }) => [file.endsWith('fr/fr.json'), word])).toEqual([[true, 'transsexu']]);
  expect(bannedPackWords(readFileSync(join(dir, 'fr', 'fr.json'), 'utf8'))).toHaveLength(1);
});

it('takes the pack out of the issue form body, fenced or not', () => {
  expect(extractIssuePack(form(french()))).toEqual({ text: french() });
  expect(extractIssuePack(`### Pack file\n\n${french()}\n`)).toEqual({ text: french() });
  expect(extractIssuePack(form('')).problem).toMatch(/empty/);
  expect(extractIssuePack('### Country\n\nFrance').problem).toMatch(/no pack file/i);
  expect(extractIssuePack(`### Pack file\n\n_No response_\n`).problem).toMatch(/empty/);
});

it('the issue script writes the pull request files for a good issue and a comment for a bad one', async () => {
  const { spawnSync } = await import('node:child_process');
  const { writeFileSync } = await import('node:fs');
  const run = (body: string) => {
    const event = join(dir, 'event.json');
    const out = join(dir, 'out');
    const output = join(dir, 'output.txt');
    writeFileSync(event, JSON.stringify({ issue: { number: 12, body } }));
    writeFileSync(output, '');
    const done = spawnSync(process.execPath, [new URL('../../../scripts/pack-from-issue.mjs', import.meta.url).pathname], {
      env: { ...process.env, GITHUB_EVENT_PATH: event, GITHUB_OUTPUT: output, OUT_DIR: out, PACKS_DIR_OVERRIDE: dir },
      encoding: 'utf8'
    });
    return { status: done.status, output: readFileSync(output, 'utf8'), out };
  };

  const good = run(form(french()));
  expect(good.status).toBe(0);
  expect(good.output).toBe('ok=true\ncc=fr\n');
  expect(readFileSync(join(good.out, 'pr-body.md'), 'utf8')).toMatch(/Closes #12\./);
  expect(existsSync(join(dir, 'fr', 'pack.json'))).toBe(true);

  const bad = run(form('{"pack": {}}'));
  expect(bad.output).toBe('ok=false\n');
  expect(readFileSync(join(bad.out, 'comment.md'), 'utf8')).toMatch(/No pull request was opened/);
});

it('the issue form, the script and the workflow agree on the field label and the issue label', () => {
  const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
  const template = read('.github/ISSUE_TEMPLATE/roadmap-pack.yml');
  const label = template.match(/id: pack\n\s+attributes:\n\s+label: (.+)/)?.[1];
  expect(label).toBe('Pack file');
  expect(extractIssuePack(`### ${label}\n\n{}\n`)).toEqual({ text: '{}' });
  const issueLabel = template.match(/^labels: \[(.+)\]/m)?.[1];
  expect(read('.github/workflows/pack-issue.yml')).toContain(`contains(github.event.issue.labels.*.name, '${issueLabel}')`);
});

it('keeps a sender from mentioning people or breaking markup in the comment', () => {
  expect(problemComment(['pack: "@everyone" is not a field of a `pack`'])).toContain('- pack: "everyone" is not a field of a pack');
});
