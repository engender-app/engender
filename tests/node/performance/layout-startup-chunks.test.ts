import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { loadConfigFromFile, rolldownVersion, type Plugin } from 'vite';
import { VERSION, rolldown, type CodeSplittingGroup } from 'rolldown';

/* Fixture modules export functions: Rolldown inlines an exported literal and drops its module.
   Bundles a fixture the way SvelteKit's client build does: an entry (nodes/0) that imports the
   root layout and its +layout.ts, and Kit's start entry, which sets the payload before it imports
   the client, with the config's chunk owner applied. groups stand in for another plugin's
   code-splitting groups, which the owner appends to. */
const KIT = 'node_modules/@sveltejs/kit/src/runtime';
async function emit(files: Record<string, string>, groups: CodeSplittingGroup[] = []) {
  const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, resolve('vite.config.ts'));
  const owner = loaded!.config.plugins!.flat().find((plugin) =>
    plugin && typeof plugin === 'object' && 'name' in plugin && plugin.name === 'engender:layout-startup-chunks'
  ) as Plugin;
  const sources = new Map(Object.entries({
    'bootstrap.js': `import * as layout from './src/routes/+layout.svelte';
      import * as universal from './src/routes/+layout.ts';
      export const client = () => [layout, universal];`,
    'src/routes/+layout.ts': 'export const ssr = () => false;',
    [`${KIT}/client/entry.js`]: `import { set_payload } from './payload.js';
      export function init(value) { set_payload(value); return import('./client-entry.js'); }`,
    [`${KIT}/client/payload.js`]: 'export let payload = {}; export function set_payload(value) { payload = value; }',
    [`${KIT}/client/client-entry.js`]: `import { payload } from './payload.js'; export const start = () => payload;`,
    [`${KIT}/app/env/client.js`]: `import { payload } from '../../client/payload.js'; export const version = payload.version;`,
    ...files
  }).map(([file, code]) => [resolve(file), code]));
  const bundle = await rolldown({
    input: { bootstrap: resolve('bootstrap.js'), start: resolve(`${KIT}/client/entry.js`) },
    plugins: [{
      name: 'startup-fixture',
      resolveId(id, importer) {
        if (sources.has(id)) return id;
        const path = resolve(importer ? resolve(importer, '..') : '.', id);
        return sources.has(path) ? path : undefined;
      },
      load: (id) => sources.get(id)
    }, owner]
  });
  try { return (await bundle.generate({ format: 'es', codeSplitting: { groups } })).output; }
  finally { await bundle.close(); }
}

const relative = (id: string) => id.slice(process.cwd().length + 1);

