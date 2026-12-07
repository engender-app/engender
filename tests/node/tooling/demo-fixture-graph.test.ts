/* The public demo seeds its fixture during boot, so whatever fullFixture.ts
   imports loads before Home may draw. No module the fixture reaches may
   import the PDF renderer or the import path that renders (see
   demoDocument.ts for why). Follows runtime imports only (`import type` is erased), `$lib/` included. */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ROOT, importSpecifiers, resolveSpecifier } from './import-graph';

const ENTRY = join(ROOT, 'src/lib/data/demo/fullFixture.ts');
const FORBIDDEN = ['pdf.ts', 'pdf-worker.ts', 'pdf-floor.ts', 'accept.ts'].map((f) => join(ROOT, 'src/lib/data/documents', f));

function reachable(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    for (const spec of importSpecifiers(readFileSync(file, 'utf8'), file, { runtimeOnly: true })) {
      const target = resolveSpecifier(file, spec);
      if (target) queue.push(target);
    }
  }
  return seen;
}

it('the demo fixture reaches no PDF renderer module', () => {
  const graph = reachable(ENTRY);
  expect(FORBIDDEN.filter((f) => graph.has(f))).toEqual([]);
  expect(graph.size).toBeGreaterThan(5);
});
