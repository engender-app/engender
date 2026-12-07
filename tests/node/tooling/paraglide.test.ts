/* scripts/paraglide.mjs must write exactly what Paraglide writes when it
   loads the project through @inlang/sdk and its lix database, for every
   way the repo compiles. The sdk reads a copy of the project that lists no
   CDN module, so it uses the pinned plugin and never goes online. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { promises as fsp } from 'node:fs';
import * as nodeFs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compileProject, writeOutput } from '@inlang/paraglide-js';
import { loadProjectFromDirectory } from '@inlang/sdk';
import messageFormat from '@inlang/plugin-message-format';
import { afterAll, describe, expect, it } from 'vitest';
import { compileMessages } from '../../../scripts/paraglide.mjs';

const dir = mkdtempSync(join(tmpdir(), 'paraglide-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const offline = join(dir, 'project.inlang');
mkdirSync(offline);
writeFileSync(join(offline, 'settings.json'),
  JSON.stringify({ ...JSON.parse(readFileSync('project.inlang/settings.json', 'utf8')), modules: [] }));
symlinkSync(resolve('messages'), join(dir, 'messages'));

const vite = "import.meta.env?.SSR ?? typeof window === 'undefined'";
const strategy: ('localStorage' | 'preferredLanguage' | 'baseLocale')[] = ['localStorage', 'preferredLanguage', 'baseLocale'];
const configs = {
  cli: {},
  build: { outputStructure: 'message-modules', isServer: vite, strategy },
  'build per locale': { outputStructure: 'message-modules', isServer: vite, strategy,
    experimentalStaticLocale: '/** @type {any} */ (globalThis).__PARAGLIDE_STATIC_LOCALE__' },
  dev: { outputStructure: 'locale-modules', isServer: vite, strategy }
} as const;

const files = (root: string, sub = ''): string[] => readdirSync(join(root, sub)).flatMap((name) =>
  statSync(join(root, sub, name)).isDirectory() ? files(root, join(sub, name)) : [join(sub, name)]).sort();

describe('the message compiler', () => {
  for (const [name, options] of Object.entries(configs)) {
    it(`matches Paraglide's own compile for ${name}`, async () => {
      const project = await loadProjectFromDirectory({ path: offline, fs: nodeFs, providePlugins: [messageFormat as never] });
      const upstream = join(dir, name, 'upstream');
      await writeOutput({
        directory: upstream, fs: fsp, cleanDirectory: true,
        output: await compileProject({ compilerOptions: options, project, projectPath: './project.inlang' })
      });
      await project.close();
      const ours = join(dir, name, 'ours');
      await compileMessages({ project: './project.inlang', outdir: ours, ...options });

      expect(files(ours)).toEqual(files(upstream));
      expect(files(ours).length).toBeGreaterThan(5);
      for (const file of files(upstream)) expect(readFileSync(join(ours, file)).equals(readFileSync(join(upstream, file))), file).toBe(true);
    }, 60_000);
  }
});
