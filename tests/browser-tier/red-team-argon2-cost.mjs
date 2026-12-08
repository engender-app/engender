/* Red-team probe H6: time the app's Argon2id parameter sets in desktop
   Chromium, using the hash-wasm chunk of the production build (run
   `npm run build` first; short real TMPDIR needed).

     TMPDIR=/tmp/rt node tests/browser-tier/red-team-argon2-cost.mjs

   The same body runs inside the emulator WebView through
   tests/android-tier/red-team-cdp.mjs for the Android number. */
import { readdirSync, readFileSync } from 'node:fs';
import { preview } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

const dir = new URL('../../build/_app/immutable/chunks/', import.meta.url);
const chunk = readdirSync(dir).find((f) => /\bas argon2id\b/.test(readFileSync(new URL(f, dir), 'utf8').slice(-4000)));
if (!chunk) throw new Error('no chunk exports argon2id');

const body = `
const m = await import('/_app/immutable/chunks/${chunk}');
const salt = crypto.getRandomValues(new Uint8Array(16));
const sets = { pin: [65536, 4], passphrase_recovery_journal: [49152, 2], archive_default: [65536, 3], archive_max: [65536, 6] };
const out = {};
for (const [name, [memorySize, iterations]] of Object.entries(sets)) {
  const ts = [];
  for (let i = 0; i < 7; i++) {
    const t = performance.now();
    await m.argon2id({ password: 'x' + i, salt, parallelism: 1, iterations, memorySize, hashLength: 32, outputType: 'binary' });
    ts.push(Math.round(performance.now() - t));
  }
  ts.sort((a, b) => a - b);
  out[name] = { memorySize, iterations, minMs: ts[0], medianMs: ts[3], maxMs: ts[6] };
}
return out;`;

const server = await preview({ preview: { port: 47832, strictPort: true } });
const browser = await launchChromium();
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:47832/', { waitUntil: 'domcontentloaded' });
  console.log(JSON.stringify(await page.evaluate(`(async () => { ${body} })()`)));
} finally {
  await browser.close();
  await server.close();
}
