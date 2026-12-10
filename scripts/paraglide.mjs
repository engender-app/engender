/* Compiles messages/{locale}.json with Paraglide's own compiler, without
   @inlang/sdk's project loader. That loader keeps the messages in a
   @lix-js/sdk database, a prebuilt Rust binary, and downloads the
   i18next plugin from a CDN on every build. F-Droid builds from
   source and cannot use either, so the plugin is a pinned dependency and
   the messages go to the compiler as the loader would have handed them
   over (tests/node/tooling/paraglide.test.ts compares the two outputs).
   The catalogues are i18next JSON so Weblate can edit their plurals;
   settings.json gives the plugin no context values, or `about_license`
   would be read as a context of `about`.

   CLI: node scripts/paraglide.mjs [--outdir ./src/lib/paraglide] */
import { readFile } from 'node:fs/promises';
import fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileProject, writeOutput } from '@inlang/paraglide-js';
import i18next from '@inlang/plugin-i18next';

const PROJECT = './project.inlang';
const OUTDIR = './src/lib/paraglide';

/** @param {string} projectPath */
async function loadProject(projectPath) {
  const settings = JSON.parse(await readFile(resolve(projectPath, 'settings.json'), 'utf8'));
  const pattern = settings[i18next.key].pathPattern;
  const files = await Promise.all(settings.locales.map(async (/** @type {string} */ locale) => {
    const path = resolve(dirname(resolve(projectPath)), pattern.replaceAll('{locale}', locale));
    return { locale, path, content: await readFile(path) };
  }));
  const imported = await /** @type {NonNullable<typeof i18next.importFiles>} */ (i18next.importFiles)(
    { files, settings: structuredClone(settings) });

  // The rows selectBundleNested reads back from the database: bundles by
  // key, then each bundle's messages and variants in the order the plugin
  // produced them, which is the order of their time-ordered ids.
  const messageKey = (/** @type {string | undefined} */ bundleId, /** @type {string | undefined} */ locale) => `${bundleId}\0${locale}`;
  const variantsOf = Map.groupBy(imported.variants, (v) => messageKey(v.messageBundleId, v.messageLocale));
  const messagesOf = Map.groupBy(imported.messages, (m) => m.bundleId);
  /** @type {object[]} */
  const rows = [];
  const bundleId = (/** @type {{ id?: string }} */ b) => /** @type {string} */ (b.id);
  for (const bundle of imported.bundles.toSorted((a, b) => (bundleId(a) < bundleId(b) ? -1 : bundleId(a) > bundleId(b) ? 1 : 0))) {
    for (const message of messagesOf.get(bundleId(bundle)) ?? []) {
      const messageId = messageKey(bundleId(bundle), message.locale);
      (variantsOf.get(messageId) ?? []).forEach((variant, i) => rows.push({
        bundleId: bundleId(bundle),
        bundleDeclarations: bundle.declarations,
        messageId,
        messageLocale: message.locale,
        messageSelectors: message.selectors,
        variantId: `${messageId}\0${i}`,
        variantMatches: variant.matches,
        variantPattern: variant.pattern
      }));
    }
  }
  const query = { leftJoin: () => query, select: () => query, orderBy: () => query, where: () => query, execute: async () => rows };
  // compileProject reads only settings and this one query of the project.
  const project = /** @type {any} */ ({ settings: { get: async () => settings }, db: { selectFrom: () => query } });
  return { files: files.map((f) => f.path), project };
}

/**
 * Compiles into options.outdir. Returns the written files' hashes and the input paths.
 * @param {Partial<import('@inlang/paraglide-js').CompilerOptions> & { project: string, outdir: string }} options
 * @param {Record<string, string>} [previousOutputHashes] the last result's hashes, to rewrite only what changed
 */
export async function compileMessages(options, previousOutputHashes) {
  const { project, files } = await loadProject(options.project);
  const output = await compileProject({ compilerOptions: options, project, projectPath: options.project });
  const hashes = await writeOutput({
    directory: resolve(options.outdir),
    output,
    cleanDirectory: previousOutputHashes === undefined,
    fs: fs.promises,
    previousOutputHashes
  });
  return { hashes, files: [resolve(options.project, 'settings.json'), ...files] };
}

/**
 * Vite plugin standing in for paraglideVitePlugin: same output, recompiled when a catalogue changes.
 * @param {Parameters<typeof compileMessages>[0]} compilerOptions
 * @returns {import('vite').Plugin}
 */
export function paraglide(compilerOptions) {
  /** @type {Awaited<ReturnType<typeof compileMessages>> | undefined} */
  let state;
  const compile = async () => {
    state = await compileMessages({
      outputStructure: process.env.NODE_ENV === 'production' ? 'message-modules' : 'locale-modules',
      isServer: "import.meta.env?.SSR ?? typeof window === 'undefined'",
      ...compilerOptions
    }, state?.hashes);
  };
  return {
    name: 'engender:paraglide',
    enforce: 'pre',
    async buildStart() {
      await compile();
      for (const file of state?.files ?? []) this.addWatchFile(file);
    },
    // Like Paraglide's plugin, a catalogue broken mid-session leaves the
    // last good output in place and the dev server running.
    async watchChange(id) {
      if (!state?.files.includes(resolve(id))) return;
      try {
        await compile();
      } catch (error) {
        this.warn(`Messages not compiled: ${/** @type {Error} */ (error).message}`);
      }
    }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--outdir');
  await compileMessages({ project: PROJECT, outdir: at === -1 ? OUTDIR : process.argv[at + 1] });
}
