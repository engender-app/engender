/* Serve the static build under production isolation headers and drive
   Chromium. Assert zero off-origin requests, including SQLite worker
   and WASM, and check emitted JS excludes the persona and demo bar.
   Install the manifest and service worker, then relaunch offline
   from the precache.

   npm run build
   npm run verify:build */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { newCapabilityContext, createReporter, launchBrowser, launchPersistentBrowser, browserEngine, continueToTheRest } from '../browser-harness.mjs';
import { serveBuild } from '../serve-build.mjs';
import { observeBuildRequests } from '../build-requests.mjs';
import { appVersion } from '../../scripts/app-version.mjs';
import { scanBuiltUrls } from '../../scripts/scan-build-urls.mjs';
import { choosePassphrase, firstRun } from './built-flow.mjs';

// The generation manifest comes from the same recipe as the worker and APK.
const OCR_ASSETS = JSON.parse(readFileSync('build/tesseract/assets.json', 'utf8')).assets;

/* The emitted workers the shell does not install (shell-assets.ts has the reasoning). Named
   by pattern because their names carry a hash. PDF fonts are checked by directory below. */
const PDF_WORKER = /^\/_app\/immutable\/workers\/pdf-worker-[^/]+\.js$/;
const PHOTO_WORKER = /^\/_app\/immutable\/workers\/normalize\.worker-[^/]+\.js$/;
const UNUSED_WORKER = /^\/_app\/immutable\/workers\/sqlite3-worker1-bundler-friendly-[^/]+\.js$/;

/** Any screen, from whatever state the page is in.

    Loaded by URL rather than walked to. Both would be fair - the walkthrough suite is what
    covers the taps that get a person there, and More hosts feature navigation - but a load
    is the one that works from a page that has just started cold offline, which is where
    half the calls below are made. A load is a reload, and a reload ends the unlocked
    session (ADR-0018), so the gate is met again on the way in. */
async function openScreen(page, origin, path) {
  await page.goto(`${origin}${path}`);
  await page.waitForSelector('#journal-passphrase', { timeout: 30000 }).catch(() => {});
  await page.fill('#journal-passphrase', 'verify-build passphrase').catch(() => {});
  await page.click('[data-passphrase-submit]').catch(() => {});
  await page.waitForSelector('.app[data-boot="ready"]', { timeout: 30000 });
}

/** What the release cache holds right now: its name, every path in it, and the bytes it
    adds up to.

    Measured rather than derived from the file list, because what a first visit actually
    costs is what the browser stored, and the two came apart once already: the audit found a
    54.06 MB shell whose asset list read as unremarkable. */
async function measureCache(page) {
  return await page.evaluate(async () => {
    const names = await caches.keys();
    const cache = await caches.open(names[0]);
    const entries = await cache.keys();
    let bytes = 0;
    for (const request of entries) {
      const response = await cache.match(request);
      if (response) bytes += (await response.blob()).size;
    }
    return { names, bytes, paths: entries.map((request) => new URL(request.url).pathname) };
  });
}

/** Every file under `path`, recursively. */
function walk(path, files = []) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

/** Everything the build emitted, JavaScript and CSS both - the demo bar's
    styling used to sit in a shared stylesheet, where dropping the component
    would still have left its rules behind. */
function emittedAssets() {
  return walk('build/_app/immutable')
    .filter((file) => file.endsWith('.js') || file.endsWith('.css'))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
}

/** Every file the release directory holds, as the paths it serves them at. */
function releasePaths() {
  return walk('build').map((file) => `/${relative('build', file)}`);
}

const server = await serveBuild('.');
const address = server.httpServer.address();
const origin = `http://localhost:${address.port}`;

const browser = await launchBrowser();
const initialContext = await newCapabilityContext(browser);
const page = await initialContext.newPage();

const { allRequests, externalRequests, observe } = observeBuildRequests(origin);
observe(initialContext);

const { ok, fail, finish } = createReporter();

