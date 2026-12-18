/* The builds the checks run against, made once per CI run and handed to
   every job that needs one. `pack` builds a bundle and tars what the checks
   read from it: build/, .svelte-kit (vite preview serves from its output/,
   and the first-load budget, the third-language guard and a Node test read
   its locale-graphs.json) and the list of emitted assets the service worker
   imports, which the type check needs. `use` puts a bundle in place: it
   unpacks the archive from ENGENDER_BUNDLES when CI set that, then compiles
   the message catalogues and syncs SvelteKit, which a build does as it goes
   and the dev-server probes read; with no archive it builds from source, so a
   local run needs nothing new. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What each bundle is built with. tests/run-guards.mjs asks for demo, public-demo and production
    by the same names and settings; a test keeps the two tables equal. The
    walkthrough has its own demo build because it asserts a fixed version. */
export const BUNDLES = {
  demo: { VITE_DEMO: '1' },
  walkthrough: { VITE_DEMO: '1', ENGENDER_VERSION: '9.9.9-walkthrough' },
  'public-demo': { VITE_DEMO: '1', ENGENDER_PUBLIC_DEMO: '1' },
  production: { VITE_DEMO: '0' }
};

const CONTENTS = ['build', '.svelte-kit', 'src/lib/pwa/emitted-client-assets.generated.ts'];

/** @param {string} name */
function known(name) {
  if (!Object.hasOwn(BUNDLES, name)) throw new Error(`Unknown bundle "${name}". Bundles: ${Object.keys(BUNDLES).join(', ')}`);
  return /** @type {keyof typeof BUNDLES} */ (name);
}

/** @param {string} command @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${result.status}`);
}

/** @param {string} name */
export function buildBundle(name) {
  run('npm', ['run', 'build'], BUNDLES[known(name)]);
}

/** @param {string} name @param {string} directory */
export function packBundle(name, directory) {
  buildBundle(name);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, `${name}.tgz`);
  run('tar', ['-czf', file, ...CONTENTS]);
  return file;
}

/** Replaces build/ and .svelte-kit with the ones in the tar. @param {string} file */
export function unpackBundle(file) {
  rmSync('build', { recursive: true, force: true });
  rmSync('.svelte-kit', { recursive: true, force: true });
  run('tar', ['-xzf', file]);
}

/** @param {string} name @param {string | undefined} [directory] */
export function useBundle(name, directory = process.env.ENGENDER_BUNDLES) {
  if (!directory) return buildBundle(name);
  unpackBundle(join(resolve(directory), `${known(name)}.tgz`));
  // A build compiles the message catalogues and syncs SvelteKit as it goes, and the
  // dev-server probes and the type check read both. Neither is part of the archive.
  run('node', ['scripts/paraglide.mjs']);
  run('npx', ['svelte-kit', 'sync']);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, name, directory] = process.argv.slice(2);
  try {
    if (action === 'pack' && name && directory) packBundle(name, directory);
    else if (action === 'use' && name) useBundle(name);
    else throw new Error('Usage: node scripts/bundle.mjs pack <bundle> <directory> | use <bundle>');
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
