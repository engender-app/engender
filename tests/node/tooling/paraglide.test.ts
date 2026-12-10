/* scripts/paraglide.mjs must write exactly what Paraglide writes when it
   loads the project through @inlang/sdk and its lix database, for every
   way the repo compiles. The sdk reads a copy of the project that lists no
   CDN module, so it uses the pinned plugin and never goes online. Paraglide
   gets every option spelled out; ours goes through the CLI's defaults or the
   Vite plugin's, as vite.config.ts calls it. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { promises as fsp } from 'node:fs';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileProject, writeOutput } from '@inlang/paraglide-js';
import { loadProjectFromDirectory } from '@inlang/sdk';
import i18next from '@inlang/plugin-i18next';
import { afterAll, describe, expect, it } from 'vitest';
import { compileMessages, paraglide } from '../../../scripts/paraglide.mjs';

const dir = mkdtempSync(join(tmpdir(), 'paraglide-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const offline = join(dir, 'project.inlang');
mkdirSync(offline);
writeFileSync(join(offline, 'settings.json'),
  JSON.stringify({ ...JSON.parse(readFileSync('project.inlang/settings.json', 'utf8')), modules: [] }));
symlinkSync(resolve('messages'), join(dir, 'messages'));

const vite = "import.meta.env?.SSR ?? typeof window === 'undefined'";
const strategy: ('localStorage' | 'preferredLanguage' | 'baseLocale')[] = ['localStorage', 'preferredLanguage', 'baseLocale'];
const staticLocale = '/** @type {any} */ (globalThis).__PARAGLIDE_STATIC_LOCALE__';

/** Runs our Vite plugin's build start under the given NODE_ENV. */
const viaPlugin = (env: string, options: object) => async (outdir: string) => {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  try {
    const plugin = paraglide({ project: './project.inlang', outdir, ...options });
    await (plugin.buildStart as (this: unknown) => Promise<void>).call({ addWatchFile() {} });
  } finally {
    process.env.NODE_ENV = before;
  }
};

const configs = {
  cli: { upstream: {}, ours: (outdir: string) => compileMessages({ project: './project.inlang', outdir }) },
  build: {
    upstream: { outputStructure: 'message-modules', isServer: vite, strategy },
    ours: viaPlugin('production', { strategy })
  },
  'build per locale': {
    upstream: { outputStructure: 'message-modules', isServer: vite, strategy, experimentalStaticLocale: staticLocale },
    ours: viaPlugin('production', { strategy, experimentalStaticLocale: staticLocale })
  },
  dev: {
    upstream: { outputStructure: 'locale-modules', isServer: vite, strategy },
    ours: viaPlugin('development', { strategy })
  }
} as const;

const files = (root: string, sub = ''): string[] => readdirSync(join(root, sub)).flatMap((name) =>
  statSync(join(root, sub, name)).isDirectory() ? files(root, join(sub, name)) : [join(sub, name)]).sort();

describe('a message missing from a locale', () => {
  // Weblate leaves an untranslated string out of a new language's file.
  it('renders the base locale text, plural groups included', async () => {
    const root = join(dir, 'fallback');
    mkdirSync(join(root, 'project.inlang'), { recursive: true });
    mkdirSync(join(root, 'messages'));
    writeFileSync(join(root, 'project.inlang', 'settings.json'), readFileSync('project.inlang/settings.json'));
    writeFileSync(join(root, 'messages', 'en.json'), JSON.stringify({
      both: 'Both', only_en: 'Only {{what}}', n_days_one: '{{count}} day', n_days_other: '{{count}} days'
    }));
    writeFileSync(join(root, 'messages', 'pl.json'), JSON.stringify({ both: 'Oba' }));
    const outdir = join(root, 'out');
    await compileMessages({ project: join(root, 'project.inlang'), outdir, outputStructure: 'message-modules' });

    const m = await import(pathToFileURL(join(outdir, 'messages.js')).href);
    expect(m.both({}, { locale: 'pl' })).toBe('Oba');
    expect(m.only_en({ what: 'English' }, { locale: 'pl' })).toBe('Only English');
    expect(m.n_days({ count: 5 }, { locale: 'pl' })).toBe('5 days');
    expect(m.n_days({ count: 1 }, { locale: 'pl' })).toBe('1 day');
  }, 60_000);
});

describe('the message compiler', () => {
  for (const [name, { upstream: options, ours: compileOurs }] of Object.entries(configs)) {
    it(`matches Paraglide's own compile for ${name}`, async () => {
      const project = await loadProjectFromDirectory({ path: offline, fs: nodeFs, providePlugins: [i18next as never] });
      const upstream = join(dir, name, 'upstream');
      await writeOutput({
        directory: upstream, fs: fsp, cleanDirectory: true,
        output: await compileProject({ compilerOptions: options, project, projectPath: './project.inlang' })
      });
      await project.close();
      const ours = join(dir, name, 'ours');
      await compileOurs(ours);

      expect(files(ours)).toEqual(files(upstream));
      expect(files(ours).length).toBeGreaterThan(5);
      for (const file of files(upstream)) expect(readFileSync(join(ours, file)).equals(readFileSync(join(upstream, file))), file).toBe(true);
    }, 60_000);
  }
});
