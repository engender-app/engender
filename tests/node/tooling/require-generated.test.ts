/* `npm run check` and `npm test` read files the build generates. Without
   them they fail with a resolver error, so scripts/require-generated.mjs
   runs first and stops with one line naming the command that makes them. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

const script = fileURLToPath(new URL('../../../scripts/require-generated.mjs', import.meta.url));
const dirs: string[] = [];

function runIn(generated: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'xgen-'));
  dirs.push(dir);
  for (const file of generated) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), '');
  }
  return spawnSync('node', [script], { cwd: dir, encoding: 'utf8' });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test('a checkout with no generated files stops with the command that makes them', () => {
  const run = runIn([]);
  expect(run.status).toBe(1);
  expect(run.stderr.trim().split('\n')).toHaveLength(1);
  expect(run.stderr).toContain('npx svelte-kit sync && node scripts/paraglide.mjs');
  expect(run.stderr).toContain('npm run build');
});

test('one missing file is enough to stop', () => {
  expect(runIn(['node_modules/$app/tsconfig.json']).status).toBe(1);
  expect(runIn(['src/lib/paraglide/messages.js']).status).toBe(1);
});

test('a checkout with both generated files passes silently', () => {
  const run = runIn(['node_modules/$app/tsconfig.json', 'src/lib/paraglide/messages.js']);
  expect(run.status).toBe(0);
  expect(run.stderr).toBe('');
});