describe('production layout chunk ownership', () => {
  /* This file bundles with its own rolldown devDependency; the F-Droid recipe builds the
     same version from source. Both mean nothing if Vite builds with another one. */
  it('bundles with the rolldown Vite builds with', () => {
    expect(VERSION).toBe(rolldownVersion);
  });

  it('captures the layout\'s eager graph and only the messages it calls', async () => {
    const output = await emit({
      'src/routes/+layout.svelte': `import { eager } from '../lib/eager.js';
        import { message } from '../lib/paraglide/messages.js';
        export const layout = [eager, message];
        export const feature = () => import('../lib/lazy.js');`,
      'src/lib/eager.js': `import { runtime } from '../../node_modules/dependency/index.js'; export const eager = runtime;`,
      'node_modules/dependency/index.js': 'export function runtime() { return 1; }',
      'src/lib/paraglide/messages.js': `export { message } from './message.js'; export { routeOnly } from './route-only.js';`,
      'src/lib/paraglide/message.js': 'export function message() { return "hello"; }',
      'src/lib/paraglide/route-only.js': 'export function routeOnly() { return "route-only copy"; }',
      'src/lib/lazy.js': `import { routeOnly } from './paraglide/messages.js'; export const lazy = routeOnly;`
    });
    const chunks = output.filter((item) => item.type === 'chunk');
    const group = chunks.find((chunk) => chunk.name === 'layout-startup');
    expect(group).toBeDefined();
    const members = Object.keys(group!.modules).map(relative);
    expect(members).toEqual(expect.arrayContaining([
      'src/routes/+layout.svelte', 'src/lib/eager.js', 'node_modules/dependency/index.js', 'src/lib/paraglide/message.js'
    ]));
    for (const outside of ['src/routes/+layout.ts', 'src/lib/paraglide/route-only.js', 'src/lib/lazy.js']) {
      expect(members).not.toContain(outside);
    }
    const lazy = chunks.find((chunk) => resolve('src/lib/lazy.js') in chunk.modules)!;
    expect(chunks.some((chunk) => chunk.dynamicImports.includes(lazy.fileName))).toBe(true);
    const eager = new Set<string>();
    const visit = (file: string) => {
      if (eager.has(file)) return;
      eager.add(file);
      for (const dependency of chunks.find((chunk) => chunk.fileName === file)?.imports ?? []) visit(dependency);
    };
    visit(chunks.find((chunk) => chunk.name === 'bootstrap')!.fileName);
    expect(eager.has(lazy.fileName)).toBe(false);
    expect([...eager].some((file) => resolve('src/lib/paraglide/route-only.js') in
      chunks.find((chunk) => chunk.fileName === file)!.modules)).toBe(false);
  });

  it('refuses a route that would become eager through a layout import', async () => {
    await expect(emit({
      'src/routes/+layout.svelte': `export { page } from './+page.svelte';`,
      'src/routes/+page.svelte': 'export function page() { return 1; }'
    })).rejects.toThrow('crosses a lazy or bootstrap boundary');
  });

  it('refuses a static chunk cycle through a module another group claims', async () => {
    await expect(emit({
      'src/routes/+layout.svelte': `import { shared } from '../lib/shared.js'; export const layout = shared;`,
      'src/lib/shared.js': `import { eager } from './eager.js'; export const shared = eager;`,
      'src/lib/eager.js': 'export function eager() { return 1; }'
    }, [{ name: 'other', test: (id) => id === resolve('src/lib/shared.js'), includeDependenciesRecursively: false }]))
      .rejects.toThrow('creates a static chunk cycle');
  });

  it('keeps Kit\'s payload module out, so the start entry loads nothing that reads it early', async () => {
    const output = await emit({
      'src/routes/+layout.svelte': `import { version } from '../../${KIT}/app/env/client.js';
        export const layout = () => version;`
    });
    const chunks = output.filter((item) => item.type === 'chunk');
    const group = chunks.find((chunk) => chunk.name === 'layout-startup')!;
    expect(Object.keys(group.modules).map(relative)).toContain(`${KIT}/app/env/client.js`);
    const start = chunks.find((chunk) => chunk.name === 'start')!;
    const loaded = start.imports.map((file) => chunks.find((chunk) => chunk.fileName === file)!);
    expect(loaded.map((chunk) => Object.keys(chunk.modules).map(relative))).toEqual([[`${KIT}/client/payload.js`]]);
  });

  it('refuses a start entry that evaluates a payload reader before init()', async () => {
    await expect(emit({
      'src/routes/+layout.svelte': `import { version } from '../../${KIT}/app/env/client.js';
        export const layout = () => version;`
    }, [{ name: 'other', priority: 3, test: (id) => id.includes('/@sveltejs/kit/src/runtime/client/payload.js') ||
      id.includes('/@sveltejs/kit/src/runtime/app/env/client.js') }]))
      .rejects.toThrow('before init() sets the payload');
  });

  const lazyFeatures = ['components/VocabularyManagerSheets.svelte', 'navigation/RetainedDoors.svelte', 'data/vocabulary/vocabulary.ts'];

  it.each(lazyFeatures)('refuses %s when the layout imports it', async (feature) => {
    await expect(emit({
      'src/routes/+layout.svelte': `export { deferred } from '../lib/${feature}';`,
      [`src/lib/${feature}`]: 'export function deferred() { return 2; }'
    })).rejects.toThrow('crosses a lazy or bootstrap boundary');
  });

  it.each(lazyFeatures)('keeps %s out when only a barrel the layout uses re-exports it', async (feature) => {
    const output = await emit({
      'src/routes/+layout.svelte': `import { keep } from '../lib/barrel.js'; export { keep };
        export const route = () => import('./other/+page.svelte');`,
      'src/lib/barrel.js': `export const keep = 1; export { deferred } from './${feature}';`,
      [`src/lib/${feature}`]: 'export function deferred() { return 2; }',
      'src/routes/other/+page.svelte': `export { deferred } from '../../lib/${feature}';`
    });
    const group = output.find((item) => item.type === 'chunk' && item.name === 'layout-startup');
    expect(group?.type === 'chunk' && Object.keys(group.modules).map(relative)).not.toContain(`src/lib/${feature}`);
  });
});