try {
  const PASSPHRASE = 'verify-build passphrase';

  /* Onboarding is truly first now: a brand new install used to
     stop at the passphrase gate before the database even existed, ahead of
     onboarding's own welcome screen ever getting a chance to paint - only
     the demo build invented a passphrase for itself and never met this.
     Proven the way 32.1 proved its own ordering bug, by timing the real
     race rather than reading the code: a MutationObserver started before
     navigation even begins, watching for whichever of the two screens the
     layout could show first - onboarding's own welcome, or the gate -
     actually reaches the DOM first. A selector that merely resolves fast
     afterwards would prove nothing about which one arrived first. */
  await page.addInitScript(() => {
    window.__firstPaintRace = [];
    const seen = new Set();
    const record = () => {
      if (!seen.has('onboarding') && document.querySelector('[data-next]')) {
        seen.add('onboarding');
        window.__firstPaintRace.push('onboarding-welcome');
      }
      if (!seen.has('gate') && document.querySelector('[data-access-modes], #journal-passphrase')) {
        seen.add('gate');
        window.__firstPaintRace.push('access-gate');
      }
    };
    // `document`, not `document.documentElement`: an init script runs before
    // the parser has created <html>, and observing null throws - silently,
    // since nothing here was awaited - which recorded an empty race every
    // time rather than the ordering it was written to catch.
    new MutationObserver(record).observe(document, { childList: true, subtree: true });
    record();
  });

  /* The page every check below loads is the document that ships: vite preview rendered its
     own, with no CSP and no held module hints, so nothing here ever ran under either. */
  const served = await (await fetch(`${origin}/`)).text();
  if (served === readFileSync('build/index.html', 'utf8')) ok('the served document is build/index.html, byte for byte');
  else fail('the served document is build/index.html, byte for byte', `${served.length}B served against ${statSync('build/index.html').size}B on disk`);

  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-next]', { timeout: 10000 });
  const race = await page.evaluate(() => window.__firstPaintRace);
  if (race[0] === 'onboarding-welcome') ok("a production first run paints onboarding's welcome screen before any security gate");
  else fail("a production first run paints onboarding's welcome screen before any security gate", JSON.stringify(race));

  for (let step = 0; step < 12 && !(await page.locator('[data-access-modes]').count()); step++) {
    await page.locator('[data-next]').click();
  }

  /* Reaching the lock step is where the access-mode module
     appears - not before, which the race above already pinned, and not a
     second copy built for onboarding: this is the same AccessModeSetup
     component Settings uses, on screen because the gate itself is
     rendering now that the flow has reached the one step that needs it. */
  await page.waitForSelector('[data-access-modes]', { timeout: 10000 });
  ok('the access-mode module appears at the one onboarding step that needs it, and only there');

  /* Split choosing a mode from typing its secret into two screens: the consequence screen
     names the mode first, and only its own Continue reaches the fields. */
  await choosePassphrase(page, PASSPHRASE);

  // Give boot() time to open the database and load the sqlite3mc
  // worker/wasm - the whole point of this check.
  await page.waitForSelector('.app[data-boot="ready"]', { timeout: 30000 });
  await page.waitForTimeout(1000);

  // Confirms boot() actually ran and fetched the encrypted driver's
  // wasm/worker, rather than the zero-external-requests check above
  // passing vacuously because nothing loaded at all.
  if (allRequests.some((u) => u.includes('.wasm'))) ok("boot() loads the sqlite3mc wasm build from the app's own origin");
  else fail("boot() loads the sqlite3mc wasm build from the app's own origin", `no .wasm request seen; requests were: ${allRequests.join(', ')}`);

  /* The gate steps aside once the mode is set up, and onboarding picks up
     exactly where it left off - its own lock-step content (the
     lock timing question), not a jump back to the welcome screen and not a
     stall on the gate's own screen. */
  await page.waitForSelector('[data-next]', { timeout: 10000 });
  ok('onboarding continues on its own lock step once the access mode is set up');

  for (let step = 0; step < 12 && (await page.locator('[data-next]').count()); step++) {
    await page.locator('[data-next]').click();
  }
  await page.locator('[data-finish]').click();
  await page.waitForSelector('[data-home-hello]');
  ok('finishing onboarding lands on Home');

  /* 32.1's own race, on the real flow rather than the demo build's
     simulated one this time: a late navigation landing after the walk must
     not undo where it actually finished. */
  await page.waitForTimeout(2500);
  if (page.url() === `${origin}/`) ok('Home stays put - no late navigation undid finishing onboarding');
  else fail('Home stays put after finishing onboarding', page.url());

  /* The session rule (ADR-0018), on the production build - the walkthrough can't test this
     because the demo build unlocks itself: a reload ends the unlocked session, the
     unwrapped key dies with it, and the journal opens again only for the passphrase.

     This doubles as other half: a returning user, with a keystore already on the device,
     still meets the gate first - the first-run exception above only ever applied to
     needs-setup, and a reload here is needs-unlock. Nothing onboarding does is reachable
     from this screen; there is no [data-next] to find. */
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#journal-passphrase', { timeout: 10000 });
  const confirmField = await page.locator('#journal-passphrase-confirm').count();
  if (confirmField === 0) ok('a returning user meets the unlock gate first, exactly as before (unlock, not onboarding)');
  else fail('a returning user meets the unlock gate first', 'the setup form rendered instead of the unlock form');

  await page.fill('#journal-passphrase', 'not the passphrase');
  await page.click('[data-passphrase-submit]');
  await page.waitForSelector('[data-passphrase-status]:has-text("not right")', { timeout: 15000 });
  ok('a wrong passphrase is refused with no diagnosis beyond "not right"');

  await page.fill('#journal-passphrase', 'verify-build passphrase');
  await page.click('[data-passphrase-submit]');
  await page.waitForSelector('.app[data-boot="ready"]', { timeout: 30000 });
  ok('the right passphrase opens the same journal after the reload');

  if (externalRequests.length === 0) ok('production build makes zero requests off its own origin');
  else fail('production build makes zero requests off its own origin', externalRequests.join(', '));

  /* Greps the bundle rather than trusting the guard: someone's diary
     persona shipping inside the app people keep their own diary in is the
     failure this exists to catch, and "it's behind a flag" is not the same
     as "it isn't there".

     Each needle is text only the demo module has. Note what is not here:
     "Estradiol patch" is the reminder editor's placeholder as well as one
     of Nina's reminders, so it would fail against a bundle that is
     perfectly clean. */
  const bundle = emittedAssets();
  const persona = ['Nina', 'Coffee with Marta', 'Voice workshop weekend'].filter((s) => bundle.includes(s));
  if (persona.length === 0) ok('production build contains no demo persona');
  else fail('production build contains no demo persona', `found ${persona.join(', ')}`);

  /* Every emitted JS, CSS and wasm file, not only the paths this run drives:
     a remote address on a code path nobody exercises would pass the request
     log above and be stopped only by the CSP. ADR-0100. */
  const remote = scanBuiltUrls('build');
  if (remote.length === 0) ok('the built JS, CSS and wasm contain no remote URL outside the allowlist');
  else fail('the built JS, CSS and wasm contain no remote URL outside the allowlist', remote.map(({ url, file }) => `${url} in ${file}`).join('; '));

  /* The public bar's line too: its copy is in the message catalogue, and only
     the demo bar asks for it. */
  const demoBar = ['Demo controls', 'Jump to screen', 'Reset demo state', 'demo-phone-frame', 'Clock offset (days)', 'engender-dev-clock-days', 'Locked (PIN 1234)', 'Journal state', '/any/route', 'Kit galleries', 'data-dev-kit', 'Colour alone made a mistap on the active one', 'This journal is made up', 'Ten dziennik jest zmyślony', 'it doesn\'t export or import', 'niczego nie eksportuje'].filter((s) =>
    bundle.includes(s)
  );
  if (demoBar.length === 0) ok('production build contains no demo bar');
  else fail('production build contains no demo bar', `found ${demoBar.join(', ')}`);

  /* `?celebrate=1` forces Home's milestone celebration for review. Behind `__DEMO__`, the
     read of the parameter folds away, so a production build has no way to be told to
     celebrate. */
  if (!/\.get\(\s*["'`]celebrate["'`]\s*\)/.test(bundle)) ok('production build ignores ?celebrate=1');
  else fail('production build ignores ?celebrate=1', 'the bundle still reads the celebrate parameter');

  /* The counterpart: the vocabulary every real user needs does ship, so a
     "nothing found" pass above can't be the bundle simply not being read. */
  if (bundle.includes('euphoria_dysphoria')) ok('production build does contain the built-in vocabulary');
  else fail('production build does contain the built-in vocabulary', 'no dimension key found in the bundle');
} catch (e) {
  fail('verify-build', e.message ?? String(e));
}

await initialContext.close();
await browser.close();

/* --- install the app, kill the network, start it again -

   A profile directory rather than the throwaway context above, for two reasons: Chromium
   answers every installability question about an incognito profile with `in-incognito` and
   looks no further, and a restart that the browser remembers nothing about would not be
   much of a restart. */
const profile = await mkdtemp(join(tmpdir(), 'engender-install-'));
// Disable Firefox HTTP caches so an uncached offline navigation needs the worker.
const profileOptions = browserEngine() === 'firefox' ? { firefoxUserPrefs: {
  'browser.cache.disk.enable': false, 'browser.cache.memory.enable': false
} } : {};
let installed;
let serving = true;
const closeServer = async () => {
  if (serving) (serving = false), await server.close();
};
try {
  installed = await launchPersistentBrowser(profile, profileOptions);
  observe(installed);
  const cold = installed.pages()[0] ?? (await installed.newPage());
  await firstRun(cold, origin);
  await cold.locator('[data-mood="4"]').click();
  // The seeded mood can be saved from the first step of a new entry.
  await cold.locator('[data-entry-step="today"] [data-mood="4"][aria-checked="true"]').waitFor();
  await cold.locator('[data-save]').click();
  await cold.waitForSelector('[data-home-hello]');
  await cold.waitForSelector('[data-home-count]');

  if (browserEngine() === 'chromium') {
    const cdp = await installed.newCDPSession(cold);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    if (installabilityErrors.length === 0) ok('Chromium finds the built app installable: manifest, icons and worker all satisfy it');
    else fail('Chromium finds the built app installable', JSON.stringify(installabilityErrors));

  } else console.log('UNSUPPORTED installation audit: Chromium CDP required; offline engine checks continue');

  /* The same question with disguise on. Flipped through the real
     Settings control, then waited on the boot mirror the head script reads,
     so SQLite and localStorage agree before a fresh page asks Chromium what
     it would install. That keeps this from passing only because the profile
     happens to be sitting at the passphrase gate and boot never got as far as
     opening preferences again. */
  await openScreen(cold, origin, '/settings');
  await cold.locator('[data-list-row="disguise"]').click();
  await cold.getByRole('switch', { name: 'Disguise app' }).click();
  await cold.waitForFunction(() => {
    const boot = JSON.parse(localStorage.getItem('engender-boot-prefs') || '{}');
    return boot.disguise === true;
  });

  const disguisedPage = await installed.newPage();
  await disguisedPage.goto(origin, { waitUntil: 'networkidle' });
  if (browserEngine() === 'chromium') {
    const disguisedCdp = await installed.newCDPSession(disguisedPage);
    const resolved = await disguisedCdp.send('Page.getAppManifest');
    const { installabilityErrors: disguisedErrors } = await disguisedCdp.send('Page.getInstallabilityErrors');
    const identity = resolved.data ? JSON.parse(resolved.data) : {};
    if (
      disguisedErrors.length === 0 &&
      resolved.url.endsWith('/manifest-notes.webmanifest') &&
      identity.name === 'Notes'
    )
      ok('a disguised install is installable too, and Chromium reads it as "Notes"');
    else
      fail(
        'a disguised install is installable too, and Chromium reads it as "Notes"',
        JSON.stringify({ url: resolved.url, name: identity.name, errors: disguisedErrors })
      );
  } else {
    const identity = await disguisedPage.evaluate(async () => {
      const link = document.querySelector('link[rel=manifest]');
      return { url: link.href, manifest: await (await fetch(link.href)).json() };
    });
    if (identity.url.endsWith('/manifest-notes.webmanifest') && identity.manifest.name === 'Notes')
      ok('disguised manifest names the app Notes');
    else fail('disguised manifest identity', JSON.stringify(identity));
  }
  /* Back to the app's own identity before anything else reloads this origin,
     again through the real preference path rather than by poking only the
     mirror the head script reads. */
  await cold.getByRole('switch', { name: 'Disguise app' }).click();
  await cold.waitForFunction(() => {
    const boot = JSON.parse(localStorage.getItem('engender-boot-prefs') || '{}');
    return boot.disguise === false;
  });
  await cold.keyboard.press('Escape');
  await disguisedPage.close();

  // Precaching is what the install step waits on, so a worker that reached
  // 'activated' is a shell that is either complete or absent.
  await cold.waitForFunction(
    async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated',
    null,
    { timeout: 30000 }
  );
  const shell = await measureCache(cold);
  const megabytes = (shell.bytes / 1e6).toFixed(2);

  if (shell.names.length === 1 && shell.names[0].startsWith('engender-shell-'))
    ok(`the shell is one cache per release (${shell.names[0]}), ${shell.paths.length} entries, ${megabytes} MB`);
  else fail('the shell is one cache per release', JSON.stringify(shell.names));

  const ocrStoredBytes = OCR_ASSETS.reduce((sum, asset) => sum + statSync(join('build', asset)).size, 0);
  const applicationBytes = shell.bytes - ocrStoredBytes;
  // The accepted OCR installation cost is separate from the application shell.
  if (applicationBytes < 15e6) ok(`application shell stores ${(applicationBytes / 1e6).toFixed(2)} MB, under 15 MB`);
  else fail('application shell stores under 15 MB', `${applicationBytes} bytes`);
  const precachedOcr = shell.paths.filter(path => path.startsWith('/tesseract/'));
  if (OCR_ASSETS.every(asset => precachedOcr.includes(asset)) && precachedOcr.length === OCR_ASSETS.length)
    ok(`fresh installation contains all ${OCR_ASSETS.length} OCR assets (${ocrStoredBytes} stored bytes)`);
  else fail('fresh installation contains the complete current OCR generation', JSON.stringify(precachedOcr));
  const onlineSizes = Object.fromEntries(OCR_ASSETS.map(asset => [asset, statSync(join('build', asset)).size]));
  const photoWorkers = shell.paths.filter((path) => PHOTO_WORKER.test(path));
  if (photoWorkers.length !== 1) throw new Error(`expected one precached photo worker, found ${photoWorkers.length}`);

  /* The PDF renderer's worker, kept out of the install and asked for by the
     first document opened (pdf.ts). Sent the way pdf.ts sends it. Checked on
     the fresh `shell` listing from above, so the claim is about what a first
     visit stores, then again after the ask. */
  const pdfWorkerInShell = shell.paths.filter((path) => PDF_WORKER.test(path) || UNUSED_WORKER.test(path));
  if (pdfWorkerInShell.length === 0) ok('a fresh install stores neither the PDF worker nor the unused SQLite promiser worker');
  else fail('a fresh install stores neither the PDF worker nor the unused SQLite promiser worker', pdfWorkerInShell.join(', '));
  const PDF_FONT_DIR = new URL('../../static/pdf-fonts/', import.meta.url);
  const pdfFonts = readdirSync(PDF_FONT_DIR).map((name) => `/pdf-fonts/${name}`);
  const pdfFontBytes = pdfFonts.reduce((sum, asset) =>
    sum + statSync(new URL(asset.slice('/pdf-fonts/'.length), PDF_FONT_DIR)).size, 0);
  const freshFonts = shell.paths.filter((path) => path.startsWith('/pdf-fonts/'));
  if (freshFonts.length === 0) ok('fresh precache contains no PDF fonts');
  else fail('fresh precache contains no PDF fonts', freshFonts.join(', '));
  ok(`PDF font precache ${pdfFontBytes} to 0 bytes; same-build full manifest ${shell.bytes + pdfFontBytes} to ${shell.bytes} bytes`);

  await cold.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    registration?.active?.postMessage('engender:cache-pdf-worker');
  });
  let pdfWorkerCached = [];
  for (let attempt = 0; attempt < 30 && pdfWorkerCached.length === 0; attempt++) {
    pdfWorkerCached = (await measureCache(cold)).paths.filter((path) => PDF_WORKER.test(path));
    if (pdfWorkerCached.length === 0) await cold.waitForTimeout(1000);
  }
  if (pdfWorkerCached.length === 1) ok('opening a document adds the PDF worker to the release cache');
  else fail('opening a document adds the PDF worker to the release cache', `${pdfWorkerCached.length} found`);
  const cachedFonts = (await measureCache(cold)).paths.filter((path) => path.startsWith('/pdf-fonts/'));
  if (cachedFonts.length === pdfFonts.length) ok('PDF request adds every standard font to the release cache');
  else fail('PDF request adds every standard font to the release cache', `${cachedFonts.length} of ${pdfFonts.length} found`);

  /* The whole release, file by file, against what is actually in the cache.
     Four files are deliberately outside the shell: the fallback document,
     which is cached under / because that is what a navigation asks for; the
     version file, which the worker answers with its own release id; the
     worker itself, which the browser fetches and stores on its own; and
     release.json, which describes the directory on the server rather than the
     app in the browser - nothing in the app reads it, and a cached copy would
     go on answering for the release that was live when it was cached.

     Current OCR assets are checked against the complete generated manifest
     above. */
  const outsideShell = new Set(['/index.html', '/_app/version.json', '/service-worker.js', '/release.json']);
  const release = releasePaths().filter(
    (path) =>
      !outsideShell.has(path) && !path.startsWith('/tesseract/') && !path.startsWith('/pdf-fonts/') && !PDF_WORKER.test(path) && !UNUSED_WORKER.test(path)
  );
  const missing = release.filter((path) => !shell.paths.includes(path));
  if (missing.length === 0 && shell.paths.includes('/'))
    ok(`the precached shell holds the fallback document and all ${release.length} other files of the release`);
  else
    fail(
      'the precached shell holds the fallback document and every other file of the release',
      missing.length ? `missing ${missing.slice(0, 8).join(', ')}` : 'the fallback document is not cached under /'
    );

  /* Named separately from the count above: an absent required shell asset
     can otherwise disappear from both sides of the count. */
  const kinds = {
    "SQLite's worker": shell.paths.some((path) => path.startsWith('/_app/immutable/workers/') && path.endsWith('.js')),
    // The encrypted driver loads one SQLite WASM asset from this release.
    'the SQLite WASM the workers load': shell.paths.filter(
      (path) => path.startsWith('/_app/immutable/assets/') && path.endsWith('.wasm')
    ).length === 1,
    'all four bundled woff2 faces': shell.paths.filter((path) => path.endsWith('.woff2')).length === 4,
    /* Both manifests, because either one can be the one a disguised install
       reads, and every icon either one names - counted off the
       files rather than written down here, so adding a purpose or a disguise
       cannot leave this passing while the shell is short an icon. */
    'the manifests and their icons':
      ['/manifest.webmanifest', '/manifest-notes.webmanifest'].every((path) => shell.paths.includes(path)) &&
      readdirSync(new URL('../../static/icons/', import.meta.url)).every((icon) => shell.paths.includes(`/icons/${icon}`))
  };
  /* Nothing is stored twice. The SQLocal stack shipped one chunk under both chunks/ and
     workers/chunks/, the same 64 KB brotli each, and its wasm twice the same way. The route
     stubs under nodes/ are SvelteKit's and identical on purpose, so they are left out. So are
     message chunks: two message keys with the same words ("Zdjęcia", "Usuń") compile to the
     same 75 bytes in chunks of their own, a function returning the text, and Rolldown's
     minifier names both alike. */
  const isMessageChunk = (bytes) => bytes.length < 1024 && /=\(\)=>`[^`]*`/.test(bytes.toString('utf8'));
  const byContent = new Map();
  for (const path of shell.paths.filter((p) => p.startsWith('/_app/immutable/') && !p.startsWith('/_app/immutable/nodes/'))) {
    const bytes = readFileSync(`build${path}`);
    if (isMessageChunk(bytes)) continue;
    const key = createHash('sha256').update(bytes).digest('hex');
    byContent.set(key, [...(byContent.get(key) ?? []), path]);
  }
  const twins = [...byContent.values()].filter((paths) => paths.length > 1);
  if (twins.length === 0) ok('the shell stores no file twice under two names');
  else fail('the shell stores no file twice under two names', twins.map((paths) => paths.join(' = ')).join('; '));

  /* And none of the SQLocal stack by name: its worker was
     workers/sqlite3-worker1-<hash>.js. The package's own worker1 promiser
     file shares the prefix and is kept out of the install already
     (UNUSED_WORKER), so any match here is a stack nothing should load. */
  const sqlocal = shell.paths.filter((p) => /\/sqlite3-worker1-|sqlocal/i.test(p));
  if (sqlocal.length === 0) ok('the shell holds no file of the SQLocal stack');
  else fail('the shell holds no file of the SQLocal stack', sqlocal.join(', '));

  const absent = Object.keys(kinds).filter((kind) => !kinds[kind]);
  if (absent.length === 0) ok('the shell names what an offline boot reaches for first: worker, WASM, fonts, manifests, icons');
  else fail('the shell names what an offline boot reaches for first', `no ${absent.join(', no ')}`);

  /* The animation assets, which are the one part of the shell there is
     nothing to check yet: static/rive/ does not exist. If one lands later,
     @rive-app/canvas fetches its
     runtime WASM from unpkg, falling back to jsdelivr, so an animation that
     plays online would be a request off the origin and a blank canvas
     offline. Hence a check that stays quiet until an asset exists and then
     insists the runtime is local too. */
  const animations = existsSync('static/rive') ? walk('static/rive').map((file) => `/${relative('static', file)}`) : [];
  if (animations.length === 0) {
    console.log('SKIP  the shell holds the local animation assets and a local Rive runtime: static/rive/ is empty');
  } else {
    const missingAnimations = animations.filter((path) => !shell.paths.includes(path));
    const localRuntime = shell.paths.some((path) => /\/rive[^/]*\.wasm$/.test(path));
    if (missingAnimations.length === 0 && localRuntime)
      ok('the shell holds the local animation assets and a local Rive runtime');
    else
      fail(
        'the shell holds the local animation assets and a local Rive runtime',
        missingAnimations.length
          ? `missing ${missingAnimations.join(', ')}`
          : "no Rive WASM in the shell - RuntimeLoader still points at the CDN, so set it to a bundled copy and turn the fallback off"
      );
  }

  /* The version the running app shows, read out of the
     release that was just built - the real one, resolved from this checkout,
     which is the version this build would ship under.

     What this half proves is that the value reached the app: the resolver
     runs again here rather than comparing against a literal, so it catches a
     build that stopped carrying its version, or carried a stale one. What it
     cannot prove is that the resolver itself is right, since both sides ask
     the same function. The walkthrough suite holds the other half - it
     builds under a ENGENDER_VERSION nobody derives and insists on seeing
     exactly that string - and the rules live in tests/node/release/app-version.test.ts. */
  await openScreen(cold, origin, '/settings');
  /* The About row is a ListRow now, whose own handle is data-list-row="about" rather than a
     settings-specific attribute. */
  await cold.locator('[data-list-row="about"]').click();
  const shownVersion = (await cold.locator('[data-app-version]').innerText()).trim();
  const builtVersion = appVersion();
  if (shownVersion === builtVersion) ok(`the About screen shows the version this build resolved (${builtVersion})`);
  else fail('the About screen shows the version this build resolved', `built ${builtVersion}, shown ${shownVersion}`);

  /* The shipped stylesheet is minified, so the stripes the mark reads from it are written
     however the minifier likes (#fff, purple); the mark must still draw the flag palettes.css
     wrote. */
  const authored = readFileSync('src/lib/theme/palettes.css', 'utf8')
    .match(/\[data-palette="trans"\]\s*\{\s*--motif-stripes:\s*([^;]+);/)[1].split(',').map((stripe) => stripe.trim());
  const drawn = await cold.locator('.about-lockup .mark circle').evaluateAll((circles) => circles.map((circle) => circle.getAttribute('fill')));
  if (JSON.stringify(drawn) === JSON.stringify(authored)) ok(`the mark draws the flag's stripes as palettes.css writes them (${drawn.join(' ')})`);
  else fail("the mark draws the flag's stripes as palettes.css writes them", `drawn ${drawn.join(' ')}, written ${authored.join(' ')}`);

  /* SvelteKit asks for its version file each time the page regains focus or becomes visible.
     The worker answers it, so the server never learns when the app is looked at. */
  const serverPaths = [];
  const logServed = (request) => serverPaths.push(new URL(request.url ?? '/', origin).pathname);
  server.httpServer.on('request', logServed);
  const watched = await installed.newPage();
  // What the page asked for and what came back, read from the page's own fetch.
  await watched.addInitScript(() => {
    const fetchOf = window.fetch.bind(window);
    window.__versionAnswers = [];
    window.fetch = async (input, init) => {
      const response = await fetchOf(input, init);
      if (String(input instanceof Request ? input.url : input).endsWith('/_app/version.json'))
        window.__versionAnswers.push(await response.clone().json().then((body) => body.version, () => null));
      return response;
    };
  });
  await watched.goto(origin, { waitUntil: 'networkidle' });
  await watched.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await watched.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await watched.waitForFunction(() => window.__versionAnswers.length > 0);
  await watched.waitForLoadState('networkidle');
  const answers = await watched.evaluate(() => window.__versionAnswers);
  const pageVersion = await watched.evaluate(() => Object.entries(window).find(([key]) => key.startsWith('__sveltekit_'))?.[1]?.version);
  await watched.close();
  server.httpServer.off('request', logServed);
  const reachedServer = serverPaths.filter((path) => path === '/_app/version.json').length;
  if (answers.every((answer) => answer === pageVersion) && reachedServer === 0)
    ok(`the worker answers SvelteKit's version checks on focus and visibility with the page's own release (${answers.length} asked, none reached the server)`);
  else fail("the worker answers SvelteKit's version checks on focus and visibility", `answers ${JSON.stringify(answers)} for page ${pageVersion}, ${reachedServer} reached the server`);

  /* The restart, with the origin gone rather than merely unreachable: a new
     browser process against the same profile, the preview server closed
     behind it, and the context offline so nothing else can answer either.
     Nothing below this line can be served by anything but the cache. */
  await installed.close();
  await closeServer();
  // WebKit offline emulation rejects cold navigation before worker dispatch.
  // The stopped origin remains the real network boundary for that engine.
  installed = await launchPersistentBrowser(profile, { ...profileOptions, offline: browserEngine() !== 'webkit' });

  const offlineRequests = observe(installed);
  const restarted = installed.pages()[0] ?? (await installed.newPage());
  const offlineURL = `${origin}/?offline-proof=${Date.now()}`;
  const offlineResponse = await restarted.goto(offlineURL);

  /* The restart ended the unlocked session, so the journal opens for the
     passphrase again - offline, which is itself worth having: the unlock
     path (argon2 wasm included) has to come out of the shell cache. */
  await restarted.waitForSelector('#journal-passphrase', { timeout: 30000 });
  await restarted.fill('#journal-passphrase', 'verify-build passphrase');
  await restarted.click('[data-passphrase-submit]');
  await restarted.waitForSelector('[data-home-count]');

  const counts = await restarted.locator('[data-home-count]').count();
  const home = await restarted.locator('[data-home-hello]').count();
  if (home === 1 && counts >= 1)
    ok('with the network off the app opens the Journal and reads what is in it');
  else fail('with the network off the app opens the Journal and reads existing entries', `home: ${home}, counts: ${counts}`);

  // Firefox does not expose Chromium's workerStart timing consistently.
  // This URL was never served online; the server is stopped and HTTP caches
  // are disabled in Firefox. A controlled document proves worker delivery.
  const workerEvidence = await restarted.evaluate(() => ({
    controller: navigator.serviceWorker.controller?.scriptURL ?? null,
    workerStart: performance.getEntriesByType('navigation')[0]?.workerStart ?? null,
    url: location.href
  }));
  const answeredByWorker = workerEvidence.controller !== null && (
    workerEvidence.workerStart > 0 || offlineResponse?.fromServiceWorker() ||
    browserEngine() === 'firefox' && workerEvidence.url === offlineURL
  );
  if (answeredByWorker) ok('the offline document came from the service worker, not from a browser cache');
  else fail('the offline document came from the service worker', JSON.stringify(workerEvidence));

  /* A deep path, started cold and offline. The worker answers every
     navigation with the one document it precached, so the URLs inside that
     document have to mean the same thing at every depth - which is what
     paths.relative: false in kit.config.js is for. With SvelteKit's
     default this passes at / and asks /entry/new/ for the app's entry
     chunk here. */
  /* Closed first, because the encrypted driver's SAHPool holds the OPFS
     access handles for as long as its tab lives (ADR-0020's one connection
     per origin) - the deep start below is about a cold start at depth, not
     about two simultaneous tabs, which the driver does not support. */
  // Keep a blank page alive: closing the final persistent Firefox page
  // closes its browser window, so that context cannot create another page.
  const deep = await installed.newPage();
  await restarted.close();
  await deep.goto(`${origin}/entry/new/today`);
  await deep.waitForSelector('#journal-passphrase', { timeout: 30000 }).catch(() => {});
  await deep.fill('#journal-passphrase', 'verify-build passphrase').catch(() => {});
  await deep.click('[data-passphrase-submit]').catch(() => {});
  const deepBooted = await deep
    .waitForSelector('.app[data-boot="ready"]', { timeout: 30000 })
    .then(() => true)
    .catch(() => false);
  const reachedNote = deepBooted && await continueToTheRest(deep).then(() => true, () => false);
  if (reachedNote)
    ok('an offline start on a nested route opens that screen, not a shell missing its chunks');
  else
    fail(
      'an offline start on a nested route opens that screen',
      deepBooted ? 'the entry editor did not reach its note step' : 'the app never booted - check the asset URLs in the cached document'
    );

  /* Every OCR byte comes from the fresh installation's complete generation,
     with no scanner warm-up required. Compare against on-disk bytes so a
     fallback error page cannot count as an offline engine. */
  const offlineEngine = await deep.evaluate(async (assets) => {
    const sizes = {};
    for (const asset of assets) {
      const response = await fetch(asset).catch(() => null);
      sizes[asset] = response && response.ok ? (await response.blob()).size : 0;
    }
    return sizes;
  }, OCR_ASSETS);
  const short = OCR_ASSETS.filter((asset) => !offlineEngine[asset] || offlineEngine[asset] !== onlineSizes[asset]);
  if (short.length === 0)
    ok(
      `with the network gone the OCR engine still loads whole from the shell (${(
        Object.values(onlineSizes).reduce((a, b) => a + b, 0) / 1e6
      ).toFixed(1)} MB across ${OCR_ASSETS.length} files)`
    );
  else
    fail(
      'with the network gone the OCR engine still loads whole from the shell',
      short.map((asset) => `${asset}: ${offlineEngine[asset]} of ${onlineSizes[asset]} bytes`).join(', ')
    );

  /* The same question for the PDF renderer's fonts, and it is the half the ticket asks to be proven offline:
     a document that named Helvetica draws blank without these, and it
     would draw blank exactly when there is no network - which is when a
     store that exists so a diagnosis is not in Downloads matters most.

     Every face rather than a sample, and the byte counts come off disk
     rather than off an earlier fetch: precache membership was already
     checked above, so what is new here is that the bytes come back whole
     from a browser process the origin is gone from. */
  const offlineFonts = await deep.evaluate(async (assets) => {
    const sizes = {};
    for (const asset of assets) {
      const response = await fetch(asset).catch(() => null);
      sizes[asset] = response && response.ok ? (await response.blob()).size : 0;
    }
    return sizes;
  }, pdfFonts);
  const shortFonts = pdfFonts.filter(
    (asset) => offlineFonts[asset] !== statSync(new URL(asset.slice('/pdf-fonts/'.length), PDF_FONT_DIR)).size
  );
  if (shortFonts.length === 0)
    ok(`with the network gone all ${pdfFonts.length} standard PDF faces load after the PDF request`);
  else
    fail(
      'with the network gone the standard PDF faces still load after the PDF request',
      shortFonts.map((asset) => `${asset}: ${offlineFonts[asset]} bytes`).join(', ')
    );

  /* And the worker the ask above stored, from an origin that is gone. */
  const offlinePdfWorker = await deep.evaluate(async (path) => {
    const response = await fetch(path).catch(() => null);
    return response && response.ok ? (await response.blob()).size : 0;
  }, pdfWorkerCached[0]);
  if (offlinePdfWorker > 0) ok('with the network gone the PDF worker, once asked for, still loads from the shell');
  else fail('with the network gone the PDF worker, once asked for, still loads from the shell', `${offlinePdfWorker} bytes`);

  const offlinePhoto = await deep.evaluate(async (path) => {
    const canvas = new OffscreenCanvas(4, 3);
    canvas.getContext('2d').fillRect(0, 0, 4, 3);
    const input = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
    const worker = new Worker(path, { type: 'module' });
    try {
      const reply = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('offline photo worker timed out')), 10000);
        worker.onmessage = ({ data }) => { clearTimeout(timeout); resolve(data); };
        worker.onerror = (event) => { clearTimeout(timeout); reject(new Error(event.message)); };
        worker.postMessage(input);
      });
      if (!reply.ok) throw new Error(reply.error);
      const bitmap = await createImageBitmap(new Blob([reply.photo.full], { type: 'image/jpeg' }));
      const size = `${bitmap.width}x${bitmap.height}`;
      bitmap.close();
      return size;
    } finally {
      worker.terminate();
    }
  }, photoWorkers[0]);
  if (offlinePhoto === '4x3') ok('the precached photo worker normalizes an image offline');
  else fail('the precached photo worker normalizes an image offline', offlinePhoto);

  const offOrigin = offlineRequests.filter((url) => new URL(url).origin !== origin);
  if (offOrigin.length === 0 && offlineRequests.length > 0)
    ok(`offline startup made ${offlineRequests.length} requests and not one of them off its own origin`);
  else fail('offline startup makes no request to another origin', offOrigin.join(', ') || 'no requests were seen at all');
} catch (e) {
  fail('install and offline start', e.message ?? String(e));
} finally {
  await installed?.close();
  await rm(profile, { recursive: true, force: true });
  // A no-op unless the section threw before it got that far itself.
  await closeServer();
}

if (externalRequests.length === 0) ok(`all browser contexts made ${allRequests.length} requests without leaving the build origin`);
else fail('all browser contexts make no request to another origin', externalRequests.join(', '));

const failures = finish('BUILD VERIFICATION PASSES');
process.exit(failures ? 1 : 0);
