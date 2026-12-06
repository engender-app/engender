/* The licence notices the app carries. What ships is read off the build; these hold the two
   steps that turn module ids into notices: which package a module came from, and what makes
   a shipped package's notice incomplete enough to fail the build. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildNotices,
  packagePathOf,
  uncoveredAndroidLibraries,
  VENDORED_PACKAGES
} from '../../../scripts/licence-notices.mjs';

describe('packagePathOf', () => {
  it('names the lockfile entry a bundled module came from', () => {
    expect(packagePathOf('/home/a/repo/node_modules/d3-scale/src/linear.js')).toBe('node_modules/d3-scale');
    expect(packagePathOf('/home/a/repo/node_modules/@sveltejs/kit/src/runtime/client/client.js')).toBe(
      'node_modules/@sveltejs/kit'
    );
  });

  it('credits a nested copy to itself rather than to its parent', () => {
    expect(packagePathOf('/r/node_modules/a/node_modules/@s/b/index.js?worker')).toBe('node_modules/a/node_modules/@s/b');
  });

  it("credits Vite's helpers and the generated Paraglide runtime to their packages", () => {
    expect(packagePathOf('\0vite/preload-helper.js')).toBe('node_modules/vite');
    expect(packagePathOf('\0commonjsHelpers.js')).toBe('node_modules/vite');
    expect(packagePathOf('/r/src/lib/paraglide/runtime.js')).toBe('node_modules/@inlang/paraglide-js');
  });

  it("leaves the app's own modules out", () => {
    expect(packagePathOf('/r/src/routes/+page.svelte')).toBeNull();
    expect(packagePathOf('\0virtual:licence-notices')).toBeNull();
  });
});

const MIT_A = 'MIT License\n\nCopyright (c) 2020 A';
const MIT_B = 'MIT License\n\nCopyright (c) 2021 B';

function input(overrides: Partial<Parameters<typeof buildNotices>[0]> = {}) {
  const tree: Record<string, Record<string, string>> = {
    'node_modules/a': { LICENSE: MIT_A, 'index.js': '' },
    'node_modules/b': { 'LICENSE.md': MIT_B, NOTICE: 'B notice' },
    'node_modules/c': { 'index.js': '' },
    'node_modules/zero': { 'index.js': '' }
  };
  return {
    app: ['node_modules/a', 'node_modules/b'],
    lock: [
      { name: 'a', path: 'node_modules/a', version: '1.0.0', licence: 'MIT' },
      { name: 'b', path: 'node_modules/b', version: '2.0.0', licence: 'Apache-2.0' },
      { name: 'c', path: 'node_modules/c', version: '3.0.0', licence: 'MIT' },
      { name: 'zero', path: 'node_modules/zero', version: '0.1.0', licence: '0BSD' }
    ],
    files: (dir: string) => Object.keys(tree[dir] ?? {}),
    read: (path: string) => {
      const at = path.lastIndexOf('/');
      return tree[path.slice(0, at)]?.[path.slice(at + 1)] ?? `text of ${path}`;
    },
    ...overrides
  };
}

describe('buildNotices', () => {
  it("carries each shipped package's name, version, licence and its own licence and notice files", () => {
    const { notices, problems } = buildNotices(input());
    expect(problems).toEqual([]);
    const app = notices.sections.find((section) => section.id === 'app')!;
    expect(app.entries.map(({ name, version, licence }) => `${name}@${version} ${licence}`)).toEqual([
      'a@1.0.0 MIT',
      'b@2.0.0 Apache-2.0'
    ]);
    const b = app.entries[1];
    expect(b.texts.map((index) => notices.texts[index])).toEqual([MIT_B, 'B notice']);
  });

  it('fails a shipped package with no licence file where its licence asks for the text', () => {
    const { problems } = buildNotices(input({ app: ['node_modules/c'] }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('node_modules/c');
  });

  it('passes a package whose licence asks for no text', () => {
    expect(buildNotices(input({ app: ['node_modules/zero'] })).problems).toEqual([]);
  });

  it('fails a shipped module whose package the lockfile does not know', () => {
    const { problems } = buildNotices(input({ app: ['node_modules/ghost'] }));
    expect(problems).toEqual([expect.stringContaining('node_modules/ghost')]);
  });

  it('keeps one copy of a text many packages share', () => {
    const same = 'ISC License\n\nCopyright the same';
    const { notices } = buildNotices(
      input({
        app: ['node_modules/a', 'node_modules/c'],
        files: () => ['LICENSE'],
        read: () => same
      })
    );
    expect(notices.texts).toEqual([same]);
  });
});

describe('the Android graph is covered', () => {
  const graph = [
    'releaseRuntimeClasspath - Runtime classpath of /release.',
    '+--- androidx.appcompat:appcompat:1.7.1',
    '|    \\--- androidx.core:core:1.17.0 (*)',
    '+--- project :capacitor-android',
    '+--- net.zetetic:sqlcipher-android:4.9.0',
    '\\--- com.example.tracker:sdk:1.0 -> 1.1'
  ].join('\n');

  it('names the coordinates no notice covers, and nothing else', () => {
    expect(uncoveredAndroidLibraries(graph)).toEqual(['com.example.tracker:sdk']);
  });
});

describe('vendored packages', () => {
  it('lists every package prepare-vendor-assets copies past the bundler', () => {
    const script = readFileSync(new URL('../../../scripts/prepare-vendor-assets.mjs', import.meta.url), 'utf8');
    const copied = new Set(
      [...script.matchAll(/'(node_modules\/(?:@[^/']+\/)?[^/']+)\//g)].map((match) => match[1])
    );
    expect(copied.size).toBeGreaterThan(0);
    for (const path of copied) expect(VENDORED_PACKAGES).toContain(path);
  });
});

describe('code copied rather than installed', () => {
  it("lists the tag icons' Lucide source in the app section, with its full licence text", async () => {
    const { noticesFromDisk } = await import('../../../scripts/licence-notices.mjs');
    const { notices } = noticesFromDisk(new URL('../../..', import.meta.url).pathname, []);
    const lucide = notices.sections.find((s) => s.id === 'app')!.entries.find((e) => e.name === 'Lucide');
    expect(lucide?.licence).toBe('ISC');
    const text = notices.texts[lucide!.texts[0]];
    expect(text).toContain('Lucide Icons and Contributors');
    expect(text).toContain('Cole Bemis');
  });
});

describe('what the WASM builds carry inside', () => {
  async function appEntries() {
    const { noticesFromDisk } = await import('../../../scripts/licence-notices.mjs');
    const { notices, problems } = noticesFromDisk(new URL('../../..', import.meta.url).pathname, []);
    const entries = notices.sections.find((s) => s.id === 'app')!.entries;
    const text = (name: string) => {
      const entry = entries.find((e) => e.name === name);
      return { entry, text: (entry?.texts ?? []).map((i) => notices.texts[i]).join('\n') };
    };
    return { problems, text };
  }

  it('credits the tessdata models to the Apache-2.0 repository they come from', async () => {
    const { text } = await appEntries();
    for (const name of ['@tesseract.js-data/eng', '@tesseract.js-data/pol']) {
      const got = text(name);
      expect(got.entry?.licence, name).toBe('Apache-2.0');
      expect(got.text, name).toContain('Apache License');
    }
  });

  it('carries the SQLite3 Multiple Ciphers MIT notice and the third-party code it compiles in', async () => {
    const { text } = await appEntries();
    const mc = text('SQLite3 Multiple Ciphers (inside SQLite WASM)');
    expect(mc.entry?.licence).toBe('MIT');
    expect(mc.text).toContain('Ulrich Telle');
    expect(text('libaegis (inside SQLite3 Multiple Ciphers)').text).toContain('Frank Denis');
    expect(text('SHA-2 (inside SQLite3 Multiple Ciphers)').text).toContain('Olivier Gay');
  });

  it('lists every library statically linked into the Tesseract and SQLite WASM builds', async () => {
    const { problems, text } = await appEntries();
    expect(problems).toEqual([]);
    const linked: Record<string, [licence: string, needle: string]> = {
      'Tesseract OCR (inside tesseract.js-core)': ['Apache-2.0', 'Apache License'],
      'Leptonica (inside tesseract.js-core)': ['BSD-2-Clause', 'Leptonica'],
      'libjpeg (inside tesseract.js-core)': ['IJG', 'Independent JPEG Group'],
      'libpng (inside tesseract.js-core)': ['libpng-2.0', 'PNG Reference Library'],
      'libtiff (inside tesseract.js-core)': ['libtiff', 'Sam Leffler'],
      'libwebp (inside tesseract.js-core)': ['BSD-3-Clause', 'Google Inc.'],
      'giflib (inside tesseract.js-core)': ['MIT', 'Eric S. Raymond'],
      'zlib (inside tesseract.js-core)': ['Zlib', 'Mark Adler'],
      'OpenLibm (inside tesseract.js-core)': ['MIT', 'Julia Project'],
      'Emscripten runtime (inside the WASM builds)': ['MIT or NCSA', 'Emscripten authors'],
      'musl libc (inside the WASM builds)': ['MIT', 'Rich Felker']
    };
    for (const [name, [licence, needle]] of Object.entries(linked)) {
      const got = text(name);
      expect(got.entry?.licence, name).toBe(licence);
      expect(got.text, name).toContain(needle);
    }
  });

  // COMPILED_IN was read from these packages' upstream sources at these
  // versions. A bump can change what the wasm links, so it fails here until
  // the list is read again and the versions below move with it.
  it('was read at the WASM package versions that ship', () => {
    const root = new URL('../../..', import.meta.url).pathname;
    const version = (pkg: string) => JSON.parse(readFileSync(`${root}node_modules/${pkg}/package.json`, 'utf8')).version;
    expect(version('tesseract.js-core')).toBe('7.0.0');
    expect(version('@evolu/sqlite-wasm')).toBe('2.2.4');
  });
});
