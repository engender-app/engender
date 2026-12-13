/* The development bar's day offset, journal-state presets and route field exist only in
   a development build. Source half of the guard: every way in sits behind
   `__DEMO__ && !__PUBLIC_DEMO__` (or the template's `{#if !__PUBLIC_DEMO__}`), so the
   bundler folds it away. The built half is the bundle greps in
   tests/browser-tier/verify-build.mjs (release) and tests/guards/public-demo-check.mjs
   (hosted demo). */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { devKit, galleryNames, renderIndex } from '../../../scripts/dev-kit.mjs';

const read = (path: string) => readFileSync(path, 'utf8');
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : /\.(ts|svelte)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [join(dir, entry.name)] : []
  );

test('only the development bar and the client hook import the clock, and the hook gates it', () => {
  const importers = sourceFiles('src').filter((file) => /from '[^']*demo\/devClock(\.ts)?'/.test(read(file)));
  assert.deepEqual(importers.sort(), ['src/hooks.client.ts', 'src/lib/components/DemoBar.svelte']);
  const calls = read('src/hooks.client.ts').split('\n').filter((line) => line.includes('installDevClock('));
  assert.equal(calls.length, 1);
  assert.match(calls[0], /__DEMO__ && !__PUBLIC_DEMO__/);
});

test('only the development bar reads the presets', () => {
  const users = sourceFiles('src').filter((file) => read(file).includes('DEMO_PRESETS'));
  assert.deepEqual(users.sort(), ['src/lib/components/DemoBar.svelte', 'src/lib/data/demo/controls.ts']);
});

/** The `{#if !__PUBLIC_DEMO__}` blocks of the template, as [start, end) offsets. */
function developmentBlocks(template: string): [number, number][] {
  const blocks: [number, number][] = [];
  const open = /\{#if !__PUBLIC_DEMO__\}/g;
  for (let match = open.exec(template); match; match = open.exec(template)) {
    let depth = 1;
    const tag = /\{#if\b|\{\/if\}/g;
    tag.lastIndex = match.index + match[0].length;
    for (let next = tag.exec(template); next && depth > 0; next = tag.exec(template)) {
      depth += next[0] === '{/if}' ? -1 : 1;
      if (depth === 0) blocks.push([match.index, next.index]);
    }
  }
  return blocks;
}

test('the preset select, the clock form and the route form sit inside a development-only block of the bar', () => {
  const template = read('src/lib/components/DemoBar.svelte').split('<style>')[0];
  const blocks = developmentBlocks(template);
  assert.ok(blocks.length >= 2);
  for (const marker of ['id="demo-preset"', 'data-demo-clock', 'data-demo-route']) {
    const at = template.indexOf(marker);
    assert.ok(at > 0, `${marker} is missing from the bar`);
    assert.ok(blocks.some(([start, end]) => start < at && at < end), `${marker} is outside the development-only block`);
  }
});

test('the built-bundle greps look for strings the development tools really contain', () => {
  const needles = ['Clock offset (days)', 'engender-dev-clock-days', 'Locked (PIN 1234)', 'Journal state', '/any/route', 'Kit galleries'];
  const source = sourceFiles('src').map(read).join('\n');
  for (const needle of needles) {
    assert.ok(source.includes(needle), `${needle} is no longer in the source`);
    assert.ok(read('tests/browser-tier/verify-build.mjs').includes(`'${needle}'`), `verify-build.mjs does not grep for ${needle}`);
    assert.ok(read('tests/guards/public-demo-check.mjs').includes(`'${needle}'`), `public-demo-check.mjs does not grep for ${needle}`);
  }
});

/* The kit galleries at /dev/kit/ (scripts/dev-kit.mjs) are a dev-server plugin over the
   browser tier's own pages. A release never loads the plugin, and no source file reaches a
   gallery, so the first two tests are the source half of the guard and the needle test is the
   built half. */
const GALLERY_FILES = readdirSync('tests/browser-tier').filter((name) => name.endsWith('-gallery.svelte'));

test('the kit galleries are a dev-server plugin that nothing in src reaches', () => {
  assert.equal(devKit().apply, 'serve');
  const config = read('vite.config.ts');
  assert.equal(config.split('devKit(').length - 1, 1, 'vite.config.ts registers the plugin once');
  assert.equal(config.split("from './scripts/dev-kit.mjs'").length - 1, 1);
  const importing = sourceFiles('src').filter((file) => /(?:from|import\()\s*'[^']*(?:browser-tier|dev-kit)/.test(read(file)));
  assert.deepEqual(importing, [], 'no source file imports a gallery, a mount or the plugin');
  const linking = sourceFiles('src').filter((file) => read(file).includes('/dev/kit'));
  assert.deepEqual(linking, ['src/lib/components/DemoBar.svelte']);
  const link = read('src/lib/components/DemoBar.svelte').split('\n').filter((line) => line.includes('/dev/kit'));
  assert.equal(link.length, 1);
  assert.ok(developmentBlocks(read('src/lib/components/DemoBar.svelte').split('<style>')[0]).some(([start, end]) => {
    const at = read('src/lib/components/DemoBar.svelte').indexOf('/dev/kit');
    return start < at && at < end;
  }), 'the link sits in the development-only block of the bar');
});

test('every gallery the harness scripts mount is on the kit page', () => {
  assert.ok(GALLERY_FILES.length >= 11, `expected the existing galleries, found ${GALLERY_FILES.length}`);
  const names = galleryNames();
  const index = renderIndex(names);
  for (const name of names) {
    assert.ok(index.includes(`<option value="${name}">`), `${name} is not in the index`);
    assert.ok(readdirSync('tests/browser-tier').includes(`${name}.html`), `${name}.html, the page the route serves, is missing`);
  }
  const mounted = readdirSync('tests/browser-tier')
    .filter((name) => name.endsWith('-mount.ts'))
    .flatMap((name) => [...read(`tests/browser-tier/${name}`).matchAll(/from '\.\/([\w-]+)-gallery\.svelte'/g)].map((match) => match[1]));
  assert.ok(mounted.length > 0);
  for (const gallery of mounted) assert.ok(names.includes(gallery), `${gallery}-gallery.svelte is mounted by a harness but not listed`);
});

test('the built-bundle greps for the kit page look for strings it and its galleries really contain', () => {
  const page = 'data-dev-kit';
  const gallery = 'Colour alone made a mistap on the active one';
  assert.ok(read('scripts/dev-kit.mjs').includes(page), `${page} is no longer in the kit page`);
  assert.ok(read('tests/browser-tier/controls-gallery.svelte').includes(gallery), `${gallery} is no longer in the controls gallery`);
  for (const needle of [page, gallery]) {
    assert.ok(read('tests/browser-tier/verify-build.mjs').includes(`'${needle}'`), `verify-build.mjs does not grep for ${needle}`);
    assert.ok(read('tests/guards/public-demo-check.mjs').includes(`'${needle}'`), `public-demo-check.mjs does not grep for ${needle}`);
  }
});
