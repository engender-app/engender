/* tests/chromium-path.mjs picks the Chromium the browser harness and the
   render scripts launch. */
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { expect, test } from 'vitest';
import { DEFAULT_CHROMIUM_PATH, resolveChromiumPath } from '../../chromium-path.mjs';

const bundled = () => '/cache/playwright/chrome';

test('CHROMIUM_PATH wins as given, without being checked, so CI behaves as before', () => {
  expect(resolveChromiumPath({ env: { CHROMIUM_PATH: '/ci/chrome' }, exists: () => false, bundled })).toBe('/ci/chrome');
});

test('the Debian path is used when it exists and nothing is set', () => {
  const exists = (path: string) => path === DEFAULT_CHROMIUM_PATH || path === '/cache/playwright/chrome';
  expect(resolveChromiumPath({ env: {}, exists, bundled })).toBe(DEFAULT_CHROMIUM_PATH);
});

test('without the Debian path, playwright-core Chromium is used', () => {
  const exists = (path: string) => path === '/cache/playwright/chrome';
  expect(resolveChromiumPath({ env: {}, exists, bundled })).toBe('/cache/playwright/chrome');
});

test('with neither, it stops and names the install command', () => {
  expect(() => resolveChromiumPath({ env: {}, exists: () => false, bundled })).toThrow(/npx playwright-core install chromium/);
  expect(() => resolveChromiumPath({ env: {}, exists: () => false, bundled })).toThrow(/CHROMIUM_PATH/);
});

test.skipIf(!existsSync(chromium.executablePath()))('with the Debian path pointed at nothing, the real installed Chromium is found', () => {
  expect(resolveChromiumPath({ env: {}, systemPath: '/nonexistent/chromium-browser' })).toBe(chromium.executablePath());
});

test('with the Debian path pointed at nothing and no install, it stops with the command', () => {
  expect(() => resolveChromiumPath({ env: {}, systemPath: '/nonexistent/chromium-browser', bundled: () => '/nonexistent/chrome' }))
    .toThrow(/npx playwright-core install chromium/);
});
