/* scripts/doctor.mjs reads the machine and names every missing piece with
   its fix. Each test fakes one missing piece against an otherwise complete
   machine. */
import { expect, test } from 'vitest';
import { diagnose, realProbes, report } from '../../../scripts/doctor.mjs';

const complete: typeof realProbes = {
  nodeVersion: () => '24.23.0',
  wantedNode: () => '24.23.0',
  mergeDriver: () => 'node scripts/merge-catalogue.mjs %O %A %B %P',
  wasm: () => 'built',
  fileExists: (path: string) => path === '/usr/bin/chromium-browser' || path === '/cache/playwright/chrome',
  playwrightChromium: async () => '/cache/playwright/chrome',
  onPath: () => true,
  env: {},
};

async function missingWith(change: Partial<typeof realProbes>) {
  const findings = await diagnose({ ...complete, ...change });
  return findings.filter((f) => !f.ok);
}

test('a complete machine is all clear', async () => {
  const findings = await diagnose(complete);
  expect(findings.filter((f) => !f.ok)).toEqual([]);
  expect(report(findings)).toContain('All clear.');
});

test('a Node major other than .nvmrc is reported with the install command', async () => {
  const missing = await missingWith({ nodeVersion: () => '22.1.0' });
  expect(missing.map((f) => f.name)).toEqual(['Node.js']);
  expect(missing[0].fix).toBe('nvm install 24.23.0 && nvm use');
});

test('an unset catalogue merge driver is reported with the git config line', async () => {
  const missing = await missingWith({ mergeDriver: () => '' });
  expect(missing.map((f) => f.name)).toEqual(['Catalogue merge driver']);
  expect(missing[0].fix).toContain('git config merge.catalogue.driver');
});

test('a missing and a changed wasm build are told apart', async () => {
  const none = await missingWith({ wasm: () => 'missing' });
  expect(none.map((f) => f.name)).toEqual(['WebAssembly build']);
  expect(none[0].fix).toContain('node scripts/wasm.mjs build');
  const changed = await missingWith({ wasm: () => 'changed' });
  expect(changed[0].detail).toContain('SHA256SUMS');
});

test('no Chromium anywhere is reported for both uses, with the fixes', async () => {
  const missing = await missingWith({ fileExists: () => false });
  expect(missing.map((f) => f.name)).toEqual(['Chromium for the browser tests', 'Chromium for the screenshots']);
  expect(missing[0].fix).toContain('npx playwright-core install chromium');
  expect(missing[1].fix).toBe('npx playwright-core install chromium');
});

test('the browser tests fall back to playwright-core Chromium, the screenshots do not need the system one', async () => {
  const noSystem = await missingWith({ fileExists: (path) => path === '/cache/playwright/chrome' });
  expect(noSystem).toEqual([]);
  const noBundled = await missingWith({ fileExists: (path) => path === '/usr/bin/chromium-browser' });
  expect(noBundled.map((f) => f.name)).toEqual(['Chromium for the screenshots']);
});

test('CHROMIUM_PATH alone covers both uses when it exists', async () => {
  expect(await missingWith({ env: { CHROMIUM_PATH: '/mine' }, fileExists: (path) => path === '/mine' })).toEqual([]);
});

test('a CHROMIUM_PATH that points nowhere is reported, not papered over', async () => {
  const missing = await missingWith({ env: { CHROMIUM_PATH: '/nope' } });
  expect(missing.map((f) => f.name)).toEqual(['Chromium']);
  expect(missing[0].detail).toContain('/nope');
});

test('playwright-core not installed is reported, not thrown', async () => {
  const missing = await missingWith({ playwrightChromium: async () => { throw new Error('no module'); } });
  expect(missing.map((f) => f.name)).toEqual(['Chromium for the screenshots']);
  expect(missing[0].detail).toContain('not installed');
});

test('each absent screenshot tool is reported on its own', async () => {
  const missing = await missingWith({ onPath: (tool: string) => tool === 'compare' });
  expect(missing.map((f) => f.name)).toEqual(['Screenshot tool cwebp', 'Screenshot tool magick']);
});

test('the report lists every missing item with its fix', async () => {
  const text = report(await diagnose({ ...complete, mergeDriver: () => '', onPath: () => false }));
  expect(text).toContain('MISSING  Catalogue merge driver');
  expect(text).toContain('MISSING  Screenshot tool cwebp');
  expect(text).toContain('4 of 8 checks need attention.');
});
