/* Check real import specifiers for callers of modules under src/lib. A
   module's own test does not count. Other modules, tests and scripts do.
   Exclude framework entry points, test support, generated Paraglide code,
   declarations and standalone typecheck probes. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT, importSpecifiers, resolveSpecifier } from './import-graph';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'paraglide' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const isSource = (p: string) => /\.(ts|js|mjs|svelte)$/.test(p);

/** Entry points the bundler reaches by path, not by import. */
const ENTRY_POINTS = new Set(['src/lib/data/demo/prewarm.ts']); // vite.config.ts demo build input

describe('module importers', () => {
  const all = [
    ...walk(join(ROOT, 'src')),
    ...walk(join(ROOT, 'tests')),
    ...walk(join(ROOT, 'scripts')),
    ...walk(join(ROOT, 'static')).filter(isSource)
  ].filter(isSource);

  const imported = new Set<string>();
  for (const file of all) {
    for (const specifier of importSpecifiers(readFileSync(file, 'utf8'), file)) {
      const hit = resolveSpecifier(file, specifier);
      if (!hit || hit === file) continue;
      const own = hit.replace(/\.(svelte\.)?(ts|js|svelte)$/, '');
      if (file.startsWith(own + '.test.')) continue;
      imported.add(hit);
    }
  }

  const modules = walk(join(ROOT, 'src/lib')).filter(
    (p) =>
      isSource(p) &&
      !p.endsWith('.d.ts') &&
      !/\.(test|typecheck)\.(ts|js)$/.test(p) &&
      !p.includes('/test-support/') &&
      !/[-.]worker\.(ts|js)$/.test(p)
  );

  it('finds modules to check', () => {
    expect(modules.length).toBeGreaterThan(200);
  });

  it('does not count an import written inside a comment', () => {
    const text = "<script>/* import a from './a' */ // import b from './b'\nimport d from './d';</script><!-- import c from './c' -->";
    expect(importSpecifiers(text, 'fixture.svelte')).toEqual(['./d']);
  });

  it('does not count import-shaped ordinary strings', () => {
    const text = [
      `const example = "import '$lib/review-orphan'";`,
      `const other = "new URL('../../fake', import.meta.url)";`,
      "const template = `export { thing } from './also-fake'`;",
      "import real from './real';"
    ].join('\n');
    expect(importSpecifiers(text, 'fixture.ts')).toEqual(['./real']);
    expect(importSpecifiers(`<script>${text}</script><p>import './fake'</p>`, 'fixture.svelte')).toEqual(['./real']);
  });

  it('keeps static, dynamic and URL imports in scripts and Svelte templates', () => {
    const text = "import './side-effect'; export { value } from './export'; const lazy = import('./lazy'); const worker = new URL('./worker', import.meta.url);";
    expect(importSpecifiers(text, 'fixture.ts')).toEqual(['./side-effect', './export', './lazy', './worker']);
    expect(importSpecifiers(`<script>${text}</script><button onclick={() => import('./event')}>Open</button>{#await import('./awaited')}Loading{/await}`, 'fixture.svelte'))
      .toEqual(['./event', './awaited', './side-effect', './export', './lazy', './worker']);
  });

  it('gives every module under src/lib an importer', () => {
    const orphans = modules
      .map((m) => relative(ROOT, m))
      .filter((m) => !ENTRY_POINTS.has(m) && !imported.has(join(ROOT, m)));
    expect(orphans).toEqual([]);
  });
});
