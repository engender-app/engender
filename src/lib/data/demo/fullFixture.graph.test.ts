/* The public demo seeds its fixture during boot, so whatever fullFixture.ts
   imports loads before Home may draw. The PDF renderer is 684 KB gzip and
   Home never shows a page of it, so no module the fixture reaches may
   import it. Walks relative runtime imports (static and dynamic) from the
   fixture; `import type` is erased and does not count. */

import { test } from 'vitest';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const IMPORT = /(?:^|\n)\s*(?:import|export)\s(?!type\b)[^;'"]*?from\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)|(?:^|\n)\s*import\s*['"](\.[^'"]+)['"]/g;

function resolveModule(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  for (const candidate of [base, `${base}.ts`, `${base}.svelte.ts`, `${base}/index.ts`]) {
    if (existsSync(candidate) && /\.(ts|js)$/.test(candidate)) return candidate;
  }
  return null;
}

function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(IMPORT)) {
      const target = resolveModule(file, match[1] ?? match[2] ?? match[3]);
      if (target) queue.push(target);
    }
  }
  return seen;
}

test('the demo fixture reaches no PDF renderer module', () => {
  const graph = [...reachable(resolve(here, 'fullFixture.ts'))];
  const renderer = graph.filter((file) => /\/documents\/(pdf|pdf-worker|pdf-floor)\.ts$/.test(file));
  assert.deepEqual(renderer, []);
  assert.ok(graph.length > 5, 'the walk found the fixture imports at all');
});
