/* Reads this machine and says what is missing for working on engender, with
   the command that fixes each item. It installs nothing and changes no
   configuration.

     npm run doctor

   Exits 1 when anything is missing. */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_CHROMIUM_PATH } from '../tests/chromium-path.mjs';
import { hasVerifiedBuild, wasmDir } from './wasm.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Where the browser tests and render scripts look first without CHROMIUM_PATH. */
const SYSTEM_CHROMIUM = DEFAULT_CHROMIUM_PATH;

/** @param {string} command */
function onPath(command) {
  return spawnSync(command, ['--version'], { stdio: 'ignore' }).status !== null;
}

/** What each check reads from the machine, so a test can fake one at a time. */
export const realProbes = {
  nodeVersion: () => process.versions.node,
  wantedNode: () => readFileSync(resolve(root, '.nvmrc'), 'utf8').trim().replace(/^v/, ''),
  mergeDriver: () => {
    const out = spawnSync('git', ['config', '--get', 'merge.catalogue.driver'], { cwd: root, encoding: 'utf8' });
    return out.status === 0 ? out.stdout.trim() : '';
  },
  /** @returns {'built' | 'missing' | 'changed'} */
  wasm: () => {
    try {
      return hasVerifiedBuild(wasmDir()) ? 'built' : 'missing';
    } catch {
      return 'changed';
    }
  },
  fileExists: (/** @type {string} */ path) => existsSync(path),
  playwrightChromium: async () => {
    const { chromium } = await import('playwright-core');
    return chromium.executablePath();
  },
  onPath,
  env: process.env,
};

/** @typedef {{ name: string, ok: boolean, detail: string, fix?: string }} Finding */

/** @param {typeof realProbes} probes @returns {Promise<Finding[]>} */
export async function diagnose(probes = realProbes) {
  /** @type {Finding[]} */
  const findings = [];

  const have = probes.nodeVersion();
  const want = probes.wantedNode();
  const nodeOk = have.split('.')[0] === want.split('.')[0];
  findings.push({
    name: 'Node.js',
    ok: nodeOk,
    detail: nodeOk ? `${have}` : `${have} is installed, .nvmrc asks for ${want}`,
    fix: `nvm install ${want} && nvm use`,
  });

  const driver = probes.mergeDriver();
  const driverOk = driver.includes('merge-catalogue.mjs');
  findings.push({
    name: 'Catalogue merge driver',
    ok: driverOk,
    detail: driverOk ? 'set' : 'merge.catalogue.driver is not set in this clone',
    fix: 'git config merge.catalogue.driver "node scripts/merge-catalogue.mjs %O %A %B %P"',
  });

  const wasm = probes.wasm();
  findings.push({
    name: 'WebAssembly build',
    ok: wasm === 'built',
    detail: wasm === 'built' ? 'built' : wasm === 'missing' ? 'no build in the cache for these sources' : 'the cached build does not match its SHA256SUMS',
    fix: wasm === 'missing' ? 'node scripts/wasm.mjs build (or node scripts/wasm.mjs fetch to only develop), then npm ci' : 'delete the cache directory named by node scripts/wasm.mjs, then node scripts/wasm.mjs build',
  });

  // The browser tests launch CHROMIUM_PATH, the Debian path or playwright-core's
  // own copy, in that order; the screenshots use CHROMIUM_PATH or playwright-core's.
  const fromEnv = probes.env.CHROMIUM_PATH;
  if (fromEnv) {
    const ok = probes.fileExists(fromEnv);
    findings.push({
      name: 'Chromium',
      ok,
      detail: ok ? fromEnv : `CHROMIUM_PATH points at ${fromEnv}, which does not exist`,
      fix: 'fix or unset CHROMIUM_PATH',
    });
  } else {
    const systemOk = probes.fileExists(SYSTEM_CHROMIUM);
    const bundled = await probes.playwrightChromium().catch(() => '');
    const bundledOk = bundled !== '' && probes.fileExists(bundled);
    findings.push({
      name: 'Chromium for the browser tests',
      ok: systemOk || bundledOk,
      detail: systemOk ? SYSTEM_CHROMIUM : bundledOk ? bundled : `none at ${SYSTEM_CHROMIUM}`,
      fix: 'npx playwright-core install chromium, or set CHROMIUM_PATH to a Chromium binary',
    });
    findings.push({
      name: 'Chromium for the screenshots',
      ok: bundledOk,
      detail: bundledOk ? bundled : bundled ? `none at ${bundled}` : 'playwright-core is not installed',
      fix: 'npx playwright-core install chromium',
    });
  }

  for (const [tool, pkg] of [['cwebp', 'libwebp-tools'], ['compare', 'ImageMagick'], ['magick', 'ImageMagick']]) {
    const ok = probes.onPath(tool);
    findings.push({
      name: `Screenshot tool ${tool}`,
      ok,
      detail: ok ? 'found' : 'not on PATH',
      fix: `install ${pkg} with your package manager`,
    });
  }

  return findings;
}

/** @param {Finding[]} findings */
export function report(findings) {
  const lines = findings.map((f) => (f.ok ? `ok       ${f.name}: ${f.detail}` : `MISSING  ${f.name}: ${f.detail}\n         fix: ${f.fix}`));
  const missing = findings.filter((f) => !f.ok).length;
  lines.push(missing ? `\n${missing} of ${findings.length} checks need attention.` : '\nAll clear.');
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const findings = await diagnose();
  console.log(report(findings));
  process.exitCode = findings.every((f) => f.ok) ? 0 : 1;
}
