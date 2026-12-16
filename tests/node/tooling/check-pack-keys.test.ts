import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { packKeyProblems } from '../../../scripts/check-pack-keys.mjs';

/* A repository with one released pack, tagged the way releases are, to change after. */
let repo = '';
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
const write = (pack: object) => writeFileSync(join(repo, 'src/lib/data/packs/xx/pack.json'), JSON.stringify(pack));
const released = { key: 'xx', steps: [{ key: 'xx-legal-a' }, { key: 'xx-legal-b' }], institutions: ['xx-legal-office'], renamed: {} };

beforeEach(() => {
  repo = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'pack-keys-'));
  mkdirSync(join(repo, 'src/lib/data/packs/xx'), { recursive: true });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  write(released);
  git('add', '-A');
  git('commit', '-qm', 'release');
  git('tag', 'v1.0.0');
});
afterEach(() => rmSync(repo, { recursive: true }));

it('passes while the pack keeps every key the release had', () => {
  write({ ...released, steps: [...released.steps, { key: 'xx-legal-c' }], retired: [] });
  expect(packKeyProblems(repo)).toEqual({ release: 'v1.0.0', problems: [] });
});

it('fails a step taken out with nothing said about it, and passes it once retired', () => {
  write({ ...released, steps: [{ key: 'xx-legal-a' }], retired: [] });
  expect(packKeyProblems(repo).problems).toEqual([
    'src/lib/data/packs/xx/pack.json: xx-legal-b shipped in v1.0.0 and is now in none of steps, institutions, renamed or retired'
  ]);
  write({ ...released, steps: [{ key: 'xx-legal-a' }], retired: ['xx-legal-b'] });
  expect(packKeyProblems(repo).problems).toEqual([]);
});

it('fails a pack that shipped and is gone', () => {
  rmSync(join(repo, 'src/lib/data/packs/xx'), { recursive: true });
  expect(packKeyProblems(repo).problems).toEqual(['src/lib/data/packs/xx/pack.json: the xx pack shipped in v1.0.0 and is gone']);
});

it('compares with the latest release only, so a key added and dropped between releases is free', () => {
  write({ ...released, steps: [...released.steps, { key: 'xx-legal-c' }], retired: [] });
  git('commit', '-qam', 'work in progress');
  write({ ...released, retired: [] });
  expect(packKeyProblems(repo).problems).toEqual([]);
});

it('reports no release when the history has no release tag', () => {
  git('tag', '-d', 'v1.0.0');
  expect(packKeyProblems(repo)).toEqual({ release: null, problems: [] });
});
