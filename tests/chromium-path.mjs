/* Which Chromium the browser harness, the guards and the render scripts
   launch. CHROMIUM_PATH wins as given (CI sets it to playwright-core's
   copy). Without it, the Debian system path, then the Chromium that
   playwright-core installs, then a stop that names the install command. */
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

export const DEFAULT_CHROMIUM_PATH = '/usr/bin/chromium-browser';

/** @param {{ env?: Record<string, string | undefined>, exists?: (path: string) => boolean,
 *   bundled?: () => string, systemPath?: string }} [options] */
export function resolveChromiumPath({
  env = process.env,
  exists = existsSync,
  bundled = () => chromium.executablePath(),
  systemPath = DEFAULT_CHROMIUM_PATH,
} = {}) {
  if (env.CHROMIUM_PATH) return env.CHROMIUM_PATH;
  if (exists(systemPath)) return systemPath;
  const installed = bundled();
  if (installed && exists(installed)) return installed;
  throw new Error(
    `No Chromium found at ${systemPath} or at ${installed || 'playwright-core\'s install path'}. ` +
    'Run: npx playwright-core install chromium (or set CHROMIUM_PATH to a Chromium binary).',
  );
}
