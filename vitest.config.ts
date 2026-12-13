/* Node tier. Fast, runs on every change via `npm test`.
   The browser tier lives under tests/browser-tier/ and runs via its own
   script (`npm run test:browser`), not through this config - it needs a
   real browser for OPFS/WASM SQLite, which this Node-only config cannot
   provide. */
import { defineConfig } from 'vitest/config';
import { appVersion } from './scripts/app-version.mjs';
import { bootLanguages } from './scripts/locales.mjs';

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion()), __PUBLIC_DEMO__: 'false', __BOOT_LANGUAGES__: JSON.stringify(bootLanguages()) },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    exclude: ['node_modules/**', 'tests/browser-tier/**']
  }
});
