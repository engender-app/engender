/* Run npm run test:walkthrough to build and serve the real demo
   app with vite preview. The static build avoids dev dependency
   optimization reloads during boot. Vite chooses the port and serves
   the shipped build/ document with both locale graphs, CSP meta and
   module hints. Flow 13 uses the compiled-in demo bar. */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { preview } from 'vite';
import { createReporter, launchChromium, fillDate, fillTime, dateValue, untilSplashLets, toEntryStepWith } from './browser-harness.mjs';
import { makePdf, makeUnreadablePdf } from './pdf-fixture.mjs';
import { tinyPhoto } from './photo-fixture.mjs';
import { WALKTHROUGH_GROUPS, groupFlows } from './walkthrough-groups.mjs';
import { writeSummary } from '../scripts/check-process.mjs';

const reporter = createReporter();
const assertions = [];
const failureEvidence = [];
const ok = (label) => { assertions.push({ label, outcome: 'passed' }); reporter.ok(label); };
const fail = (label, error) => {
  assertions.push({ label, outcome: 'failed', error: String(error) });
  reporter.fail(label, error);
  if (flight) {
    const diagnostic = { label, error: String(error), url: page.url(), ...flight };
    failureEvidence.push(boundedDiagnostic(() => page.evaluate(() => ({ url: location.href, text: document.body.innerText.slice(0, 8192) })))
      .then(state => console.log('WALKTHROUGH FAILURE EVIDENCE ' + JSON.stringify({ ...diagnostic, state })))
      .catch(error => console.log('WALKTHROUGH FAILURE EVIDENCE ' + JSON.stringify({ ...diagnostic, captureError: String(error) }))));
  }
};
const { finish } = reporter;

/* --group runs a complete sequence with its own synthetic journal. CI runs
   every group in a separate job. With no group, the original continuous
   walkthrough still runs. --only filters inside either mode for diagnosis;
   skipped writers can leave prerequisites missing, so it is not merge proof.
   --list prints the selected flows without starting a browser. */
const GROUP = (() => {
  const at = process.argv.indexOf('--group');
  if (at === -1) return null;
  const id = process.argv[at + 1];
  if (!WALKTHROUGH_GROUPS.some((group) => group.id === id)) {
    throw new Error(`--group wants one of: ${WALKTHROUGH_GROUPS.map((group) => group.id).join(', ')}`);
  }
  return WALKTHROUGH_GROUPS.find((group) => group.id === id);
})();
const ONLY = (() => {
  const at = process.argv.indexOf('--only');
  if (at === -1) return null;
  const term = process.argv[at + 1];
  if (!term) throw new Error('--only wants a substring of a flow name');
  return term.toLowerCase();
})();

const FLOW_NAMES = [
  ...(await readFile(new URL(import.meta.url), 'utf8')).matchAll(/^await flow\((['"])(.*?)\1/gm)
].map((match) => match[2]);
const GROUP_FLOWS = GROUP ? groupFlows(FLOW_NAMES, GROUP.id) : FLOW_NAMES;
const PICKED = ONLY ? GROUP_FLOWS.filter((name) => name.toLowerCase().includes(ONLY)) : GROUP_FLOWS;
if (process.argv.includes('--list')) {
  console.log(JSON.stringify({ group: GROUP?.id ?? 'all', state: GROUP?.state ?? 'alice', flows: PICKED }));
  process.exit(PICKED.length ? 0 : 1);
}
const runStarted = Date.now();
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const outputRoot = process.env.WALKTHROUGH_OUT ?? 'ci-logs';
await mkdir(outputRoot, { recursive: true });
const outputDirectory = await mkdtemp(`${outputRoot}/walkthrough-${GROUP?.id ?? 'all'}-`);
const timings = [];
console.log(`Walkthrough ${GROUP?.id ?? 'all'}: ${PICKED.length} flows, ${GROUP?.state ?? 'alice'} fixture, revision ${revision}`);

if (ONLY && !PICKED.length) {
  console.log(`No flow name holds "${ONLY}". The flows are:\n  ${FLOW_NAMES.join('\n  ')}`);
  process.exit(1);
}
if (ONLY) {
  console.log(`!! PARTIAL RUN: ${PICKED.length} of ${FLOW_NAMES.length} flows. Flows share one`);
  console.log('!! journal, so a failure here may be an artefact of');
  console.log('!! the flows that did not run. Not merge proof.\n');
}

async function openFeatures() {
  if (!(await page.locator('[data-feature-visibility]').count())) {
    await page.locator('[data-list-row="features"]').click();
    await page.locator('[data-feature-visibility]').waitFor();
  }
}

/** Run selected flows in their original order, retaining journal writes. */
async function flow(name, body) {
  if (!PICKED.includes(name)) return;
  const started = performance.now();
  flight = { name, events: [] };
  try {
    await body();
  } finally {
    await Promise.all(failureEvidence.splice(0));
    flight = null;
    timings.push({ name, durationMs: performance.now() - started });
  }
}

const server = await preview({ preview: { port: 0 } });
const address = server.httpServer.address();

const BASE = `http://localhost:${address.port}`;

const browser = await launchChromium();
const page = await (await browser.newContext({ viewport: { width: 440, height: 940 } })).newPage();
/* A sheet keeps a history entry while it is up (overlayLock.ts) and takes it off with an
   asynchronous history.back() once it has closed. A page.goto fired in the same few
   milliseconds, which no person manages, is cancelled by that back (net::ERR_ABORTED). So
   every goto first waits for the sheet's entry to be gone; a sheet still in its exit
   transition is in the DOM but no longer owns it. At most 2 s, after which it goes ahead as
   before, which is also what a flow that leaves with a sheet really open pays.

   The entry is known by its Navigation API key, recorded when the cover is pushed, and not by
   the cover's marker in history.state: a screen that leaves with replaceState while its sheet
   is closing (deleting an appointment replaces the editor with the list) writes over the
   marker, and the back that takes the entry off still comes. */
await page.addInitScript(() => {
  const covers = new Set();
  const push = history.pushState.bind(history);
  history.pushState = (state, ...rest) => {
    push(state, ...rest);
    if (state && typeof state === 'object' && 'engender:overlay' in state) covers.add(navigation.currentEntry.key);
  };
  window.__onCoverEntry = () => covers.has(navigation.currentEntry?.key);
});
const gotoNow = page.goto.bind(page);
page.goto = async (...args) => {
  await page.waitForFunction(() => !window.__onCoverEntry?.(), null, { timeout: 2000 }).catch(() => {});
  return gotoNow(...args);
};
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// Keep failure evidence in the host across full-page navigations. Nothing
// here replaces worker messages or changes the app's event handlers.
let flight = null;
let domCaptureReady = false;
function recordFlight(event) {
  if (!flight) return;
  flight.events.push(event);
  if (flight.events.length > 128) flight.events.shift();
}
page.on('console', message => {
  if (message.type() === 'error') recordFlight({ kind: 'console-error', time: Date.now(), detail: message.text().slice(0, 4096) });
});
page.on('requestfailed', request => {
  recordFlight({ kind: 'request-failed', time: Date.now(), url: request.url(), detail: request.failure()?.errorText });
});
page.on('worker', worker => {
  const url = worker.url();
  recordFlight({ kind: 'worker-started', time: Date.now(), url });
  worker.on('close', () => recordFlight({ kind: 'worker-closed', time: Date.now(), url }));
});
async function setupFlightCapture(signal) {
  await page.exposeFunction('__walkthroughEvidence', event => { if (domCaptureReady) recordFlight(event); });
  signal.throwIfAborted();
  await page.addInitScript(() => {
    const emit = event => { void window.__walkthroughEvidence({ time: Date.now(), at: performance.now(), timeOrigin: performance.timeOrigin, url: location.href, ...event }).catch(() => {}); };
    const state = () => ({
      note: document.querySelector('#ed-note')?.value?.slice(0, 4096),
      saveDisabled: document.querySelector('[data-save]')?.disabled,
      restoreStart: !!document.querySelector('[data-restore-start]'),
      questions: [...document.querySelectorAll('[data-setup-question]')].slice(0, 8).map(node => ({ text: node.textContent, rect: node.getBoundingClientRect().toJSON(), opacity: getComputedStyle(node).opacity }))
    });
    const capture = event => {
      const target = event.target.closest?.('#ed-note, [data-save], [data-back], [data-next], #demo-jump');
      if (!target || (target.id !== 'demo-jump' && !['/entry/new/today', '/onboarding'].includes(location.pathname))) return;
      const tag = target.id || target.outerHTML.split('>')[0];
      emit({ kind: event.type, target: tag, trusted: event.isTrusted, x: event.clientX, y: event.clientY, rect: target.getBoundingClientRect().toJSON(), ...state() });
      if (event.type === 'click') requestAnimationFrame(() => emit({ kind: 'after-click-frame', target: tag, ...state() }));
    };
    for (const type of ['pointerdown', 'pointerup', 'click', 'input', 'change']) document.addEventListener(type, capture, true);
  });
  signal.throwIfAborted();
}

try {
  await boundedDiagnostic(setupFlightCapture);
  domCaptureReady = true;
} catch (error) {
  console.log('WALKTHROUGH DOM EVIDENCE UNAVAILABLE ' + String(error.message ?? error));
}

async function boundedDiagnostic(operation) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('diagnostic capture exceeded 5000ms')); }, 5000); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function recentEntryEvidence(signal) {
  const chunks = 'build/_app/immutable/chunks';
  let journalChunk;
  for (const file of await readdir(chunks)) {
    signal.throwIfAborted();
    if (!file.endsWith('.js')) continue;
    if ((await readFile(`${chunks}/${file}`, { encoding: 'utf8', signal })).includes('the journal was reported open before it was attached')) {
      journalChunk = `${BASE}/_app/immutable/chunks/${file}`;
      break;
    }
  }
  signal.throwIfAborted();
  if (!journalChunk) throw new Error('the built journal module was not found');
  return page.evaluate(async (url) => {
    const module = await import(url);
    const journal = Object.values(module).find((value) => value !== null && typeof value === 'object' && typeof value.entries?.recentDays === 'function');
    if (!journal) throw new Error('the open journal export was not found');
    return (await journal.entries.recentDays(5)).map(({ id, epochDay, timestamp, mood, note }) => ({ id, epochDay, timestamp, mood, note }));
  }, journalChunk);
}

/* Waits for the boot sequence, not just for the network to go quiet. Opening OPFS, running migrations and - on a cold demo start - writing
   the persona all happen after the last request has landed, so `networkidle`
   returns mid-write. Reloading there interrupted the seed part-way through the
   persona's 150 days, and because those are written oldest-first, what went
   missing was the recent data the stats and calendar flows assert on. */
async function booted() {
  await page.waitForSelector('[data-app-root][data-boot="ready"]', { timeout: 30000 });
  await untilSplashLets(page);
}

async function fresh(path = '/') {
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  await booted();
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await booted();
}

/* Hold on Home to catch navigation that lands after setup. The demo reset
   can finish before this hold begins, so resizing that race window for a
   reproduction belongs in a separate probe. */
async function heldOnHome(what) {
  await page.waitForTimeout(2500);
  if (!page.url().endsWith('/')) throw new Error(`${what}: ${page.url()}`);
}

async function typePin(digits) {
  for (const digit of digits) await page.locator(`[data-key="${digit}"]`).click();
}

/** Mid-session re-entry in passphrase mode, which is what the demo journal
    is on: SessionUnlock re-derives with the same passphrase boot used. */
async function sessionPassphrase() {
  await page.locator('#session-passphrase').fill('demo');
  await page.locator('[data-session-submit]').click();
}

/* The entry written last, found on the day view rather than on Home: Home draws no entries,
   and the day view lists every one of today's. Ids are minted in order (ADR-0002), so the
   largest is the newest whatever order the list draws them in. */
async function openNewestEntry() {
  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-entry-card]');
  const hrefs = await page.locator('[data-entry-card]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')));
  const ids = hrefs.map((h) => Number(/\/entry\/(\d+)/.exec(h ?? '')?.[1])).filter(Number.isFinite);
  if (!ids.length) throw new Error('no entry link on the day view');
  await page.goto(BASE + `/entry/${Math.max(...ids)}`, { waitUntil: 'networkidle' });
  await booted();
}

/* The editor's folded sections - tags, body map, photos, voice, video - sit behind a chip
   row and open one at a time, so a flow that reaches into one opens its chip first. Mode
   and gender stay on the page. Idempotent: a chip already open is left open. On a new
   entry's second step the tags are open on the page and have no chip. */
async function openSection(section) {
  /* On a new entry each section is on its own step: the tags
     and the body are open there, the attachments behind their chips. */
  await toEntryStepWith(page, `[data-editor-section="${section}"], [data-section-chip="${section}"]`);
  if (await page.locator(`[data-editor-section="${section}"]`).count()) return;
  const chip = page.locator(`[data-section-chip="${section}"]`);
  await chip.waitFor();
  if ((await chip.getAttribute('aria-expanded')) !== 'true') await chip.click();
  await page.waitForSelector(`[data-editor-section="${section}"]`);
}

/* A new entry opens on its first step - the faces and the scales - and the note and the
   attachments' chips are on its last. Walks on to the note, and only waits for it on an
   entry that already exists. */
async function toTheRest() {
  await toEntryStepWith(page, '#ed-note');
  await page.waitForSelector('#ed-note');
}

async function expectNoHorizontalOverflow(selector) {
  const overflow = await page.locator(selector).evaluate((node) => ({
    scrollWidth: node.scrollWidth,
    clientWidth: node.clientWidth
  }));
  if (overflow.scrollWidth > overflow.clientWidth) {
    throw new Error(`${selector} overflowed: ${JSON.stringify(overflow)}`);
  }
}

/* A lab-slip-shaped PNG, drawn in the page itself rather than shipped as a fixture: large
   black text on white is what a phone photo of a printed slip approximates best, and the
   scanner has to run its real Tesseract engine against whatever comes out. */
async function labSlipImage(lines) {
  const dataUrl = await page.evaluate((lines) => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 120 + lines.length * 90;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 56px sans-serif';
    lines.forEach((line, i) => ctx.fillText(line, 30, 90 + i * 90));
    return canvas.toDataURL('image/png');
  }, lines);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

/* RFC 4180, enough of it to read back what the plain export writes: a quoted field can hold commas, newlines and doubled quotes, and
   splitting on commas would call every one of those a new column. */
function parseCsv(text) {
  const rows = [[]];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') (field += '"'), i++;
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') (rows.at(-1).push(field), (field = ''));
    else if (c === '\n') (rows.at(-1).push(field), (field = ''), rows.push([]));
    else if (c !== '\r') field += c;
  }
  if (field || rows.at(-1).length) rows.at(-1).push(field);
  if (!rows.at(-1).length) rows.pop();
  return rows;
}

async function writeResult(failures, blocked = []) {
  const durationMs = Date.now() - runStarted;
  await writeFile(`${outputDirectory}/result.json`, JSON.stringify({
    group: GROUP?.id ?? 'all', revision, state: GROUP?.state ?? 'alice', partial: Boolean(ONLY),
    startedAt: new Date(runStarted).toISOString(), durationMs, failures, blocked, timings, assertions
  }, null, 2));
  writeSummary([
    `Walkthrough **${GROUP?.id ?? 'all'}**: ${failures ? 'failed' : 'passed'}${ONLY ? ' (partial)' : ''}.`,
    `Revision: ${revision}. Fixture: ${GROUP?.state ?? 'alice'}.`,
    `${timings.length}/${PICKED.length} flows, ${assertions.length} reported checks, ${(durationMs / 1000).toFixed(1)} seconds.`,
    ...blocked.map((name) => `BLOCKED ${name}: initialization failed`),
    '| Flow | Seconds |', '| --- | --- |',
    ...timings.map(({ name, durationMs }) => `| ${name} | ${(durationMs / 1000).toFixed(2)} |`)
  ]);
}

/* A new browser context isolates OPFS, IndexedDB and localStorage. Reset
   through the demo control too, so the starting journal is explicit. Busy
   covers the database writes; Home being visible alone does not. */
try {
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.locator(GROUP?.state === 'full' ? '[data-fill-every-feature]' : '[data-reset-demo]').click();
  await page.waitForSelector('[data-demo-busy]', { timeout: 5000 });
  await page.waitForSelector('[data-demo-busy]', { state: 'detached', timeout: 120000 });
  await booted();
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-list-row="about"]').click();
  const version = (await page.locator('[data-app-version]').innerText()).trim();
  if (version !== '9.9.9-walkthrough') throw new Error(`Walkthrough requires 9.9.9-walkthrough, got ${version}`);
} catch (error) {
  fail('walkthrough initialization', error);
  console.error(`BLOCKED ${PICKED.join(', ')}`);
  await writeResult(1, PICKED);
  await browser.close();
  await server.close();
  process.exit(1);
}

/* 1. quick log */
await flow('quick log', async () => {
try {
  /* The entries are counted on the Journal door, which is where they draw; Home's mood pick
     is one shape of its log strip and still one tap from landing. Today's day only: the
     Journal loads earlier days by itself while its end is in view, so a count of every card
     depends on how far that has got. */
  const todayCards = () => page.evaluate(() => {
    const now = new Date();
    const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    return document.querySelectorAll(`[data-day-card="${day}"] [data-entry-card]`).length;
  });
  await fresh('/calendar');
  await page.waitForSelector('[data-entry-card]');
  const beforeCards = await todayCards();
  await page.locator('[data-nav-item="home"]').first().click();
  await page.waitForSelector('[data-home-log] [data-mood="4"]');
  await page.locator('[data-home-log] [data-mood="4"]').click();
  await page.waitForSelector('[data-entry-step="today"] [data-mood="4"][aria-checked="true"]');
  await page.locator('[data-screen-back]').click();
  await page.waitForSelector('[data-home-log]');
  await page.locator('[data-nav-item="calendar"]').first().click();
  await page.waitForSelector('[data-entry-card]');
  const afterCards = await todayCards();
  if (afterCards !== beforeCards) throw new Error(`entry count changed: ${beforeCards} -> ${afterCards}`);
  ok('home quick mood opens an unsaved seeded editor');

  /* A second face touched on the check-in notification reaches an editor that
     is already open: the address takes the new seed and step 1 shows it. */
  await page.locator('[data-nav-item="home"]').first().click();
  await page.waitForSelector('[data-home-log] [data-mood="4"]');
  await page.locator('[data-home-log] [data-mood="4"]').click();
  await page.waitForSelector('[data-entry-step="today"] [data-mood="4"][aria-checked="true"]');
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/entry/new/today?seedMood=2';
    document.body.append(link);
    link.click();
    link.remove();
  });
  await page.waitForSelector('[data-entry-step="today"] [data-mood="2"][aria-checked="true"]', { timeout: 5000 });
  // The pick makes it a draft, so leaving asks; discard it. Left by an in-app
  // link to Today: Back would return to the first address in the history.
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/';
    document.body.append(link);
    link.click();
    link.remove();
  });
  await page.waitForSelector('[data-home-log], [data-discard-record]');
  if (await page.locator('[data-discard-record]').count()) await page.locator('[data-discard-record]').click();
  await page.waitForSelector('[data-home-log]');
  ok('a new seedMood on an open first step shows the new face picked');

  /* One more touch saves: the same face, then
     the first step's finish control. The entry holds that mood, lands on
     Home, and is one more card on the Journal door. */
  await page.locator('[data-nav-item="home"]').first().click();
  await page.waitForSelector('[data-home-log] [data-mood="4"]');
  await page.locator('[data-home-log] [data-mood="4"]').click();
  await page.waitForSelector('[data-entry-step="today"] [data-mood="4"][aria-checked="true"]');
  await page.locator('[data-entry-finish]').click();
  await page.waitForSelector('[data-home-hello]', { timeout: 10000 });
  await page.locator('[data-nav-item="calendar"]').first().click();
  await page.waitForSelector('[data-entry-card]');
  const savedCards = await todayCards();
  if (savedCards !== beforeCards + 1) throw new Error(`finishing from the first step: ${beforeCards} cards became ${savedCards}`);
  ok('a face and one more touch on the first step saves that mood and lands on Home and the Journal');
} catch (e) { fail('quick log', e); }
});

/* 2. full entry flow via FAB */
await flow('entry flow', async () => {
try {
  await fresh('/');
  await page.locator('[data-nav-fab]').click();
  /* Today's entry is a mood now: "Today" was a row of its own merged it into the mood row,
     because an entry cannot be saved without a mood and a blank one was a mood picker with
     an extra tap in front of it. Each of these flows sets its own mood in the editor
     afterwards, so what they prove is unchanged. */
  await page.locator('[data-fan-target="mood-3"]').click();
  await page.locator('[data-mood="5"]').click();
  await openSection('tags');
  await page.locator('[data-tag="g-soc-eu"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('Playwright wrote this entry.');
  await page.locator('[data-save]').click();
  /* The save lands on Today, which draws no entries; the day view is where today's are read
     back. */
  await page.waitForSelector('[data-home-log]');
  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-entry-note]');
  const notes = await page.locator('[data-entry-card] [data-entry-note]').allTextContents();
  if (!notes.some((note) => note.includes('Playwright'))) throw new Error('new entry not on today');
  ok('new entry chooser → editor → save → Home');
} catch (e) { fail('entry flow', e); }
});

/* 2a2. a new entry can be starred before its first save. The
   star used to live in the header, drawn only `{#if existing}` - a brand
   new entry had nowhere to star at all. It is on the save bar now for
   both, and `toggleStarred` only flips the local flag until the entry has
   an id; `saveEntry` applies it once `upsertEntry` hands one back. This
   proves the whole round trip: pressed before save, still pressed on the
   saved entry reopened. */
await flow('star before save', async () => {
try {
  await fresh('/');
  await page.locator('[data-nav-fab]').click();
  await page.locator('[data-fan-target="mood-3"]').click();
  await page.locator('[data-mood="4"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('ticket18 starred before save');

  await page.locator('[data-save-star]').click();
  await page.waitForSelector('[data-save-star][aria-pressed="true"]');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-entry-note]').filter({ hasText: 'ticket18 starred before save' }).click(); // text-under-test: this test's own fixture note, not app copy
  await page.waitForSelector('[data-save-star][aria-pressed="true"]');

  ok('a new entry can be starred before its first save, and the star lands once it has an id');
} catch (e) { fail('star before save', e); }
});

/* 2a3. a new entry's steps. What is
   marked comes before what is written: how is today, then mode and the tags
   open on the page, then the body map and the cards, then the note, and the
   photos, video and voice chips last. Every one of them can still be
   recorded, a step back keeps what was set, and the same finish control
   that saves from the first step saves from the last. */
await flow('second step of a new entry', async () => {
try {
  await fresh('/entry/new/today');
  await page.locator('[data-first-step-moods] [data-mood="4"]').click();
  const walk = [];
  const parts = {};
  for (let hop = 0; hop < 6; hop++) {
    await page.waitForFunction(() => document.querySelectorAll('[data-entry-step]').length === 1);
    const at = await page.locator('[data-entry-step]').getAttribute('data-entry-step');
    walk.push(at);
    parts[at] = await page.evaluate(() => {
      const named = [['faces', '[data-mood]'], ['mode', '.presentation-chip'], ['tags', '[data-editor-section="tags"]'], ['body', '[data-editor-section="body"]'],
        ['note', '#ed-note'], ['photos', '[data-section-chip="photos"]'], ['video', '[data-section-chip="video"]'], ['voice', '[data-section-chip="voice"]']];
      return named.map(([name, sel]) => [name, document.querySelector(`[data-entry-step] ${sel}`)])
        .filter(([, el]) => el)
        .sort((a, b) => (a[1].compareDocumentPosition(b[1]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
        .map(([name]) => name).join();
    });
    if (at === 'marks') await page.locator('[data-entry-step] [data-tag]').first().click();
    if (at === 'writing') break;
    await page.locator('[data-entry-continue]').click();
    await page.waitForFunction((was) => document.querySelector('[data-entry-step]')?.getAttribute('data-entry-step') !== was, at);
  }
  if (walk.join() !== 'today,marks,body,writing') throw new Error(`the steps read ${walk.join()}`);
  const want = { today: 'faces', marks: 'mode,tags', body: 'body', writing: 'note,photos,video,voice' };
  for (const [at, read] of Object.entries(want)) if (parts[at] !== read) throw new Error(`the ${at} step holds ${parts[at]}, not ${read}`);
  // The last step's way on closes on its own transition; it is gone once that ends.
  await page.locator('[data-entry-continue]').waitFor({ state: 'detached' });
  for (const section of ['photos', 'voice', 'video']) {
    await page.locator(`[data-section-chip="${section}"]`).click();
    await page.waitForSelector(`[data-editor-section="${section}"]`);
  }
  await page.locator('#ed-note').fill('Second step proof');
  await page.locator('[data-save-star]').click();
  await page.waitForSelector('[data-save-star][aria-pressed="true"]');
  for (const back of ['body', 'marks', 'today']) {
    await page.locator('[data-screen-back]').first().click();
    await page.waitForFunction((want) => {
      const steps = document.querySelectorAll('[data-entry-step]');
      return steps.length === 1 && steps[0].getAttribute('data-entry-step') === want;
    }, back);
  }
  await page.waitForSelector('[data-entry-step="today"] [data-mood="4"][aria-checked="true"]');
  await openSection('tags');
  if ((await page.locator('[data-entry-step] [data-tag]').first().getAttribute('aria-pressed')) !== 'true') throw new Error('a step back lost the tag');
  await toTheRest();
  if ((await page.locator('#ed-note').inputValue()) !== 'Second step proof') throw new Error('a step back lost the note');
  if (await page.locator('[data-save-star]').getAttribute('aria-pressed') !== 'true') throw new Error('a step back lost the star');
  await page.locator('[data-entry-finish]').click();
  await page.waitForSelector('[data-home-log]');
  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-entry-note]').filter({ hasText: 'Second step proof' }).click(); // text-under-test: this test's own fixture note, not app copy
  await page.waitForSelector('[data-save-star][aria-pressed="true"]');
  await page.waitForSelector('[data-section-chip="tags"]');
  ok('a new entry walks today, marks, body and writing, keeps what each set on the way back, and saves from the last');
} catch (e) { fail('second step of a new entry', e); }
});

/* 3. slider keyboard interaction */
await flow('slider', async () => {
try {
  await fresh('/entry/new/today');
  const thumb = page.locator('[data-slider]').first();
  await thumb.focus();
  // A number, not "anything but the unset marker": comparing against the
  // marker's wording made this pass for free the moment that copy changed.
  // Two presses rather than one for the same reason - one press only proves
  // the readout says something numeric, which it would whatever the step did
  // (changed the step from 1 to 5 on a 0-100 scale and this
  // check could not have seen it).
  const readValue = async () => {
    const out = await page.locator('[data-dim-value]').first().textContent();
    const n = Number(out.trim());
    if (!Number.isFinite(n)) throw new Error('slider value is not a number: ' + JSON.stringify(out));
    return n;
  };
  await page.keyboard.press('ArrowRight');
  const first = await readValue();
  await page.keyboard.press('ArrowRight');
  const second = await readValue();
  const step = second - first;
  if (step <= 0) throw new Error(`arrow key did not advance the value: ${first} then ${second}`);
  // And it lands on a stop rather than walking off the ruler.
  if (first % step !== 0) throw new Error(`value ${first} is not on a stop of ${step}`);
  ok(`slider steps by ${step} on the keyboard and lands on a stop`);
} catch (e) { fail('slider', e); }
});

/* Release the pointer, then move it to check the value stays put. Slider.svelte
   reads Melt's root getter untracked so its pointerup listener survives rerenders. */
await flow('sliders do not lock together', async () => {
try {
  await fresh('/entry/new/today');
  await page.waitForSelector('[data-slider]');
  const values = () =>
    page.locator('[data-slider]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('aria-valuenow')));
  /* Centred in the viewport before it is measured. The editor's save bar and
     the nav are fixed over the bottom of the screen, so a slider that happens
     to sit under either of them takes the pointer nowhere and the drag reads
     as a control that did not move - which is this flow's failure message,
     for a screen that is only scrolled wrong. Where the sliders land depends
     on how tall everything above them is, so it is not a property this flow
     should be asserting on by accident. */
  const drag = async (index, fraction) => {
    const slider = page.locator('[data-slider]').nth(index);
    await slider.evaluate((node) => node.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(150);
    const box = await slider.boundingBox();
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(250);
  };

  const count = await page.locator('[data-slider]').count();
  if (count < 1) throw new Error('the editor drew no sliders');

  await drag(0, 0.2);
  const afterFirst = await values();

  // The button is up. Nothing on the screen may follow the pointer.
  const box = await page.locator('[data-slider]').first().boundingBox();
  await page.mouse.move(box.x + 20, box.y - 220);
  await page.mouse.move(box.x + 320, box.y - 220, { steps: 8 });
  await page.waitForTimeout(200);
  const afterWander = await values();
  if (JSON.stringify(afterFirst) !== JSON.stringify(afterWander)) {
    throw new Error(`a released slider followed the pointer: ${afterFirst} became ${afterWander}`);
  }

  if (count > 1) {
    await drag(1, 0.8);
    const both = await values();
    if (both[0] !== afterFirst[0]) {
      throw new Error(`dragging the second slider moved the first: ${afterFirst[0]} became ${both[0]}`);
    }
    if (both[0] === both[1]) throw new Error(`both sliders read ${both[0]}, so they are locked together`);

    /* Stay on the same fresh editor. No wait between release and the next
       scale, unlike the slower drag above. Each release must hold through
       later pointer movement with no button down. */
    for (let i = 0; i < 20; i++) {
      const active = i % 2;
      const target = (Math.floor(i / 2) + active + 1) % 2 ? 0.8 : 0.2;
      const slider = page.locator('[data-slider]').nth(active);
      await slider.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      const box = await slider.boundingBox();
      const y = box.y + box.height / 2;
      const before = await values();
      await page.mouse.move(box.x + box.width * (1 - target), y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * target, y);
      await page.mouse.up();
      const after = await values();
      if (after[active] === before[active] || after[1 - active] !== before[1 - active]) {
        throw new Error(`rapid drag ${i} changed wrong scales: ${before} became ${after}`);
      }
      await page.mouse.move(box.x + 10, box.y - 30);
      await page.mouse.move(box.x + box.width - 10, box.y - 30);
      const released = await values();
      if (JSON.stringify(released) !== JSON.stringify(after)) {
        throw new Error(`rapid drag ${i} followed released pointer: ${after} became ${released}`);
      }
    }
  }
  /* Android can cancel a touch before pointerup. A cancelled Melt drag used
     to keep its window pointermove listener armed, so later movement on
     another scale changed this released one too. */
  const firstSlider = page.locator('[data-slider]').first();
  await firstSlider.evaluate((node) => {
    const box = node.getBoundingClientRect();
    node.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, pointerId: 269, pointerType: 'touch',
      clientX: box.x + box.width * 0.2, clientY: box.y + box.height / 2
    }));
  });
  const beforeCancel = await values();
  await firstSlider.evaluate((node) => node.dispatchEvent(new PointerEvent('pointercancel', {
    bubbles: true, pointerId: 269, pointerType: 'touch'
  })));
  await firstSlider.evaluate((node) => {
    const box = node.getBoundingClientRect();
    window.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, pointerId: 270, pointerType: 'touch',
      clientX: box.x + box.width * 0.8, clientY: box.y + box.height / 2
    }));
  });
  const afterCancel = await values();
  if (afterCancel[0] !== beforeCancel[0]) {
    throw new Error(`a cancelled slider followed another touch: ${beforeCancel} became ${afterCancel}`);
  }
  ok('a released slider stays put, and two sliders keep their own values');
} catch (e) { fail('sliders do not lock together', e); }
});

/* Click a client-side link between two entry IDs to exercise the keyed
   editor remount. Inject the link because the entry page has no such link. */
await flow('entry to entry', async () => {
try {
  await fresh('/search');
  await page.locator('[data-filter-toggle]').click();
  await page.waitForSelector('[data-sheet]');
  await page.locator('[data-filter-has-note]').click();
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  await page.waitForSelector('[data-entry-card]');
  const hrefs = (
    await page.locator('[data-entry-card]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')))
  ).filter(Boolean);
  if (hrefs.length < 2) throw new Error(`only ${hrefs.length} entry link(s) to navigate between`);

  await page.goto(BASE + hrefs[0], { waitUntil: 'networkidle' });
  await booted();
  await toTheRest();
  const first = await page.locator('#ed-note').inputValue();

  await page.locator('[data-screen-header]').evaluate((header, href) => {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = 'next entry';
    a.setAttribute('data-probe-next-entry', '');
    header.append(a);
  }, hrefs[1]);
  await page.locator('[data-probe-next-entry]').click();
  /* An entry link carries the list it came from, so the arrival is the path alone. */
  await page.waitForFunction((want) => location.pathname === new URL(want, location.href).pathname, hrefs[1], { timeout: 10000 });
  await toTheRest();
  await page.waitForTimeout(600);
  await toTheRest();
  const second = await page.locator('#ed-note').inputValue();
  if (first === second) {
    throw new Error(`entry to entry showed the same note twice: "${first.slice(0, 40)}"`);
  }
  ok('entry to entry remounts the editor rather than reusing stale params');
} catch (e) { fail('entry to entry', e); }
});

/* 3c. leaving a changed entry asks first. The editor used to drop an edited entry or a
   half-written new one on every ordinary departure, with no question. Each of the four
   exits is driven with the draft changed: the header arrow, browser back, Android's
   hardware back (its listener calls window.history.back(), so that is what is driven here)
   and a nav tab. Keep editing keeps the text; Discard goes and leaves the stored entry as
   it was. */
await flow('entry editor asks before leaving', async () => {
try {
  const asked = async (exit) => {
    await page.waitForSelector('[data-discard-record]', { timeout: 5000 }).catch(() => {
      throw new Error(`${exit} left the editor without asking`);
    });
  };
  const keep = async (exit, typed) => {
    await page.locator('[data-keep-editing]').click();
    await page.locator('[data-keep-editing]').waitFor({ state: 'detached' });
    if (!/^\/entry\//.test(new URL(page.url()).pathname)) throw new Error(`${exit}: Keep editing still left, at ${page.url()}`);
    await toTheRest();
    const note = await page.locator('#ed-note').inputValue();
    if (note !== typed) throw new Error(`${exit}: Keep editing lost the text, the note reads "${note}"`);
  };

  // An existing entry, reached in-app so history has somewhere to go back to.
  await fresh('/day/today');
  await page.waitForSelector('[data-entry-card]');
  await page.locator('[data-entry-card]').first().click();
  // Save comes on once the stored entry has filled the draft.
  await page.waitForSelector('[data-save]:not([disabled])');
  await toTheRest();
  const stored = await page.locator('#ed-note').inputValue();
  const typed = `${stored} - and a line nobody saved`;
  await toTheRest();
  await page.locator('#ed-note').fill(typed);

  await page.locator('[data-screen-back]').first().click();
  await asked('the header arrow');
  await keep('the header arrow', typed);

  await page.goBack({ timeout: 3000 }).catch(() => {});
  await asked('browser back');
  await keep('browser back', typed);

  await page.evaluate(() => window.history.back());
  await asked('Android back');
  await keep('Android back', typed);

  await page.locator('[data-nav-item="calendar"]').first().click();
  await asked('a nav tab');
  await keep('a nav tab', typed);

  await page.locator('[data-screen-back]').first().click();
  await asked('the header arrow, again');
  await page.locator('[data-discard-record]').click();
  await page.waitForFunction(() => !location.pathname.startsWith('/entry/'), null, { timeout: 10000 });
  await page.locator('[data-entry-card]').first().click();
  await page.waitForSelector('[data-save]:not([disabled])');
  await page.waitForFunction((want) => document.querySelector('#ed-note')?.value === want, stored, { timeout: 5000 }).catch(async () => {
    throw new Error(`Discard did not leave the stored note alone: "${await page.locator('#ed-note').inputValue()}"`);
  });

  // An unchanged editor still leaves without a question.
  await page.locator('[data-screen-back]').first().click();
  await page.waitForFunction(() => !location.pathname.startsWith('/entry/'), null, { timeout: 10000 });
  if (await page.locator('[data-discard-record]').count()) throw new Error('an unchanged entry asked before leaving');

  /* A new one: typed into on its
     last step. Back there is a step back, not a way out - each asks nothing
     and keeps the face and the note - and only Back off the first step
     meets the question. A new entry has no tab bar, so the header arrow is
     the third exit. */
  const stepBackToFirst = async (press) => {
    for (let hop = 0; hop < 4 && !(await page.locator('[data-entry-step="today"]').count()); hop++) {
      const at = await page.locator('[data-entry-step]').getAttribute('data-entry-step');
      await press();
      await page.waitForFunction((was) => {
        const steps = document.querySelectorAll('[data-entry-step]');
        return steps.length === 1 && steps[0].getAttribute('data-entry-step') !== was;
      }, at);
      if (await page.locator('[data-discard-record]').count()) throw new Error(`Back from the ${at} step asked instead of stepping back`);
    }
  };
  await page.locator('[data-nav-fab]').click();
  await page.locator('[data-fan-target="mood-3"]').click();
  await page.waitForSelector('[data-entry-step="today"] [data-mood="3"][aria-checked="true"]');
  await toTheRest();
  await page.locator('#ed-note').fill('A new entry, not saved yet.');
  await stepBackToFirst(() => page.evaluate(() => window.history.back()));
  await page.waitForSelector('[data-entry-step="today"] [data-mood="3"][aria-checked="true"]');
  await page.evaluate(() => window.history.back());
  await asked('back from a new entry');
  await page.locator('[data-keep-editing]').click();
  await page.locator('[data-keep-editing]').waitFor({ state: 'detached' });
  await toTheRest();
  if ((await page.locator('#ed-note').inputValue()) !== 'A new entry, not saved yet.') throw new Error('the note did not survive the steps back and on again');
  await stepBackToFirst(() => page.locator('[data-screen-back]').first().click());
  await page.locator('[data-screen-back]').first().click();
  await asked('the header arrow from a new entry');
  await page.locator('[data-discard-record]').click();
  await page.waitForFunction(() => !location.pathname.startsWith('/entry/'), null, { timeout: 10000 });
  ok('the entry editor asks on all four exits, keeps on Keep editing, leaves on Discard, and a new entry steps back before it asks');
} catch (e) { fail('entry editor asks before leaving', e); }
});

/* 4. calendar → open the month → day → add another. The Journal door opens
      on the month folded to a strip, whose cells are
      not links: 7px is not a tap target. So the flow starts by opening it,
      which is also the check that the control does. */
await flow('calendar flow', async () => {
try {
  await fresh('/calendar');
  await page.locator('[data-cal-open]').click();
  await page.waitForSelector('[data-hm-cell-filled]');
  await page.locator('[data-hm-cell-filled]').first().click();
  await page.waitForSelector('[data-entry-card]');
  await page.locator('[data-add]').click();
  await toTheRest();
  ok('calendar → open the month → day detail → add another');
} catch (e) { fail('calendar flow', e); }
});

/* 4a. And the month closes again, with the metric picker working in both
       states. The strip and the grid are one set of cells in two layouts, so
       what says which state the screen is in is the grid's own class and the
       control's aria-expanded - and what says the picker still works is the
       month recolouring under a different metric while folded. */
await flow('the month expansion', async () => {
try {
  await fresh('/calendar');
  const compact = () => page.evaluate(() => !!document.querySelector('[data-cal-month-state="strip"]'));
  if (!(await compact())) throw new Error('the month did not open folded to a strip');
  const options = await page.locator('#calendar-metric option').evaluateAll((els) => els.map((e) => e.value));
  const other = options.find((v) => v !== 'mood');
  if (!other) throw new Error('the metric picker offered nothing but mood');
  await page.selectOption('#calendar-metric', other);
  await page.waitForFunction(
    (want) => document.getElementById('calendar-metric')?.value === want,
    other
  );
  if (!(await compact())) throw new Error('picking a metric opened the month');

  await page.locator('[data-cal-open]').click();
  await page.waitForSelector('[data-cal-month-state="grid"]');
  if ((await page.locator('[data-cal-open]').getAttribute('aria-expanded')) !== 'true') {
    throw new Error('the control did not say the month was open');
  }
  await page.selectOption('#calendar-metric', 'mood');
  await page.waitForFunction(() => document.getElementById('calendar-metric')?.value === 'mood');
  if (await compact()) throw new Error('picking a metric closed the month');

  await page.locator('[data-cal-open]').click();
  await page.waitForSelector('[data-cal-month-state="strip"]');
  ok('the month opens and closes, and the metric picker works in both states');
} catch (e) { fail('the month expansion', e); }
});

/* 4b. What the Journal door leads with: the entries, uncapped, growing as the end of the
       list comes near. */
await flow('the Journal door blocks', async () => {
try {
  await fresh('/calendar');
  await page.waitForSelector('[data-day-card]');
  const days = await page.locator('[data-day-card]').count();
  if (days < 2) throw new Error(`the door drew ${days} day(s) of entries`);
  await page.waitForSelector('[data-entry-card]');
  const shown = await page.locator('[data-day-card]').count();
  await page.locator('[data-app-scroll-region]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForFunction(shown => document.querySelectorAll('[data-day-card]').length > shown, shown);
  ok('the Journal door leads with the entries and grows them as the list ends');
} catch (e) { fail('the Journal door blocks', e); }
});

/* Today leads with the agenda (ADR-0067), then quick logging and pinned
   readings (ADR-0073). Seed an appointment within the week because the
   demo's own dates lie outside it. Run before changes to areas or modes. */
await flow('today faces forward', async () => {
try {
  const AGENDA_KIND = 'agenda-13';
  await fresh('/health/appointments');
  await page.click('[data-add]');
  await page.waitForSelector('#appointment-kind');
  const inThreeDays = new Date();
  inThreeDays.setDate(inThreeDays.getDate() + 3);
  await fillDate(page, '#appointment-date', inThreeDays.toISOString().slice(0, 10));
  await page.fill('#appointment-kind', AGENDA_KIND);
  await page.click('[data-save-appointment]');
  await page.waitForSelector('[data-appointment]:has-text("agenda-13")', { timeout: 8000 }); // text-under-test

  /* The agenda leads. The appointment is a row of it, its own screen is
     one tap away, and the whole band sits above the log strip - which is
     the ticket's one sentence: what is coming before how you feel. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-agenda]');
  await page.waitForSelector('[data-agenda-item="appointment"]');
  const order = await page.evaluate(() => ({
    agenda: document.querySelector('[data-home-agenda]').getBoundingClientRect().top,
    log: document.querySelector('[data-home-log]').getBoundingClientRect().top,
    moods: document.querySelector('[data-mood-chips]').getBoundingClientRect().top
  }));
  if (!(order.agenda < order.log && order.log <= order.moods)) {
    throw new Error('the agenda does not lead the log strip: ' + JSON.stringify(order));
  }
  /* The strip is the five faces and nothing else. The four squares it used to carry - a
     dose, both tallies and a wear session - were a strict subset of the quick-add fan forty
     pixels below them, so the count of controls in the strip is the assertion, not the
     absence of a handle that no longer exists anywhere to be greped for. */
  const strip = await page.evaluate(() => ({
    faces: document.querySelectorAll('[data-home-log] [data-mood]').length,
    controls: document.querySelectorAll('[data-home-log] a, [data-home-log] button').length
  }));
  if (strip.faces !== 5 || strip.controls !== 5) {
    throw new Error('the log strip is not the five faces alone: ' + JSON.stringify(strip));
  }
  /* And the notices are below the faces, so nothing but agenda rows sits
     between "Coming up" and the strip (rule 1). */
  const noticeBelow = await page.evaluate(() => {
    const backup = document.querySelector('[data-backup-notice]');
    if (!backup) return true;
    return backup.getBoundingClientRect().top > document.querySelector('[data-home-log]').getBoundingClientRect().top;
  });
  if (!noticeBelow) throw new Error('a notice still draws inside "Coming up"');
  await page.locator('[data-agenda-item="appointment"]').first().click();
  await page.waitForURL('**/health/appointments');

  /* A mood from the strip is still one tap from landing, and lands in the
     editor the way it always did. */
  await fresh('/');
  await page.locator('[data-home-log] [data-mood="4"]').click();
  await page.waitForSelector('[data-mood="4"][aria-checked="true"]');
  await page.locator('[data-screen-back]').click();
  await page.waitForSelector('[data-home-log]');

  /* The pinned rows: the default set resolves for a journal that never
     answered onboarding's question, each row opens its own screen, and the
     row reads the same line the Transition door gives it. */
  await page.waitForSelector('[data-pinned-row]');
  const pinnedRows = await page.locator('[data-pinned-row]').evaluateAll((nodes) =>
    nodes.map((n) => ({ key: n.getAttribute('data-pinned-row'), line: n.getAttribute('data-hub-line'), href: n.getAttribute('href') }))
  );
  if (pinnedRows.length < 1 || pinnedRows.some((row) => !row.href || !row.line)) {
    throw new Error('a pinned row has no screen or no line: ' + JSON.stringify(pinnedRows));
  }
  await page.locator('[data-pinned-row]').first().click();
  await page.waitForURL('**' + pinnedRows[0].href);

  /* Nothing that left is unreachable, route by route: the entries on the Journal door, and
     the milestones - rail and list on one screen - from the Transition door. */
  await fresh('/calendar');
  await page.waitForSelector('[data-entry-card]');
  await fresh('/more');
  await page.locator('[data-list-row="milestones"]').click();
  await page.waitForURL('**/transition/milestones');
  await page.waitForSelector('[data-milestone-rail]');

  /* Disguise changes outside identity; Today keeps its agenda, sun and controls. */
  await fresh('/settings');
  await page.getByRole('button', { name: /Disguise/i }).click();
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForFunction(() => document.title === 'Notes', null, { timeout: 8000 });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-log]');
  await page.waitForSelector('[data-pinned-row]');
  if (!(await page.locator('[data-home-agenda]').count())) throw new Error('the agenda vanished under disguise');
  if (!(await page.locator('[data-flag-sun]').count())) throw new Error('the sun vanished under disguise');
  await page.locator('[data-home-log] [data-mood="4"]').click();
  await page.waitForSelector('[data-mood="4"][aria-checked="true"]');
  await page.locator('[data-screen-back]').click();
  await page.waitForSelector('[data-home-log]');
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.getByRole('button', { name: /Disguise/i }).click();
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForFunction(() => document.title === 'engender', null, { timeout: 8000 });
  await page.keyboard.press('Escape');

  /* The appointment this flow wrote goes with it. */
  await fresh('/health/appointments');
  await page.locator('[data-appointment]', { hasText: AGENDA_KIND }).click(); // text-under-test
  await page.waitForSelector('[data-delete-appointment]');
  await page.click('[data-delete-appointment]');
  await page.click('[data-confirm-delete-appointment]');
  await page.waitForSelector('[data-appointment]:has-text("agenda-13")', { state: 'detached', timeout: 8000 }); // text-under-test
  ok('today faces forward: the agenda leads with the notices below it, a row opens its screen, the strip logs a mood, the pins resolve, nothing that left is unreachable, and disguise keeps the strip');
} catch (e) { fail('today faces forward', e); }
});

/* Editing Today (ADR-0073, ADR-0067). The last row of the pinned block opens the edit mode,
   a row is added from the registry, moved with the keyboard, kept across a reload, and the
   reset puts the default set and the five switches back. Right after the flow that reads
   the pinned rows, and for the same reason: this is about the screen while the journal is
   still the persona's. */
await flow('editing Today', async () => {
try {
  await fresh('/');
  await page.waitForSelector('[data-edit-today]');
  /* A live kind draws as a tile, or as a notice where it has no reading to put colour behind
     (the Safe space offer); the editor switches both. */
  const drawnOnToday = (kind) => `[data-live-tile="${kind}"], [data-live-notice="${kind}"]`;
  const tileOnToday = await page.locator('[data-live-tile], [data-live-notice]').first()
    .evaluate((node) => node.getAttribute('data-live-tile') ?? node.getAttribute('data-live-notice'));
  await page.locator('[data-edit-today]').click();
  await page.waitForSelector('[data-today-editor]');

  /* A bad-hour row is pinnable and off until asked for: the counterevidence
     check is in the add list, not on the front page. */
  if (await page.locator('[data-pinned-row="doubt"]').count()) {
    throw new Error('the counterevidence check is pinned before anybody asked for it');
  }
  /* And the cycle log is not offered cold - gate is closed for a persona with no
     testosterone regimen and no opt-in. */
  if (await page.locator('[data-edit-add="cycle-events"]').count()) {
    throw new Error('the add list offered the cycle log with its own gate shut');
  }

  await page.locator('[data-edit-add="doubt"]').click();
  await page.waitForSelector('[data-edit-pinned-row="doubt"]');
  const addedLast = await page.locator('[data-edit-pinned-row]').evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute('data-edit-pinned-row'))
  );
  if (addedLast[addedLast.length - 1] !== 'doubt') {
    throw new Error('a row added did not land at the end: ' + JSON.stringify(addedLast));
  }

  /* The drag's keyboard equivalent: one place up per press, and the handle
     keeps the focus so a second press moves the same row again. */
  await page.locator('[data-edit-grip="doubt"]').focus();
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => {
    const keys = [...document.querySelectorAll('[data-edit-pinned-row]')].map((n) => n.getAttribute('data-edit-pinned-row'));
    return keys[keys.length - 2] === 'doubt';
  }, null, { timeout: 8000 });

  /* The agenda has no kind switches. */
  if (
    (await page.locator('[data-today-editor] [role="switch"]').count()) !==
    (await page.locator('[data-edit-tile] [role="switch"]').count())
  ) {
    throw new Error('the editor offers a switch that is not a tile switch');
  }

  /* The tiles, here rather than two taps away under Settings. Whichever tile the persona is
     actually being shown, rather than a named one: which of the tiles qualifies is the
     persona's business and changes with the fixture, and what this flow is about is that
     the switch beside the pins takes it off the page it is on. In place, with the editor
     still open - that is the acceptance. */
  if (!tileOnToday) throw new Error('Today drew no live tile to switch off');
  const tileSwitch = page.locator(`[data-edit-tile="${tileOnToday}"] [role="switch"]`);
  await tileSwitch.scrollIntoViewIfNeeded();
  await tileSwitch.click();
  await page.waitForSelector(`[data-edit-tile="${tileOnToday}"] [role="switch"][aria-checked="false"]`);
  await page.waitForSelector(drawnOnToday(tileOnToday), { state: 'detached', timeout: 8000 });

  /* And back on by the same switch, which is the other half of the
     acceptance and not the same path as the reset below: one is a write to
     one preference, the other is every tile written from the catalogue. */
  await tileSwitch.click();
  await page.waitForSelector(`[data-edit-tile="${tileOnToday}"] [role="switch"][aria-checked="true"]`);
  await page.waitForSelector(drawnOnToday(tileOnToday), { timeout: 8000 });
  await tileSwitch.click();
  await page.waitForSelector(`[data-edit-tile="${tileOnToday}"] [role="switch"][aria-checked="false"]`);

  await page.locator('[data-edit-done]').click();
  await page.waitForSelector('[data-pinned-row="doubt"]');

  /* It survives a reload, which is the stronger half of the ticket's
     "survives a reload and a lock". A reload re-opens the journal and
     reads the preference back; the lock does not - `lockNow`
     (stores/lock.svelte.ts) clears one flag and the same mounted app comes
     back with the same store behind it, so a lock has nothing to lose.
     Flow 18 is where the gate itself is exercised. */
  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-pinned-row="doubt"]');
  const afterReload = await page.locator('[data-pinned-row]').evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute('data-pinned-row'))
  );
  if (afterReload[afterReload.length - 2] !== 'doubt') {
    throw new Error('the arrangement did not survive a reload: ' + JSON.stringify(afterReload));
  }

  /* Removing takes it off the front page, and the reset puts the default
     set and the switches back - one edit mode, one reset. */
  await page.locator('[data-edit-today]').click();
  await page.waitForSelector('[data-today-editor]');
  /* The tile switch is still off after the reload, which is the
     difference between a switch and a dismissal. */
  await page.waitForSelector(`[data-edit-tile="${tileOnToday}"] [role="switch"][aria-checked="false"]`);
  await page.locator('[data-edit-unpin="doubt"]').click();
  await page.waitForSelector('[data-edit-pinned-row="doubt"]', { state: 'detached', timeout: 8000 });
  await page.locator('[data-edit-reset]').click();
  /* The one write on this surface that is behind a question, because it is
     the one that throws away work somebody did. */
  await page.waitForSelector('[data-confirm-edit-reset]');
  await page.locator('[data-confirm-edit-reset]').click();
  /* One reset, every switch: the tile comes back. */
  await page.waitForSelector(`[data-edit-tile="${tileOnToday}"] [role="switch"][aria-checked="true"]`);
  await page.locator('[data-edit-done]').click();
  await page.waitForSelector('[data-pinned-row]');
  await page.waitForSelector(drawnOnToday(tileOnToday));
  if (await page.locator('[data-pinned-row="doubt"]').count()) {
    throw new Error('the reset left a row the default set does not hold');
  }
  ok('editing Today: the last row opens the edit mode, a row is added, moved with the keyboard and kept across a reload, a tile is switched off and leaves the page in place, and the reset restores the default set and every switch');
} catch (e) { fail('editing Today', e); }
});

/* 4c. day detail keeps entries separate and shows no day average */
await flow('day detail truthfulness', async () => {
try {
  await fresh('/entry/new/today');
  await page.locator('[data-mood="2"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('Day detail proof A');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-mood="5"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('Day detail proof B');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  const notes = await page.locator('[data-entry-card] [data-entry-note]').allTextContents();
  if (!notes.includes('Day detail proof A') || !notes.includes('Day detail proof B')) {
    throw new Error('day detail did not keep separate entries');
  }
  /* Used to also assert [data-day-average] absent here. No component has
     ever owned that handle - day detail (routes/day/[day]/+page.svelte)
     shows no day-average block and never has - so the assertion could not
     fail either way it went. Deleted rather than repointed. */
  ok('day detail keeps separate entries');
} catch (e) { fail('day detail truthfulness', e); }
});

await flow('duplicate tag labels survive saving', async () => {
try {
  const errorOffset = errors.length;
  await fresh('/');
  const countBefore = Number((await page.locator('[data-home-count]').textContent()).match(/\d+/)[0]);
  await page.goto(BASE + '/settings/tags', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-new-tag-group]').click();
  await page.locator('#newgroup-input').fill('Duplicate label regression');
  await page.locator('[data-save-new-tag-group]').click();
  const group = page.locator('[data-tag-group]').filter({ hasText: 'Duplicate label regression' }); // text-under-test: this flow's new group name
  await group.locator('[data-add-tag]').click();
  await page.locator('#newtag-input').fill('social euphoria');
  await page.locator('[data-save-new-tag]').click();
  await group.locator('[data-managed-tag-label]').filter({ hasText: /^social euphoria$/ }).waitFor(); // text-under-test: the custom label typed above

  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-mood="3"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('Duplicate tag labels survive saving');
  await openSection('tags');
  const tags = page.locator('[data-tag]').filter({ hasText: /^social euphoria$/ }); // text-under-test: the intentionally equal built-in and custom labels
  if (await tags.count() !== 2) throw new Error('the editor did not offer both equal tag labels');
  await tags.nth(0).click();
  await tags.nth(1).click();
  if (!(await tags.evaluateAll((nodes) => nodes.every((node) => node.getAttribute('aria-pressed') === 'true')))) {
    throw new Error('the editor did not select both equal tag labels');
  }
  await page.locator('[data-save]').click();
  await page.waitForURL(BASE + '/');
  await page.waitForSelector('[data-home-log]');
  await page.waitForFunction((before) => {
    const count = document.querySelector('[data-home-count]')?.textContent?.match(/\d+/);
    return count && Number(count[0]) === before + 1;
  }, countBefore);

  for (const path of ['/calendar', '/day/today']) {
    await page.goto(BASE + path, { waitUntil: 'networkidle' });
    await booted();
    const entry = page.locator('[data-entry-card]').filter({ hasText: 'Duplicate tag labels survive saving' }); // text-under-test: the note typed by this flow
    await entry.waitFor();
    if (await entry.locator('[data-entry-tag]').filter({ hasText: /^social euphoria$/ }).count() !== 2) { // text-under-test: both saved equal labels
      throw new Error(path + ' did not render both equal tag labels');
    }
  }
  if (errors.length !== errorOffset) throw new Error(errors.slice(errorOffset).join('\n'));
  ok('equal built-in and custom tag labels save, update Today, and both render on Journal and day detail without page errors');
} catch (e) { fail('duplicate tag labels survive saving', e); }
});

/* 4c. a margin note: added, rendered as a layer, edited, deleted - and the entry's own note
   untouched by any of it. Grip handles only, data-margin-note-* rather than anything read
   off the rendered date or text. */
await flow('margin note', async () => {
try {
  await fresh('/entry/new/today');
  await page.locator('[data-mood="3"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('Margin note proof entry');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-margin-note-add]');
  /* Entries on a day are timestamp order, oldest first (entries.ts), and
     this one was just saved with the latest timestamp of any entry today's
     earlier flows may have left behind - so `.last()` is this entry,
     deterministically, whatever else `/day/today` is carrying. */
  const entryNoteBefore = await page.locator('[data-entry-note]').last().textContent();

  await page.locator('[data-margin-note-add]').last().click();
  await page.waitForSelector('[data-margin-note-input]');
  await page.locator('[data-margin-note-input]').fill('I know now what I did not then');
  await page.locator('[data-margin-note-save]').click();
  await page.waitForSelector('[data-margin-note]');
  const afterAdd = await page.locator('[data-margin-note]').first().textContent();
  if (!afterAdd?.includes('I know now what I did not then')) {
    throw new Error('the margin note did not render after being added');
  }
  if ((await page.locator('[data-entry-note]').last().textContent()) !== entryNoteBefore) {
    throw new Error("adding a margin note changed the entry's own note");
  }

  await page.locator('[data-margin-note-edit]').first().click();
  await page.waitForSelector('[data-margin-note-input]');
  await page.locator('[data-margin-note-input]').fill('corrected, on rereading');
  await page.locator('[data-margin-note-save]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-margin-note]')?.textContent?.includes('corrected, on rereading'),
    null,
    { timeout: 8000 }
  );
  if ((await page.locator('[data-entry-note]').last().textContent()) !== entryNoteBefore) {
    throw new Error("editing a margin note changed the entry's own note");
  }

  await page.locator('[data-margin-note-delete]').first().click();
  await page.waitForSelector('[data-confirm-delete-margin-note]');
  await page.locator('[data-confirm-delete-margin-note]').click();
  await page.waitForSelector('[data-margin-note]', { state: 'detached' });
  if ((await page.locator('[data-entry-note]').last().textContent()) !== entryNoteBefore) {
    throw new Error("deleting a margin note changed the entry's own note");
  }

  ok('a margin note is added, rendered as a layer, edited and deleted, and the entry stays byte-identical throughout');
} catch (e) { fail('margin note', e); }
});

/* 5. search */
await flow('search', async () => {
try {
  await fresh('/search');
  await page.locator('#q').fill('coffee');
  await page.waitForSelector('[data-entry-card]');
  /* A word that is only ever a built-in tag's label, never note text.
     Built-in tags are stored as keys now, so search has to match against
     the resolved wording or this finds nothing. */
  await page.locator('#q').fill('hopeful');
  await page.waitForSelector('[data-entry-card]');
  ok('search matches note text and built-in tag labels');
} catch (e) { fail('search', e); }
});

/* 5b. structured search filters */
await flow('structured search filters', async () => {
try {
  const NOTE_HIGH = 'ticket06-high-marker';

  await fresh('/entry/new/today');
  await page.locator('[data-mood="5"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill(NOTE_HIGH);
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await fresh('/search');
  /* The filters are a sheet, so setting one and reading the results are two moments rather
     than one: the panel used to push the hits off the screen, and now it covers them. Each
     pass opens it, changes one thing, and closes it before asserting on what came back. */
  const filter = async (handle) => {
    await page.locator('[data-filter-toggle]').click();
    await page.waitForSelector('[data-sheet]');
    for (const one of [].concat(handle)) await page.locator(one).click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-sheet]', { state: 'detached' });
  };

  await filter('[data-filter-has-note]');
  await page.waitForSelector('[data-active-filter-chip]');
  await page.waitForSelector('[data-entry-card]');

  await page.locator('#q').fill('ticket06');
  await page.waitForSelector('[data-entry-card]');
  await filter('[data-filter-mood="1"]');
  await page.waitForTimeout(200);
  if ((await page.locator('[data-entry-card]').count()) !== 0) throw new Error('mood mismatch still showed results');
  await filter(['[data-filter-mood="1"]', '[data-filter-mood="5"]']);
  await page.waitForSelector('[data-entry-card]');
  const pageText = (await page.locator('[data-screen]').innerText()).toLowerCase();
  if (!pageText.includes('ticket06-high-marker')) throw new Error('mood match did not restore the expected result');

  const chipCount = await page.locator('[data-active-filter-chip]').count();
  if (chipCount < 2) throw new Error('active filter chips not shown');

  await page.locator('[data-filter-clear]').click();
  await page.locator('#q').fill('');
  /* The chip row gives its height back rather than cutting, so
     it is gone once that has run, not in the same frame. */
  await page.waitForSelector('[data-active-filter-chip]', { state: 'detached', timeout: 2000 })
    .catch(() => { throw new Error('clear-all did not clear chips'); });
  /* The opening state is what comes back with no criteria; the words this used to look for
     ("try") are no longer on it left it one line about what is searched. */
  await page.waitForSelector('[data-search-idle]', { timeout: 2000 })
    .catch(() => { throw new Error('empty-criteria hint did not return after clear-all'); });

  ok('structured search filters combine with text, show chips and clear-all');
} catch (e) { fail('structured search filters', e); }
});

/* 5b2. search shows why an entry matched, filters by recording and video, and sorts. */
await flow('search marks the match, filters and sorts', async () => {
try {
  const LONG_NOTE =
    'Rano długi spacer przez park i zakupy na targu, potem obiad u mamy i długa rozmowa o wszystkim po kolei, ' +
    'aż w końcu wieczorem ticket05 zażółć wyszło na wierzch. Potem herbata i sen.';
  await fresh('/entry/new/today');
  await page.locator('[data-mood="3"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill(LONG_NOTE);
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await fresh('/search');
  /* A Polish word typed without its accents: found through the fold, and marked as written. */
  await page.locator('#q').fill('zazolc');
  await page.waitForSelector('[data-entry-hit]');
  const marked = await page.locator('[data-entry-hit]').allInnerTexts();
  if (marked.join('|') !== 'zażółć') throw new Error(`marked ${JSON.stringify(marked)} instead of the folded Polish word`);
  const excerpt = await page.locator('[data-entry-excerpt]').first().innerText();
  if (!excerpt.startsWith('…') || excerpt.includes('Rano długi')) {
    throw new Error(`the excerpt should start round the match, not at the note's first line: "${excerpt}"`);
  }
  ok('a word deep in a long note is shown and marked in its result, through the fold');

  const open = async () => {
    await page.locator('[data-filter-toggle]').click();
    await page.waitForSelector('[data-sheet]');
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-sheet]', { state: 'detached' });
  };
  /* The list as it stands once rows leaving and arriving have finished, since both are in the
     document while they travel. */
  const hrefs = async () => {
    const read = () => page.locator('[data-entry-card]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('href')));
    let before = await read();
    for (let i = 0; i < 20; i += 1) {
      await page.waitForTimeout(400);
      const now = await read();
      if (JSON.stringify(now) === JSON.stringify(before)) return now;
      before = now;
    }
    throw new Error('the result list never settled');
  };

  /* The two filters add a chip each and narrow the answer to entries that hold the media. */
  await open();
  await page.locator('[data-filter-has-recording]').click();
  await page.locator('[data-filter-has-video]').click();
  await close();
  await page.waitForFunction(() => document.querySelectorAll('[data-active-filter-chip]').length === 2);
  await page.waitForSelector('[data-entry-card]', { state: 'detached', timeout: 5000 });
  await page.locator('[data-filter-clear]').click();
  await page.waitForSelector('[data-active-filter-chip]', { state: 'detached' });

  /* Oldest first reverses a whole answer, and survives a visit to an entry and the way back. */
  await page.locator('#q').fill('coffee');
  await page.waitForSelector('[data-entry-card]');
  const newest = await hrefs();
  await open();
  await page.locator('[data-sort-oldest-first]').click();
  await close();
  await page.waitForFunction((first) => document.querySelector('[data-entry-card]')?.getAttribute('href') !== first, newest[0]);
  const oldest = await hrefs();
  const whole = (await page.locator('[data-search-more]').count()) === 0;
  if (whole && JSON.stringify(oldest) !== JSON.stringify([...newest].reverse())) {
    throw new Error('oldest first is not the newest-first answer turned round');
  }
  await page.locator('[data-entry-card]').first().click();
  await page.waitForFunction(() => location.pathname.startsWith('/entry/'));
  await page.locator('[data-screen-back]').first().click();
  await page.waitForFunction(() => location.pathname === '/search');
  await page.waitForSelector('[data-entry-card]');
  await page.waitForSelector('[data-active-filter-chip]');
  const back = await hrefs();
  if (JSON.stringify(back) !== JSON.stringify(oldest)) throw new Error('the sort did not survive the round trip into an entry');

  ok('has recording and has video add their chips, and oldest first reverses the answer and survives the round trip');
} catch (e) { fail('search marks the match, filters and sorts', e); }
});

/* 5c. search reaches past entries.

   The registry itself is tested in the node tier; this checks the presentation half on the
   real screen.

   Both queries are the demo persona's own text and neither is entry text: a milestone's
   name, and the provider on a lab result. */
await flow('search reaches past entries', async () => {
try {
  await fresh('/search');

  await page.locator('#q').fill('workshop');
  await page.waitForSelector('[data-search-hit="milestones"]');
  const milestoneHit = page.locator('[data-search-hit="milestones"]').first();
  const href = await milestoneHit.getAttribute('href');
  if (href !== '/transition/milestones') throw new Error(`a milestone hit went to ${href}`);
  /* The ticket's own condition: a hit says what kind of thing it is. Read as "the row
     states two things" rather than by gripping the kit's own class or the label's wording -
     the excerpt on one line, the area it came from on the next. */
  const lines = (await milestoneHit.innerText()).split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new Error(`a hit did not say what kind of thing it is: ${JSON.stringify(lines)}`);

  await page.locator('#q').fill('clinic lab');
  await page.waitForSelector('[data-search-hit="labResults"]');

  /* A word in no record at all still says so, rather than showing the
     entries' empty state over hits from somewhere else. The wait covers the
     search debounce on top of the round trip a fixed wait always
     had to cover here - there is no result to wait for, only its absence. */
  await page.locator('#q').fill('pierogi');
  await page.waitForTimeout(600);
  if (await page.locator('[data-search-hit]').count()) throw new Error('a word in no record still returned hits');

  ok('search reaches records outside entries, and every hit says its kind and where it goes');
} catch (e) { fail('search reaches past entries', e); }
});

/* 5d. search waits for the typist.

   Ten keystrokes firing one search rather than ten is proved by counting
   closure runs (tests/browser-tier/live-reads-probe.svelte.ts) - nothing a
   walkthrough drives from outside the page can count that. What this proves
   instead is what a person actually sees: a query typed key by key still
   lands once typing stops, `pressSequentially` rather than `fill` because
   `fill` sets the whole value in one event and would exercise no wait at
   all. */
await flow('search waits for the typist', async () => {
try {
  await fresh('/search');

  await page.locator('#q').pressSequentially('hopeful', { delay: 30 });
  await page.waitForSelector('[data-entry-card]');

  ok('a query typed key by key still lands once the typing stops');
} catch (e) { fail('search waits for the typist', e); }
});

/* 5e. clearing search does not wait out the debounce. */
await flow('clearing search does not wait out the debounce', async () => {
try {
  await fresh('/search');

  await page.locator('#q').fill('hopeful');
  await page.waitForSelector('[data-entry-card]');

  await page.locator('#q').fill('');
  // Well inside the 250ms debounce interval - clearing is the one case the
  // ticket says is not waited out, so the previous results have to be gone
  // long before a debounced run of an empty query ever could have answered.
  await page.waitForTimeout(80);
  /* The results are on their way out by then, not gone: they fade where
     they stood, marked `data-leaving` for the length of the
     fade. What must not be there is a result that is staying. */
  const staying = await page.evaluate(() =>
    [...document.querySelectorAll('[data-entry-card]')].filter((card) => !card.closest('[data-leaving]')).length);
  if (staying) throw new Error('clearing left the previous results on screen');
  // The idle Notice this waited on is gone: the opening state
  // is real content now, named as a whole by `data-search-idle`.
  if (!(await page.locator('[data-search-idle]').count())) throw new Error('clearing did not bring back the opening state');

  ok('clearing the query clears the results well inside the debounce interval, not after it');
} catch (e) { fail('clearing search does not wait out the debounce', e); }
});

/* 5g. search opens with something: the opening state's tag chips and this device's own
   recent searches both run a search on a tap. `fresh()` reloads the page, which drops
   recentSearches.ts's history - session memory now (pre-production), not the journal's - so
   this flow makes its own recent search rather than assuming an earlier flow's survived the
   reset. */
await flow('search opening state', async () => {
try {
  await fresh('/search');
  await page.waitForSelector('[data-search-idle]');

  await page.waitForSelector('[data-idle-tag-chip]');
  await page.locator('[data-idle-tag-chip]').first().click();
  await page.waitForSelector('[data-active-filter-chip]');

  await page.locator('[data-filter-clear]').click();
  await page.waitForSelector('[data-search-idle]');

  await page.locator('#q').fill('hopeful');
  /* A card that is staying, not one of the tag search's still fading out:
     those matched at once, the box was cleared before the
     typed search had been recorded, and no recent row ever came. */
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-entry-card]')].some((card) => !card.closest('[data-leaving]')));
  await page.locator('#q').fill('');
  await page.waitForSelector('[data-search-idle]');

  await page.waitForSelector('[data-recent-search-row]');
  const term = await page.locator('[data-recent-search-row]').first().innerText();
  await page.locator('[data-recent-search-row]').first().click();
  await page.waitForFunction((t) => document.querySelector('#q')?.value === t, term.trim());
  await page.waitForSelector('[data-entry-card], [data-search-count]');

  ok('search opens with tag chips and recent searches, and tapping either runs the search');
} catch (e) { fail('search opening state', e); }
});

/* 6. stats range + value list.

   The handles moved with rebuild: the period is the header's subtitle rather than half of
   its title, the values open from their own control instead of by pressing a chart, and a
   tag insight is a bar rather than a list row. The values are available in a visually hidden list. The rail chooses the span: the range is whatever the two handles bound, so the flow widens the span from the
   keyboard - ten steps back on the start handle - and reads the subtitle change with it. */
await flow('stats', async () => {
try {
  await fresh('/stats');
  await page.waitForSelector('[data-span-handle="start"]');
  /* The line naming the span sits under the rail, and counts as the handles move. */
  const spanBefore = await page.locator('[data-span-state-line]').textContent();
  await page.locator('[data-span-handle="start"]').focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await page.waitForFunction(
    (was) => document.querySelector('[data-span-state-line]')?.textContent !== was,
    spanBefore
  );
  const period = await page.locator('[data-span-state-line]').textContent();
  if (!/\d/.test(period ?? '')) throw new Error('the state line carries no span: ' + period);
  const spanStart = Number(await page.locator('[data-span-timeline]').getAttribute('data-span-start'));
  const spanEnd = Number(await page.locator('[data-span-timeline]').getAttribute('data-span-end'));
  if (!(spanEnd > spanStart)) throw new Error(`the span is not a span: ${spanStart}..${spanEnd}`);
  /* The tiles re-read on the settled span a beat after the last key. */
  await page.waitForTimeout(600);
  /* The door is a grid of readings now: every tile
     states a figure and opens a screen carrying the span it was read at,
     so the address on each tile names the two days the rail shows. */
  const tiles = page.locator('[data-reading-grid] [data-reading]');
  if (!(await tiles.count())) throw new Error('the door draws no reading tiles');
  const hrefs = await tiles.evaluateAll((links) => links.map((a) => a.getAttribute('href')));
  const startIso = await page.evaluate((day) => new Date(day * 86400000).toISOString().slice(0, 10), spanStart);
  for (const href of hrefs) {
    if (!/[?&]from=\d{4}-\d{2}-\d{2}|[?&]aStart=\d{4}-\d{2}-\d{2}/.test(href ?? '')) {
      throw new Error('a tile opens without the span: ' + href);
    }
  }
  if (!hrefs.some((h) => h?.includes(startIso))) throw new Error(`no tile carries the span's start ${startIso}: ${hrefs.join(' ')}`);
  /* Day by day opens at the span: the chart with its picker, the scales card under it, and
     the series still readable as a visually hidden list. */
  await page.locator('[data-reading="day-by-day"]').click();
  await page.waitForURL('**/stats/day-by-day?**');
  await page.waitForSelector('[data-chart-card="day-by-day"]');
  if (!(await page.locator('[data-values-list] li').count())) {
    throw new Error('the stats series is no longer readable as text');
  }
  /* Every scale gets a bar, including one nothing was logged against. */
  if (!(await page.locator('[data-chart-card="scales"] [data-bar-row]').count())) {
    throw new Error('no scale bars drawn');
  }
  /* How the days fell: five mood steps, always - a step nothing landed on holds its place
     at zero width rather than sliding the rest under the wrong part of the scale. Drawn on
     the door itself, with no tile of its own. */
  await fresh('/stats');
  await page.waitForSelector('[data-chart-card="mood-days"] [data-strip-step]', { state: 'attached' });
  if ((await page.locator('[data-chart-card="mood-days"] [data-strip-step]').count()) !== 5) {
    throw new Error('the mood strip should always draw its five steps');
  }
  if (await page.locator('[data-reading="days"]').count()) throw new Error('the mood strip still has a tile of its own');
  ok('stats: the span drives every tile, day by day opens at the span, the mood strip draws on the door');
} catch (e) { fail('stats', e); }
});

/* 6a. a tag insight's sheet holds the same set the row's own count named.
   An unranged read used to open the tag's twenty most
   recent carriers across the whole journal; this asserts the row's count
   against the number of entry cards the sheet actually opened, so the two
   cannot drift apart again without failing here. */
await flow('tag insight sheet range', async () => {
try {
  /* The tag card draws diverging bars grouped by scale since a row's note reads "5,0 with ·
     3,4 without · 3 entries", so the count is the note's last number. */
  await fresh('/stats/tags');
  const bar = page.locator('[data-chart-card="tags-moved"] [data-div-row]').first();
  await bar.waitFor();
  const note = await bar.locator('[data-div-note]').textContent();
  const claimed = Number((note ?? '').match(/(\d+)\D*$/)?.[1]);
  if (!claimed) throw new Error('tag row has no entry count: ' + note);

  await bar.click();
  await page.waitForSelector('[data-sheet]');
  if (!(await page.locator('[data-sheet] [data-insight-sheet-range]').textContent())?.trim()) {
    throw new Error('the tag sheet does not say which range its entries come from');
  }
  await page.waitForSelector('[data-sheet] [data-entry-card]');
  const cards = await page.locator('[data-sheet] [data-entry-card]').count();
  const capped = await page.locator('[data-insight-sheet-capped]').count();

  if (capped) {
    // A capped list says so rather than silently showing fewer than the
    // row claimed - the row's count can exceed what the sheet shows, never
    // the other way round.
    if (cards > claimed) throw new Error(`sheet held ${cards}, row claimed ${claimed}, and said capped`);
  } else if (cards !== claimed) {
    throw new Error(`row said ${claimed} entries, sheet held ${cards}`);
  }
  ok('tag insight sheet holds the row\'s own count, or says it is capped');
} catch (e) { fail('tag insight sheet range', e); }
});

/* 6b. a second scale on the day-by-day chart.

   The offer, the pick, and the two things that have to change together: the
   legend arrives to say which line is which, and the value gutter goes,
   because two metrics placed against their own ranges have no shared scale
   for it to be the ends of. Both are asserted on the resting state after the
   pick rather than on anything mid-tween. */
await flow('a second scale on the day-by-day chart', async () => {
try {
  await fresh('/stats/day-by-day');
  const card = page.locator('[data-chart-card="day-by-day"]');
  await card.waitFor();
  if (!(await card.locator('[data-chart-scale]').count())) {
    throw new Error('one scale should print its value gutter');
  }
  await page.locator('[data-compare-open]').click();
  const picker = page.locator('[data-chart-picker="stats-compare"]');
  const values = await picker.locator('option').evaluateAll((options) =>
    options.map((option) => option.value).filter(Boolean)
  );
  if (!values.length) throw new Error('nothing offered as a second scale');
  await picker.selectOption(values[0]);
  await card.locator('[data-chart-legend]').waitFor();
  const named = await card.locator('[data-chart-legend]').textContent();
  if (!named?.trim()) throw new Error('the legend names neither line');
  /* Kept mounted rather than removed for a second scale: taking the column out of the DOM
     moved the plot and caused a yank, so it stays and is hidden with `visibility` instead.
     The gutter's numbers still have to be gone, which is a visibility question, not a DOM
     one. */
  if (!(await card.locator('[data-chart-scale]').isHidden())) {
    throw new Error('two scales should print no value gutter');
  }
  /* And back off again, which is the picker's own first option: the
     comparison is something a person can put down. */
  await picker.selectOption('');
  await card.locator('[data-chart-scale]').waitFor();
  ok('a second scale joins the day-by-day chart and can be put down again');
} catch (e) { fail('a second scale on the day-by-day chart', e); }
});

/* Compare the entry card's href with the URL reached from the tag sheet.
   screen-transition.test.ts separately checks the fade-through pattern. */
await flow('tag insight entries', async () => {
try {
  await fresh('/stats/tags');
  await page.locator('[data-chart-card="tags-moved"] [data-div-row]').first().click();
  /* The sheet, and then the entries in it: the read behind them is its own
     query, so the card can arrive a frame after the sheet does. */
  await page.waitForSelector('[data-sheet] [data-entry-card]');
  const opens = page.locator('[data-sheet] [data-entry-card]').first();
  const href = await opens.getAttribute('href');
  /* The entry, and the list it came from so save and delete return there. */
  if (!/^\/entry\/\d+(\?from=[^&]+)?$/.test(href ?? '')) {
    throw new Error('a tag insight entry links nowhere in particular: ' + href);
  }
  await opens.click();
  const entryPath = new URL(href, BASE).pathname;
  await page.waitForURL((url) => url.pathname === entryPath);
  /* And it is the editor for that entry rather than a screen that merely
     answers to the URL - #ed-note is the note field every other editor
     flow in this file waits on. */
  await toTheRest();
  ok('a tag insight opens its entries, and one of them opens the editor');
} catch (e) { fail('tag insight entries', e); }
});

/* A capped tag sheet hands its tag and stretch to Search, which lists every
   entry of it rather than twenty; Back returns to the reading with its
   stretch unchanged, and does so again on a second visit (the Look back door
   stays mounted). The tag bars in Wrapped and Compare open the same sheet. */
await flow('tag sheet hands over to Search', async () => {
try {
  const ago = (days) => new Date(Date.now() - days * 86400000).toLocaleDateString('sv');
  const reading = `/stats/tags?from=${ago(400)}&to=${ago(0)}`;
  for (const visit of ['cold', 'warm']) {
    if (visit === 'cold') await fresh(reading);
    else await page.goto(BASE + reading, { waitUntil: 'networkidle' });
    /* A tag with more than twenty entries, wherever the reading orders it. */
    await page.locator('[data-chart-card="tags-moved"] [data-div-row]').filter({ hasText: /\b(2[1-9]|[3-9]\d|\d{3,}) entries/ }).first().click(); // text-under-test: the row's own entry count picks a tag with more than twenty entries
    await page.waitForSelector('[data-sheet] [data-insight-sheet-capped]');
    await page.locator('[data-sheet] [data-insight-sheet-search]').click();
    await page.waitForURL((url) => url.pathname === '/search');
    await page.waitForSelector('[data-entry-card]');
    await page.waitForSelector('[data-active-filter-chip]');
    /* The first card can be the list before the handed-over filters apply; counted at that
       moment the list was mid-swap and read 0 (CI run 49360005982). */
    await page.waitForFunction(() => document.querySelectorAll('[data-entry-card]').length > 20, null, { timeout: 10000 }).catch(() => {});
    const chips = (await page.locator('[data-active-filter-chip]').allTextContents()).join(' | ');
    const cards = await page.locator('[data-entry-card]').count();
    if (cards <= 20) throw new Error(`${visit}: Search listed ${cards} entries, chips: ${chips}`);
    if (!/From:/.test(chips) || !/To:/.test(chips)) throw new Error(`${visit}: the stretch did not arrive: ${chips}`);
    /* Into an entry and back: the tag and the stretch ride the snapshot. */
    await page.locator('[data-entry-card]').first().click();
    await page.waitForURL((url) => url.pathname.startsWith('/entry/'));
    await page.locator('[data-screen-back]').first().click();
    await page.waitForURL((url) => url.pathname === '/search');
    await page.waitForSelector('[data-entry-card]');
    await page.waitForSelector('[data-active-filter-chip]');
    const back = (await page.locator('[data-active-filter-chip]').allTextContents()).join(' | ');
    if (back !== chips) throw new Error(`${visit}: Search lost its filters on the way back: ${back}`);
    await page.locator('[data-screen-back]').first().click();
    await page.waitForURL((url) => url.pathname === '/stats/tags');
    if (new URL(page.url()).search !== new URL(BASE + reading).search) {
      throw new Error(`${visit}: the reading's stretch changed: ${page.url()}`);
    }
  }
  ok('a capped tag sheet opens Search with the tag and stretch, and Back keeps the reading\'s stretch, cold and warm');

  await fresh('/compare');
  await page.locator('[data-compare-tag] [data-compare-tag-bar="a"]').first().click();
  await page.waitForSelector('[data-sheet] [data-insight-sheet-range]');
  const rangeOfA = (await page.locator('[data-sheet] [data-insight-sheet-range]').textContent())?.trim();
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  await page.locator('[data-compare-tag] [data-compare-tag-bar="b"]').first().click();
  await page.waitForSelector('[data-sheet] [data-insight-sheet-range]');
  const rangeOfB = (await page.locator('[data-sheet] [data-insight-sheet-range]').textContent())?.trim();
  if (!rangeOfA || !rangeOfB || rangeOfA === rangeOfB) throw new Error(`Compare's two sides opened one range: ${rangeOfA} / ${rangeOfB}`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  ok('a tag bar in Compare opens its entries over its own side\'s range');

  await fresh('/wrapped/year');
  await page.locator('[data-chart-card="wrapped-insights"] [data-bar-row]').first().click();
  await page.waitForSelector('[data-sheet] [data-insight-sheet-range]');
  ok('a tag bar in Wrapped opens its entries');
} catch (e) { fail('tag sheet hands over to Search', e); }
});

/* 6b. three view-only screens: chronological milestones with a compressed gap,
   thumbnail-backed photo comparison with both sides step-able, and the on-demand recap
   sequence with its Rive fallback.

   The milestone rail uses its own handles on /transition/milestones. */
await flow('view-only milestone, photo and recap screens', async () => {
try {
  await fresh('/transition/milestones');
  await page.waitForSelector('[data-milestone-rail]');
  const milestoneNames = await page.locator('[data-tl-name]').allTextContents();
  const expectedMilestones = [
    'Coming out to my parents',
    'HRT start',
    'First time presenting publicly',
    'Name-change hearing',
    'Voice workshop weekend'
  ];
  if (JSON.stringify(milestoneNames) !== JSON.stringify(expectedMilestones)) {
    throw new Error('milestones out of order: ' + JSON.stringify(milestoneNames));
  }
  if (!(await page.locator('[data-bars] rect').count())) throw new Error('the rail drew no bars from the entries');

  await fresh('/media/photos');
  await page.waitForSelector('[data-photo-cell] img');
  const thumbnailSrc = await page.locator('[data-photo-cell] img').first().getAttribute('src');
  if (!thumbnailSrc?.startsWith('blob:')) throw new Error('the photo grid did not load stored thumbnails');
  // Comparing moved to Progress photos; the wipe's
  // controls are walked there, in the photo library flow below.
  ok('timeline and photo library thumbnails');
} catch (e) { fail('view-only milestone, photo and recap screens', e); }
});

/* 6c. lab result CRUD and per-analyte chart */
await flow('lab results', async () => {
try {
  await fresh('/care/labs');
  /* Charted feature screens use the kit’s area-chart handle. */
  if (!(await page.locator('[data-chart="area"]').count())) throw new Error('the selected analyte has no trend chart');

  await page.locator('[data-add]').click();
  await page.locator('#lab-analyte').selectOption('custom');
  await page.locator('#lab-custom-analyte').fill('SHBG');
  await page.locator('#lab-value').fill('61');
  await page.locator('#lab-unit').fill('nmol/L');
  await page.locator('#lab-note').fill('first result');
  await page.locator('[data-save-lab]').click();
  await page.waitForSelector('[data-segment="SHBG"]');
  await page.locator('[data-segment="SHBG"]').click();
  await page.waitForSelector('[data-lab-result]:has-text("61")'); // text-under-test: the saved value itself

  await page.locator('[data-lab-result]').first().click();
  await page.locator('#lab-value').fill('62');
  await page.locator('#lab-note').fill('corrected');
  await page.locator('[data-save-lab]').click();
  await page.waitForSelector('[data-lab-result]:has-text("62")'); // text-under-test: the corrected value itself

  await page.locator('[data-lab-result]').first().click();
  await page.locator('[data-delete-lab]').click();
  await page.locator('[data-confirm-delete-lab]').click();
  await page.waitForSelector('[data-segment="SHBG"]', { state: 'detached' });
  ok('lab result custom create, edit, delete and per-analyte chart');
} catch (e) { fail('lab results', e); }
});

/* 6c2. the doses and the lab results each save as their own CSV, through the same
   unencrypted-file sheet the journal export uses. Whole by default; the file is named for the
   days it covers and holds that area's rows and nothing else. */
await flow('doses and labs as CSV', async () => {
try {
  for (const [path, stem, header] of [
    ['/care/doses', 'doses', ['date', 'time', 'drug', 'dose', 'unit', 'route', 'site', 'vehicle', 'status']],
    ['/care/labs', 'labs', ['date', 'time', 'analyte', 'value', 'unit', 'provider', 'note']]
  ]) {
    await fresh(path);
    if (stem === 'doses') {
      // The persona has no doses, so one is logged first: the file is of what the person wrote.
      await page.locator('[data-add]').click();
      await page.locator('#dose-amount').fill('2');
      await page.locator('[data-save-dose]').click();
      await page.waitForSelector('[data-dose]');
    }
    await page.locator('[data-save-csv]').click();
    await page.waitForSelector('[role="dialog"] [data-confirm-plain]');
    if (await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-plain'))) {
      throw new Error(`the ${stem} sheet opened with the confirm button under the cursor`);
    }
    await page.waitForSelector('[data-plain-summary]');
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.locator('[data-confirm-plain]').click()
    ]);
    const name = download.suggestedFilename();
    if (!new RegExp(`^${stem}-\\d{4}-\\d\\d-\\d\\d-to-\\d{4}-\\d\\d-\\d\\d\\.csv$`).test(name)) {
      throw new Error(`${stem} saved as ${name}`);
    }
    const [head, ...rows] = parseCsv(await readFile(await download.path(), 'utf8'));
    if (head.join() !== header.join()) throw new Error(`${stem} header is ${head}`);
    if (rows.length === 0) throw new Error(`the ${stem} file has no rows`);
    const ragged = rows.find((row) => row.length !== head.length);
    if (ragged) throw new Error(`a ${stem} row has ${ragged.length} fields: ${ragged}`);
    await page.waitForSelector('[role="dialog"]', { state: 'detached' });
  }
  ok('doses and lab results each save as their own CSV, named for the days they cover');
} catch (e) { fail('doses and labs as CSV', e); }
});

/* 6d. a second unit for an analyte is a second trend, not a cliff in the first one. The
   persona's estradiol history is five results in pg/mL; one result in pmol/L is a number
   about 3.7 times larger, and the screen has to keep it off that line. Estradiol picked
   explicitly rather than assumed as the screen's default - this step is about the
   pg/mL/pmol/L merge, not about which analyte opens the screen. */
await flow('lab unit series', async () => {
try {
  await fresh('/care/labs');
  await page.locator('[data-segment="estradiol"]').click();
  /* The "+" sheet now prefills from whichever analyte is on screen, so the add below has to happen after the switch has actually
     reached that state - not just after aria-checked flips, which is
     synchronous and settles a query round-trip before the series/result
     list this test reads next actually catches up to the new analyte. */
  await page.waitForSelector('[data-segment="estradiol"][aria-checked="true"]');
  await page.waitForSelector('[data-series-unit]:has-text("pg/mL")'); // text-under-test: the persona's own estradiol unit, confirming the series list itself (not just the segment button) has caught up
  await page.waitForSelector('[data-lab-series]');
  if ((await page.locator('[data-lab-series]').count()) !== 1) throw new Error('estradiol did not start as one series');
  const resultsBefore = await page.locator('[data-lab-result]').count();

  await page.locator('[data-add]').click();
  await page.locator('#lab-value').fill('612');
  await page.locator('#lab-unit').fill('pmol/L');
  await page.locator('[data-save-lab]').click();

  /* Named rather than "the newest toast": boot's persistent-storage notice is
     still on screen at this point. */
  await page.waitForSelector('[data-toast-kind="lab-new-unit"]');
  const notice = await page.locator('[data-toast-kind="lab-new-unit"]').textContent();
  if (/error|invalid|wrong|cannot/i.test(notice)) throw new Error('the notice reads as an error: ' + notice);

  const units = await page.locator('[data-series-unit]').allTextContents();
  if (JSON.stringify(units) !== JSON.stringify(['pg/mL', 'pmol/L'])) throw new Error('series units: ' + JSON.stringify(units));
  /* One line, not two: the pmol/L series has a single result so far, and the
     pg/mL line still runs over its own five. */
  if ((await page.locator('[data-chart="area"]').count()) !== 1) throw new Error('the new unit was drawn into an existing line');
  if ((await page.locator('[data-lab-result]').count()) !== resultsBefore + 1) throw new Error('the list dropped a result');

  await page.locator('[data-lab-result]').first().click();
  await page.locator('[data-delete-lab]').click();
  await page.locator('[data-confirm-delete-lab]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-lab-series]').length === 1);
  ok('a second unit gets its own trend and a neutral notice');
} catch (e) { fail('lab unit series', e); }
});

/* 6e. the lab scanner, unreachable in a shipped build until the screen wrapped a
   factory-built OCR machine in $state(...), but the machine's own methods wrote to the
   object the factory closed over, never to the proxy the template read - so the sheet's
   `open` prop stayed false forever. ocr-machine.test.ts drove the machine directly and
   could not see it; only a page reading the state through the proxy can, which is what this
   flow is for. Picks a real slip image through a real file dialog and runs it through the
   app's own Tesseract engine - no mocks - because a mocked recognizer would prove the
   wiring works without proving the sheet that wiring lives in ever opens. */
await flow('lab scanner import', async () => {
try {
  await fresh('/care/labs');
  await page.locator('[data-import-lab]').click();
  await page.waitForSelector('[data-ocr-state="picking"]');

  if (await page.locator('[data-notice="labs-ocr-download"]').count()) {
    throw new Error('installed OCR still shows an optional-download notice');
  }

  const slip = await labSlipImage(['Date 2026-08-12', 'Estradiol 123.4 pg/mL']);
  page.once('filechooser', (chooser) => chooser.setFiles({ name: 'slip.png', mimeType: 'image/png', buffer: slip }));
  await page.locator('[data-ocr-pick="gallery"]').click();
  await page.waitForSelector('[data-ocr-state="recognizing"]');
  await page.waitForSelector('[data-ocr-state="review"], [data-ocr-state="no-rows"]', { timeout: 60000 });

  if (await page.locator('[data-ocr-state="no-rows"]').count()) {
    // A real OCR pass, so what the engine actually read is allowed to miss a
    // clean match; the no-rows path itself is exercised deterministically
    // below with a blank slip, so what matters here is that the sheet
    // reacted to the transition at all rather than sitting on "picking".
    await page.locator('[data-ocr-retry]').click();
    await page.waitForSelector('[data-ocr-state="picking"]');
    ok('the scanner opens, uses its installed engine, and reacts through recognizing to no-rows on a real recognition pass');
  } else {
    // Rows in hand: overwritten with known values before saving, since the
    // point here is the review→save round trip, not grading Tesseract's
    // transcription of a canvas-rendered slip.
    await page.locator('[data-ocr-field="analyte"]').first().fill('estradiol');
    await page.locator('[data-ocr-field="value"]').first().fill('123.4');
    await page.locator('[data-ocr-field="unit"]').first().fill('pg/mL');
    await fillDate(page, '[data-ocr-field="date"]', '2026-08-12');

    // A blanked analyte first, so save-validation-failed renders too - the
    // sheet's own re-edit path, not just the machine's transition into it.
    await page.locator('[data-ocr-field="analyte"]').first().fill('');
    await page.locator('[data-ocr-save]').click();
    await page.waitForSelector('[data-ocr-state="save-validation-failed"]');

    await page.locator('[data-ocr-field="analyte"]').first().fill('estradiol');
    await page.locator('[data-ocr-save]').click();
    /* "saving" itself is not asserted: the local write it names can resolve
       inside a single Playwright poll, and how long it takes to lose that
       race depends on machine load this file has no control over - it was
       flaky under the full suite even though it held reliably alone. The
       toast below is what proves the save actually landed. */
    await page.waitForFunction(
      () => [...document.querySelectorAll('[data-toast]')].some((t) => t.textContent.includes('Results saved'))
    );
    await page.waitForSelector('[data-ocr-state]', { state: 'detached' });
    ok('the scanner opens, uses its installed engine, and a picked slip reaches review, save-validation-failed and saved in turn');
  }
} catch (e) { fail('lab scanner import', e); }
});

/* 6f. no-rows, driven deterministically: a blank slip has nothing for the
   engine to read, so unlike 6e this does not depend on what Tesseract makes
   of rendered text. */
await flow('lab scanner no-rows path', async () => {
try {
  await fresh('/care/labs');
  await page.locator('[data-import-lab]').click();
  await page.waitForSelector('[data-ocr-state="picking"]');

  const blank = await labSlipImage([]);
  page.once('filechooser', (chooser) => chooser.setFiles({ name: 'blank.png', mimeType: 'image/png', buffer: blank }));
  await page.locator('[data-ocr-pick="camera"]').click();
  await page.waitForSelector('[data-ocr-state="no-rows"]', { timeout: 60000 });

  await page.locator('[data-ocr-manual]').click();
  await page.waitForSelector('[data-ocr-state]', { state: 'detached' });
  await page.waitForSelector('#lab-analyte');
  ok('a blank slip lands in no-rows, and its manual-entry escape opens the regular editor');
} catch (e) { fail('lab scanner no-rows path', e); }
});

/* 7. palette switch */
await flow('palette', async () => {
try {
  await fresh('/settings');
  await page.locator('[data-palette-pick="pansexual"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'pansexual');
  /* The door's field follows the palette: activeFlag
     publishes the flag's second colour and its ink on <html> beside the
     roles. Pansexual's is its yellow, which carries the near-black ink. */
  const field = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return [style.getPropertyValue('--field').trim(), style.getPropertyValue('--field-ink').trim()];
  });
  if (field[0].toUpperCase() !== '#FFD800' || field[1] !== '#101820') {
    throw new Error(`field tokens after the switch: ${field.join(' / ')}`);
  }
  ok('palette switch recolours app');
} catch (e) { fail('palette', e); }
});

/* 7b. Pick the mood ramp independently of the flag palette. Verify the
   preset survives a reload. */
await flow('mood preset', async () => {
try {
  await fresh('/settings');
  const before = await page.evaluate(() => document.documentElement.dataset.moodPreset);
  if (before !== 'teal') throw new Error('default mood preset is not teal: ' + before);
  /* Switches to plum, not teal. The default was amber and this flow moved it
     to teal; the default is teal now, and leaving the
     target alone would have had it clicking the preset it already had - the
     flow would pass whether or not the control worked. */
  await page.locator('[data-list-row="mood-colours"]').click(); // A sheet
  await page.locator('[data-mood-preset-pick="plum"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.moodPreset === 'plum');
  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  if ((await page.evaluate(() => document.documentElement.dataset.moodPreset)) !== 'plum') {
    throw new Error('mood preset did not survive a reload');
  }
  ok('mood preset switch persists independently of the palette');
} catch (e) { fail('mood preset', e); }
});

/* 8. language swap EN→PL (paraglide reload) */
await flow('language', async () => {
try {
  await fresh('/settings'); // A sheet
  await page.locator('[data-segment="pl"]').click();
  await page.waitForFunction(() => document.querySelector('[data-nav-item="home"] [data-nav-label]')?.textContent === 'Dzisiaj', null, { timeout: 8000 });
  await openFeatures();
  const cycleSwitch = page.getByRole('switch', { name: 'Śledzenie cyklu' });
  await cycleSwitch.waitFor();
  if (!['true', 'false'].includes(await cycleSwitch.getAttribute('aria-checked'))) {
    throw new Error('Polish cycle choice has no announced state');
  }
  await fresh('/settings');
  await page.locator('[data-segment="en"]').click();
  await page.waitForFunction(() => document.querySelector('[data-nav-item="home"] [data-nav-label]')?.textContent === 'Today', null, { timeout: 8000 });
  ok('language swap EN→PL via paraglide');
} catch (e) { fail('language', e); }
});

/* 8b. accessibility tuning persists and affects rendering on core screens */
await flow('accessibility tuning', async () => {
try {
  await fresh('/settings');
  await page.locator('[data-list-row="accessibility"]').click(); // A sheet
  await page.locator('[data-text-size-choice="largest"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.a11yTextSize === 'largest');

  await page.goto(BASE + '/search', { waitUntil: 'networkidle' });
  await booted();
  const boostedPx = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.body).fontSize));
  if (!(boostedPx > 16)) throw new Error('body font-size did not increase: ' + boostedPx);

  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  const stillBoosted = await page.evaluate(() => document.documentElement.dataset.a11yTextSize === 'largest');
  if (!stillBoosted) throw new Error('text size did not persist after reload');
  ok('accessibility text size persists and affects search rendering');
} catch (e) { fail('accessibility tuning', e); }
});

/* 9. milestone templates */
await flow('milestone templates', async () => {
try {
  await fresh('/transition/milestones');
  /* The templates are a sheet off the header. It
     lists all eight in one order, with no shuffle: three at a time behind a dice hid five of them. */
  await page.locator('[data-add]').click();
  await page.waitForSelector('[data-template]');
  const keys = await page.locator('[data-template]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-template')));
  if (keys.length !== 8) throw new Error('templates listed: ' + JSON.stringify(keys));
  ok('every milestone template is listed');
} catch (e) { fail('milestone templates', e); }
});

/* Milestones drawn as a list: the switch over the rail swaps it for the same milestones in
   date order, a row opens the milestone, and the choice outlives a reload. */
await flow('milestones as a list', async () => {
try {
  await fresh('/transition/milestones');
  await page.locator('[data-milestone-rail]').waitFor();
  /* The switch's glyphs sit level with Add's and in the middle of their own segments: a
     button drawn as a block set them on a text baseline, 3.25px high. */
  const offsets = await page.evaluate(() => {
    const mid = (el) => { const b = el.getBoundingClientRect(); return [(b.top + b.bottom) / 2, (b.left + b.right) / 2]; };
    const add = mid(document.querySelector('[data-add] svg'))[0];
    return [...document.querySelectorAll('[data-segmented="milestones-view"] [data-segment]')].map((seg) => {
      const glyph = mid(seg.querySelector('svg'));
      const own = mid(seg);
      return Math.max(Math.abs(glyph[0] - add), Math.abs(glyph[0] - own[0]), Math.abs(glyph[1] - own[1]));
    });
  });
  if (offsets.length !== 2 || offsets.some((off) => off > 0.5)) throw new Error('the view switch glyphs are off centre by ' + JSON.stringify(offsets));
  const onRail = await page.locator('[data-tl-open]').count();
  await page.locator('[data-segmented="milestones-view"] [data-segment="list"]').click();
  await page.locator('[data-milestone-list]').waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-milestone-rail]'));
  const rows = page.locator('[data-milestone-row]');
  if ((await rows.count()) !== onRail) throw new Error(`the list has ${await rows.count()} rows for ${onRail} milestones on the rail`);
  const ids = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-milestone-row')));
  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-milestone-list]').waitFor();
  await page.locator(`[data-milestone-row="${ids[0]}"]`).click();
  await page.locator('#ms-name').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#ms-name'));
  await page.locator('[data-segmented="milestones-view"] [data-segment="timeline"]').click();
  await page.locator('[data-milestone-rail]').waitFor();
  ok('Milestones switches to a list of the same milestones, a row opens one, and the choice survives a reload');
} catch (e) { fail('milestones as a list', e); }
});

/* 10. custom scale: the live preview, then saving it, then finding it in the
   checklist looking like any built-in */
await flow('custom dimension', async () => {
try {
  await fresh('/settings/dimension');
  await page.locator('#cd-name').fill('Voice comfort');
  await page.locator('#cd-low').fill('strained');
  await page.locator('#cd-high').fill('easy');
  await page.waitForFunction(() => document.querySelector('[data-dim-name]')?.textContent === 'Voice comfort');

  /* Saving a scale ticks it, which is the whole of what saving one does
     now: it used to also spawn a custom preset and switch to it. */
  await page.locator('[data-save]').click();
  await page.waitForURL(/\/settings$/);
  await page.getByRole('button', { name: /Gender scales/i }).click();

  /* A row like any other: ticked, and carrying a line about itself. A
     custom scale has no catalogue line, so it reads its own two ends
     back - which is why the endpoints above are filled in. */
  const custom = page.locator('[data-list-row^="scale-"][aria-checked="true"]').last();
  const customText = (await custom.textContent()).trim();
  if (!customText.startsWith('Voice comfort')) throw new Error('custom scale row: ' + customText);
  if (!customText.includes('strained') || !customText.includes('easy')) {
    throw new Error('custom scale row says nothing about its ends: ' + customText);
  }

  // And it reaches the entry screen like any built-in.
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  const names = await page.locator('[data-dim-name]').allTextContents();
  if (!names.includes('Voice comfort')) throw new Error('editor scales: ' + JSON.stringify(names));
  ok('a custom scale previews, saves ticked, and appears like a built-in');

  /* And it can be renamed and hidden afterwards. Hiding unticks it, so it leaves the checklist and the entry
     screen together. */
  await page.goto(BASE + '/settings/dimension', { waitUntil: 'networkidle' });
  await booted();
  const rename = page.locator('[data-scale-rename]').last();
  const key = await rename.getAttribute('data-scale-rename');
  await rename.click();
  await page.locator('#rename-scale-name').fill('Voice ease');
  await page.locator('[data-save-scale-name]').click();
  await page.waitForFunction(
    (k) => document.querySelector(`[data-scale-label="${k}"]`)?.textContent?.trim() === 'Voice ease',
    key
  );
  await page.locator(`[data-scale-hide="${key}"]`).click();
  await page.waitForFunction((k) => document.querySelector(`[data-scale-hide="${k}"]`)?.closest('.is-hidden') !== null, key);

  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.getByRole('button', { name: /Gender scales/i }).click();
  await page.locator('[data-list-row^="scale-"]').first().waitFor();
  if ((await page.locator(`[data-list-row="scale-${key}"]`).count()) !== 0) {
    throw new Error('a hidden scale is still offered in the checklist');
  }
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  const after = await page.locator('[data-dim-name]').allTextContents();
  if (after.includes('Voice ease') || after.includes('Voice comfort')) {
    throw new Error('a hidden scale is still on the entry screen: ' + JSON.stringify(after));
  }
  ok('a custom scale renames, and hiding it takes it off the checklist and the entry screen');
} catch (e) { fail('custom dimension', e); }
});

/* Follow the stale-backup notice from Home, then check Back returns there.
   Run before dismissing the notice. The paired direct-load case checks the
   header fallback when there is no prior app screen. */
await flow('back to where you came from', async () => {
try {
  await fresh('/');
  await page.locator('[data-backup-notice] [data-notice-action]').click();
  await page.waitForURL(BASE + '/settings/export');
  await booted();
  await page.locator('[data-screen-back]').click();
  await page.waitForURL(BASE + '/');
  ok('back from a screen a notice linked into returns to the notice, not to the menu above it');
} catch (e) { fail('back to where you came from', e); }
});

await flow('back with nothing behind it', async () => {
try {
  await fresh('/settings/export');
  await page.locator('[data-screen-back]').click();
  await page.waitForURL(BASE + '/settings');
  ok('back on the screen the app booted onto takes the parent the header names');
} catch (e) { fail('back with nothing behind it', e); }
});

/* 10c. Home's stale-backup notice. Before the export flows below, because they are what
   stops the journal being stale: the demo persona's last backup is 34 days old, and the
   number in the notice is what proves the age was read as epoch millis rather than as an
   epoch day - the mix the demo store shipped, which would have read as decades. */
await flow('backup notice', async () => {
try {
  await fresh('/');
  const notice = page.locator('[data-backup-notice]');
  await notice.waitFor();
  const said = await notice.textContent();
  if (!said.includes('34')) throw new Error(`the notice says: ${said.replace(/\s+/g, ' ').trim()}`);

  await notice.getByRole('button').click();
  await notice.waitFor({ state: 'detached' });

  /* Navigate away after dismissing the notice, then return. Wait for the
     greeting so the absence check runs after Home has drawn. The close
     lives in preferences and must survive the component's teardown. */
  await page.locator('[data-nav-item="calendar"]').first().click();
  await page.waitForURL('**/calendar');
  await page.locator('[data-nav-item="home"]').first().click();
  await page.waitForSelector('[data-home-hello]');
  if (await page.locator('[data-backup-notice]').count()) {
    throw new Error('the dismissed backup notice came back from the calendar');
  }
  ok('the stale-backup notice reads 34 days, dismisses, and stays dismissed across a navigation');
} catch (e) { fail('backup notice', e); }
});

/* 11. import: a file that is not an archive */
await flow('export/import', async () => {
try {
  await fresh('/settings/export');
  /* A real file through a real dialog. It is not an archive, so the
     plaintext header refuses it before the password is put anywhere near a
     key derivation (ADR-0007) - and the screen says so instead of throwing. */
  page.once('filechooser', (chooser) =>
    chooser.setFiles({
      name: 'not-a-backup.ttbackup',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('this is not an archive')
    })
  );
  await page.locator('[data-pick-file]').click();
  await page.waitForFunction(() => document.querySelector('#picked-file')?.textContent.includes('not-a-backup'));
  await page.locator('#imp-pass').fill('wrongpass');
  await page.locator('[data-import]').click();
  /* The kind, not just the alert: the screen words this from the error's
     `kind` now, so an alert alone would still pass if the wrong
     branch fired or the key went missing. */
  await page.waitForSelector('[data-import-error="not-an-archive"]');
  ok('a file that is not a backup is refused, in the words the catalogue gives');
} catch (e) { fail('export/import', e); }
});

/* 11b. the whole of F14 through the screen: export the demo journal, then
   import the file that came out of it. Merging your own backup is the one
   import whose outcome is knowable in advance - every row matches by
   identity, so a second copy of anything would be a bug. */
await flow('archive round trip', async () => {
try {
  /* Home's own list of the last few days, counted off the DOM: if a merge inserted a second
     copy of anything, every one of those days would show twice the entries it did before.

     And a day, uncapped, because Home alone stopped being able to answer this. caps what
     Home draws at five entries with the rest one tap away, so a merge that doubled the
     journal would leave that count sitting at five and this check would pass without
     checking anything. The day detail lists every entry of one day with no cap, so that is
     where a second copy of today shows up. Both, rather than the day alone: the pair is
     what says the duplication is neither on Home nor behind it. */
  /* The Journal door, since the recent entries left Home: it is the everyday list a duplicate would show up
     on now. */
  const homeCards = async () => {
    await page.goto(BASE + '/calendar', { waitUntil: 'networkidle' });
    await booted();
    await page.waitForSelector('[data-entry-card]');
    return page.locator('[data-entry-card]').count();
  };
  const todayRows = async () => {
    await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
    await booted();
    await page.waitForSelector('[data-entry-card]');
    return page.locator('[data-entry-card]').count();
  };

  await fresh('/');
  const before = await homeCards();
  const beforeToday = await todayRows();

  await page.goto(BASE + '/settings/export', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('#exp-pass').fill('walkthrough');
  await page.locator('[data-export]').click();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    page.locator('[data-confirm-export]').click()
  ]);
  const buffer = await readFile(await download.path());

  page.once('filechooser', (chooser) =>
    chooser.setFiles({ name: download.suggestedFilename(), mimeType: 'application/octet-stream', buffer })
  );
  await page.locator('[data-pick-file]').click();
  await page.locator('#imp-pass').fill('walkthrough');
  await page.locator('[data-import]').click();
  /* Merge only adds, so it runs without the confirm Replace asks for. */
  if (await page.locator('[data-sheet]').count()) throw new Error('Merge opened a confirm sheet');
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-toast]')].some((t) => /Backup merged|Dołączono kopię/.test(t.textContent)),
    null,
    { timeout: 120000 }
  );

  const after = await homeCards();
  if (after !== before) throw new Error(`Home went from ${before} entries to ${after} on merging its own backup`);
  const afterToday = await todayRows();
  if (afterToday !== beforeToday) {
    throw new Error(`today went from ${beforeToday} entries to ${afterToday} on merging its own backup`);
  }
  ok(`export → import round trip through the screen, ${before} recent entries and ${beforeToday} for today unchanged`);

  /* Replace asks first. The same file again, so a replace that does run puts back what was
     there and the flows after this one read the journal they always did. Keeping the
     journal is checked on the toast as well as the counts: a replace with its own backup
     leaves the counts alone either way, and the toast is the one thing only a run that
     happened says. */
  const replacedToast = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-toast]')].some((t) => /Journal replaced|Kopia zapasowa zastąpiła/.test(t.textContent))
    );
  await page.goto(BASE + '/settings/export', { waitUntil: 'networkidle' });
  await booted();
  page.once('filechooser', (chooser) =>
    chooser.setFiles({ name: download.suggestedFilename(), mimeType: 'application/octet-stream', buffer })
  );
  await page.locator('[data-pick-file]').click();
  await page.locator('#imp-pass').fill('walkthrough');
  await page.locator('[data-import-mode="replace"]').click();
  await page.locator('[data-import]').click();
  await page.locator('[data-sheet] [data-keep-journal]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });
  if (await replacedToast()) throw new Error('keeping the journal replaced it anyway');
  if (await page.locator('[data-import]').isDisabled()) throw new Error('keeping the journal started an import');
  await page.locator('[data-import]').click();
  await page.locator('[data-sheet] [data-confirm-replace]').click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-toast]')].some((t) => /Journal replaced|Kopia zapasowa zastąpiła/.test(t.textContent)),
    null,
    { timeout: 120000 }
  );
  if ((await homeCards()) !== before) throw new Error('replacing the journal with its own backup changed Home');
  ok('Replace opens its confirm first: keeping the journal runs nothing, confirming replaces it');
} catch (e) { fail('archive round trip', e); }
});

/* 11c. the plain CSV export: the warning it has to go through, and whether the file that
   comes out survives a note with a comma, a quote and a newline in it. Written through the
   editor rather than assumed of the demo persona, so the nastiest field in the file is one
   this test knows the exact text of. */
await flow('plain export', async () => {
const NOTE = 'Told them my name, out loud.\nShe said "finally".';
let plainCsv = null;
try {

  await fresh('/entry/new/today');
  // Mood is required to save: the fixture picks one before the
  // note, same as any real entry would need to.
  await page.locator('[data-mood="3"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill(NOTE);
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await page.goto(BASE + '/settings/export', { waitUntil: 'networkidle' });
  await booted();

  /* Keyboard only, all the way. The warning is what stands between someone
     and an unencrypted copy of their journal, so the confirm must not be
     what the sheet hands the focus to: opening it and pressing Enter again
     has to produce nothing. */
  await page.locator('[data-plain="csv"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role="dialog"]');
  if (await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-plain'))) {
    throw new Error('the sheet opened with the confirm button under the cursor');
  }
  await page.keyboard.press('Enter');
  if (await page.waitForEvent('download', { timeout: 1500 }).catch(() => null)) {
    throw new Error('a second Enter wrote the file without the confirm');
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role="dialog"]', { state: 'detached' });

  await page.locator('[data-plain="csv"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role="dialog"]');
  // The sheet's own controls (the part-of-the-journal switch, its dates and areas) sit between
  // the opening focus and the confirm, so Tab until the confirm has it, and fail if it never does.
  for (let tabs = 0; !(await page.evaluate(() => document.activeElement?.hasAttribute('data-confirm-plain'))); tabs++) {
    if (tabs === 6) throw new Error('six Tabs from the opening focus never reached the confirm button');
    await page.keyboard.press('Tab');
  }
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.keyboard.press('Enter')
  ]);
  if (!download.suggestedFilename().endsWith('.csv')) {
    throw new Error(`plain export downloaded ${download.suggestedFilename()}`);
  }

  const rows = parseCsv(plainCsv = await readFile(await download.path(), 'utf8'));
  const [header, ...entries] = rows;
  if (header[0] !== 'date' || header[1] !== 'time' || header[2] !== 'mood') throw new Error(`header is ${header}`);
  if (header.at(-2) !== 'tags' || header.at(-1) !== 'note') throw new Error(`header is ${header}`);
  // Every row the same width is what proves the quoting: an unescaped
  // comma or newline in a note shows up here as a row of the wrong shape.
  const ragged = entries.find((row) => row.length !== header.length);
  if (ragged) throw new Error(`a row has ${ragged.length} fields, not ${header.length}: ${ragged}`);
  if (!entries.some((row) => row.at(-1) === NOTE)) throw new Error('the note did not survive the round trip');

  // Backup health (F21): the plain path counts, so the screen it was
  // started from says so without a reload.
  /* Found by its own row title rather than by position under .card. This assertion silently
     stopped running once split the single `card spread` element into a card wrapping four
     spread rows, because `.card.spread` wants both classes on one element and matched
     nothing, so the predicate could never settle and the flow died on the timeout. Position
     is the wrong anchor here for a second reason: the last-backup and last-verified rows
     both read "today", so a first-match selector that drifted onto the wrong row would pass
     while testing nothing. */
  /* Reached by its own handle rather than by layout position. This assertion went quiet for
     eight merges when card grew rows and the old `.card.spread` selector stopped matching;
     a data- handle survives both a restructure and a rewording of the row title. Absence is
     still named first, because a selector that resolves to nothing inside waitForFunction
     can only fail as an anonymous timeout. */
  const backupAgeCells = await page.locator('[data-backup-age]').count();
  if (backupAgeCells !== 1) {
    throw new Error(`expected one backup-age cell on the export screen, found ${backupAgeCells}`);
  }

  await page.waitForFunction(
    () => document.querySelector('[data-backup-age]')?.textContent.trim() === 'today'
  );

  ok(`plain CSV export behind the warning, ${entries.length} rows, notes intact`);
} catch (e) {
  fail('plain export', e);
  const diagnostic = {
    failure: String(e.message ?? e), expectedNote: NOTE,
    csv: plainCsv?.slice(0, 2_000_000), csvLength: plainCsv?.length,
    flight: flight.events.slice(), domCaptureReady, pageErrors: errors.slice()
  };
  try {
    diagnostic.sqlEntries = await boundedDiagnostic(recentEntryEvidence);
  } catch (error) {
    diagnostic.sqlCaptureError = String(error.message ?? error);
  }
  console.log('PLAIN EXPORT FAILURE EVIDENCE ' + JSON.stringify(diagnostic));
}
});


/* 13. onboarding end-to-end via demo jump: welcome, name, flag, scales,
   features, lock, permissions, disguise, finish. */
await flow('onboarding', async () => {
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/');
  await page.selectOption('#demo-jump', 'first-run');
  await page.waitForSelector('[data-next]');
  await page.locator('[data-next]').click(); // welcome -> name
  await page.locator('#ob-name').fill('Ola');
  await page.locator('[data-next]').click(); // name -> flag

  /* The flag applies as it is picked, because the sun above it is what the
     step is for. Asserted on <html> rather than on any drawn pixel: the
     stamp is what every palette-aware surface in the app reads. */
  await page.locator('[data-palette-pick="nonbinary"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'nonbinary');
  await page.locator('[data-next]').click(); // flag -> scales

  /* Scales a person ticks, not eight presets a person picks. The names are the scales' own,
     and a row whose name does not say what it measures carries a line that does - which is
     the whole reason the checklist replaced the cards, so the subtitle is asserted rather
     than assumed. A name that is its own two ends ("dysphoria - euphoria") has no line,,
     and that is asserted too.

     The built-ins are asserted by key and in order rather than against a row count: an
     earlier flow adds a custom scale to this journal, so a bare count folds "every built-in
     is offered" together with "how many custom ones exist today" and breaks on either.
     Custom rows are counted separately below and simply have to not be built-ins. */
  const scaleRows = page.locator('[data-list-row^="scale-"]');
  const scaleTexts = await scaleRows.allTextContents();
  const scaleKeys = (
    await scaleRows.evaluateAll((els) => els.map((el) => el.dataset.listRow.replace(/^scale-/, '')))
  );
  const expectedScales = [
    ['dysphoria - euphoria', null],
    ['Femininity', 'not at all to very'],
    ['Masculinity', 'not at all to very'],
    ['binary - nonbinary', null],
    ['agender - genderful', null],
    ['steady - shifting', 'steady your sense of gender']
  ];
  const builtInKeys = [
    'euphoria_dysphoria',
    'femininity',
    'masculinity',
    'binary_nonbinary',
    'agender_gendered',
    'gender_stability'
  ];
  const offeredBuiltIns = scaleKeys.filter((k) => builtInKeys.includes(k));
  if (offeredBuiltIns.join() !== builtInKeys.join()) {
    throw new Error('onboarding built-in scales, in order: ' + JSON.stringify(offeredBuiltIns));
  }
  if (scaleKeys.slice(0, builtInKeys.length).join() !== builtInKeys.join()) {
    throw new Error('built-ins do not lead the onboarding list: ' + JSON.stringify(scaleKeys));
  }
  expectedScales.forEach(([name, note], i) => {
    if (!scaleTexts[i].trim().startsWith(name)) {
      throw new Error(`onboarding scale ${i}: ${JSON.stringify(scaleTexts[i])}`);
    }
    if (note === null) {
      if (/Where the day sat/.test(scaleTexts[i])) throw new Error(`onboarding scale ${i} repeats its name in a second line: ${JSON.stringify(scaleTexts[i])}`);
    } else if (!scaleTexts[i].includes(note)) {
      throw new Error(`onboarding scale ${i} has no line saying what it is: ${JSON.stringify(scaleTexts[i])}`);
    }
  });

  /* The default three arrive ticked and the other two do not, which is what
     "nothing is asked of somebody who agrees with the default" means on
     this screen. */
  const tickedOnArrival = await page.locator('[data-list-row^="scale-"][aria-checked="true"]').count();
  if (tickedOnArrival !== 3) throw new Error('scales ticked on arrival: ' + tickedOnArrival);

  await expectNoHorizontalOverflow('[data-app-viewport]');

  // Tick the two the default set leaves off, so what reaches the app is a
  // set this screen chose rather than the one it started with.
  await page.locator('[data-list-row="scale-binary_nonbinary"]').click();
  await page.locator('[data-list-row="scale-agender_gendered"]').click();
  await page.locator('[data-next]').click(); // scales -> features
  const modules = page.locator('[data-feature-module]');
  // FEATURE_MODULE_ROWS in src/lib/data/hubRows.ts: one row per optional area.
  const featureCount = await modules.count();
  if (featureCount !== 14) throw new Error(`setup listed ${featureCount} tracking areas, not the registry's 14`);
  // DEFAULT_MODULES in src/lib/onboarding/features.ts: the core set arrives
  // ticked, the specialist modules do not.
  for (const [key, on] of [['care', 'true'], ['milestones', 'true'], ['voice-benchmark', 'true'], ['tryouts', 'false']]) {
    if (await page.locator(`[data-feature-module="${key}"]`).getAttribute('aria-checked') !== on) {
      throw new Error(`${key} did not arrive ${on === 'true' ? 'on' : 'off'} with the default set`);
    }
  }
  await page.locator('[data-feature-module="milestones"]').click();
  await page.locator('[data-back]').click(); // features -> scales
  await page.locator('[data-next]').click(); // scales -> features
  for (const [key, on] of [['care', 'true'], ['voice-benchmark', 'true'], ['milestones', 'false']]) {
    if (await page.locator(`[data-feature-module="${key}"]`).getAttribute('aria-checked') !== on) {
      throw new Error(`${key} choice was lost after Back`);
    }
  }
  await page.locator('[data-next]').click(); // features -> lock
  await page.waitForSelector('[data-lock-after-choice="immediately"]');
  if (await page.locator('[data-list-row^="area-"]').count()) {
    throw new Error('setup still offers an areas step');
  }
  await page.locator('[data-next]').click(); // lock -> permissions

  /* Where the check-in switch used to be, the step that names what the app can ask this
     device for. It draws only the asks that apply on this platform: on the
     web that is the microphone and the camera, with no "Android only" rows and none of the
     no-permission explanations, which stay on /settings/permissions. */
  await page.waitForSelector('[data-permission-list]');
  const grantable = await page.locator('[data-grant]').evaluateAll((els) =>
    els.map((el) => el.dataset.grant)
  );
  if (grantable.join() !== 'microphone,camera') {
    throw new Error('the web build should offer only the two prompts it has: ' + grantable.join());
  }
  for (const key of ['notifications', 'exactAlarms', 'takePhoto', 'pickFile', 'print', 'clipboard', 'biometric']) {
    if ((await page.locator(`[data-permission="${key}"]`).count()) !== 0) {
      throw new Error(`setup on the web should not list ${key}`);
    }
  }
  if ((await page.locator('[data-no-internet]').count()) !== 0) {
    throw new Error('setup on the web still carries the explanatory closer');
  }
  await expectNoHorizontalOverflow('[data-app-viewport]');

  /* Skippable like every other step, and skipping grants nothing - which is
     the only thing there is to check, since nothing here is stored. */
  if ((await page.locator('[data-skip-step]').count()) !== 1) {
    throw new Error('the permissions step carries no Skip');
  }

  await page.locator('[data-next]').click(); // permissions -> disguise

  /* Setup's last question, and the one answer that is not applied where it is given. The
     switch arrives off, the row carries the platform's own consequence, and the preview
     under it names what the launcher would show. Nothing about the app has changed by
     reaching the step - the tab is still the app's own, which is asserted on Home below,
     after a skip. */
  const disguiseSwitch = page.getByRole('switch', { name: 'Disguise app' });
  if ((await disguiseSwitch.getAttribute('aria-checked')) === 'true') {
    throw new Error('the disguise step arrived already switched on');
  }
  const disguiseReason = await page.locator('[data-list-row="disguise"]').textContent();
  if (!/tab shows|icon and name/.test(disguiseReason)) {
    throw new Error('the disguise row says nothing about what changes: ' + JSON.stringify(disguiseReason));
  }
  const previewName = await page.locator('[data-disguise-name]').textContent();
  if (previewName !== 'Notes') throw new Error('the disguise preview names: ' + previewName);

  /* Skipped rather than answered, which is this flow's half of the AC: a
     skip leaves the stored value alone. The toggled-on half is 13c. */
  await page.locator('[data-skip-step]').click(); // disguise skipped -> finish
  await page.locator('[data-finish]').click();
  await page.waitForSelector('[data-home-hello]');
  if ((await page.title()) === 'Notes') {
    throw new Error('skipping the disguise step disguised the app anyway');
  }
  const greet = await page.locator('[data-home-hello]').textContent();
  if (!greet.includes('Ola')) throw new Error('greeting: ' + greet);
  if (await page.evaluate(() => document.documentElement.dataset.palette) !== 'nonbinary') {
    throw new Error('the flag picked during onboarding did not survive into the app');
  }
  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  for (const key of ['milestones', 'tryouts']) {
    if (await page.locator(`[data-pinned-row="${key}"]`).count()) {
      throw new Error(`${key} was shown as a module because it is a default Home pin`);
    }
  }
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await booted();
  for (const key of ['care', 'voice-benchmark']) {
    await page.locator(`[data-list-row="${key}"]`).waitFor();
  }
  for (const key of ['milestones', 'tryouts']) {
    if (await page.locator(`[data-list-row="${key}"]`).count()) {
      throw new Error(`${key} stayed in navigation after first-run opt-out`);
    }
  }
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await openFeatures();
  await page.locator('[data-feature-module="milestones"]').click();
  await page.waitForFunction(() => document.querySelector('[data-feature-module="milestones"]')?.getAttribute('aria-checked') === 'true');
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-list-row="milestones"]').waitFor();

  /* Held on Home rather than asserted and left (32.1), which is what this
     flow used to do inside the window the bounce lived in. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await heldOnHome('onboarding came back after finishing it');
  ok('onboarding end-to-end');
} catch (e) { fail('onboarding', e); }
});

/* 13z. Check each setup width with the keyboard raised. Measure both
   the app scroll region and .screen-setup for overflow on every step.
   The frame uses overflow: clip, so its contents can disappear without
   moving the outer scroller. The answers region may scroll. */
await flow('setup no-scroll', async () => {
try {
  /* The demo bar is 239px of review chrome at 390 wide and is not in the
     build anybody installs, so it is hidden for this flow: measuring the
     frame against two thirds of a window would be measuring the bar.

     Re-injected after every navigation, because a style tag belongs to the
     document that held it and `fresh()` replaces that document. Injected
     once and read later, the flow measured the frame with the bar back on
     and called a 452px clip at 320x568 a defect in the step. */
  const hideBar = () =>
    page.addStyleTag({
      content:
        '.demo-bar{display:none !important}' +
        'body.has-demo-bar{display:block !important;height:auto !important}'
    });
  const STEP_SIZES = [
    { width: 320, height: 568 },
    { width: 360, height: 640 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
    /* A raised keyboard, which is what rule 14 stands in for by shortening
       the window rather than by opening a keyboard nothing here has. */
    { width: 390, height: 360 }
  ];
  const STEP_TAPS = 8; // nine steps, eight Continues
  for (const size of STEP_SIZES) {
    await page.setViewportSize(size);
    await fresh('/');
    await hideBar();
    await page.locator('#demo-jump').evaluate((el) => {
      el.value = 'first-run';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.waitForSelector('[data-next]');
    for (let step = 0; step <= STEP_TAPS; step++) {
      /* The edge and the answers both settle on --dur-slow; a step measured
         mid-travel is measuring a transform rather than a frame. */
      await page.waitForTimeout(500);
      const read = await page.evaluate(() => {
        const region = document.querySelector('[data-app-scroll-region]');
        const screen = document.querySelector('[data-setup-frame]');
        const foot = document.querySelector('[data-setup-foot]');
        return {
          question: document.querySelector('[data-setup-question]')?.textContent?.trim() ?? '',
          region: region ? region.scrollHeight - region.clientHeight : 0,
          screen: screen ? screen.scrollHeight - screen.clientHeight : 0,
          footBottom: Math.round(foot?.getBoundingClientRect().bottom ?? 0),
          window: window.innerHeight
        };
      });
      const where = `${size.width}x${size.height} step ${step + 1} (${read.question})`;
      /* Every control on the step, against --touch-target. The short form
         is where this bites: rule 14 asked for the foot's second line at
         40px and 40 is under Android's 48dp floor, which is the stricter of
         the two platforms this ships on. Measured rather than reasoned about
         because the frame gives the foot whatever the field and the answers
         leave it. */
      const small = await page.evaluate(() => {
        const floor = parseFloat(
          getComputedStyle(document.documentElement).getPropertyValue('--touch-target')
        );
        const inFrame = '[data-setup-frame] ';
        return [...document.querySelectorAll(`${inFrame}button, ${inFrame}a, ${inFrame}input`)]
          .filter((el) => el.offsetParent !== null && el.type !== 'hidden')
          .map((el) => {
            const box = el.getBoundingClientRect();
            return {
              what: el.textContent?.trim().slice(0, 20) || el.id || el.tagName,
              w: Math.round(box.width),
              h: Math.round(box.height)
            };
          })
          .filter((c) => c.w > 0 && c.h > 0 && Math.min(c.w, c.h) < floor - 0.5);
      });
      if (small.length) {
        throw new Error(`under the touch floor at ${where}: ${JSON.stringify(small)}`);
      }
      /* A few pixels of tolerance, and only here: the field's height is the
         sun's reach at this step, which is `175px` times a fraction, so the
         frame's content height is fractional and `scrollHeight` is an
         integer. A few pixels of rounding cannot hide the 571px misfit
         previously measured on the permissions step. */
      const rounding = 4;
      if (read.region > rounding) throw new Error(`the screen scrolls at ${where}: ${read.region}px`);
      if (read.screen > rounding) throw new Error(`the frame is clipped at ${where}: ${read.screen}px`);
      if (read.footBottom > read.window + 1) {
        throw new Error(`the foot is off the window at ${where}: ${read.footBottom} of ${read.window}`);
      }
      /* The name step with the window at 360: rule 14 asks for the control
         the keyboard is for to be on screen, not merely for the step to
         fit. */
      if (step === 1) {
        const input = await page.locator('#ob-name').evaluate((el) => {
          const box = el.getBoundingClientRect();
          return { top: Math.round(box.top), bottom: Math.round(box.bottom) };
        });
        if (input.bottom > read.window || input.top < 0) {
          throw new Error(`the name field is off the window at ${where}: ${JSON.stringify(input)}`);
        }
        await page.locator('#ob-name').fill('Ola');
      }
      if (step < STEP_TAPS) await page.locator('[data-next]').click();
    }
    /* Out of setup rather than left standing in it, so the next size starts
       from the same place this one did. */
    await page.locator('[data-finish]').click();
    await page.waitForSelector('[data-home-hello]');
  }
  /* Nothing to put back: the next flow's own `fresh()` replaces the
     document this one styled. */
  await page.setViewportSize({ width: 390, height: 844 });
  ok('no step of setup scrolls and no control is under the touch floor, at 320/360/390/430 wide and with the window at 360');
} catch (e) { fail('setup no-scroll', e); }
});

/* 13a. every step can be left, and leaving keeps what was chosen so far
    */
await flow('onboarding leave', async () => {
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/');
  await page.selectOption('#demo-jump', 'first-run');
  await page.waitForSelector('[data-next]');
  await page.locator('[data-next]').click(); // welcome -> name
  await page.locator('#ob-name').fill('Sam');
  /* Out from the second step, five steps short of the finish. The name that
     had been typed is kept, because leaving is not the same as cancelling. */
  await page.locator('[data-leave-setup]').click();
  await page.waitForSelector('[data-home-hello]');
  const leftGreet = await page.locator('[data-home-hello]').textContent();
  if (!leftGreet.includes('Sam')) throw new Error('leaving early lost the name: ' + leftGreet);

  /* The fastest way out of the flow, so this is the hold most likely to be
     running when a late navigation arrives (32.1). */
  await heldOnHome('leaving onboarding was undone by a late navigation');

  // And it counted as onboarded: a reload lands on Home, not back on step one.
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-hello]');
  if (await page.locator('[data-next]').count()) throw new Error('onboarding came back after leaving it');
  ok('onboarding can be left from any step');
} catch (e) { fail('onboarding leave', e); }
});

/* 13b0. skipping the flag step puts back the flag that was showing when it
   was reached, rather than keeping whatever was tapped on the way through */
await flow('onboarding flag skip', async () => {
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/');
  await page.selectOption('#demo-jump', 'first-run');
  await page.waitForSelector('[data-next]');
  const startingPalette = await page.evaluate(() => document.documentElement.dataset.palette);
  await page.locator('[data-next]').click(); // welcome -> name
  await page.locator('[data-next]').click(); // name -> flag
  await page.locator('[data-palette-pick="lesbian"]').click();
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'lesbian');
  await page.locator('[data-skip-step]').click(); // flag skipped
  await page.waitForFunction(
    (want) => document.documentElement.dataset.palette === want,
    startingPalette
  );
  /* Out of the flow before the next case starts. `onboarded` lives in
     SQLite and fresh() only clears localStorage, so a run left standing
     mid-onboarding sends every screen after this one back to step one. */
  await page.locator('[data-leave-setup]').click();
  await page.waitForSelector('[data-home-hello]');
  ok('skipping the flag step restores the flag it was reached with');
} catch (e) { fail('onboarding flag skip', e); }
});

/* 13c. Restore a real archive from welcome using its file and password.
   Export one entry and one palette first. Check both survive and the
   restored portable palette skips its setup step (ADR-0003).
   Flow 11b covers the full journal and photo round trip. */
await flow('onboarding restore', async () => {
let restoreStage = 'starting';
let exportedArchive = null;
const consoleErrors = [];
const recordConsoleError = (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
};
page.on('console', recordConsoleError);
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/');

  /* Every wait in this flow says what it was waiting for. The reporter
     prints one line per failure, and "waitForFunction: Timeout 30000ms" on a
     flow with nine of them names none of them - which cost this ticket two
     eight-minute runs to find out. */
  const waitingFor = async (what, run) => {
    restoreStage = what;
    try {
      await run();
    } catch (error) {
      throw new Error(`${what} at ${page.url()}: ${String(error.message ?? error).split('\n')[0]}`);
    }
  };

  /* An empty journal is what a new phone is, and the jump is what makes
     one. Out of setup first, so the entry can be written. */
  const emptyFirstRun = async () => {
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await booted();
    await page.selectOption('#demo-jump', 'first-run');
    await waitingFor('the welcome after the first-run jump', () =>
      page.waitForSelector('[data-restore-start]')
    );
    await waitingFor('the first-run journal clear', () =>
      page.waitForSelector('[data-demo-busy]', { state: 'detached', timeout: 60000 })
    );
  };
  await emptyFirstRun();
  await page.locator('[data-leave-setup]').click();
  await page.waitForSelector('[data-home-hello]');

  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await waitingFor('the palette picker on Settings', () =>
    page.waitForSelector('[data-palette-pick="lesbian"]')
  );
  await page.locator('[data-palette-pick="lesbian"]').click();
  await waitingFor('the flag turning lesbian before the export', () =>
    page.waitForFunction(() => document.documentElement.dataset.palette === 'lesbian')
  );
  /* Through the FAB, whose fan seeds the mood, so this needs no mood control
     of its own - the editor's and Home's log strip both answer to
     `[data-mood]` and picking between them is flow 2's problem, not this
     flow's. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-nav-fab]').click();
  await page.locator('[data-fan-target="mood-3"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('The entry that came back.');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  await page.goto(BASE + '/settings/export', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('#exp-pass').fill('walkthrough');
  await page.locator('[data-export]').click();
  const [archive] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    page.locator('[data-confirm-export]').click()
  ]);
  /* The bytes with the name spelled out, not the download's own path: what
     `path()` returns is a Playwright temp file whose basename is a random
     id, so `setFiles(path)` hands the picker a file called something like
     `abc123` and the block on screen never draws the name this flow is
     waiting for. The archive is one entry, so carrying it in memory is
     nothing. */
  const archiveBytes = await readFile(await archive.path());
  exportedArchive = { name: archive.suggestedFilename(), bytes: archiveBytes };

  /* Emptied again, and the flag put back to something the archive will have
     to overwrite, so a palette reading lesbian at the end can only have come
     out of the file. */
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-palette-pick="trans"]').click();
  await waitingFor('the flag going back to trans before the restore', () =>
    page.waitForFunction(() => document.documentElement.dataset.palette === 'trans')
  );
  await emptyFirstRun();

  /* Hold the real frame where the arriving name question crosses Back.
     A heading above the control used to swallow a click during this frame.
     Since the welcome became a hero field the
     name question arrives riding the field's edge up from below the head
     and never reaches Back, so the frame held is the first one in which
     Back is on screen while a question is still arriving: the click it
     takes is still a click during the arrival, which is what this asks. */
  await page.evaluate(() => {
    const probe = { frame: null, animations: [], request: 0 };
    window.__restoreBackProbe = probe;
    const sample = () => {
      const back = document.querySelector('[data-back]');
      if (back) {
        const rect = back.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const crossing = [...document.querySelectorAll('[data-setup-question]')].some((heading) => {
          const bounds = heading.getBoundingClientRect();
          return bounds.left <= x && bounds.right >= x && bounds.top <= y && bounds.bottom >= y;
        });
        const arriving = [...document.querySelectorAll('[data-setup-question]')].some((heading) =>
          (heading.closest('.setup-ask-part') ?? heading).getAnimations().some((animation) => animation.playState === 'running')
        );
        if (crossing || arriving) {
          probe.animations = document.getAnimations().filter((animation) => animation.playState === 'running');
          for (const animation of probe.animations) animation.pause();
          probe.frame = { x, y };
          return;
        }
      }
      probe.request = requestAnimationFrame(sample);
    };
    probe.request = requestAnimationFrame(sample);
  });
  try {
    await page.locator('[data-next]').click();
    await waitingFor('the arriving question crossing or arriving under Back', () =>
      page.waitForFunction(() => window.__restoreBackProbe.frame !== null)
    );
    const { x, y } = await page.evaluate(() => window.__restoreBackProbe.frame);
    await page.mouse.click(x, y);
    await waitingFor('Back reaching the welcome during question arrival', () =>
      page.waitForSelector('[data-restore-start]')
    );
  } finally {
    await page.evaluate(() => {
      cancelAnimationFrame(window.__restoreBackProbe.request);
      for (const animation of window.__restoreBackProbe.animations) animation.play();
      delete window.__restoreBackProbe;
    });
  }

  /* A setup draft from the new-journal path must not override the archive.
     The draft flag differs from the archive's lesbian flag. */
  for (let i = 0; i < 3; i++) {
    restoreStage = `next to setup draft ${i + 1}/3`;
    await page.locator('[data-next]').click();
  }
  await page.locator('[data-palette-pick="agender"]').dispatchEvent('click');
  for (let i = 0; i < 3; i++) {
    restoreStage = `back from setup draft ${i + 1}/3`;
    await page.locator('[data-back]').click();
  }
  await page.waitForSelector('[data-restore-start]');

  await page.locator('[data-restore-start]').click();
  await page.waitForSelector('[data-restore-pick]');

  /* The refusal first, on the file that is not an archive, because this is
     the ticket where being wrong loses somebody's journal: what has to hold
     is that a refused archive says so and leaves the person on the step with
     the way back still there, not that the happy path works. The handle is
     the kind, matching the Settings screen's own - the walkthrough grips a
     kind, never a sentence in one language. */
  page.once('filechooser', (chooser) =>
    chooser.setFiles({
      name: 'not-a-backup.ttbackup',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('this is not an archive')
    })
  );
  await page.locator('[data-restore-pick]').click();
  await waitingFor('the block drawing the refused file', () =>
    page.waitForFunction(() =>
      document.querySelector('[data-restore-file]')?.textContent.includes('not-a-backup')
    )
  );
  await page.locator('#ob-restore-pass').fill('walkthrough');
  await page.locator('[data-restore-check]').click();
  await waitingFor('the refusal on the status line', () =>
    page.waitForSelector('[data-restore-error="not-an-archive"]')
  );
  if (await page.locator('[data-finish]').count()) {
    throw new Error('a refused archive was let through to the finish');
  }

  /* And the real one over the top of it, which is also the check that a
     second pick clears the first one's refusal. */
  page.once('filechooser', (chooser) =>
    chooser.setFiles({
      name: archive.suggestedFilename(),
      mimeType: 'application/octet-stream',
      buffer: archiveBytes
    })
  );
  await page.locator('[data-restore-pick]').click();
  await waitingFor(`the block drawing ${archive.suggestedFilename()}`, () =>
    page.waitForFunction(
      (name) => document.querySelector('[data-restore-file]')?.textContent.includes(name),
      archive.suggestedFilename()
    )
  );
  await page.locator('#ob-restore-pass').fill('walkthrough');
  await page.locator('[data-restore-check]').click();

  /* Three steps between the restore and the finish, and all three are about
     this device rather than about the journal (steps.ts's restoreSteps): the
     access mode, whose key an archive password is not; the permissions list,
     whose answers live in the OS; and disguise, which is a preference but a
     device-local one. Nothing the archive answers is asked again: no name
     field, no flag picker, no scales, no areas. */
  await waitingFor('the access mode step after the check', () =>
    page.waitForSelector('[data-next]', { timeout: 120000 })
  );
  if (await page.locator('#ob-name').count()) throw new Error('setup asked for a name the archive carries');
  if (await page.locator('[data-palette-pick]').count()) {
    throw new Error('setup asked for a flag the archive carries');
  }
  await page.locator('[data-next]').click(); // access mode -> permissions
  /* The permissions step is in this flow because it stores no preference, so no archive can
     have answered it (steps.ts). It arrived here and needed no edit to restoreSteps() -
     only this click. */
  await waitingFor('the permissions step', () => page.waitForSelector('[data-permission-list]'));
  await page.locator('[data-next]').click(); // permissions -> disguise
  /* And disguise, for the same reason: it stores a preference, but a
     device-local one, so no archive answered it either. Left
     off, which is what skipping it would also mean. */
  await waitingFor('the disguise step', () => page.waitForSelector('[data-list-row="disguise"]'));
  await page.locator('[data-next]').click(); // disguise -> finish
  await waitingFor('the finish', () => page.waitForSelector('[data-finish]'));

  await page.locator('[data-finish]').click();
  await waitingFor('Home, after the restore ran', () =>
    page.waitForSelector('[data-home-hello]', { timeout: 120000 })
  );
  await heldOnHome('the restore was undone by a late navigation');

  /* The entry is back, in the journal, and the flag is back with it - which
     is the settings half of ADR-0003 and the reason the flag step was never
     asked. Nothing from setup overwrote either: on this flow the steps that
     would have are the ones restoreSteps() dropped. */
  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  await waitingFor("today's entries, after the restore", () =>
    page.locator('[data-entry-card] [data-entry-note]').filter({ hasText: 'The entry that came back.' }).waitFor({ timeout: 30000 }) // text-under-test: this flow's restored fixture note, not app copy
  );
  const notes = await page.locator('[data-entry-card] [data-entry-note]').allTextContents();
  if (!notes.some((note) => note.includes('The entry that came back'))) {
    throw new Error(`the restored journal has no entry from the archive: ${JSON.stringify(notes)}`);
  }
  const palette = await page.evaluate(() => document.documentElement.dataset.palette);
  if (palette !== 'lesbian') {
    throw new Error(`the archive's own flag did not come back with it: ${palette}`);
  }
  /* And the flag put back, because the restore left this journal on the
     archive's palette and the flows after this one read colours off the
     document. A flow that changes the palette puts it back, which is the
     rule 13b0 above already follows. */
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-palette-pick="trans"]').click();
  await waitingFor('the flag going back to trans after the restore', () =>
    page.waitForFunction(() => document.documentElement.dataset.palette === 'trans')
  );

  ok('a first run restores its own backup, entry and flag, and refuses one that is not an archive');
} catch (e) {
  fail('onboarding restore', e);
  /* Capture only after failure. Bounds keep a broken page or SQL read from
     preventing the remaining flows from running. */
  const bounded = operation => boundedDiagnostic(() => operation);
  const diagnostic = {
    stage: restoreStage,
    flight: flight.events.slice(),
    domCaptureReady,
    failure: String(e.message ?? e),
    consoleErrors,
    pageErrors: errors.slice(),
    archive: exportedArchive ? { name: exportedArchive.name, bytes: exportedArchive.bytes.length } : null
  };
  try {
    diagnostic.page = await bounded(page.evaluate(() => {
      const now = new Date();
      const frame = document.querySelector('[data-setup-frame]');
      const nodes = new Set(frame?.querySelectorAll('[data-back], [data-next], [data-setup-question], [data-setup-field], [data-field-blind], [data-setup-answers]') ?? []);
      for (const node of nodes) {
        for (let parent = node.parentElement; parent && frame.contains(parent); parent = parent.parentElement) nodes.add(parent);
      }
      const geometry = [...nodes].map((node) => {
        const style = getComputedStyle(node);
        const properties = ['translate', 'transform', 'opacity', 'pointer-events', 'position', 'z-index', 'height', 'overflow', 'clip-path', '--blind-edge', '--own-rest', '--part-delta', '--blind-delta', '--part-travel'];
        return {
          element: node.outerHTML.split('>')[0], text: node.textContent.trim(),
          rect: node.getBoundingClientRect().toJSON(), inlineStyle: node.style.cssText, inert: node.inert,
          computed: Object.fromEntries(properties.map((property) => [property, style.getPropertyValue(property)]))
        };
      });
      const hitTests = [...document.querySelectorAll('[data-back], [data-next], [data-finish]')].map((node) => {
        const rect = node.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        return { element: node.outerHTML.split('>')[0], x, y, hits: document.elementsFromPoint(x, y).map((hit) => hit.outerHTML.split('>')[0]) };
      });
      return {
        url: location.href, localDate: now.toString(), utcDate: now.toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, offsetMinutes: now.getTimezoneOffset(),
        epochDay: Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000),
        boot: document.querySelector('[data-app-root]')?.dataset.boot,
        palette: document.documentElement.dataset.palette,
        notes: [...document.querySelectorAll('[data-entry-card] [data-entry-note]')].map((node) => node.textContent),
        text: document.body.innerText, geometry, hitTests,
        animations: document.getAnimations().map((animation) => ({
          target: animation.effect?.target?.outerHTML?.split('>')[0],
          playState: animation.playState, currentTime: animation.currentTime, startTime: animation.startTime,
          timing: animation.effect?.getComputedTiming(), keyframes: animation.effect?.getKeyframes()
        }))
      };
    }));
  } catch (error) {
    diagnostic.pageCaptureError = String(error.message ?? error);
  }
  try {
    diagnostic.sqlEntries = await boundedDiagnostic(recentEntryEvidence);
  } catch (error) {
    diagnostic.sqlCaptureError = String(error.message ?? error);
  }
  try {
    const directory = `${outputDirectory}/onboarding-restore`;
    await mkdir(directory, { recursive: true });
    await writeFile(`${directory}/state.json`, JSON.stringify(diagnostic, null, 2));
    if (exportedArchive) await writeFile(`${directory}/exported.ttbackup`, exportedArchive.bytes);
    await page.screenshot({ path: `${directory}/page.png`, fullPage: true, timeout: 5000 });
    console.log(`onboarding restore diagnostics: ${directory}`);
  } catch (error) {
    console.error('onboarding restore diagnostics could not be saved', error);
  }
} finally {
  page.off('console', recordConsoleError);
}
});

/* 13d. and the way back out of it: a restore that is given up on leaves the
   person on the welcome as somebody new, with the whole flow ahead of them
   and nothing written. */
await flow('onboarding restore abandoned', async () => {
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/');
  await page.selectOption('#demo-jump', 'first-run');
  await page.waitForSelector('[data-restore-start]');
  await page.locator('[data-restore-start]').click();
  await page.waitForSelector('[data-restore-pick]');
  await page.locator('[data-restore-abandon]').click();

  /* Back on the welcome, and it is the ordinary welcome: the second action
     is offered again, and the step after it is the name step rather than the
     access mode, which is what says the flow is the full one. */
  await page.waitForSelector('[data-restore-start]');
  await page.locator('[data-next]').click(); // welcome -> name
  await page.waitForSelector('#ob-name');

  await page.locator('[data-leave-setup]').click();
  await page.waitForSelector('[data-home-hello]');
  ok('giving up on a restore leaves setup running as a new person');
} catch (e) { fail('onboarding restore abandoned', e); }
});

/* 13b1. turning the disguise on during setup leaves a finished install rather than a setup
   that died halfway.

   The web half of the ticket's acceptance. On Android the alias flip closes the app and the
   proof is that the journal opens after the restart; there is no restart here, so what this
   can show is the other half of the same claim - the disguise is in force, every answer was
   written, and the first run is over rather than waiting at step one. complete()'s ordering
   is held to in the Node tier (onboarding/complete.test.ts) and on a device. */
await flow('onboarding disguise', async () => {
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/');
  await page.selectOption('#demo-jump', 'first-run');
  await page.waitForSelector('[data-next]');
  await page.locator('[data-next]').click(); // welcome -> name
  await page.locator('#ob-name').fill('Kit');
  await page.locator('[data-next]').click(); // name -> flag
  await page.locator('[data-next]').click(); // flag -> scales
  await page.locator('[data-next]').click(); // scales -> features
  await page.locator('[data-next]').click(); // features -> lock
  await page.locator('[data-next]').click(); // lock -> permissions
  await page.locator('[data-next]').click(); // permissions -> disguise

  /* Held, not applied: the tab is still the app's own with the switch on,
     because the answer is written by complete() and by nothing before it.
     This is the assertion that would fail if the step ever wrote straight
     through to `prefs.disguise` - which on Android would close the app
     mid-setup and is the reason the step is last. */
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForSelector('[data-disguise-preview][data-on="true"]');
  if ((await page.title()) === 'Notes') {
    throw new Error('the disguise applied itself on the step rather than at the finish');
  }

  await page.locator('[data-next]').click(); // disguise -> finish
  await page.locator('[data-finish]').click();

  /* Both halves of "a finished install", in the order they matter. The
     disguise is in force, and the app is on Home under it rather than back
     at step one. */
  await page.waitForFunction(() => document.title === 'Notes', null, { timeout: 8000 });
  await page.waitForSelector('[data-home-hello]');
  const disguisedGreet = await page.locator('[data-home-hello]').textContent();
  if (!disguisedGreet.includes('Kit')) {
    throw new Error('the name answered before the disguise did not survive it: ' + disguisedGreet);
  }
  await heldOnHome('finishing setup with the disguise on came back to setup');

  /* And it survives a reload, which is the closest a browser gets to the
     restart Android does for free: `onboarded` and `disguise` both came off
     SQLite this time rather than out of the page that wrote them. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-hello]');
  if (await page.locator('[data-next]').count()) {
    throw new Error('a disguised finish left the first run unfinished');
  }
  if ((await page.title()) !== 'Notes') {
    throw new Error('the disguise did not survive a reload: ' + (await page.title()));
  }

  /* Off again, or every flow after this one meets a disguised app - the same
     courtesy flow 18 pays after its own toggle. */
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.getByRole('button', { name: /Disguise/i }).click();
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForFunction(() => document.title !== 'Notes', null, { timeout: 8000 });
  await page.keyboard.press('Escape');
  ok('turning the disguise on during setup finishes the first run under it');
} catch (e) { fail('onboarding disguise', e); }
});

/* 13b. the settings scales sheet is the same list onboarding drew, and a
   tick is the change - there is no confirm on the sheet and never was
    */
await flow('settings scales sheet', async () => {
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/settings');
  await page.getByRole('button', { name: /Gender scales/i }).click();

  const rows = page.locator('[data-list-row^="scale-"]');
  /* Read off the row rather than a title element inside it: a row carries its name and its
     line in one node, and gripping the inner class would be gripping structure
     (walkthrough-locators.test.ts). */
  const rowTexts = await rows.allTextContents();
  const expected = [
    ['euphoria_dysphoria', 'dysphoria - euphoria'],
    ['femininity', 'Femininity'],
    ['masculinity', 'Masculinity'],
    ['binary_nonbinary', 'binary - nonbinary'],
    ['agender_gendered', 'agender - genderful'],
    ['gender_stability', 'steady - shifting']
  ];
  expected.forEach(([, label], i) => {
    if (!rowTexts[i]?.trim().startsWith(label)) {
      throw new Error(`settings scale ${i}: ${JSON.stringify(rowTexts[i])}`);
    }
  });
  /* The built-ins lead and are all present; anything after them is a custom
     scale this journal picked up in an earlier flow. Asserted this way
     rather than as a row count for the reason the onboarding list gives. */
  const settingsKeys = await rows.evaluateAll((els) =>
    els.map((el) => el.dataset.listRow.replace(/^scale-/, ''))
  );
  const expectedKeys = expected.map(([key]) => key);
  if (settingsKeys.slice(0, expectedKeys.length).join() !== expectedKeys.join()) {
    throw new Error('settings built-in scales, in order: ' + JSON.stringify(settingsKeys));
  }
  if (settingsKeys.filter((k) => expectedKeys.includes(k)).length !== expectedKeys.length) {
    throw new Error('a built-in scale is offered twice: ' + JSON.stringify(settingsKeys));
  }
  await expectNoHorizontalOverflow('[data-app-viewport]');

  /* Ticking a scale writes it, and the row behind the sheet says so. What
     is asserted is that the summary changed, not what it now reads: this
     file's checks are copy literals often enough that a reworded string can
     make a flow pass for free, and the row's job here is to follow the set
     rather than to hold a particular sentence. */
  const summaryBefore = await page.locator('[data-list-row="scales"]').textContent();
  await page.locator('[data-list-row="scale-binary_nonbinary"]').click();
  await page.waitForSelector('[data-list-row="scale-binary_nonbinary"][aria-checked="true"]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    (before) => document.querySelector('[data-list-row="scales"]')?.textContent !== before,
    summaryBefore
  );

  /* And what is ticked is what the entry screen offers, which is the whole
     claim the checklist makes. */
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  const drawn = await page.locator('[data-dim-name]').count();
  if (drawn !== 4) throw new Error('the editor drew ' + drawn + ' scales for four ticked');

  /* Colour Home by one of the ticked scales first, so unticking it below
     has something to strand.

     One entry first, because the onboarding flows above leave the journal
     empty and Home's week strip - the picker's own heading - waits for the
     first entry. Written here rather than by a demo
     reset, which would put the preferences back and undo the tick this flow
     just made. */
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-mood="4"]').click();
  await toTheRest();
  await page.locator('[data-save]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-toast-kind="saved"]').length > 0);
  await page.goto(BASE + '/calendar', { waitUntil: 'networkidle' });
  await booted();
  /* The metric picker left Home with the week strip; the Journal door's is the one that shades the days now. */
  await page.waitForSelector('[data-chart-picker="calendar-metric"]');
  await page.locator('[data-chart-picker="calendar-metric"]').selectOption('femininity');
  await page.waitForFunction(
    () => document.querySelector('[data-chart-picker="calendar-metric"]')?.value === 'femininity'
  );

  /* Untick everything, and the editor says what it is rather than leaving
     a heading over nothing. A state somebody reaches by unticking five
     boxes, and it must not read as broken. */
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.getByRole('button', { name: /Gender scales/i }).click();
  for (const [key] of expected) {
    const ticked = page.locator(`[data-list-row="scale-${key}"][aria-checked="true"]`);
    if (await ticked.count()) await ticked.click();
  }
  await page.keyboard.press('Escape');
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  // The scales are on the first step, which is where a new entry opens.
  await page.waitForSelector('[data-entry-step="today"]');
  if (await page.locator('[data-dim-name]').count()) {
    throw new Error('the editor drew a scale with none ticked');
  }

  /* And Home is back on mood rather than still coloured by a scale its own
     picker no longer offers. Read off the picker, which is where the two
     would visibly disagree. */
  await page.goto(BASE + '/calendar', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-chart-picker="calendar-metric"]');
  const metric = await page.locator('[data-chart-picker="calendar-metric"]').inputValue();
  if (metric !== 'mood') throw new Error('Home is still coloured by ' + metric + ' with nothing ticked');
  ok('settings scales sheet ticks through to the editor, empty included');
} catch (e) { fail('settings scales sheet', e); }
});

/* 13c. the first run arrives with the default set ticked, and Skip leaves
   it exactly as it was */
await flow('onboarding scales skip', async () => {
try {
  await page.setViewportSize({ width: 390, height: 844 });
  await fresh('/');
  await page.selectOption('#demo-jump', 'first-run');
  await page.waitForSelector('[data-next]');
  await page.locator('[data-next]').click(); // welcome -> name
  await page.locator('#ob-name').fill('Robin');
  await page.locator('[data-next]').click(); // name -> flag
  await page.locator('[data-next]').click(); // flag -> scales

  /* Continue is never disabled here. Nothing ticked is a legitimate state
     and the default set is ticked on arrival anyway, so there is nothing
     this screen is waiting to be told. */
  if (!(await page.locator('[data-next]').isEnabled())) {
    throw new Error('the scales step made Continue wait for something');
  }
  // Untouched, then skipped: the stored default has to survive both.
  await page.locator('[data-skip-step]').click(); // scales -> features

  /* The feature choices are their own step since: a choice made and then skipped is not
     kept. */
  const cycleChoice = page.getByRole('checkbox', { name: 'Cycle tracking' });
  if (await cycleChoice.getAttribute('aria-checked') !== 'false') throw new Error('new journal offered cycle tracking by default');
  await cycleChoice.focus();
  await cycleChoice.press('Space');
  if (await cycleChoice.getAttribute('aria-checked') !== 'true') throw new Error('setup cycle choice did not answer keyboard input');
  await page.locator('[data-skip-step]').click(); // features -> lock
  await page.locator('[data-next]').click(); // lock -> permissions
  await page.locator('[data-next]').click(); // permissions -> disguise
  await page.locator('[data-next]').click(); // disguise -> finish
  await page.locator('[data-finish]').click();
  await page.waitForSelector('[data-home-hello]');

  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await openFeatures();
  if (await page.getByRole('switch', { name: 'Cycle tracking' }).getAttribute('aria-checked') !== 'false') {
    throw new Error('skipping feature choices did not leave cycle tracking off');
  }
  await page.locator('[data-features-close]').click();
  await page.locator('[data-feature-visibility]').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /Gender scales/i }).click();
  for (const key of ['euphoria_dysphoria', 'femininity', 'masculinity']) {
    await page.waitForSelector(`[data-list-row="scale-${key}"][aria-checked="true"]`);
  }
  for (const key of ['binary_nonbinary', 'agender_gendered']) {
    await page.waitForSelector(`[data-list-row="scale-${key}"][aria-checked="false"]`);
  }
  ok('skipping the scales step keeps the default set');
} catch (e) { fail('onboarding scales skip', e); }
});

await flow('onboarding cycle choice Polish', async () => {
try {
  await fresh('/settings');
  await page.locator('[data-segment="pl"]').click();
  await page.waitForFunction(() => document.querySelector('[data-nav-item="home"] [data-nav-label]')?.textContent === 'Dzisiaj');
  await booted();
  await page.selectOption('#demo-jump', 'first-run');
  await page.waitForSelector('[data-next]');
  for (let step = 0; step < 4; step++) await page.locator('[data-next]').click();
  const choice = page.getByRole('checkbox', { name: 'Śledzenie cyklu' });
  if (await choice.getAttribute('aria-checked') !== 'false') throw new Error('new journal cycle choice did not start off');
  await choice.focus();
  await choice.press('Space');
  if (await choice.getAttribute('aria-checked') !== 'true') throw new Error('Polish setup cycle choice ignored keyboard');
  // features -> lock -> permissions -> disguise -> finish
  for (let step = 0; step < 4; step++) await page.locator('[data-next]').click();
  await page.locator('[data-finish]').click();
  await page.waitForSelector('[data-home-hello]');
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await openFeatures();
  const cycleSwitch = page.getByRole('switch', { name: 'Śledzenie cyklu' });
  if (await cycleSwitch.getAttribute('aria-checked') !== 'true') throw new Error('setup cycle choice did not reach Settings');
  await cycleSwitch.focus();
  await cycleSwitch.press('Space');
  await page.locator('[data-features-close]').click();
  await page.locator('[data-feature-visibility]').waitFor({ state: 'detached' });
  await page.locator('[data-segment="en"]').click();
  await page.waitForFunction(() => document.querySelector('[data-nav-item="home"] [data-nav-label]')?.textContent === 'Today');
  await booted();
  ok('Polish setup cycle choice reaches Settings with keyboard and announced state');
} catch (e) { fail('onboarding cycle choice Polish', e); }
});

/* 14. desktop: rail via container query at wide viewport */
await flow('desktop', async () => {
try {
  await page.setViewportSize({ width: 1400, height: 980 });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  const railVisible = await page.locator('[data-rail-item]').first().isVisible();
  const navVisible = await page.locator('[data-app-nav]').isVisible();
  if (!railVisible || navVisible) throw new Error(`rail:${railVisible} nav:${navVisible}`);
  ok('desktop rail via container query');
} catch (e) { fail('desktop', e); }
});

/* 14a. Today's gear reaches Settings, and no other screen's header carries
   one. Mobile width, then back to desktop for 14b and for step
   15, which follows expecting the wide viewport. */
await flow('home gear settings', async () => {
try {
  await page.setViewportSize({ width: 440, height: 940 });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-home-gear]').click();
  await page.waitForURL(/\/settings$/);
  await page.waitForSelector('[data-settings-list]');
  ok("Today's gear reaches Settings");

  /* Rule 7's chrome case, the phone half. The screen arrives on a field like every other
     screen in the app, and it shows a back control, because the gear that led here is in
     Today's foot. Both are read as painted rather than as attached: the whole finding this
     closes was a screen whose header was in the DOM and drew nothing. */
  if (!(await page.locator('[data-field-blind]').first().isVisible()))
    throw new Error('/settings draws no field on the phone');
  if (!(await page.locator('[data-screen-back]').isVisible()))
    throw new Error('/settings draws no back control on the phone');
  await page.locator('[data-screen-back]').click();
  await page.waitForURL((url) => new URL(url).pathname === '/');
  ok("/settings on the phone: the field, and back to Today");

  /* The rail's chrome is expected everywhere; what "no other screen header does" actually
     means is ScreenHeader's own root, which every deep screen and every door but Today
     renders. `attached`, not the default `visible`: More's header has a hidden title and
     nothing else to hold, so it collapses to nothing on screen - true of its content, not
     of whether a link exists in the DOM. */
  for (const path of ['/calendar', '/stats', '/more']) {
    await page.goto(BASE + path, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-screen-header]', { state: 'attached' });
    const inHeader = await page.locator('[data-screen-header] a[href="/settings"]').count();
    if (inHeader) throw new Error(`${path}'s header links to /settings`);
  }
  ok('no other screen header links to Settings');
} catch (e) { fail('home gear settings', e); }
});

/* 14a-zoom. The gear is reachable, not just visible, at 200% zoom on a
   320px-class phone - the pre-existing 195px check only holds
   the hello line and the sun's layout, never clicks the gear itself. */
await flow('home gear settings at 200% zoom', async () => {
try {
  await page.setViewportSize({ width: 195, height: 700 });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-home-gear]').click();
  await page.waitForURL(/\/settings$/);
  await page.waitForSelector('[data-settings-list]');
  ok('the gear opens Settings at 195px (200% zoom on a 390px phone)');
} catch (e) { fail('home gear settings at 200% zoom', e); }
});

/* 14b. the rail's fifth row reaches Settings too, set apart from the four
   doors. */
await flow('rail settings row', async () => {
try {
  await page.setViewportSize({ width: 1400, height: 980 });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  const doorCount = await page.locator('[data-rail-item]').count();
  if (doorCount !== 4) throw new Error(`rail has ${doorCount} doors, not 4`);
  await page.locator('[data-rail-settings]').click();
  await page.waitForURL(/\/settings$/);
  await page.waitForSelector('[data-settings-list]');
  ok('rail settings row reaches Settings, four doors stay four');

  /* Rule 7's chrome case, the desktop half: the same field, and no back control, because
     the way in is a row in the rail and there is nothing behind it to go back to. The
     control is dropped by components.css inside this shell's own container query, the same
     way the bottom bar is, so it stays in the markup and `display: none` is what takes it
     out of the paint, the tab order and the accessibility tree - which is why this counts
     visible matches rather than attached ones. */
  if (!(await page.locator('[data-field-blind]').first().isVisible()))
    throw new Error('/settings draws no field in the 1024px shell');
  const backOnDesktop = await page.locator('[data-screen-back]:visible').count();
  if (backOnDesktop) throw new Error('/settings draws a back control in the 1024px shell');
  ok('/settings in the 1024px shell: the field, and no back control');
} catch (e) { fail('rail settings row', e); }
});

/* 15. reminders are Android-only: every address of theirs lands on Settings
   in a browser (pre-release human 18), and Settings draws no row for them. */
await flow('reminders on web', async () => {
try {
  for (const route of ['/settings/reminders', '/settings/reminders/new', '/settings/reminders/no-such-reminder']) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => location.pathname === '/settings', null, { timeout: 10000 }).catch(() => {
      throw new Error(`${route} did not land on /settings`);
    });
  }
  await booted();
  if (await page.locator('a[href="/settings/reminders"]').count()) throw new Error('Settings draws a Reminders row on web');
  ok('web reminders: every address lands on Settings, and Settings has no Reminders row');
} catch (e) { fail('reminders on web', e); }
});


/* 16. preferences survive a reload and land before first paint */
await flow('boot preferences', async () => {
try {
  await page.setViewportSize({ width: 440, height: 940 });
  await fresh('/settings');
  await page.locator('[data-palette-pick="lesbian"]').click();
  await page.locator('[data-segment="dark"]').click();
  /* Disguise rides along, because it is the one of these where arriving late
     is a safety failure rather than a flicker: a tab that shows the flag for
     the length of a boot has told the room already (F24). */
  await page.getByRole('button', { name: /Disguise/i }).click();
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.keyboard.press('Escape');
  /* Waits on the mirror, not on the screen: palette and theme update the
     screen from the in-memory projection immediately, disguise only once
     its own write has landed, and the cache refresh behind every write is a
     round-trip away. */
  await page.waitForFunction(() => {
    const boot = JSON.parse(localStorage.getItem('engender-boot-prefs') || '{}');
    return boot.theme === 'dark' && boot.disguise === true;
  });
  /* While disguised the plaintext mirror names the neutral notes palette, never a flag, not
     even the default one; the real one stays in the journal and is worn once the app is
     open. */
  const mirrored = await page.evaluate(() => JSON.parse(localStorage.getItem('engender-boot-prefs') || '{}').palette);
  if (mirrored !== 'notes') throw new Error('the disguised boot mirror names the flag: ' + mirrored);

  /* Records the first time anything writes data-theme or the tab icon, and
     whether <body> existed yet. The pre-paint script sits in <head>, so it
     runs with no body at all; hydration cannot, which is what stops this
     passing if the stamping quietly moved back into the layout's $effect. */
  await page.addInitScript(() => {
    // Observes `document`, not `document.documentElement`: an init script
    // runs before the parser has created <html>, so there is no element to
    // hand the observer yet.
    new MutationObserver(() => {
      window.__firstStamp ??= { ...document.documentElement.dataset, hadBody: !!document.body };
      const icon = document.querySelector('link[rel="icon"]')?.getAttribute('href');
      if (icon?.includes('favicon-notes')) window.__firstIcon ??= { icon, hadBody: !!document.body };
      const manifest = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
      if (manifest?.includes('manifest-notes')) {
        window.__firstManifest ??= { manifest, hadBody: !!document.body };
      }
    }).observe(document, {
      attributes: true,
      subtree: true,
      attributeFilter: ['data-theme', 'data-palette', 'href']
    });
  });
  await page.reload({ waitUntil: 'networkidle' });

  const first = await page.evaluate(() => window.__firstStamp);
  if (first?.theme !== 'dark' || first?.palette !== 'notes' || first.hadBody) {
    throw new Error('first stamp on <html>: ' + JSON.stringify(first));
  }
  await page.waitForFunction(() => document.documentElement.dataset.palette === 'lesbian', null, { timeout: 10000 });
  const firstIcon = await page.evaluate(() => window.__firstIcon);
  if (!firstIcon || firstIcon.hadBody) {
    throw new Error('first disguised tab icon: ' + JSON.stringify(firstIcon));
  }
  /* The install identity has to be neutral before <body> too:
      a browser can query the manifest before hydration runs, and an install
      started off the real one carries the app's own name to the launcher. */
  const firstManifest = await page.evaluate(() => window.__firstManifest);
  if (!firstManifest || firstManifest.hadBody) {
    throw new Error('first disguised manifest: ' + JSON.stringify(firstManifest));
  }
  const installed = await page.evaluate(async () => {
    const href = document.querySelector('link[rel="manifest"]').getAttribute('href');
    return { href, ...(await fetch(href).then((r) => r.json())) };
  });
  if (installed.name !== 'Notes' || /Gender|transition/i.test(JSON.stringify(installed))) {
    throw new Error('the disguised manifest as served: ' + JSON.stringify(installed));
  }

  /* Back off again, or every flow after this one meets a disguised app -
     the toggle outlives localStorage.clear(), it lives in SQLite. */
  await page.getByRole('button', { name: /Disguise/i }).click();
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForFunction(() => {
    const boot = JSON.parse(localStorage.getItem('engender-boot-prefs') || '{}');
    return boot.disguise === false;
  });
  const backToTheApp = await page.evaluate(() =>
    document.querySelector('link[rel="manifest"]').getAttribute('href')
  );
  if (backToTheApp.includes('-notes')) throw new Error('manifest after undisguising: ' + backToTheApp);
  ok('theme, palette, the disguised tab icon and the install identity land before first paint');
} catch (e) { fail('boot preferences', e); }
});

/* 17. built-in vocabulary is localized by key, not stored in English */
await flow('vocabulary localization', async () => {
try {
  await fresh('/entry/new/today');
  await openSection('tags');
  await page.waitForSelector('[data-tag="g-soc-eu"]:has-text("social euphoria")'); // text-under-test: the English label

  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await page.locator('[data-segment="pl"]').click();
  await page.waitForFunction(() => document.querySelector('[data-nav-item="home"] [data-nav-label]')?.textContent === 'Dzisiaj', null, { timeout: 8000 });

  /* Same seeded tag, same row, different language - which only works if
     what was stored was the key and not the word. */
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  await openSection('tags');
  await page.waitForSelector('[data-tag="g-soc-eu"]:has-text("euforia społeczna")', { timeout: 8000 }); // text-under-test: the Polish translation
  if (await page.locator('[data-tag="g-soc-eu"]', { hasText: 'social euphoria' }).count()) { // text-under-test: the stale English label
    throw new Error('English label survived the language switch');
  }
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await page.locator('[data-segment="en"]').click();
  await page.waitForFunction(() => document.querySelector('[data-nav-item="home"] [data-nav-label]')?.textContent === 'Today', null, { timeout: 8000 });
  ok('built-in tags follow the language, so they were seeded as keys');
} catch (e) { fail('vocabulary localization', e); }
});

/* 18. lock on leave and disguise,
   then the forgotten-PIN reset.
   Last, because the reset is the one flow that destroys the journal. */
await flow('lock on leave and reset', async () => {
try {
  /* No PIN to set up first any more: mid-session locking now
     re-asks whatever opens the journal, and in the demo build that is the
     passphrase. So this flow drives the passphrase shape of the same screen,
     and the PIN shape is covered where the mode is changed, above. */
  await fresh('/settings');
  await page.getByRole('button', { name: /Disguise/i }).click();
  const undisguisedPalette = await page.evaluate(() => document.documentElement.dataset.palette);

  /* Disguise owns the whole tab, icon included: the title alone still leaves
     a trans flag in the tab strip. Toggled back off afterwards so the flows
     below meet the app under its own name. */
  const favicon = () => page.evaluate(() => document.querySelector('link[rel="icon"]')?.getAttribute('href'));
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForFunction(() => document.title === 'Notes', null, { timeout: 8000 });
  if (!/favicon-notes\.svg$/.test(await favicon())) throw new Error('tab icon while disguised: ' + (await favicon()));
  /* Fetched, not just read off the attribute: an href the build does not
     serve leaves the flag in the tab and no attribute check would notice. */
  const served = await page.evaluate((href) => fetch(href).then((r) => r.status), await favicon());
  if (served !== 200) throw new Error('the disguised icon is not served: HTTP ' + served);
  /* The fourth tab remains Transition inside the unlocked app. */
  const fourthTabLabel = () => page.locator('[data-nav-item="settings"] [data-nav-label]').textContent();
  if ((await fourthTabLabel()) !== 'Transition') throw new Error('fourth tab while disguised: ' + (await fourthTabLabel()));

  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-field]');
  if (!(await page.locator('[data-flag-sun]').count())) throw new Error('the sun vanished under disguise');
  if ((await page.locator('[data-home-hero]').textContent()) !== 'engender') {
    throw new Error('the unlocked wordmark changed under disguise');
  }
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.getByRole('button', { name: /Disguise/i }).click();
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForFunction(() => document.title === 'engender', null, { timeout: 8000 });
  // Earlier flows can restore another palette. The icon follows that palette.
  if (await favicon() !== `/favicon-${undisguisedPalette}.svg`) {
    throw new Error('tab icon after undisguising: ' + (await favicon()));
  }
  if ((await fourthTabLabel()) !== 'Transition') throw new Error('fourth tab after undisguising: ' + (await fourthTabLabel()));

  /* Escaped rather than left open: the disguise sheet's own scrim sits over
     the whole screen, including the add control the next step needs to
     reach. */
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet-scrim]', { state: 'detached' });

  /* The timing lives on the access-mode screen since lock-timing, reached and left by
     in-app navigation: a page.goto would reload into the cold-start gate this flow is not
     here to test. */
  await page.locator('a[href="/settings/security"]').click();
  await page.locator('a[href="/settings/access-mode"]').click();
  await page.locator('[data-lock-after-choice="immediately"]').click();
  await page.waitForSelector('[data-lock-after-choice="immediately"][aria-checked="true"]');
  await page.locator('[data-screen-back]').click();
  await page.waitForSelector('[data-security-list]');
  if (!/as soon as you leave/.test(await page.locator('[data-list-row="access-mode"]').innerText())) {
    throw new Error('the security row does not say when the mode asks again');
  }
  await page.locator('[data-screen-back]').click();
  await page.waitForSelector('[data-settings-list]');

  /* Quick add floating over the lock screen: opened here and left
     open, so the leave below has something to fail to close if lockNow()
     stops clearing it. Locking must hide the fan on every platform. */
  await page.locator('[data-nav-fab]').click();
  await page.waitForSelector('[data-fan]');

  /* Focus leaving the window first, which must not lock any more, then the page going
     hidden, which must. Both dispatched rather than real: headless Chromium has no second
     window to hand focus to and no app switcher, and what is under test is what the
     listeners do with the events. The visibility override is taken off again, so nothing
     later reads a page that says it is hidden. */
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForTimeout(200);
  if (await page.locator('[data-applock]').count()) throw new Error('focus leaving a visible window locked the app');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.visibilityState;
  });
  await page.waitForSelector('[data-applock]');
  /* Detached rather than an instant count: the fan's cards carry their own
     out:fanOut transition, so closing it leaves them in the DOM for that
     transition's duration even once the flag is cleared - a plain count
     right here would sometimes catch the fade mid-flight and fail for the
     wrong reason. */
  await page.waitForSelector('[data-fan]', { state: 'detached', timeout: 2000 }).catch(() => {
    throw new Error('the quick-add fan is still floating over the lock screen');
  });
  await sessionPassphrase();
  await page.waitForSelector('[data-settings-list]');
  if (await page.locator('[data-fan]').count()) throw new Error('unlocking restored the fan');

  /* Locking unmounts the route. Unlocking keeps its URL and returns at
     the top, without mounting private reads behind the gate. */
  /* The long entry is written here rather than searched for in the demo
     persona: the onboarding flows above leave this journal near-empty, so
     anything this step needs to read, it has to have written itself. */
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-mood="3"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill(
    Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of something long enough to have a middle to be in.`).join('\n\n')
  );
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');
  /* Read on the entry's own screen: Home draws no entries, and the day view is where
     today's are. The newest is the one just written. */
  await openNewestEntry();
  await page.waitForSelector('[data-screen-back]');

  const reading = page.url();
  const readingAt = await page.evaluate(async () => {
    const main = document.querySelector('[data-app-scroll-region]');
    main.scrollTop = main.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return main.scrollTop;
  });
  if (readingAt === 0) {
    throw new Error('the entry no longer scrolls, so this flow would pass without testing anything');
  }

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.visibilityState;
  });
  await page.waitForSelector('[data-applock]');
  /* Nothing in the lock path navigates, and this is the half of D5 the app
     does honour: the way back is the screen you were on. */
  if (page.url() !== reading) throw new Error(`locking moved the URL: ${reading} -> ${page.url()}`);
  if (await page.locator('[data-screen-back]').count()) {
    throw new Error('the route is still mounted under the lock screen, so its queries are still running');
  }
  await sessionPassphrase();
  await page.waitForSelector('[data-screen-back]');
  const returnedTo = await page.evaluate(() => document.querySelector('[data-app-scroll-region]').scrollTop);
  if (returnedTo !== 0) throw new Error('unlocking landed part-way down the screen rather than at its top: ' + returnedTo);
  if (page.url() !== reading) throw new Error(`unlocking moved the URL: ${reading} -> ${page.url()}`);

  /* A draft typed before a lock is there after it.
     On the web the lock closes the database and lets go of the key, and
     unmounting the editor used to clear its encrypted mirror as if the
     person had left; the unlock reopens the journal and the remounted
     editor reads the mirror back. Cleared again afterwards, so the leave
     guard has nothing to hold the next navigation for. */
  await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
  await booted();
  const keptNote = 'Typed just before the lock, and still here after it.';
  await toTheRest();
  await page.locator('#ed-note').fill(keptNote);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.visibilityState;
  });
  await page.waitForSelector('[data-applock]');
  if (await page.locator('#ed-note').count()) throw new Error('the editor is still mounted under the lock screen');
  await sessionPassphrase();
  /* The remounted editor opens on its first step with the draft read back
     under it, so the note is one step on. */
  await toTheRest();
  await page.waitForFunction((text) => document.querySelector('#ed-note')?.value === text, keptNote, { timeout: 10000 }).catch(async () => {
    throw new Error('the draft did not come back after the unlock: ' + JSON.stringify(await page.locator('#ed-note').inputValue().catch(() => null)));
  });
  await toTheRest();
  await page.locator('#ed-note').fill('');

  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-settings-list]');

  await page.getByRole('button', { name: /Disguise/i }).click();
  await page.getByRole('switch', { name: 'Disguise app' }).click();
  await page.waitForFunction(() => document.title === 'Notes', null, { timeout: 8000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet-scrim]', { state: 'detached' });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete document.visibilityState;
  });
  await page.waitForSelector('[data-applock]');

  await page.locator('[data-forgot]').click();
  await page.locator('[data-confirm-reset]').click();
  /* The reset ends in a page load, and this page is already `ready` - so
     wait for the lock screen to go away with it, not for a boot state that
     is true before the wipe has even started. */
  await page.waitForSelector('[data-applock]', { state: 'detached', timeout: 60000 });
  await booted();
  if (await page.locator('[data-applock]').count()) throw new Error('still locked after the reset');
  const mirror = await page.evaluate(() => JSON.parse(localStorage.getItem('engender-boot-prefs') || '{}'));
  /* Not "the mirror is empty": the reload that finishes a reset boots, and
     boot writes the defaults back, so empty is never the resting state. What
     has to be gone is what was set before - and this flow left disguise on
     three lines up, which makes it the honest witness. */
  if (mirror.disguise !== false) {
    throw new Error('the pre-reset preferences survived the reset: ' + JSON.stringify(mirror));
  }
  /* Home rather than onboarding, because this is the demo build: an empty
     preference table is what makes it seed the persona, and the wipe left
     one. In a production build the first-run gate (flow 13) is what a
     wiped device meets instead. */
  await page.waitForSelector('[data-home-hello]');
  ok('lock on leave hides the fan and route, disguise remains, reset clears the gate');
} catch (e) { fail('lock on leave and reset', e); }
});

/* 19. the About screen shows the version the build was given.

   The literal is written twice on purpose: package.json's test:walkthrough
   builds under ENGENDER_VERSION=9.9.9-walkthrough, and this asks for
   that exact string back. Deriving it here - reading the environment, or
   calling the resolver - would make the assertion agree with itself and pass
   against a build that shipped anything at all. A version nobody can derive
   is the whole point, which is also why it is an obvious fake: this is the
   demo build, and it never ships. verify:build covers the other direction,
   where the version is the real one resolved from the checkout. */
await flow('the version the build was given', async () => {
try {
  await fresh('/settings');
  /* The About row is a ListRow now, whose own handle is data-list-row="about" rather than a
     settings-specific attribute. */
  await page.locator('[data-list-row="about"]').click();
  const shown = (await page.locator('[data-app-version]').innerText()).trim();
  if (shown !== '9.9.9-walkthrough') throw new Error(`About shows "${shown}"`);
  ok('About shows the exact version the build was given');
} catch (e) { fail('the version the build was given', e); }
});

/* 20. wrapped: the Home card, both presentations, the entry floor and the Settings toggle.

   Last, and after the reset in flow 18 has put the persona back, because it writes five
   backdated entries into last June. The persona only covers the last 150 days plus a sparse
   backfill of the year before last. So the year has entries and the flow adds a handful
   more to a known month.

   The floor is asserted against a completed period with too few entries before either
   presentation is checked. */
await flow('wrapped', async () => {
try {
  const lastJune = await page.evaluate(() => Math.floor(Date.UTC(new Date().getFullYear() - 1, 5, 10) / 86400000));
  for (let offset = 0; offset < 5; offset++) {
    await fresh(`/entry/new/${lastJune + offset}`);
    await page.locator(`[data-mood="${2 + (offset % 3)}"]`).click();
    await toTheRest();
    await page.locator('#ed-note').fill(`Last June, day ${offset + 1}`);
    await page.locator('[data-save]').click();
    // The editor lands on Home on every successful save.
    await page.waitForSelector('[data-home-hello]', { timeout: 10000 });
  }

  /* The yearly presentation: a cover, the year read month by month, and the
     figures as one run rather than the compact template's separate cards. */
  await fresh('/wrapped/year');
  if (await page.locator('[data-wrapped-thin]').count()) {
    throw new Error('the backfilled year should clear the entry floor');
  }
  await page.waitForSelector('[data-wrapped-cover-year]');
  const coverYear = (await page.locator('[data-wrapped-cover-year]').textContent())?.trim();
  const previousYear = await page.evaluate(() => String(new Date().getFullYear() - 1));
  if (coverYear !== previousYear) throw new Error('yearly wrapped cover shows ' + coverYear);
  /* Twelve month columns, each with a cell per day on mood's own ramp.
     Silent months still show their days. */
  const months = page.locator('[data-chart-card="wrapped-months"] [data-year-month]');
  if ((await months.count()) !== 12) {
    throw new Error('the year should read as twelve months, silent ones included');
  }
  const june = months.nth(5);
  if ((await june.locator('[data-year-cell]').count()) !== 30) {
    throw new Error('June should be thirty cells, one per day');
  }
  /* The five entries this flow wrote landed in June, and a day that carried a value is a
     shaded cell rather than an empty one. */
  if ((await june.locator('[data-year-cell]:not([data-year-step="0"])').count()) < 5) {
    throw new Error('the month the entries went into shaded no days');
  }
  /* No svg per day: the whole months card draws at most a handful. */
  const monthSvgs = await page.locator('[data-chart-card="wrapped-months"] svg').count();
  if (monthSvgs > 13) throw new Error(`the year draws ${monthSvgs} svgs; a face per day is back`);
  /* The year's figures come before the months (finding 7 of the audit). */
  const figuresTop = await page.locator('[data-wrapped-figure]').first().evaluate((el) => el.getBoundingClientRect().top);
  const monthsTop = await page.locator('[data-chart-card="wrapped-months"]').evaluate((el) => el.getBoundingClientRect().top);
  if (!(figuresTop < monthsTop)) throw new Error('the year still draws its grid before its figures');
  const yearCells = page.locator('[data-chart-card="wrapped-months"] [data-year-cell]');
  const dayCount = await page.evaluate(() => {
    const year = new Date().getFullYear() - 1;
    return (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 366 : 365;
  });
  if ((await yearCells.count()) !== dayCount) {
    throw new Error(`the year should be ${dayCount} cells, found ` + (await yearCells.count()));
  }
  if (!(await page.locator('[data-wrapped-figure]').count())) throw new Error('the year has no figures');
  /* Structurally distinct, not the compact template scaled up: the stat
     tiles and per-question cards belong to the other presentation. */
  if (await page.locator('[data-wrapped-stat]').count()) throw new Error('yearly wrapped reused the compact stat tiles');

  /* The monthly presentation, on the same data seam and deliberately
     unalike: stat tiles and a card per question, no cover. */
  await fresh('/wrapped/month');
  await page.waitForSelector('[data-wrapped-stats]');
  if ((await page.locator('[data-wrapped-stat]').count()) < 2) throw new Error('the compact template has no stat tiles');
  if (await page.locator('[data-wrapped-cover]').count()) throw new Error('monthly wrapped reused the yearly cover');
  if (await page.getByRole('button', { name: /share|export/i }).count()) throw new Error('wrapped is not view-only');

  /* All three cadences reachable without typing a URL: Home offers one, and
     the switcher is what makes the other two anything but orphans (SH-001). */
  const tabs = page.locator('[data-segmented="wrapped-cadences"] a');
  if ((await tabs.count()) !== 3) throw new Error('the cadence switcher offers ' + (await tabs.count()));
  await tabs.nth(2).click();
  await page.waitForSelector('[data-wrapped-cover-year]', { timeout: 15000 });
  const activeTab = await page
    .locator('[data-segmented="wrapped-cadences"] [aria-current="page"]')
    .getAttribute('href');
  if (activeTab !== '/wrapped/year') throw new Error('the switcher marks ' + activeTab + ' as current');

  for (const oldPath of ['/wrapped/range', '/wrapped/month/share', '/wrapped/nonsense']) {
    await fresh(oldPath);
    await page.waitForSelector('[data-error-screen="not-found"]');
  }

  /* The Look back door offers exactly one card, for whichever cadence is freshest today,
     and it links to that cadence's screen. */
  await fresh('/stats');
  const card = page.locator('[data-wrapped-card]');
  if ((await card.count()) !== 1) throw new Error('Look back should offer one wrapped card, found ' + (await card.count()));
  const href = await card.getAttribute('href');
  if (!/^\/wrapped\/(week|month|year)$/.test(href ?? '')) throw new Error('the card links to ' + href);
  await card.click();
  await page.waitForSelector('[data-wrapped-title], [data-wrapped-cover-year]');

  /* The toggle turns the feature off rather than hiding the card: Home stops offering it,
     and the screen itself says so instead of rendering a wrapped nobody asked to keep
     computing. The toggle lives on the merged unprompted-registry screen, one row down from
     Settings, in the Home column. */
  await fresh('/settings');
  if (await page.locator('[data-live-tile="wrapped"]').count()) {
    throw new Error('the wrapped toggle is still on the Tracking card');
  }
  await page.locator('[data-list-row="notifications"]').click();
  await page.waitForSelector('[data-live-tile="wrapped"]');
  await page.locator('[data-live-tile="wrapped"]').getByRole('switch').click();
  await fresh('/stats');
  if (await page.locator('[data-wrapped-card]').count()) throw new Error('the card survived the toggle');
  /* With Wrapped off, Look back names it nowhere, and the off notice opens the screen the
     switch is on. */
  if (await page.locator('a[href^="/wrapped"]').count()) throw new Error('Look back kept a Wrapped link with Wrapped off');
  await fresh('/wrapped/week');
  if (await page.locator('[data-wrapped-stats], [data-wrapped-cover]').count()) {
    throw new Error('a wrapped still rendered with the feature turned off');
  }
  if (!(await page.locator('[data-notice-title]').count())) throw new Error('the off state explains nothing');
  const offAction = await page.locator('[data-notice="wrapped-off"] [data-notice-action]').getAttribute('href');
  if (offAction !== '/settings/notifications') throw new Error('the off notice opens ' + offAction);

  await fresh('/settings');
  await page.locator('[data-list-row="notifications"]').click();
  await page.waitForSelector('[data-live-tile="wrapped"]');
  await page.locator('[data-live-tile="wrapped"]').getByRole('switch').click();
  await fresh('/stats');
  if (!(await page.locator('[data-wrapped-card]').count())) throw new Error('the card did not come back');
  ok('wrapped: the Look back card, both presentations, the entry floor and the toggle');
} catch (e) { fail('wrapped', e); }
});

/* 21. Check all seven built-in categories, the help text that distinguishes
   social and societal, and built-in hiding. Euphoria tags stay selectable
   beside a dysphoria type on the same entry. */
await flow('typed dysphoria and euphoria logging', async () => {
try {
  await fresh('/entry/new/today');
  await page.locator('[data-mood="3"]').click();
  await openSection('tags');
  const dysphoriaGroup = page.locator('[data-tag-group="dysphoria_type"]');
  await dysphoriaGroup.waitFor();
  const labels = (await dysphoriaGroup.locator('[data-tag]').allTextContents()).map((t) => t.trim());
  const expected = ['physical', 'biochemical', 'social', 'societal', 'sexual', 'presentational', 'existential'];
  if (JSON.stringify(labels) !== JSON.stringify(expected)) {
    throw new Error('dysphoria type chips read: ' + JSON.stringify(labels));
  }

  await page.locator('[data-tag-info="dt-societal"]').click();
  await page.waitForSelector('[role="dialog"]');
  const societalBody = (await page.locator('[role="dialog"] p').textContent())?.trim() ?? '';
  if (!/society/i.test(societalBody)) throw new Error('societal description read: ' + societalBody);
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role="dialog"]', { state: 'detached' });

  await page.locator('[data-tag-info="dt-social"]').click();
  await page.waitForSelector('[role="dialog"]');
  const socialBody = (await page.locator('[role="dialog"] p').textContent())?.trim() ?? '';
  if (socialBody === societalBody) throw new Error('social and societal show the same description');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role="dialog"]', { state: 'detached' });

  /* Picking a dysphoria type and the euphoria tag leaves both selected -
     the euphoria capture is not tied to, or cleared by, picking a type
     (ticket scope: "usable independently of any dysphoria type tag, on the
     same entry or a different one"). */
  await page.locator('[data-tag="dt-physical"]').click();
  await page.locator('[data-tag="g-euphoria"]').click();
  if ((await page.locator('[data-tag="dt-physical"]').getAttribute('aria-pressed')) !== 'true') {
    throw new Error('physical dysphoria type was deselected by picking euphoria');
  }
  if ((await page.locator('[data-tag="g-euphoria"]').getAttribute('aria-pressed')) !== 'true') {
    throw new Error('euphoria did not select');
  }
  await toTheRest();
  await page.locator('#ed-note').fill('Playwright: physical and euphoria together.');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');

  /* Built-in groups render behind a closed <details> now, so
     the hide button has no box until its group's own summary opens it -
     same as a person would have to tap it first. Hiding used to close the
     group right back up: the write reruns the query that supplies each
     group's data, and `open` was reapplied from that data on every render
     instead of tracking the person's own toggle. The check after the click
     is that regression's own seam - it fails on the code before this
     ticket's fix and passes after. */
  await page.goto(BASE + '/settings/tags', { waitUntil: 'networkidle' });
  await page.locator('[data-tag-group="dysphoria_type"] [data-disclosure-toggle]').click();
  await page.locator('[data-tag-hide="dt-existential"]').click();
  const groupStillOpen =
    (await page.locator('[data-tag-group="dysphoria_type"] [data-disclosure-toggle]').getAttribute('aria-expanded')) === 'true';
  if (!groupStillOpen) throw new Error('hiding a tag closed its own still-open group');

  const unusedPastDay = await page.evaluate(() => {
    const d = new Date();
    return Math.floor(Date.UTC(d.getFullYear() - 2, 0, 1) / 86400000);
  });
  await page.goto(BASE + `/entry/new/${unusedPastDay}`, { waitUntil: 'networkidle' });
  await booted();
  await openSection('tags');
  const afterHide = (await dysphoriaGroup.locator('[data-tag]').allTextContents()).map((t) => t.trim());
  if (afterHide.includes('existential')) throw new Error('hidden dysphoria type still offered');
  if (afterHide.length !== 6) throw new Error('hiding one type should leave six, found ' + afterHide.length);

  await page.goto(BASE + '/settings/tags', { waitUntil: 'networkidle' });
  await page.locator('[data-tag-group="dysphoria_type"] [data-disclosure-toggle]').click();
  await page.locator('[data-tag-hide="dt-existential"]').click();

  ok('dysphoria type: seven categories, per-type descriptions, hide mechanics, euphoria stays independent');
} catch (e) { fail('typed dysphoria and euphoria logging', e); }
});

/* 22. on-this-day: the absolute good-day rule, the Home card, and the Settings toggle -
   independent of wrapped's own.

   The six-month lookback is where this flow writes: the demo persona only seeds the last
   150 days (persona.ts), so ~182 days back is guaranteed empty before this flow touches it,
   and asserting on that one lookback's heading text ("Six months ago") isolates the check
   from whatever the persona and flow 20's manual June entries happen to do at the month and
   year marks. Never run as part of the implementation loop, per flow above: append here,
   run `npx svelte-kit sync` first. */
await flow('on-this-day', async () => {
try {
  await fresh('/on-this-day');
  if (!(await page.locator('[data-screen-title="on-this-day"]').count())) {
    throw new Error('the route did not render');
  }

  // Same clamped "N calendar months back" arithmetic as epochDayMonthsAgo
  // (src/lib/data/epochDay.ts), duplicated here rather than imported: this
  // script is plain Node ESM with no TS loader.
  const sixMonthsAgo = await page.evaluate(() => {
    const today = new Date();
    const totalMonths = today.getFullYear() * 12 + today.getMonth() - 6;
    const year = Math.floor(totalMonths / 12);
    const month = ((totalMonths % 12) + 12) % 12;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const day = Math.min(today.getDate(), daysInMonth);
    return Math.floor(Date.UTC(year, month, day) / 86400000);
  });

  // A low mood with no euphoria capture: below the good-day bar, so this
  // day must not surface, not even as its own section.
  await fresh(`/entry/new/${sixMonthsAgo}`);
  await page.locator('[data-mood="1"]').click();
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-hello]', { timeout: 10000 });

  await fresh('/on-this-day');
  if (await page.locator('[data-lookback="sixMonths"]').count()) {
    throw new Error('a day below the good-day bar surfaced anyway');
  }

  // The euphoria capture on a second entry the same day is enough on its
  // own, regardless of the day's mood average.
  await fresh(`/entry/new/${sixMonthsAgo}`);
  await page.locator('[data-mood="1"]').click();
  await openSection('tags');
  await page.locator('[data-tag="g-euphoria"]').click();
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-hello]', { timeout: 10000 });

  await fresh('/on-this-day');
  const sixMonthSection = page.locator('[data-lookback="sixMonths"]');
  if (!(await sixMonthSection.count())) throw new Error('a euphoria capture should have qualified this day');
  /* Spec 05: the entries themselves, not a count of them, and each one
     opens where every other drawing of an entry opens. */
  const resurfaced = sixMonthSection.locator('[data-entry-card]');
  if (!(await resurfaced.count())) throw new Error('a resurfaced day shows no entries');
  const opens = await resurfaced.first().getAttribute('href');
  if (!/^\/entry\/\d+(\?from=[^&]+)?$/.test(opens ?? '')) throw new Error('a resurfaced entry opens ' + opens);
  if (await sixMonthSection.locator('[data-chart="area"]').count()) {
    throw new Error('the chart that cannot draw over one day is back');
  }

  /* The card draws on the Look back door. */
  await fresh('/stats');
  const hadWrappedCard = await page.locator('[data-wrapped-card]').count();
  const card = page.locator('[data-on-this-day-card]');
  if ((await card.count()) !== 1) throw new Error('Look back should offer the on-this-day card now, found ' + (await card.count()));
  /* The tile opens the day in place under the pair:
     the block discloses on the door, and the URL stays. */
  await card.click();
  await page.waitForSelector('[data-lookback-day] [data-lookback]');
  if (!page.url().endsWith('/stats')) throw new Error('opening on-this-day left the door for ' + page.url());
  /* The separate route still answers. */
  await fresh('/on-this-day');
  await page.waitForSelector('[data-lookback]');

  /* The toggle turns the feature off entirely, and leaves wrapped's own toggle and card
     untouched (CONTEXT/ticket scope: independent toggles). It lives on the merged
     unprompted-registry screen, in the Home column. */
  await fresh('/settings');
  await page.locator('[data-list-row="notifications"]').click();
  await page.waitForSelector('[data-live-tile="on-this-day"]');
  await page.locator('[data-live-tile="on-this-day"]').getByRole('switch').click();
  await fresh('/stats');
  if (await page.locator('[data-on-this-day-card]').count()) throw new Error('the card survived the toggle');
  if ((await page.locator('[data-wrapped-card]').count()) !== hadWrappedCard) {
    throw new Error("turning on-this-day off changed wrapped's own card");
  }
  await fresh('/on-this-day');
  if (await page.locator('[data-lookback]').count()) {
    throw new Error('on-this-day still rendered a day with the feature turned off');
  }
  if (!(await page.locator('[data-notice-title]').count())) throw new Error('the off state explains nothing');

  await fresh('/settings');
  await page.locator('[data-list-row="notifications"]').click();
  await page.waitForSelector('[data-live-tile="on-this-day"]');
  await page.locator('[data-live-tile="on-this-day"]').getByRole('switch').click();
  await fresh('/stats');
  if (!(await page.locator('[data-on-this-day-card]').count())) throw new Error('the card did not come back');

  ok('on-this-day: the good-day rule, the Home card, and its own Settings toggle');
} catch (e) { fail('on-this-day', e); }
});

/* 23. an unsaved entry survives Android killing the backgrounded process,
   not only a same-process app-switcher round trip. A full page
   reload discards every JS heap the same way process death does, while
   localStorage - the mirror EntryEditor.svelte writes to on every change -
   survives on disk either way, so this is the closest a desktop browser
   gets to proving it. */
await flow('background/process-death draft restore', async () => {
try {
  await fresh('/entry/new/today');
  await page.locator('[data-mood="4"]').click();
  /* The mirror is ciphertext under the session data key now,
     so what can be read from outside the app is that a value was written and
     that the note is not sitting in it. Taken away first, or the mood click's
     own write would satisfy the wait and the reload could beat the note into
     storage. That the mirror still carries this draft is what the reload
     below proves, which was always the point of the flow. */
  await page.evaluate(() => localStorage.removeItem('engender-entry-draft'));
  await toTheRest();
  await page.locator('#ed-note').fill('Killed mid-edit by Playwright.');
  await page.waitForFunction(() => {
    const raw = localStorage.getItem('engender-entry-draft');
    return !!raw && !raw.includes('Killed mid-edit');
  });

  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await toTheRest();
  const restoredNote = await page.locator('#ed-note').inputValue();
  if (restoredNote !== 'Killed mid-edit by Playwright.') {
    throw new Error(`note lost across reload: "${restoredNote}"`);
  }
  // The face is on the first step, a few steps back, and the note is kept on the way.
  await toEntryStepWith(page, '[data-entry-step="today"] [data-mood="4"][aria-checked="true"]');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');
  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-entry-note]');
  const saved = await page.locator('[data-entry-card] [data-entry-note]').allTextContents();
  if (!saved.some((note) => note.includes('Killed mid-edit'))) throw new Error('the resumed draft did not save');

  /* Saving unmounts the editor, which clears the mirror (onDestroy), so a
     later, unrelated new entry must not inherit anything from this one. */
  await fresh('/entry/new/today');
  await toTheRest();
  const leftover = await page.locator('#ed-note').inputValue();
  if (leftover) throw new Error(`a saved draft leaked into a fresh editor: "${leftover}"`);
  ok('an unsaved entry survives a killed process and does not leak into the next one');
} catch (e) { fail('background/process-death draft restore', e); }
});

/* 23b. the other half of backgrounding and returning without the process ever dying (home
   button, app switcher) must not touch an in-progress edit either. Unlike flow 20, this
   never reloads or navigates, so the editor component itself never unmounts - firing the
   same visibility events Android does is only worth asserting because it proves nothing
   here mistakes "hidden" for "gone" and clears the draft early. */
await flow('same-process background/resume', async () => {
try {
  await fresh('/entry/new/today');
  await page.locator('[data-mood="3"]').click();
  await toTheRest();
  await page.locator('#ed-note').fill('Backgrounded but never killed.');

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide', { persisted: true }));
  });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow', { persisted: true }));
  });

  await toTheRest();
  const note = await page.locator('#ed-note').inputValue();
  if (note !== 'Backgrounded but never killed.') throw new Error(`note changed across backgrounding: "${note}"`);
  await toEntryStepWith(page, '[data-entry-step="today"] [data-mood="3"][aria-checked="true"]');
  ok('backgrounding and returning in the same process leaves an unsaved edit untouched');
} catch (e) { fail('same-process background/resume', e); }
});

/* 24. a mood-only quick log saves and lands back on Today with no follow-up sheet, and the
   saved entry carries no scale value. */
await flow('quick log saves without a follow-up sheet', async () => {
try {
  await fresh('/');
  await page.locator('[data-mood="4"]').click();
  await toTheRest();
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-log]');
  if (new URL(page.url()).search !== '') throw new Error('the save landed on ' + page.url());
  if (await page.locator('[data-sheet]').count()) {
    throw new Error('a sheet opened after a mood-only save');
  }

  await openNewestEntry();
  await page.waitForSelector('[data-dim-value]');
  const values = await page.locator('[data-dim-value]').allTextContents();
  if (values.some((v) => Number.isFinite(Number(v.trim())))) {
    throw new Error('a mood-only quick log wrote a scale value: ' + JSON.stringify(values));
  }
  ok('a mood-only quick log lands on Today with no follow-up sheet and no scale value');
} catch (e) { fail('quick log saves without a follow-up sheet', e); }
});

/* 25. Compare two periods on the same screen. the screen opens on a result (the last 30
   days against the 30 before), and each side's period is picked in one sheet: presets,
   eras, or a custom range whose two fields keep the ids the old pickers had. */
async function pickCompareRange(side, start, end) {
  await page.locator(`[data-compare-pick="${side}"]`).click();
  await page.waitForSelector(`[data-compare-sheet="${side}"]`);
  await fillDate(page, `[data-compare-sheet="${side}"] [data-compare-field="start"]`, start);
  await fillDate(page, `[data-compare-sheet="${side}"] [data-compare-field="end"]`, end);
  await page.locator('[data-compare-custom-apply]').click();
  await page.waitForSelector('[data-compare-sheet]', { state: 'detached' });
}
/* Every figure's numbers, side A's first: the entry counts, then each
   scale's note ("A: 3,4 · B: 3,1"). */
async function compareNumbers() {
  await page.waitForSelector('[data-compare-headline]');
  const entries = (await page.locator('[data-compare-entries]').innerText()).match(/\d+/g) ?? [];
  const notes = await page.locator('[data-compare-figure="scales"] [data-paired-note]').allTextContents();
  return { entries, notes };
}

await flow('compare two periods', async () => {
try {
  await fresh('/compare');
  const { aStart, aEnd, bStart, bEnd } = await page.evaluate(() => {
    const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = new Date();
    const daysAgo = (n) => {
      const d = new Date(today);
      d.setDate(d.getDate() - n);
      return d;
    };
    return { aStart: fmt(daysAgo(29)), aEnd: fmt(today), bStart: fmt(daysAgo(59)), bEnd: fmt(daysAgo(30)) };
  });

  // The default already is these two periods; picking them by hand has to
  // read the same numbers back.
  const byDefault = await compareNumbers();
  await pickCompareRange('a', aStart, aEnd);
  await pickCompareRange('b', bStart, bEnd);
  const byHand = await compareNumbers();
  if (JSON.stringify(byDefault) !== JSON.stringify(byHand)) {
    throw new Error(`the default periods and the same periods picked by hand read differently: ${JSON.stringify(byDefault)} vs ${JSON.stringify(byHand)}`);
  }
  if (byHand.entries.length !== 2 || byHand.entries.includes('0')) {
    throw new Error('one of the two periods had no entries: ' + JSON.stringify(byHand.entries));
  }
  if (await page.locator('table, [role="table"]').count()) throw new Error('the result is still a table');
  if (await page.getByRole('button', { name: /share|export/i }).count()) throw new Error('compare is not view-only');
  ok('compare opens on a result, and two hand-picked periods read the same figures as the default ones');
} catch (e) { fail('compare two periods', e); }
});

/* The Polish set of steps, added from the header's add sheet and removed from its group's
   menu. The list of sets is a stored preference, so it outlives fresh(); every roadmap flow
   sets the state it needs rather than inheriting the last one. */
async function polishSteps(on) {
  await page.locator('[data-add]').waitFor();
  /* The list is held until its reads answer; asking before that reads every set as missing. */
  await page.locator('[data-add-category]').waitFor();
  const added = (await page.locator('[data-roadmap-legal]').count()) > 0;
  if (added !== on) {
    if (on) {
      await page.locator('[data-add]').click();
      await page.locator('[data-add-set="pl"]').click();
    } else {
      await page.locator('[data-set-menu="pl"]').click();
      await page.locator('[data-remove-set="pl"]').click();
    }
    await page.waitForFunction(() => document.querySelectorAll('[data-sheet]').length === 0);
  }
  /* And past the disclosure: the 23 rows stay in the DOM for the length of
     the closing travel, so a count taken straight after the tap still sees
     them. */
  await page.waitForFunction(
    (want) => (document.querySelectorAll('[data-goal^="pl-"]').length > 0) === want && document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState !== 'running'),
    on
  );
}

/* Flow: the transition roadmap. Acceptance boxes that need a real browser rather than a
   unit test: that the English app shows no Polish step until the switch is turned on, that
   a status survives a reload, and that a bundled country pack makes no network request at
   all. The request log is armed only around the ticking, after the reload has finished, so
   what it asserts is exact - zero requests of any origin, not just none off-origin. Boot's
   own document, modules and SQLite wasm are all behind it by then. */
await flow('transition roadmap tri-state', async () => {
try {
  await fresh('/transition/roadmap');
  await page.waitForSelector('[data-add]');
  await polishSteps(false);

  // The Polish set is added in no language until somebody adds it, and there are no switch rows.
  if (await page.locator('[role="switch"]').count()) throw new Error('Transition steps still draws switch rows');
  if (await page.locator('[data-goal^="pl-"]').count()) throw new Error('a Polish step shows with the set not added');
  if (await page.locator('[data-roadmap-pack-toggle]').count()) throw new Error('the Polish pack details show with the set not added');

  await polishSteps(true);

  // Collapsed the pack's own caveat behind this toggle
  // closed by default - the two checks below read what it discloses.
  await page.locator('[data-roadmap-pack-toggle]').click();
  await page.waitForSelector('[data-roadmap-pack-details]');
  if (!(await page.getByText(/III CZP 20\/26/).count())) throw new Error('the unsettled-law caveat is not shown'); // text-under-test: the caveat itself
  if (!(await page.getByText(/checked against its sources/i).count())) throw new Error('the review date is not shown'); // text-under-test: the review note itself

  const boxes = page.locator('[data-goal^="pl-"]');
  const before = await boxes.count();
  if (before !== 17) throw new Error('the Polish pack rendered ' + before + ' goals, not the 17 legal steps');
  // The post-ruling offices are institutions now.
  if ((await page.locator('[data-institution^="pl-legal-"]').count()) !== 8) throw new Error('the eight institutions do not show');
  if (await page.locator('[data-goal^="pl-social-"], [data-goal^="pl-medical-"], [data-goal^="pl-presentational-"]').count()) {
    throw new Error('a cut track still shows a step');
  }
  if (!/steps? left/.test(await page.locator('[data-set-heading="pl"]').innerText())) {
    throw new Error('the roadmap has no remaining-step context');
  }

  await page.locator('[data-open-goal="pl-legal-written-reasons"]').click();
  await page.waitForSelector('[data-goal-sheet-status]');
  await page.keyboard.press('Escape');

  const target = page.locator('[data-goal="pl-legal-written-reasons"]');
  await target.click(); // unchecked -> checked
  await page.waitForFunction(() => document.querySelectorAll('[data-goal][data-status="checked"]').length === 1);

  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-goal][data-status="checked"]');
  const stillChecked = await page.locator('[data-goal][data-status="checked"]').count();
  if (stillChecked !== 1) throw new Error('after a reload ' + stillChecked + ' goals read as checked');

  /* Every other goal is untouched by that one status: they are
     independently checkable, not a run that fills in behind the
     furthest one. */
  const after = await boxes.count();
  if (after !== before) throw new Error('the goal count changed from ' + before + ' to ' + after);

  /* A font file is not a call the roadmap makes. The legal track's Polish names are the
     first text on the page that needs nunito-latin-ext, and this runner loads the shipped
     document with its no-cache headers (as nginx serves /fonts/), so after the reload the
     browser asks for the file again instead of reusing it silently. */
  const requested = [];
  page.on('request', (request) => {
    if (!new URL(request.url()).pathname.startsWith('/fonts/')) requested.push(request.url());
  });

  const target2 = page.locator('[data-goal="pl-legal-written-reasons"]');
  await target2.click(); // checked -> not-my-path
  await page.waitForFunction(
    () => document.querySelector('[data-goal="pl-legal-written-reasons"]')?.getAttribute('data-status') === 'not-my-path'
  );
  if (await page.locator('[data-goal][data-status="checked"]').count()) {
    throw new Error('not-my-path still reads as checked');
  }

  await target2.click(); // not-my-path -> unchecked, leaving zero checked
  await page.waitForFunction(() => document.querySelectorAll('[data-goal][data-status="checked"]').length === 0);
  await page.locator('[data-goal^="pl-"]').last().click(); // a different goal, unchecked -> checked
  await page.waitForFunction(() => document.querySelectorAll('[data-goal][data-status="checked"]').length === 1);
  if (requested.length) throw new Error('the roadmap made requests: ' + JSON.stringify(requested.slice(0, 4)));

  // A tick ticks and offers nothing: no sheet comes up over the list.
  await page.waitForTimeout(500);
  if (await page.locator('[data-sheet]').count()) throw new Error('ticking a step opened a sheet');

  // Off again: the steps leave, and their ticks wait underneath.
  await polishSteps(false);
  await polishSteps(true);
  await page.waitForFunction(() => document.querySelectorAll('[data-goal][data-status="checked"]').length === 1);
  ok('the English roadmap hides the Polish steps until switched on, then cycles a goal through checked, not-my-path and unchecked, offline, and remembers it across a reload');
} catch (e) { fail('transition roadmap tri-state', e); }
});

/* Flow: sets of steps. The Social set is there by default and the Polish one is not; "Add a
   set of steps" lists only what is not added; removing a set and adding it back brings back
   its ticks; a country set opens with its provenance row; and the sets outlive a reload. */
await flow('transition roadmap sets of steps', async () => {
try {
  await fresh('/transition/roadmap');
  await page.locator('[data-add]').waitFor();
  await polishSteps(false);
  if (!(await page.locator('[data-roadmap-social]').count())) throw new Error('the Social set is not there by default');
  await page.locator('[data-add]').click();
  await page.locator('[data-add-set="pl"]').waitFor();
  if (await page.locator('[data-add-set="social"]').count()) throw new Error('an added set is offered again');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('[data-sheet]').length === 0);

  const family = page.locator('[data-goal="social-family"]');
  if ((await family.getAttribute('data-status')) !== 'checked') await family.click();
  await page.waitForFunction(() => document.querySelector('[data-goal="social-family"]')?.getAttribute('data-status') === 'checked');
  await page.locator('[data-set-menu="social"]').click();
  await page.locator('[data-remove-set="social"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-roadmap-social]') && document.querySelectorAll('[data-sheet]').length === 0);
  // Removing says so, and its Undo brings the set back with its ticks.
  /* The newest removal's toast: ids only grow, and the stack does not keep DOM order. */
  const removedId = await page.evaluate(() => Math.max(...[...document.querySelectorAll('[data-toast-kind="set-removed"]')].map((el) => Number(el.getAttribute('data-toast-id')))));
  await page.locator(`[data-toast-id="${removedId}"] [data-toast-action]`).click();
  await page.waitForFunction(() => document.querySelector('[data-goal="social-family"]')?.getAttribute('data-status') === 'checked');
  await page.locator('[data-set-menu="social"]').click();
  await page.locator('[data-remove-set="social"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-roadmap-social]') && document.querySelectorAll('[data-sheet]').length === 0);
  // With no set and no category of their own, the screen says where the steps went.
  if (!(await page.locator('[data-roadmap-category]').count())) await page.locator('[data-roadmap-empty]').waitFor();
  await page.locator('[data-add]').click();
  await page.locator('[data-add-set="social"]').click();
  await page.waitForFunction(() => document.querySelector('[data-goal="social-family"]')?.getAttribute('data-status') === 'checked');
  await page.waitForFunction(() => !document.querySelector('[data-roadmap-empty]'));

  await polishSteps(true);
  const order = await page.evaluate(() => {
    const legal = document.querySelector('[data-roadmap-legal]');
    const toggle = legal?.querySelector('[data-roadmap-pack-toggle]');
    const firstStep = legal?.querySelector('[data-goal^="pl-"]');
    return !!toggle && !!firstStep && !!(toggle.compareDocumentPosition(firstStep) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  if (!order) throw new Error('the Polish set does not open with its provenance row');
  await page.locator('[data-add]').click();
  await page.locator('[data-sheet]').waitFor();
  if (await page.locator('[data-add-set]').count()) throw new Error('the add sheet offers a set that is added');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('[data-sheet]').length === 0);
  /* A closed sheet takes back its history entry a moment after it leaves, and a reload
     started during that step back never starts at all. There is no event for it to end on. */
  await page.waitForTimeout(800);

  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-roadmap-legal]').waitFor();
  await page.locator('[data-roadmap-social]').waitFor();
  await polishSteps(false);
  ok('sets of steps add and remove from the screen, keep their ticks, open the Polish set with its provenance, and outlive a reload');
} catch (e) { fail('transition roadmap sets of steps', e); }
});

/* Custom goals in categories of the person's own. With the Polish steps off - an English
   install's default - the roadmap still lets somebody make a category, add a goal to it
   that appends to the end of that category and ticks through the same tri-state a bundled
   goal does, rename the category and delete it with its goal. Scoped to this goal's own
   data-status rather than a global checked count: the tri-state flow above leaves one
   bundled goal checked in this same browser session, since fresh() only clears localStorage
   and never the journal itself. */
await flow('transition roadmap own category', async () => {
try {
  await fresh('/transition/roadmap');
  await polishSteps(false);

  await page.locator('[data-add-category]').click();
  await page.getByPlaceholder('Coming out, wardrobe, work').fill('Coming out');
  await page.locator('[data-save-new-category]').click();
  const section = page.locator('[data-roadmap-category]').filter({ has: page.locator('h2', { hasText: 'Coming out' }) }); // text-under-test: the name I just typed
  await section.waitFor();
  const categoryId = await section.getAttribute('data-roadmap-category');

  for (const text of ['Tell my sister', 'Tell my manager']) {
    await section.locator(`[data-add-goal="${categoryId}"]`).click();
    await page.getByPlaceholder('Your step').fill(text);
    await page.getByRole('button', { name: 'Add step' }).click();
    await section.locator('[data-goal]').filter({ hasText: text }).waitFor(); // text-under-test: the goal I just typed
    await page.waitForFunction(() => document.querySelectorAll('[data-sheet]').length === 0);
  }
  const ids = await section.locator('[data-goal]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-goal')));
  const lastRow = section.locator('[data-goal]').filter({ hasText: 'Tell my manager' }); // text-under-test: fixture text typed above
  const customGoalId = await lastRow.getAttribute('data-goal');
  if (ids.length !== 2 || ids[1] !== customGoalId) throw new Error('the goals did not append in order inside their category: ' + JSON.stringify(ids));

  await lastRow.click(); // unchecked -> checked
  await page.waitForFunction(
    (id) => document.querySelector(`[data-goal="${id}"]`)?.getAttribute('data-status') === 'checked',
    customGoalId
  );

  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector(`[data-goal="${customGoalId}"]`);
  const afterReload = await page.locator(`[data-goal="${customGoalId}"]`).getAttribute('data-status');
  if (afterReload !== 'checked') throw new Error('the goal did not survive a reload, checked');
  if (await page.locator('[data-goal^="pl-"]').count()) throw new Error('a Polish step shows with the switch off');

  // Renamed in its own sheet, and the heading follows.
  await page.locator(`[data-edit-category="${categoryId}"]`).click();
  await page.locator('#category-name').fill('Coming out at work');
  await page.locator('[data-save-category]').click();
  await page.waitForFunction(
    (id) => document.querySelector(`[data-roadmap-category="${id}"] h2`)?.textContent?.trim() === 'Coming out at work',
    categoryId
  );

  // Deleted with its two goals, after a confirmation that counts them.
  await page.waitForFunction(() => document.querySelectorAll('[data-sheet]').length === 0);
  await page.locator(`[data-edit-category="${categoryId}"]`).click();
  await page.locator('[data-delete-category]').click();
  const confirm = page.locator('[data-confirm-delete-category]');
  if ((await confirm.getAttribute('data-goals')) !== '2') throw new Error('the delete confirmation does not count the two goals');
  await confirm.click();
  await page.waitForFunction(
    (id) => !document.querySelector(`[data-roadmap-category="${id}"]`) && !document.querySelector(`[data-goal="${id}"]`),
    categoryId
  );
  if (await page.locator(`[data-goal="${customGoalId}"]`).count()) throw new Error('a goal outlived its category');

  ok('with the Polish steps off, a category of my own takes goals that append in order and tick, survives a reload, renames, and deletes with its goals');
} catch (e) { fail('transition roadmap own category', e); }
});

/* Flow: a step and its milestone, made by hand. The step's sheet opens the milestone form
   in the step's name and today's date, saving links the two, and back on the step its
   sheet shows the milestone instead of the button. Then the one template tied to a step
   asks before ticking it. */
await flow('transition roadmap step to milestone', async () => {
try {
  await fresh('/transition/roadmap');
  await polishSteps(true);
  await page.locator('[data-open-goal="pl-legal-written-reasons"]').click();
  const add = page.locator('[data-add-step-milestone="pl-legal-written-reasons"]');
  await add.waitFor();
  const stepTitle = (await page.locator('[data-sheet] h3').innerText()).trim();
  await add.click();
  await page.locator('#ms-name').waitFor();
  if ((await page.locator('#ms-name').inputValue()) !== stepTitle) throw new Error('the milestone form is not named after the step');
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  if ((await page.locator('[name="ms-date"]').getAttribute('data-date-value')) !== today) throw new Error('the milestone form is not dated today');
  await page.locator('[data-save-milestone]').click();
  await page.waitForFunction(() => !document.querySelector('#ms-name'));
  await page.locator('[data-source-return]').click();
  await page.locator('[data-goal-milestone]').waitFor();
  if (await page.locator('[data-add-step-milestone]').count()) throw new Error('a step with its milestone still offers to add one');
  if (!(await page.locator('[data-goal-milestone]').innerText()).includes(stepTitle)) throw new Error('the step sheet does not name its milestone');

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelectorAll('[data-sheet]').length === 0);
  await page.locator('[data-to-milestones]').click();
  await page.locator('[data-add]').click();
  await page.locator('[data-template="name_change"]').click();
  // The save's own "Saved." waits for the answer rather than covering the question.
  await page.waitForFunction(() => !document.querySelector('[data-toast]'), null, { timeout: 10000 });
  await page.locator('[data-save-milestone]').click();
  await page.locator('[data-confirm-step-tick]').waitFor();
  if (await page.locator('[data-toast]').count()) throw new Error('a toast is up over the tick question');
  await page.locator('[data-confirm-step-tick]').click();
  await page.locator('[data-toast]').first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-sheet]').length === 0);
  await page.locator('[data-to-steps]').click();
  await page.waitForFunction(() => document.querySelector('[data-goal="pl-legal-name-usc"]')?.getAttribute('data-status') === 'checked');

  // Ticked now, so a second name change milestone asks nothing.
  await page.locator('[data-to-milestones]').click();
  await page.locator('[data-add]').click();
  await page.locator('[data-template="name_change"]').click();
  await page.locator('[data-save-milestone]').click();
  await page.waitForFunction(() => !document.querySelector('#ms-name'));
  await page.waitForTimeout(500);
  if (await page.locator('[data-confirm-step-tick]').count()) throw new Error('a ticked step was offered again');

  // A tick opens nothing, and its toast carries the way to the form while the step has no milestone.
  await page.locator('[data-to-steps]').click();
  await page.locator('[data-goal="pl-legal-court-fee"]').click();
  await page.locator('[data-toast] [data-toast-action]').last().click();
  await page.waitForURL(/[?&]step=pl-legal-court-fee/);
  await page.locator('#ms-name').waitFor();
  ok('a step makes its milestone through the milestone form and shows it after, and the name change template ticks its step only on Tick');
} catch (e) { fail('transition roadmap step to milestone', e); }
});

/* 27. the journal book: what the inclusion picker says
   is what the pages hold, and the print layout is many sheets rather than
   one. The second half is the part no unit test can reach - the app shell
   is a fixed-height frame with one scrolling region, so before the print
   rules in app.css the document laid out to exactly one viewport and every
   page after the first was silently dropped. */
await flow('journal book', async () => {
try {
  await fresh('/settings/journal-book');
  /* Earlier reset and import flows can leave this shared journal empty.
     The print check needs enough entries to span more than one page. */
  await page.click('[data-reset-demo]');
  await page.waitForSelector('[data-demo-busy]', { timeout: 5000 });
  await page.waitForSelector('[data-demo-busy]', { state: 'detached', timeout: 60000 });
  await page.goto(BASE + '/settings/journal-book', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-book-preview-toggle]').click();
  await page.waitForSelector('[data-book-entry]');
  /* By part, not by position: the picker's order is a list in journalBook.ts and gripping
     nth() would silently assert the wrong switch the day that list is reordered. */
  const part = (key) => page.locator(`[data-inclusion="${key}"] [role="switch"]`);

  if (await page.locator('[data-book-opening]').count()) throw new Error('the opening page is on before anyone asks for it');
  await part('openingPage').click();
  await page.waitForSelector('[data-book-opening] [data-wrapped-card-art]');

  await part('entries').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-book-entry]').length === 0);
  if ((await part('photos').getAttribute('aria-checked')) !== 'false') {
    throw new Error('photos stayed ticked with no entries to sit under');
  }

  await part('entries').click();
  await page.waitForSelector('[data-book-entry]');

  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.waitForFunction(() => document.querySelectorAll('[data-book-entry]').length > 25);
  await page.emulateMedia({ media: 'print' });
  if (await page.locator('[data-book-inclusion]').isVisible()) throw new Error('the inclusion picker prints');
  if (await page.locator('[data-app-nav]').isVisible()) throw new Error('the navigation bar prints');
  const sheets = await page.evaluate(() => document.documentElement.scrollHeight / window.innerHeight);
  if (sheets < 2) throw new Error(`the printed document is ${sheets.toFixed(1)} viewports tall, so it fits on one page`);
  await page.emulateMedia({ media: 'screen' });

  ok('a journal book carries what the picker was told to carry, and prints as more than one page');
} catch (e) { await page.emulateMedia({ media: 'screen' }); fail('journal book', e); }
});

/* Concurrent regimen episodes and dose-drug attribution: two episodes for different drugs can both be active without one
   reading as ended, logging a dose while both are active prompts for
   which drug it was, and ending one drops it out of the active set again
   - the disambiguation this ticket requires before a dose is saved. */
await flow('concurrent regimen episodes and dose attribution', async () => {
try {
  await fresh('/care/regimen');
  const localDateInput = (daysAgo = 0) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const addOwnEpisode = async (drug, dose, unit) => {
    await page.click('[data-add]');
    await page.click('[data-own]');
    await page.fill('#regimen-drug', drug);
    await page.fill('#regimen-dose', dose);
    await page.fill('#regimen-dose-unit', unit);
    await page.fill('#regimen-route', 'oral');
    await page.fill('#regimen-interval', 'daily');
    await fillDate(page, '#regimen-start', localDateInput(2));
    await page.click('[data-save-regimen]');
  };

  // Scoped to these two rows by name throughout, not a page-wide badge
  // count: a demo persona seeded by an earlier flow may already carry its
  // own regimen episode, and this flow only ever claims something about
  // the two it created.
  const estradiolRow = () => page.locator('[data-episode]', { hasText: 'Estradiol' }); // text-under-test: the drug I just typed
  const spiroRow = () => page.locator('[data-episode]', { hasText: 'Spironolactone' }); // text-under-test: the drug I just typed

  await addOwnEpisode('Estradiol', '4', 'mg');
  await page.waitForSelector('[data-episode]');
  await addOwnEpisode('Spironolactone', '100', 'mg');
  await spiroRow().waitFor();

  if ((await estradiolRow().locator('[data-active-badge]').count()) !== 1 || (await spiroRow().locator('[data-active-badge]').count()) !== 1) {
    throw new Error('both concurrently active episodes should read Current, not just the latest one');
  }

  await page.goto(BASE + '/care/doses', { waitUntil: 'networkidle' });
  await page.click('[data-add]');
  if ((await page.locator('[data-dose-drug]').count()) !== 2) {
    throw new Error('logging a dose with two active episodes should prompt for which drug it was');
  }
  if (!(await page.isDisabled('[data-save-dose]'))) throw new Error('save should be disabled until a drug is picked');

  await page.click('[data-dose-drug="Spironolactone"]');
  await page.click('[data-save-dose]');
  await page.waitForSelector('[data-dose]');
  // The name leads the title, not the trailing
  // attribution label: a concurrent journal must tell its doses apart
  // before either is opened.
  const doseRowTitle = await page
    .locator('[data-dose]')
    .first()
    .locator('[data-row-title]')
    .innerText();
  if (!doseRowTitle.startsWith('Spironolactone 100 mg'))
    throw new Error(`the logged dose should lead its title with the drug, got: ${doseRowTitle}`);

  // The day view says the same thing about the same record: the row on
  // /day/today leads with the drug too, resolved at the dose's own
  // timestamp rather than read off the active regimen.
  await page.goto(BASE + '/day/today', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-day-row^="dose-"]');
  const dayDoseTitles = await page.evaluate(() =>
    [...document.querySelectorAll('[data-day-row^="dose-"] [data-row-title]')].map((el) => el.textContent ?? '')
  );
  if (!dayDoseTitles.some((title) => title.startsWith('Spironolactone 100 mg')))
    throw new Error(`the day row should lead with the drug, got: ${dayDoseTitles.join(' | ')}`);

  // With both episodes still active, the schedule-comparison tab has no
  // single answer of its own - a picker lets the person choose
  // which regimen it compares, rather than the tab going blank the way
  // `adherence_multiple_episodes` used to describe unconditionally.
  await page.goto(BASE + '/care/doses', { waitUntil: 'networkidle' });
  await page.click('[data-segmented="doses-view"] [data-segment="schedule"]');
  if ((await page.locator('[data-segmented="doses-regimen"] [data-segment]').count()) !== 2) {
    throw new Error('the schedule tab should offer a picker between the two active regimens');
  }
  await page.click('[data-segmented="doses-regimen"] [data-segment="Spironolactone"]');
  await page.waitForFunction(() => document.body.innerText.includes('Spironolactone'));

  // Ending one episode drops it out of today's active set, so the next new
  // dose is unchanged from a single-episode journal - no prompt at all.
  await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
  await estradiolRow().click();
  await page.click('[data-end-episode]');
  // endEpisode() writes to the DB asynchronously and only then updates the
  // end-date field's own value via Svelte's reactive binding - filling it
  // before that settles gets clobbered right back to today's date.
  const today = localDateInput();
  await page.waitForFunction(
    ([sel, expected]) => document.querySelector(sel)?.getAttribute('data-date-value') === expected,
    ['#regimen-end', today]
  );
  await fillDate(page, '#regimen-end', localDateInput(1));
  await page.click('[data-save-regimen]');
  await page.waitForFunction(() => {
    const row = [...document.querySelectorAll('[data-episode]')].find((el) => el.textContent.includes('Estradiol'));
    return row && !row.querySelector('[data-active-badge]');
  });
  if ((await spiroRow().locator('[data-active-badge]').count()) !== 1) {
    throw new Error('ending the estradiol episode should not touch spironolactone, which is still active');
  }

  await page.goto(BASE + '/care/doses', { waitUntil: 'networkidle' });
  await page.click('[data-add]');
  if ((await page.locator('[data-dose-drug]').count()) !== 0) {
    throw new Error('logging a dose with exactly one active episode should not prompt for a drug');
  }

  ok('two concurrent regimen episodes stay active together, a dose logged during the overlap is attributed by an explicit pick, the schedule tab offers a picker between them, and ending one restores single-episode behaviour');
} catch (e) {
  fail('concurrent regimen episodes and dose attribution', e);
}
});

/* Characterization pass for the More hub: every route
   Settings links, directly or by way of the /more hub. Retired addresses
   are covered by old-addresses-check.mjs. */
await flow('More hub route characterization', async () => {
try {
  const SETTINGS_AREA_ROUTES = [
    '/settings', '/settings/dimension', '/settings/export', '/settings/journal-book',
    '/settings/security', '/settings/permissions', '/settings/tags', '/settings/trash',
    '/settings/body-regions',
    '/media/photos',
    '/body/hair-removal', '/care/labs', '/care/regimen',
    '/health/cycle-events', '/health/surgery',
    '/health/dilation',
    '/health/appointments', '/health/clinician-summary', '/transition/milestones',
    '/transition/roadmap', '/transition/letters', '/transition/tryouts',
    '/settings/eras',
    '/voice', '/body/wear', '/care/changes', '/support/resources',
  ];
  for (const route of SETTINGS_AREA_ROUTES) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    if ((await page.getByRole('heading', { level: 1 }).count()) === 0) {
      throw new Error(`${route} rendered no heading - not reachable`);
    }
  }
  ok(`all ${SETTINGS_AREA_ROUTES.length} settings-area routes still answer at their own address`);
} catch (e) {
  fail('More hub route characterization', e);
}
});

/* The permissions list has a permanent home.
   Setup's step says every one of these can be granted later, and the only
   thing that makes that sentence true is a screen in Settings drawing the
   same list from the same component - so what this checks is that the row
   is there, that it leads somewhere, and that what it leads to is the same
   rows under the same reasons, not a second list saying something close. */
await flow('permissions in Settings', async () => {
try {
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await page.locator('a[href="/settings/permissions"]').click();
  await page.waitForSelector('[data-permission-list]');
  await page.waitForFunction(() => location.pathname === '/settings/permissions');

  const onScreen = await page.locator('[data-permission]').evaluateAll((els) =>
    els.map((el) => el.dataset.permission)
  );
  /* Only what the web can do: no "Android only" rows. */
  const expected = [
    'microphone',
    'camera',
    'takePhoto',
    'pickFile',
    'print',
    'clipboard',
    'biometric'
  ];
  if (onScreen.join() !== expected.join()) {
    throw new Error('the settings screen draws a different list: ' + onScreen.join());
  }
  /* Same platform copy as the setup step: the permanent home of the list owes the same web
     truth, not the Android promise. */
  const settingsCloser = await page.locator('[data-no-internet]').textContent();
  if (!/processed on this device|przetwarzana na tym urządzeniu/.test(settingsCloser)) {
    throw new Error('the settings closer does not state where written data goes: ' + settingsCloser);
  }
  if (/internet permission|uprawnienia do internetu/.test(settingsCloser)) {
    throw new Error('the settings closer borrows the Android-only no-internet-permission claim: ' + settingsCloser);
  }
  await expectNoHorizontalOverflow('[data-app-viewport]');
  ok('the permissions list has a permanent home in Settings, drawn from the same component');
} catch (e) {
  fail('permissions in Settings', e);
}
});

/* A demo-bar state jump is a journal clear and a reseed through the worker, and the
   persona's seed writes presentations before the entries that name them. A second jump
   starting inside the first deletes those presentations between the two steps, so
   `upsertEntry` refuses the entry that names one and the seed stops there - `unknown
   presentation` in the page, and a journal holding whatever the persona had got to. The
   sweep did this on every run, because it waited for `[data-home-hello]` and Home was
   already on screen when it clicked.

   Dispatched rather than clicked, so what refuses the second jump is the bar's own guard
   and not Playwright waiting for the button to come back. */
await flow('demo bar state jump overlap', async () => {
try {
  await fresh('/');
  const before = errors.length;
  await page.click('[data-reset-demo]');
  await page.waitForSelector('[data-demo-busy]', { timeout: 5000 });
  await page.locator('[data-fill-every-feature]').dispatchEvent('click');
  await page.waitForSelector('[data-demo-busy]', { state: 'detached', timeout: 60000 });
  await booted();
  if (new URL(page.url()).pathname !== '/') {
    throw new Error(`the overlapping jump ran anyway: ${page.url()}`);
  }
  const interrupted = errors.slice(before).filter((e) => /unknown presentation/.test(e));
  if (interrupted.length) throw new Error(`the seed was interrupted: ${interrupted[0]}`);

  /* And the third kind of hub line, walked here because this is where the journal is the
     persona alone: a reading row with nothing written in it says so. It used to be walked
     further down, on "Fill every feature", while that seed left the voice benchmark empty;
     gave the fixture six benchmarks, because every reading on the compare tab is a reading
     against the person's own earlier takes and one take shows none of it. The two lines it
     is told apart from are still walked under that seed, where a row with writes in it can
     have them. */
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-list-row="voice-benchmark"][data-hub-line="not-yet"]', {
    timeout: 8000
  });

  ok('the demo bar refuses a second state jump while one is still writing, and a reading row with nothing in it says so');
} catch (e) {
  fail('demo bar state jump overlap', e);
}
});

/* The development bar's three tools: a route field, a day offset for the clock and the
   journal-state presets. Locked goes last, through the real PIN gate, and the persona preset
   after it proves the journal comes back to the passphrase the later flows rely on. */
await flow('demo bar clock presets and route', async () => {
try {
  await fresh('/');
  const homeCount = async () => {
    await page.waitForSelector('[data-home-hello]');
    const text = await page.locator('[data-home-count]').first().textContent({ timeout: 8000 }).catch(() => null);
    return text === null ? 0 : Number((text.match(/[\d\u00a0\u202f,. ]+(?= entr)/)?.[0] ?? '').replace(/\D/g, '')) || 0;
  };
  /* The three tools sit folded under More tools, and a reload folds them again. */
  const moreTools = async () => {
    if (!(await page.locator('[data-demo-more]').evaluate((more) => more.open))) {
      await page.locator('[data-demo-more] > summary').click();
    }
  };
  const preset = async (id, { timeout = 120000 } = {}) => {
    await moreTools();
    await page.selectOption('#demo-preset', id);
    await page.waitForSelector('[data-demo-busy]', { timeout: 5000 }).catch(() => {});
    await page.waitForSelector('[data-demo-busy]', { state: 'detached', timeout });
    await booted();
  };

  // Any route, beside the fixed jumps.
  await moreTools();
  await page.fill('#demo-route', '/settings/tags');
  await page.press('#demo-route', 'Enter');
  await page.waitForURL('**/settings/tags');
  await moreTools();
  await page.fill('#demo-route', 'https://example.com/elsewhere');
  await page.press('#demo-route', 'Enter');
  await page.waitForTimeout(300);
  if (!page.url().startsWith(BASE)) throw new Error('the route field left the app: ' + page.url());
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();

  // Presets: the persona the build opens on, then empty, back, the full fixture, a long journal.
  const persona = await homeCount();
  if (persona < 50) throw new Error('the persona opened with ' + persona + ' entries');
  await preset('empty');
  await page.waitForFunction(() => !document.querySelector('[data-home-count]'), null, { timeout: 8000 });
  await preset('persona');
  if ((await homeCount()) < 50) throw new Error('the persona preset left no entries');
  await preset('full');
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForFunction(() => {
    const lines = [...document.querySelectorAll('[data-hub-line]')].map((row) => row.getAttribute('data-hub-line'));
    return lines.length > 0 && !lines.includes('not-yet');
  }, null, { timeout: 15000 });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await preset('long', { timeout: 540000 });
  const long = await homeCount();
  if (long < 3000) throw new Error('the long journal holds ' + long + ' entries');

  // The clock: five weeks on, Home names that day; at 0 the real clock is back.
  await preset('persona');
  await moreTools();
  await page.fill('#demo-clock-days', '35');
  await Promise.all([page.waitForNavigation(), page.locator('[data-demo-clock] button').click()]);
  await booted();
  const shift = (await page.evaluate(() => Date.now())) - Date.now();
  if (Math.abs(shift - 35 * 86400000) > 2 * 3600000) throw new Error('the clock moved by ' + shift + ' ms');
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  const hello = (await page.locator('[data-home-hello]').textContent()).replace(/,/g, '');
  const expected = new Date(Date.now() + 35 * 86400000).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/,/g, '');
  if (!hello.includes(expected)) throw new Error(`Home greets with "${hello}", not ${expected}`);
  await moreTools();
  await page.fill('#demo-clock-days', '0');
  await Promise.all([page.waitForNavigation(), page.locator('[data-demo-clock] button').click()]);
  await booted();
  if (Math.abs((await page.evaluate(() => Date.now())) - Date.now()) > 5000) throw new Error('the clock did not come back');
  if (await page.evaluate(() => localStorage.getItem('engender-dev-clock-days')) !== null) throw new Error('the offset was kept at 0');

  // Disguised, then locked behind the PIN, then back to the passphrase.
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await moreTools();
  await page.selectOption('#demo-preset', 'disguised');
  await page.waitForFunction(() => document.documentElement.dataset.disguised !== undefined && document.title === 'Notes', null, { timeout: 120000 });
  await booted();
  await moreTools();
  await page.selectOption('#demo-preset', 'locked');
  await page.waitForSelector('[data-pin-pad]', { timeout: 120000 });
  await typePin('1234');
  await booted();
  await preset('persona');
  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  if (await page.locator('[data-pin-pad]').count()) throw new Error('the persona preset left the journal behind the PIN');
  if (await page.evaluate(() => document.documentElement.dataset.disguised !== undefined)) throw new Error('the persona preset kept the disguise');

  ok('the demo bar opens any route, moves the clock by days, and each journal-state preset produces its state');
} catch (e) {
  fail('demo bar clock presets and route', e);
}
});

/* The persona alone leaves most of the More hub in its empty state, which is why this
   ticket exists - a review pass through those screens was "a tour of empty states with a
   few exceptions". "Fill every feature" layers a second seed over the persona; walked here
   by checking each area's own `data-notice="<key>- empty"` marker is gone rather than by
   counting rows, since an empty-state Notice existing at all is a screen's own claim that
   it has nothing to show. */
await flow('fill every feature', async () => {
try {
  await fresh('/body/hair-removal'); // any settings-area route boots the shell before the demo bar is queried
  await page.click('[data-fill-every-feature]');
  await page.waitForURL('**/more', { timeout: 120000 });
  await booted();

  const NOT_EMPTY_ROUTES = [
    ['/body/hair-removal', 'hair-removal-empty'],
    ['/care/labs', 'labs-empty'],
    ['/care/regimen', 'regimen-empty'],
    ['/care/doses', 'doses-empty'],
    ['/health/cycle-events', 'cycle-events-empty'],
    // The merged screen - side effects keep their own
    // empty-state marker under the same roof as the changes axis.
    ['/care/changes', 'side-effects-empty'],
    ['/health/surgery', 'surgery-empty'],
    ['/health/dilation', 'dilation-schedule-empty'],
    ['/health/appointments', 'appointment-prep-empty'],
    ['/transition/milestones', 'milestones-empty'],
    ['/transition/letters', 'letters-empty'],
    ['/transition/tryouts', 'tryouts-empty'],
    /* `/voice` is not on this list, and still is not now that the
       fixture writes benchmarks: its remaining empty
       notice belongs to the compare tab, and the route opens on the record
       tab, so a check here would pass without ever reaching the thing it is
       about. The voice screen's own walk is below and asks the compare tab
       directly. */
    ['/body/wear', 'wear-empty'],
    /* `/settings/stock` is not on this list any more (ADR-0084):
       the stock editor is a sheet off Care's own regimen block now, closed
       by default, so a bare page load of `/care` never renders its
       `care-stock-empty` marker either way - the check above would pass
       without the sheet ever having been opened. */
    // The whole-app audit's gaps (comfort items,
    // starred entries, an attached document, a second procedure) - two read
    // straight off their own empty-state markers the same way as every route
    // above; the starred gap moved (below - its address
    // renders no empty-state marker of its own any more, being folded into
    // /search's filters). Saved questions were cut.
    ['/doubt/comfort', 'comfort-list-empty'],
    ['/media/documents', 'documents-empty']
  ];
  for (const [route, emptyKey] of NOT_EMPTY_ROUTES) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    if (await page.locator(`[data-notice="${emptyKey}"]`).count()) {
      throw new Error(`${route} still shows its empty state (${emptyKey}) after filling every feature`);
    }
  }

  /* The starred gap: `/search/starred` redirects into
     `/search` now, so what proves the fixture closed it is real content on
     arrival rather than an absent empty-state marker - a starred entry or
     photo. */
  await page.goto(BASE + '/search?starred=1', { waitUntil: 'networkidle' });
  if (!(await page.locator('[data-entry-card], [data-starred-photos]').count())) {
    throw new Error('/search?starred=1 shows nothing starred after filling every feature');
  }

  /* The other two of the audit's five gaps aren't caught by an empty-state
     marker: starred photos now sit behind the library's own chip, and
     /health/surgery needs a second, running procedure beside its archived one. */
  await page.goto(BASE + '/media/photos?source=starred', { waitUntil: 'networkidle' });
  await page.locator('[data-photo-chip="starred"][aria-pressed="true"]').waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-photo-key]').length === 2);
  const starredSources = await page.locator('[data-photo-source]').evaluateAll((cells) => cells.map((cell) => cell.dataset.photoSource));
  if (JSON.stringify(starredSources) !== JSON.stringify(['milestone', 'entry'])) {
    throw new Error(`the library does not show the two starred photo owners: ${JSON.stringify(starredSources)}`);
  }

  await page.goto(BASE + '/media/documents', { waitUntil: 'networkidle' });
  if ((await page.locator('[data-documents-group="procedure"]').count()) === 0) {
    throw new Error('the documents screen draws no group linked to a procedure after filling every feature');
  }

  await page.goto(BASE + '/health/surgery', { waitUntil: 'networkidle' });
  if ((await page.locator('[data-procedure-card]').count()) < 2) {
    throw new Error('the surgery index shows fewer than two procedures after filling every feature');
  }
  if ((await page.locator('[data-phase="archived"]').count()) === 0) {
    throw new Error('the surgery index has no archived procedure after filling every feature');
  }
  if ((await page.locator('[data-procedure-card][data-phase]:not([data-phase="archived"])').count()) === 0) {
    throw new Error('the surgery index has no still-running procedure beside the archived one');
  }

  /* The voice screen's three tabs: each one
     renders its own surface and no other tab's, and the compare tab is the
     one that lists benchmarks. Deliberately no microphone here - this
     browser has none, and a step that waits on a live figure would hang
     for thirty seconds and then blame the screen. The figure itself, with
     its bands, its source and its caveat, is asserted in the browser tier
     against an oscillator (tests/browser-tier/voice-benchmark-probe.ts). */
  await page.goto(BASE + '/voice', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-vb-passage]');
  await page.locator('[data-segment="practise"]').click();
  await page.waitForSelector('[data-comfort-band]');
  if ((await page.locator('[data-vb-passage]').count()) !== 0) {
    throw new Error('the practise tab still shows the benchmark passage');
  }
  if ((await page.locator('[data-vp-start]').count()) === 0) {
    throw new Error('the practise tab offers no way to start');
  }
  await page.locator('[data-segment="compare"]').click();
  await page.waitForSelector('[data-voice-cell]');
  /* Waited on rather than counted: the tab swap is a state change and rule
     10 makes it move, so the row on its way out is in the tree for a frame
     or two after the incoming tab's first row is. What the walk is about is
     that it goes, not which frame it goes on. */
  await page.locator('[data-comfort-band]').waitFor({ state: 'detached', timeout: 5000 });

  /* The fixture writes six benchmarks now, so what this tab shows is the list rather than
     its empty notice - and the two things that ticket changed here are only true of a built
     app with a history in it: every picking row states that take's pitch, and two picked
     takes draw one figure with both reads on it rather than two stacked plots.

     The pair is picked by clicking two rows, which is what a person does; the step buttons
     and the delta list underneath are unchanged and covered where they were. */
  const picking = page.locator('[data-voice-cell]');
  const cells = await picking.count();
  if (cells < 2) {
    throw new Error(`the compare tab lists ${cells} benchmarks, too few to pick a pair from`);
  }
  if ((await page.locator('[data-voice-cell] [data-voice-row-pitch]').count()) !== cells) {
    throw new Error('a picking row states no pitch, so the list is not a reading of the series');
  }
  await picking.nth(0).locator('[aria-pressed]').click();
  await picking.nth(cells - 1).locator('[aria-pressed]').click();
  await page.locator('[data-compare]').click();
  await page.waitForSelector('[data-vc-pair]');
  if ((await page.locator('[data-pitch-pair] [data-pair-outline]').count()) !== 2) {
    throw new Error('the pair view does not draw both reads on one axis');
  }
  /* Gripped on a handle that is still alive in src - the trace polyline the
     record summary draws - rather than on the one the removed component
     carried, which would make this absence check pass for having nothing to
     find (tests/node/tooling/walkthrough-handles-exist.test.ts). */
  if ((await page.locator('[data-pitch-trace]').count()) !== 0) {
    throw new Error('the pair view still draws each take its own time plot');
  }
  await page.locator('[data-benchmark-delta]').waitFor();

  /* A benchmark's note is read back: on its row, beside each side of a comparison, and it
     can be edited. The fixture's third and fifth takes carry one. */
  await page.getByRole('button', { name: 'Back to all benchmarks' }).click();
  await page.waitForSelector('[data-voice-cell]');
  await page.locator('[data-compare]').waitFor({ state: 'detached', timeout: 5000 });
  const rowNotes = await page.locator('[data-benchmark-row-note]').allTextContents();
  if (JSON.stringify(rowNotes) !== JSON.stringify(['After warming up', 'New phone, quiet room'])) {
    throw new Error(`the compare tab's rows show the notes ${JSON.stringify(rowNotes)}`);
  }
  await picking.nth(2).locator('[aria-pressed]').click();
  await picking.nth(4).locator('[aria-pressed]').click();
  await page.locator('[data-compare]').click();
  await page.waitForSelector('[data-benchmark-note]');
  const sideNotes = await page.locator('[data-benchmark-note]').allTextContents();
  if (JSON.stringify(sideNotes.map((text) => text.trim())) !== JSON.stringify(['After warming up', 'New phone, quiet room'])) {
    throw new Error(`the comparison shows the notes ${JSON.stringify(sideNotes)} beside its sides`);
  }
  await page.locator('[data-benchmark-note="left"]').click();
  await page.locator('[data-benchmark-note-input]').fill('After warming up, second try');
  await page.locator('[data-benchmark-note-save]').click();
  await page.waitForFunction(
    () => [...document.querySelectorAll('[data-toast]')].some((t) => t.textContent.includes('Saved.')),
    null,
    { timeout: 5000 }
  );
  await page.waitForFunction(
    () => document.querySelector('[data-benchmark-note="left"]')?.textContent.includes('second try'),
    null,
    { timeout: 5000 }
  );
  await page.goto(BASE + '/voice?tab=compare', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-benchmark-row-note]');
  if (!(await page.locator('[data-benchmark-row-note]').first().textContent()).includes('second try')) {
    throw new Error('an edited benchmark note did not persist');
  }

  /* The metric reference, a sheet over the voice screen rather than a screen of its own.
     Reached from a figure in the app, and there is no figure to press here: a benchmark
     needs a microphone this browser does not have, so the link itself is asserted in the
     browser tier against a mounted list (tests/browser-tier/voice-metrics-probe.ts). What
     only a built app can say is that `/voice?metric=pitch` boots and opens the sheet. */
  await page.goto(BASE + '/voice?metric=pitch', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-sheet] [data-metric="pitch"]');
  const explained = await page.locator('[data-metric]').count();
  if (explained !== 7) {
    throw new Error(`the metric reference explains ${explained} figures, not seven`);
  }
  const fields = await page.locator('[data-metric="room"] [data-metric-field]').count();
  if (fields !== 7) {
    throw new Error(`an own-series figure carries ${fields} fields, not seven`);
  }
  if ((await page.locator('[data-metrics-reviewed]').count()) === 0) {
    throw new Error('the metric table shows no reviewed-on date');
  }

  // Roadmap and effects carry no empty-state Notice of their own (their
  // switches and lists always render) - checked instead for a signal that
  // only exists once something is ticked or marked. In English the Polish
  // steps are off, so the persona's ticked custom goal is what answers.
  await page.goto(BASE + '/transition/roadmap', { waitUntil: 'networkidle' });
  if ((await page.locator('[data-status="checked"], [data-status="not-my-path"]').count()) === 0) {
    throw new Error('roadmap has no ticked or not-my-path goal after filling every feature');
  }

  // The tryout detail route is reached from the list, not a URL this test
  // would have to invent an id for.
  await page.goto(BASE + '/transition/tryouts', { waitUntil: 'networkidle' });
  await page.locator('[data-tryout] a').first().click();
  await page.waitForSelector('[data-screen-header]');
  /* The entries section reads a range keyed off the tryout the route names, which is a
     round trip away. It used to be read beside that one, so it could answer with nothing
     before the tryout arrived and leave its empty state up for good - this wait carried a
     reload-and-recheck around that. The read now waits for the owning record
     (detailDraft.ts, tests/browser-tier/detail-draft-probe.svelte.ts), so one look is
     enough now and an empty section here is a real failure. */
  await page.waitForFunction(
    () => document.querySelector('[data-notice="tryout-entries-empty"]') || document.querySelector('[data-entry-card]'),
    null,
    { timeout: 8000 }
  );
  if ((await page.locator('[data-notice="tryout-entries-empty"]').count()) > 0) {
    throw new Error('the first tryout has no entries in its date range after filling every feature');
  }

  ok('every More-hub area shows real content once "Fill every feature" has run, not just its empty state');
} catch (e) {
  fail('fill every feature', e);
}
});

/* The wear log is a week at a time, drawn as a strip with the running session under it, so
   it can never be long enough to need batching and the BatchedList check that used to live
   here has moved to the dose log alone.

   What this asserts instead is the compression itself, over the journal "Fill every
   feature" leaves - which holds a year of wear sessions, well over a page of them: that the
   strip is there, that it holds one week, and that no row on the screen falls outside the
   week the strip is drawing. */
await flow('wear log is a week at a time', async () => {
try {
  await page.goto(BASE + '/body/wear', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'), null, { timeout: 8000 });

  await page.waitForSelector('[data-week-cell]', { timeout: 8000 });
  const cells = await page.locator('[data-week-cell]').count();
  if (cells !== 7) throw new Error(`the wear strip drew ${cells} days, not a week`);

  const days = await page.evaluate(() =>
    [...document.querySelectorAll('[data-week-cell]')].map((el) => Number(el.dataset.weekCell))
  );
  const rows = await page.locator('[data-wear-session]').count();
  if (rows > 7 * 4) throw new Error(`the wear log rendered ${rows} rows for one week`);

  /* Paging back moves the strip and the rows under it together, which is
     the whole reason the page is bound out of the component. */
  await page.locator('[data-strip-earlier]').click();
  await page.waitForFunction(
    (first) => Number(document.querySelector('[data-week-cell]').dataset.weekCell) < first,
    days[0],
    { timeout: 8000 }
  );
  ok('the wear log opens on one week as a strip, and paging back moves the week under it');
} catch (e) {
  fail('wear log is a week at a time', e);
}
});

/* The dose log and the regimen screen each arrive with one batch rendered, not the whole
   log. This was the wear log's own check; the dose log is the full log BatchedList is
   proved against now. The regimen screen's demo data never exceeds thirty episodes, so a
   row count there cannot tell "batched, under one batch" from "never batched" apart -
   `[data-batched-list]` is BatchedList's own wrapper, so its presence is what actually
   proves the adoption on a screen a count can't. */
await flow('dose log arrives batched', async () => {
try {
  await page.goto(BASE + '/care/doses', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'), null, { timeout: 8000 });
  const onArrival = await page.locator('[data-dose]').count();
  if (onArrival !== 30) throw new Error(`the dose log rendered ${onArrival} rows on arrival, not one batch of 30`);
  if ((await page.locator('[data-batched-list="doses"]').count()) !== 1) {
    throw new Error('the dose log is not wrapped in BatchedList');
  }
  ok('the dose log arrives with one batch of thirty');
} catch (e) {
  fail('dose log arrives batched', e);
}
});

await flow('regimen screen arrives batched', async () => {
try {
  await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'), null, { timeout: 8000 });
  if ((await page.locator('[data-batched-list="episodes"]').count()) !== 1) {
    throw new Error('the regimen episode list is not wrapped in BatchedList');
  }
  ok('the regimen screen adopts BatchedList for its episode list');
} catch (e) {
  fail('regimen screen arrives batched', e);
}
});

/* A deep link into a batched log expands to the row before scrolling to it, rather than
   landing short of a row the first batch never rendered. The clinician summary's dossier
   links every regimen and dose row back to its own record - restored by after the rewrite
   dropped it - and its dosage-log table reads oldest first, so the first row's link is the
   one link on demo data that is guaranteed to sit past the dose log's own newest-first
   first batch. */
await flow('deep-linked row expands the batched dose log', async () => {
try {
  await page.goto(BASE + '/health/clinician-summary', { waitUntil: 'networkidle' });
  await page.waitForSelector('a[href^="/care/doses#"]', { timeout: 8000 });

  const firstDoseLink = page.locator('a[href^="/care/doses#"]').first();
  const href = await firstDoseLink.getAttribute('href');
  if (!href) throw new Error('no dose link found in the clinician summary');
  const doseId = decodeURIComponent(href.slice('/care/doses#'.length));

  await firstDoseLink.click();
  await page.waitForURL(BASE + '/care/doses', { timeout: 8000 }); // the hash is stripped once honoured
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'), null, { timeout: 8000 });

  const renderedDoseRows = await page.locator('[data-dose]').count();
  if (renderedDoseRows <= 30) {
    throw new Error(`expected the deep link to expand the log past its first batch, got ${renderedDoseRows} rows`);
  }

  const linkedRow = page.locator(`[data-dose="${doseId}"]`);
  if ((await linkedRow.count()) !== 1) throw new Error('the linked dose is not in the DOM after the deep link');
  if (!(await linkedRow.isVisible())) throw new Error('the linked dose exists but is not visible');

  ok('a clinician-summary link into a dose past the first batch expands the log and lands on it');
} catch (e) {
  fail('deep-linked row expands the batched dose log', e);
}
});

/* Keep the dossier preview under its 12-row cap by choosing four days.
   Its last visible dose is recent enough to open from the log's first batch. */
await flow('deep-linked row inside the first batch is unchanged', async () => {
try {
  await page.goto(BASE + '/health/clinician-summary', { waitUntil: 'networkidle' });
  const { todayEpochDay, dateInputValueFromEpochDay } = await import('../src/lib/data/epochDay.ts');
  await page.click('[data-settings-row]');
  await page.waitForSelector('[data-sheet]');
  await fillDate(page, '#clinician-summary-start', dateInputValueFromEpochDay(todayEpochDay() - 3));
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet]', { state: 'detached', timeout: 8000 });
  await page.waitForSelector('a[href^="/care/doses#"]', { timeout: 8000 });

  const lastDoseLink = page.locator('a[href^="/care/doses#"]').last();
  const href = await lastDoseLink.getAttribute('href');
  if (!href) throw new Error('no dose link found in the clinician summary');
  const doseId = decodeURIComponent(href.slice('/care/doses#'.length));

  await lastDoseLink.click();
  await page.waitForURL(BASE + '/care/doses', { timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'), null, { timeout: 8000 });

  const renderedDoseRows = await page.locator('[data-dose]').count();
  if (renderedDoseRows !== 30) {
    throw new Error(`a link already inside the first batch should not expand it, got ${renderedDoseRows} rows`);
  }

  const linkedRow = page.locator(`[data-dose="${doseId}"]`);
  if ((await linkedRow.count()) !== 1) throw new Error('the linked dose is not in the DOM');
  if (!(await linkedRow.isVisible())) throw new Error('the linked dose exists but is not visible');

  ok('a clinician-summary link into a dose already inside the first batch behaves as it did before batching');
} catch (e) {
  fail('deep-linked row inside the first batch is unchanged', e);
}
});

/* ADR-0063: the elapsed reminder can only ever fire through the Android bridge, so the web
   wear editor offers no toggle and no hours field for it - checked against fullFixture's
   own "Binder check-in" session, which is still running at this point. */
await flow('wear editor reminder field on web', async () => {
try {
  await page.goto(BASE + '/body/wear', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-wear-running]', { timeout: 8000 });

  /* fullFixture has a binder session nine hours in. Confirm the duration
     cue before stopping it, which removes both the cue and running card. */
  await page.waitForSelector('[data-wear-duration-cue]', { timeout: 8000 });

  await page.locator('[data-wear-running]').click();
  await page.waitForSelector('[data-stop-wear-session]');

  /* The safety facts are the sheet's, for whichever kind the picker is on,
     and every kind has a set. Nothing about them is conditional on the cue:
     they follow the picker with no session saved and no eight hours run. */
  await page.waitForSelector('[data-wear-facts="binder"]');
  for (const kind of ['tucking', 'compression', 'binder']) {
    await page.locator(`[data-segmented="wear-kind"] [data-segment="${kind}"]`).click();
    await page.waitForSelector(`[data-wear-facts="${kind}"]`);
  }

  if (await page.getByRole('switch', { name: 'Remind me' }).count()) {
    throw new Error('a reminder toggle rendered on a build with no Android platform behind it');
  }
  if (await page.locator('#wear-reminder-hours').count()) {
    throw new Error('a reminder hours field rendered on a build with no Android platform behind it');
  }

  await page.locator('[data-stop-wear-session]').click();
  // A real read of the journal, not the sheet closing - stopRunning's write
  // is what takes this session out of getRunningSession's answer.
  await page.waitForSelector('[data-wear-running]', { state: 'detached' });
  // And the cue goes with it: it is a running session's marker, never a
  // verdict left on a finished one.
  if ((await page.locator('[data-wear-duration-cue]').count()) !== 0) {
    throw new Error('the duration cue outlived the session it was about');
  }

  ok('web wear editor hides the elapsed reminder, and stopping it works');
} catch (e) { fail('wear editor reminder field on web', e); }
});


/* Fill every feature supplies data for the running, upcoming, latest body value, latest
   write and undated summary row cases. A finished wear row must win over the running
   session in this seed. The empty reading row is covered earlier on the persona because the
   filled seed now writes every reading. Assert data-hub-line so copy and markup can change
   independently. */
await flow('the hub reads its own data', async () => {
try {
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });

  /* Care fronts no archive section at all, so before this ticket it could
     only ever say what was behind it. It states its next dose and its
     run-out day now, which is the forward fact beating `no-stream`. */
  if ((await page.locator('[data-list-row="care"][data-hub-line="next"]').count()) === 0) {
    throw new Error('the care row says nothing about the next dose or the run-out day');
  }
  /* A dated future on a row that also has a stale last write. The milestones
     row is the one the audit named: it said "Nothing logged for 1 year 4
     months" over a screen showing a hearing sixteen days out. */
  if ((await page.locator('[data-list-row="milestones"][data-hub-line="next"]').count()) === 0) {
    throw new Error('the milestones row reports a gap rather than the milestone ahead of it');
  }
  /* A span running now, which wins over both. All seven rows the ticket
     names are asserted rather than a sample of them: the one row whose
     forward fact comes from a different seed file than the rest
     (`appointments`, whose standalone rows are the persona's from
     `journal-seed.ts` rather than `fullFixture.ts`'s consults) is exactly
     the one a sample would have missed. */
  /* Wear is deliberately not in this list. It has a session running on a
     fresh fill, but the wear editor is walked further up and stops it, so by
     the time the hub is read the row has a last write and nothing running.
     Its running line is covered by `rowForward.test.ts`, and the walk below
     still proves the order over it - "finished" outranking whatever it
     drew. */
  for (const [key, kind] of [
    ['tryouts', 'running'],
    ['surgery', 'running'],
    ['appointments', 'next'],
    ['letters', 'next']
  ]) {
    if ((await page.locator(`[data-list-row="${key}"][data-hub-line="${kind}"]`).count()) === 0) {
      const drew = await page
        .locator(`[data-list-row="${key}"]`)
        .getAttribute('data-hub-line');
      throw new Error(`the ${key} row drew "${drew}" rather than "${kind}"`);
    }
  }
  /* And a row with nothing either way still says what is behind it. */
  if ((await page.locator('[data-list-row="roadmap"][data-hub-line="no-stream"]').count()) === 0) {
    throw new Error('a row with no reading and nothing ahead stopped stating what is behind it');
  }
  /* A row whose last write is all it has reads exactly as it did before. */
  if ((await page.locator('[data-list-row="hair-removal"][data-hub-line="last"]').count()) === 0) {
    throw new Error('a row with only a last write stopped reporting it');
  }
  // Media holds photos, voice recordings, video notes and documents; Body keeps the rest.
  const mediaRows = await page.locator('[data-hub-section="media"]').evaluateAll((rows) =>
    rows.map((row) => row.getAttribute('data-list-row'))
  );
  if (mediaRows.join(',') !== 'photos,recordings,videos,documents') {
    throw new Error(`the media group holds ${mediaRows.join(',') || 'nothing'}, not photos, recordings, videos and documents`);
  }

  /* An area declared finished leaves its group for the finished set, keeps
     its screen, and comes back when the person picks it up again. Walked
     through the control on the area's own screen rather than by writing an
     `area_state` row, because the whole claim is that the two surfaces
     agree. */
  await page.goto(BASE + '/body/wear', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-area-finish]', { timeout: 8000 });
  await page.locator('[data-area-finish]').click();
  await page.waitForSelector('[data-area-finish-confirm]', { timeout: 8000 });
  await page.locator('[data-area-finish-confirm]').click();
  await page.waitForSelector('[data-area-finished]', { timeout: 8000 });

  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-list-row="wear"][data-hub-section="finished"]', { timeout: 8000 });
  await page.waitForSelector('[data-list-row="wear"][data-hub-section="body"]', { state: 'detached', timeout: 8000 });
  if ((await page.locator('[data-list-row="wear"][data-hub-section="body"]').count()) !== 0) {
    throw new Error('the finished row is drawn in two places at once');
  }
  if ((await page.locator('[data-list-row="wear"][data-hub-line="finished"]').count()) === 0) {
    throw new Error('a finished row does not say when it ended');
  }
  // Still one tap away, and the screen behind it still works.
  await page.locator('[data-list-row="wear"]').click();
  await page.waitForURL('**/body/wear');
  await page.waitForSelector('[data-area-finished]', { timeout: 8000 });

  // Put it back, so nothing after this walks a hub with a finished area in it.
  await page.locator('[data-area-finish-undo]').click();
  await page.waitForSelector('[data-area-finish]', { timeout: 8000 });
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-list-row="wear"][data-hub-section="body"]', { timeout: 8000 });

  ok('the More hub reads its own data: what is running, what is next, the last value, a reading where there is only a write, what is behind the row where there is neither, and a finished area moving out of its group and back over a session that is still running');
} catch (e) {
  fail('the hub reads its own data', e);
}
});

/* The reorganised tree, tapped rather than asserted. Seven rows left the hub for the screen
   that owns them, and the whole claim of the ticket's last acceptance line is that each is
   still reachable from exactly one place. `more-surfaces.test.ts` holds that each host
   screen links to its rows; what only a walk can say is that following those links actually
   arrives.

   Handles, not headings: every step is a `data-list-row` click and a URL wait, so rewording
   any of these rows leaves the flow alone. */
await flow('the reorganised hub tree', async () => {
try {
  // Health > Meds opens its own screen; Changes you've noticed is a Body
  // row of its own now and carries side effects on
  // the same axis and the same list.
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.locator('[data-list-row="care"]').click();
  await page.waitForURL('**/care');
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.locator('[data-hub-section="body"][data-list-row="effects"]').click();
  await page.waitForURL('**/care/changes');

  // Health > Surgery journey > Dilation. The row is gated on the person
  // having a surgery journey at all, which "Fill every feature" writes -
  // replaces that gate with a kind on the procedure.
  await page.goto(BASE + '/health/surgery', { waitUntil: 'networkidle' });
  await page.locator('[data-list-row="dilation"]').click();
  await page.waitForURL('**/health/dilation');

  // Modes are a Settings row now (ADR-0084), never on
  // the hub at all. It stopped being a screen of its own: the
  // row raises a sheet over Settings rather than navigating, so the URL
  // settles back on /settings and the manager's own content is what proves
  // the row worked.
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await page.locator('[data-list-row="presentations"]').click();
  await page.waitForURL('**/settings');
  await page.locator('[data-add]').waitFor();
  await page.keyboard.press('Escape');

  /* Safe space and Support and resources are one group now, and the hub
     draws no Practice heading at all. Asserted on the section handle rather
     than on the heading's words. */
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-hub-section="support"]', { timeout: 8000 });
  const supportRows = await page.locator('[data-hub-section="support"]').evaluateAll((rows) =>
    rows.map((row) => row.getAttribute('data-list-row'))
  );
  if (supportRows.join(',') !== 'letters,doubt,resources') {
    throw new Error(`the support group holds ${supportRows.join(',') || 'nothing'}, not letters, safe space and resources`);
  }
  if (await page.locator('[data-hub-section="practice"]').count()) {
    throw new Error('the hub still draws a Practice group');
  }

  ok('the reorganised hub: every row that left it is reachable from the screen that hosts it, and Support replaced Practice');
} catch (e) {
  fail('the reorganised hub tree', e);
}
});

/* Cutting through the door with the search box in its field. Twenty-seven rows is only a
   list somebody can get through if a word narrows it, and what a word reaches is both
   halves of what is behind the door: the areas by name, and the records inside them.

   The queries are chosen for what the demo persona actually holds rather than for what
   reads well - "wear" names an area, "endo" is inside a consult and a reminder - and both
   halves are asserted by their handles, never by the copy. */
await flow("the Transition door's search", async () => {
try {
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-hub-index] [data-list-row="wear"]', { timeout: 8000 });

  // The row that used to point at preferences, and the pointer with it, are
  // absent from More.
  if (await page.locator('[data-list-row="settings"]').count()) {
    throw new Error('the fourth door still holds a Settings row');
  }

  // An area, by part of its name. The grouped index gives way to the matches.
  await page.locator('[data-hub-search]').fill('wear');
  await page.waitForSelector('[data-hub-results] [data-list-row="wear"]', { timeout: 8000 });
  /* Detached rather than absent on the next frame: the index gives its
     height back on the way out, so it is still in the
     document while it does, and waiting for it to go is also what proves the
     collapse finishes rather than stalling. */
  await page.waitForSelector('[data-hub-index]', { state: 'detached', timeout: 8000 });
  if (await page.locator('[data-hub-results] [data-list-row="surgery"]').count()) {
    throw new Error('a row nothing matched is in the results');
  }

  // ... and it is still the row it was: one tap to its own screen.
  await page.locator('[data-hub-results] [data-list-row="wear"]').click();
  await page.waitForURL('**/body/wear');

  /* Dilation is a hub row in Health once the journal holds a procedure that
     can carry one, so a name finds it under that
     heading, and following it lands on the area. */
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.locator('[data-hub-search]').fill('dilation');
  await page.waitForSelector('[data-hub-results] [data-list-row="dilation"][data-hub-section="health"]', {
    timeout: 8000
  });
  await page.locator('[data-hub-results] [data-list-row="dilation"]').click();
  await page.waitForURL('**/health/dilation');

  /* The one row whose existence is a screen's call and not the registry's cannot be typed
     into being. The demo persona has no testosterone regimen and has not opted in, so
     nothing here may answer "cycle events" - and the query is one that does match, since
     `cycleEvents` records exist in the seed and the record half finds them under their own
     area's name. */
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.locator('[data-hub-search]').fill('cycle');
  await page.waitForTimeout(1200);
  if (await page.locator('[data-list-row="cycle-events"]').count()) {
    throw new Error('the cycle row can be searched into existence (ADR-0043)');
  }

  // A record inside an area, which is the registry's read rather than this
  // screen's (textSearch.ts). The hit goes where the record is.
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.locator('[data-hub-search]').fill('endo');
  await page.waitForSelector('[data-search-hit]', { timeout: 8000 });
  const hit = page.locator('[data-search-hit]').first();
  const hitArea = await hit.getAttribute('data-search-hit');
  await hit.click();
  await page.waitForURL((url) => !url.pathname.endsWith('/more'), { timeout: 8000 });

  // Nothing matched says so, once, rather than drawing an empty list.
  await page.goto(BASE + '/more', { waitUntil: 'networkidle' });
  await page.locator('[data-hub-search]').fill('qqzzxx');
  await page.waitForSelector('[data-notice="hub-search-none"]', { timeout: 8000 });

  // And an empty box is the door at rest again.
  await page.locator('[data-hub-search]').fill('');
  await page.waitForSelector('[data-hub-index] [data-hub-section="media"]', { timeout: 8000 });
  await page.waitForSelector('[data-hub-results]', { state: 'detached', timeout: 8000 });

  ok(`the Transition door's search: an area by name reaches its screen, a record hit in ${hitArea} reaches where it lives, nothing found says so, and an empty box is the grouped list again`);
} catch (e) {
  fail("the Transition door's search", e);
}
});

/* Replace the filled journal with one five weeks stale, then restore it before later flows.
   Run before PIN and access-mode flows that make fresh('/') land on a gate. Use handles to
   check Home opens the return surface once and dismissal persists across reload. */
await flow('coming back', async () => {
try {
  await fresh('/');
  /* The jump reboots onto Home and the shell's gate is what takes it from
     there, which is the half of this feature no unit test can reach. The
     wait is generous because the tap seeds a whole journal first. */
  await page.click('[data-fill-coming-back]');
  await page.waitForURL('**/coming-back', { timeout: 60000 });
  await booted();

  // All five kinds, because each one is read off a different area.
  for (const kind of ['letter', 'milestone', 'era', 'wear-session', 'dose']) {
    await page.waitForSelector(`[data-coming-back-item="${kind}"]`);
  }

  /* Exactly one dose row. Twelve slots passed unlogged in that gap and the
     surface asks about one of them; a second row here would be the bill the
     whole ticket is against, and it is the kind of regression a screenshot
     would not catch. */
  if ((await page.locator('[data-coming-back-item="dose"]').count()) !== 1) {
    throw new Error('the return surface asks about more than one dose slot');
  }

  for (const kind of ['letter', 'milestone', 'era', 'wear-session', 'dose']) {
    for (const row of await page.locator(`[data-coming-back-item="${kind}"]`).all()) {
      if (!(await row.getAttribute('href'))) throw new Error(`the ${kind} return row does not link to its screen`);
    }
  }
  if ((await page.locator('[data-coming-back-item] button, [data-sheet]').count()) !== 0) {
    throw new Error('the return screen still offers an inline editor');
  }
  await page.locator('[data-coming-back-item="wear-session"]').click();
  await page.waitForURL('**/body/wear');
  await page.goto(BASE + '/coming-back', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-coming-back-item="dose"]');
  await page.locator('[data-coming-back-item="dose"]').click();
  await page.waitForURL('**/care/doses*');
  await page.waitForSelector('[data-sheet]');
  await page.locator('[data-close-record]').click();

  /* The moment is over. Home is where a return is noticed, so this is the
     navigation that would open it again if the gap had not been marked met -
     and the surface has to stay closed with the very rows that opened it
     still waiting, since a letter and a milestone were never answered. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForTimeout(1200);
  if (!page.url().endsWith('/')) {
    throw new Error(`the return surface opened a second time for the same gap (${page.url()})`);
  }

  /* Put the journal back. Not tidiness - every flow below reads what
     fill-every-feature left, and this one replaced it. Restoring through the
     same demo jump rather than by reseeding by hand, so what the later flows
     get is byte-for-byte what they got before this flow existed. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.click('[data-fill-every-feature]');
  await page.waitForURL('**/more', { timeout: 60000 });
  await booted();

  ok('coming back after five weeks opens the return surface once, backfills one item at a time, and does not open again for the same gap');
} catch (e) {
  fail('coming back', e);
}
});

/* The Open section holds unlocked letters alone. After "fill every feature"
   it has two letters, so this checks the read action and the removed photo
   grid in the same state. */
await flow('letters open section', async () => {
try {
  await fresh('/transition/letters#opened');

  const openSection = page.locator('#opened');
  await openSection.waitFor({ timeout: 10000 });

  const openLetters = page.locator('[data-letter-open]');
  await openLetters.first().waitFor({ timeout: 10000 }).catch(() => {});
  const shown = await openLetters.count();
  if (shown === 0) {
    throw new Error('the Open section showed no unlocked letters with a journal that has two');
  }

  if (await page.locator('[data-safe-space-photos]').count()) {
    throw new Error('the Open section still draws starred photographs');
  }

  await openLetters.first().click();
  await page.waitForSelector('[data-letter-text]');
  const whole = (await page.locator('[data-letter-text]').innerText()).trim();
  if (whole === '') {
    throw new Error('the letter opened from the Open section had no text on it');
  }

  ok(`the letters screen's Open section holds ${shown} unlocked letter(s), no photos, and a card opens the whole letter`);
} catch (e) {
  fail('letters open section', e);
}
});

/* fresh() reloads the page and preserves earlier walkthrough writes.
   The procedure starts today - 400 and its 90-day recovery ends at a
   fixed date (ADR-0049). Earlier flows can change the available baseline,
   so assert either the expected comparison link or the too-short notice.
   compareStretch.test.ts covers the boundary in isolation.

   The still-open tryout at today - 100 must produce both sides from
   the shared rule. Compare the numbers from its link against the same
   dates entered manually in /compare. */
await flow('compare this stretch', async () => {
try {
  // epochDay.ts and recoveryDay.ts both import nothing of their own (each
  // file's own header comment says so, for exactly this reason), so they
  // are two app modules plain Node can import directly - compareStretch.ts
  // imports epochDay.ts by a bare specifier Node's loader does not resolve,
  // the same reason src/lib/data/epochDay.ts's own "N calendar months back"
  // arithmetic is duplicated further up this file rather than imported.
  // `precedingWindow` is duplicated here for the same reason - it is
  // compareStretch.ts's own two-line rule.
  const { todayEpochDay, dateInputValueFromEpochDay } = await import('../src/lib/data/epochDay.ts');
  const { SURGERY_RECOVERY_CUTOFF_DAYS } = await import('../src/lib/data/recoveryDay.ts');
  const today = todayEpochDay();
  const precedingWindow = (stretch) => {
    const length = stretch.end - stretch.start + 1;
    return { start: stretch.start - length, end: stretch.start - 1 };
  };
  /* The sides it opened with, read off each side's sheet: its custom
     fields start from the side's own range. */
  const sideRange = async (side) => {
    await page.locator(`[data-compare-pick="${side}"]`).click();
    await page.waitForSelector(`[data-compare-sheet="${side}"]`);
    const got = [await dateValue(page.locator(`[data-compare-sheet="${side}"] [data-compare-field="start"]`)), await dateValue(page.locator(`[data-compare-sheet="${side}"] [data-compare-field="end"]`))];
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-compare-sheet]', { state: 'detached' });
    return got;
  };
  const assertOpensWithSides = async (stretch) => {
    const preceding = precedingWindow(stretch);
    await page.waitForSelector('[data-compare-headline]');
    const gotA = await sideRange('a');
    const gotB = await sideRange('b');
    const wantA = [dateInputValueFromEpochDay(stretch.start), dateInputValueFromEpochDay(stretch.end)];
    const wantB = [dateInputValueFromEpochDay(preceding.start), dateInputValueFromEpochDay(preceding.end)];
    if (gotA[0] !== wantA[0] || gotA[1] !== wantA[1] || gotB[0] !== wantB[0] || gotB[1] !== wantB[1]) {
      throw new Error(`compare opened with the wrong sides: got A ${gotA} B ${gotB}, wanted A ${wantA} B ${wantB}`);
    }
    if (new URL(page.url()).search) throw new Error('the query parameters that opened compare were never stripped');
  };
  /* Side A's figures: its entry count and each scale's A value. */
  const columnA = async () => {
    const { entries, notes } = await compareNumbers();
    return [entries[0], ...notes.map((note) => note.split('·')[0])];
  };

  /* The pronoun tryout - started `today - 100`, still open - is the only one of the three
     the fixture leaves running, so it is the whole of the screen's Running now section.
     This used to be `nth(1)` of one flat list, which was the same record picked by its
     position in a newest-start-first order. Picked by what it is rather than by its label,
     which is arbitrary demo content and not what this flow is testing. */
  await page.goto(BASE + '/transition/tryouts', { waitUntil: 'networkidle' });
  await page.locator('[data-running] [data-tryout] a').first().click();
  await page.waitForSelector('[data-screen-header]');

  const tryoutNotice = page.locator('[data-notice="tryout-compare"]');
  await tryoutNotice.waitFor();
  if (!(await tryoutNotice.locator('[data-notice-text]').count())) {
    throw new Error('an open-ended tryout\'s compare link does not say it counts through today');
  }
  const tryoutAction = tryoutNotice.locator('[data-notice-action]');
  if (!(await tryoutAction.count())) throw new Error('the open-ended tryout has enough journal before it and should offer to compare');
  await tryoutAction.click();
  await page.waitForURL('**/compare');
  await assertOpensWithSides({ start: today - 100, end: today });
  const viaLink = await columnA();

  // The exact same side A, typed into the pickers instead of arriving by
  // URL - compare's own computation has to read the identical numbers
  // back either way, which is the acceptance criterion this ticket states
  // for compare's arithmetic.
  await page.goto(BASE + '/compare', { waitUntil: 'networkidle' });
  await pickCompareRange('a', dateInputValueFromEpochDay(today - 100), dateInputValueFromEpochDay(today));
  await pickCompareRange('b', dateInputValueFromEpochDay(today - 100), dateInputValueFromEpochDay(today));
  const viaPickers = await columnA();
  if (JSON.stringify(viaLink) !== JSON.stringify(viaPickers)) {
    throw new Error(`compare computed different numbers for the same range depending on how it arrived: link ${JSON.stringify(viaLink)}, pickers ${JSON.stringify(viaPickers)}`);
  }

  // The procedure's own recovery window has a fixed end once archived
  // (SURGERY_RECOVERY_CUTOFF_DAYS past surgery), not one still tracking
  // today - whether there is enough journal before that fixed window
  // depends on the ~50 flows already run against this journal, so both
  // outcomes are legitimate and both are checked.
  await page.goto(BASE + '/health/surgery', { waitUntil: 'networkidle' });
  /* By phase, not position: a procedure past its recovery window is listed under the
     archive now, below the ongoing ones. */
  await page.locator('[data-procedure][data-phase="archived"]').first().click();
  const procedureNotice = page.locator('[data-notice="surgery-compare"]');
  await procedureNotice.waitFor();
  const procedureAction = procedureNotice.locator('[data-notice-action]');
  if (await procedureAction.count()) {
    // Ready, and archived rather than still-open, so no "counts through
    // today" hint is expected here - that only shows on a stretch still
    // tracking today (asserted from the tryout above instead).
    await procedureAction.click();
    await page.waitForURL('**/compare');
    await assertOpensWithSides({ start: today - 400, end: today - 400 + SURGERY_RECOVERY_CUTOFF_DAYS });
  } else if (!(await procedureNotice.locator('[data-notice-text]').count())) {
    throw new Error('the procedure\'s compare notice offers no link and says nothing about why');
  }

  ok('"compare this stretch" opens the right two sides and reads the same numbers a hand-picked range would, from an open-ended tryout and from a procedure that either does the same or says why it cannot');
} catch (e) {
  fail('compare this stretch', e);
}
});

/* Choose a generated .daylio through the browser's real file input. Import the
   fixture builder dynamically so a Node loader failure stays in this flow.
   Check preview, commit, the history row and reimport without a confirm action. */
await flow('daylio backup import', async () => {
try {
  const { makeDaylioBackup } = await import('../src/lib/data/archive/test-support/daylio-backup.ts');
  const { writeFile, mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');

  const directory = await mkdtemp(join(tmpdir(), 'walkthrough-daylio-'));
  const file = join(directory, 'walkthrough.daylio');
  await writeFile(file, await makeDaylioBackup());

  await fresh('/settings/export');
  await page.locator('[data-daylio]').click();
  await page.waitForSelector('[data-pick-daylio]');

  const pick = async () => {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('[data-pick-daylio]').click();
    await (await chooser).setFiles(file);
  };

  await pick();
  await page.waitForSelector('[data-confirm-backup]', { timeout: 15000 });

  await page.locator('[data-confirm-backup]').click();
  /* The scrim rather than the sheet: both go on close, but the scrim is
     what covers the row this flow clicks next, and a click landing on it
     opens nothing while looking like it worked. */
  await page.waitForSelector('[data-sheet-scrim]', { state: 'detached', timeout: 60000 });

  if (!(await page.locator('[data-import-log-row]').count())) {
    throw new Error('a committed import wrote no history row');
  }

  await page.locator('[data-daylio]').click();
  await page.waitForSelector('[data-pick-daylio]');
  await pick();
  /* The preview has to have resolved before the absence below means
     anything, and the moods block is what says it did - it is listed for a
     backup whose every record is already here, where the arriving rows are
     not. */
  await page.waitForSelector('[data-sheet] [data-import-nothing-new]', { timeout: 15000 });
  if (await page.locator('[data-confirm-backup]').count()) {
    throw new Error('a backup whose every record is already here still offered an import button');
  }

  ok('a Daylio backup previews, imports, writes a history row, and adds nothing the second time');
} catch (e) { fail('daylio backup import', e); }
});

await flow('duplicate Daylio mood labels preview', async () => {
try {
  const errorOffset = errors.length;
  const { daylioPayload, makeDaylioBackup } = await import('../src/lib/data/archive/test-support/daylio-backup.ts');
  const payload = daylioPayload();
  payload.customMoods[1].custom_name = 'Same mood label';
  payload.customMoods[2].custom_name = 'Same mood label';
  payload.customMoods.push({ id: 12, custom_name: 'built-in-0', mood_group_id: 4 });
  const backup = await makeDaylioBackup(payload);

  await fresh('/settings/export');
  await page.locator('[data-daylio]').click();
  await page.waitForSelector('[data-pick-daylio]');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-pick-daylio]').click();
  await (await chooser).setFiles({ name: 'duplicate-moods.daylio', mimeType: 'application/octet-stream', buffer: Buffer.from(backup) });
  const moods = page.locator('[data-backup-mood]').filter({ has: page.locator('[data-backup-mood-name]', { hasText: /^Same mood label$/ }) }); // text-under-test: the two fixture mood names
  await moods.first().waitFor({ timeout: 15000 });
  if (await moods.count() !== 2) throw new Error('the preview did not render both equal custom mood labels');
  const positions = (await moods.locator('[data-backup-mood-position]').allTextContents()).map((value) => value.trim()[0]).sort();
  if (JSON.stringify(positions) !== JSON.stringify(['1', '3'])) {
    throw new Error('equal mood labels lost their distinct positions: ' + JSON.stringify(positions));
  }
  if (await page.locator('[data-backup-mood-name]').filter({ hasText: /^built-in-0$/ }).count() !== 1) { // text-under-test: the fixture name matching the former fallback key
    throw new Error('the preview lost the custom name matching a built-in fallback');
  }
  if (errors.length !== errorOffset) throw new Error(errors.slice(errorOffset).join('\n'));
  await page.locator('[data-sheet-scrim]').click({ position: { x: 4, y: 4 } });
  await page.waitForSelector('[data-sheet-scrim]', { state: 'detached' });
  ok('Daylio preview preserves equal custom mood labels, distinct positions, and a name matching a built-in fallback without page errors');
} catch (e) { fail('duplicate Daylio mood labels preview', e); }
});

/* One row takes both of Daylio's files and tells them apart by content. A
   CSV gets the note that it carries entries only; a backup, picked next in
   the same sheet, replaces that preview and has no note. Nothing is
   committed, so the journal the next flows read is unchanged. */
await flow('one Daylio import for CSV and backup', async () => {
try {
  const errorOffset = errors.length;
  const { makeDaylioBackup } = await import('../src/lib/data/archive/test-support/daylio-backup.ts');
  const csv = 'full_date,date,weekday,time,mood,activities,note_title,note\n2026-01-15,January 15,Thursday,09:00,Rad,,,walkthrough csv\n';

  await fresh('/settings/export');
  if (await page.locator('[data-import-rows] button').count() !== 1) {
    throw new Error('the import list should hold one Daylio row');
  }
  await page.locator('[data-daylio]').click();
  await page.waitForSelector('[data-pick-daylio]');
  const pick = async (file) => {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('[data-pick-daylio]').click();
    await (await chooser).setFiles(file);
  };

  await pick({ name: 'daylio_export.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForSelector('[data-confirm-daylio]', { timeout: 15000 });
  if (!(await page.locator('[data-daylio-csv-note]').isVisible())) throw new Error('a CSV preview showed no entries-only note');

  await pick({ name: 'walkthrough.daylio', mimeType: 'application/octet-stream', buffer: Buffer.from(await makeDaylioBackup()) });
  // The mood rows rather than the import button: the flow before this one
  // imported the same backup, so this preview may have nothing to add.
  await page.locator('[data-sheet] [data-backup-mood]').first().waitFor({ timeout: 15000 });
  if (await page.locator('[data-daylio-csv-note]').count()) throw new Error('a backup preview kept the CSV note');
  if (await page.locator('[data-confirm-daylio]').count()) throw new Error('a backup preview kept the CSV import button');

  if (errors.length !== errorOffset) throw new Error(errors.slice(errorOffset).join('\n'));
  await page.locator('[data-sheet-scrim]').click({ position: { x: 4, y: 4 } });
  await page.waitForSelector('[data-sheet-scrim]', { state: 'detached' });
  ok('one Daylio row previews a CSV with its entries-only note and a backup without it');
} catch (e) { fail('one Daylio import for CSV and backup', e); }
});


/* Use the filled journal's 500 days of weekly injections to check
   six used and six unused sites. At 320px the map extends into sheet
   padding to keep its width and 48px targets. Check taps reach the
   intended dots and restore 440px afterward. injectionSiteMap.test.ts
   covers abstract spacing. */
await flow('injection map recency', async () => {
try {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(BASE + '/care/doses', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-add]').click();
  await page.waitForSelector('[data-sheet]');
  // Three regimens run at once in this seed, so which one this dose is has
  // to be answered before the sheet asks about an injection site at all.
  // The sheet opens that group itself on exactly this state.
  await page.locator('[data-dose-drug="Estradiol valerate"]').click();
  await page.waitForSelector('button[data-site="thigh-left"]');
  await page.locator('button[data-site="thigh-left"]').scrollIntoViewIfNeeded();

  /* The clear space Android asks for between two touch targets, on top of
     the targets themselves. Read out of the module that spaces the dots by
     it rather than written here as well, so raising it cannot leave this
     check asserting the old number. */
  const layout = await readFile(
    new URL('../src/lib/components/injectionSiteMap.ts', import.meta.url),
    'utf8'
  );
  const gap = Number(/MAP_TOUCH_GAP = (\d+)/.exec(layout)?.[1]);
  if (!Number.isFinite(gap)) throw new Error('injectionSiteMap.ts declares no MAP_TOUCH_GAP');

  const map = await page.evaluate((gap) => {
    const target = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--touch-target')
    );
    const dots = [...document.querySelectorAll('button[data-site]')].map((el) => {
      const box = el.getBoundingClientRect();
      return {
        key: el.dataset.site,
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        width: box.width,
        height: box.height,
        never: el.classList.contains('is-never'),
        fill: getComputedStyle(el, '::after').backgroundColor
      };
    });
    let closest = { gap: Infinity, pair: '' };
    for (const [i, a] of dots.entries()) {
      for (const b of dots.slice(i + 1)) {
        const gap = Math.hypot(a.x - b.x, a.y - b.y);
        if (gap < closest.gap) closest = { gap, pair: `${a.key} and ${b.key}` };
      }
    }
    const transparent = (fill) => fill === 'transparent' || fill === 'rgba(0, 0, 0, 0)';
    return {
      count: dots.length,
      target,
      closest,
      undersized: dots.filter((d) => d.width < target || d.height < target).map((d) => d.key),
      sites: dots.map((d) => d.key),
      never: dots.filter((d) => d.never).map((d) => d.key),
      unshaded: dots.filter((d) => !d.never && transparent(d.fill)).map((d) => d.key),
      shadedNever: dots.filter((d) => d.never && !transparent(d.fill)).map((d) => d.key),
      clearance: target + gap
    };
  }, gap);

  /* Whether a tap aimed at a dot lands on that dot, which is the half of
     the crowding question a rect cannot answer: two 48px targets 33.7px
     apart both have their centres clear, and the one drawn later still
     takes the overlap. A trial click is Playwright's own hit-target check -
     it scrolls the dot into view, waits for it to settle and refuses if
     anything else would receive the press - and it presses nothing, so the
     dose being drafted is untouched. Aimed one dot at a time because the
     figure is 560px tall on an 844px screen: half of it is always scrolled
     out of the sheet, where a point in the viewport belongs to whatever is
     painted over it. */
  const misaimed = [];
  for (const site of map.sites) {
    try {
      await page.locator(`button[data-site="${site}"]`).click({ trial: true, timeout: 4000 });
    } catch (e) {
      misaimed.push(`${site} (${e.message.split('\n')[0]})`);
    }
  }

  if (map.count !== 12) throw new Error(`the map drew ${map.count} dots`);
  if (map.undersized.length) {
    throw new Error(`under --touch-target (${map.target}px): ${map.undersized.join(', ')}`);
  }
  if (map.closest.gap < map.clearance) {
    throw new Error(
      `${map.closest.pair} are ${map.closest.gap.toFixed(1)}px apart, closer than the ${map.clearance}px a ${map.target}px target and its gap need`
    );
  }
  if (misaimed.length) {
    throw new Error(`a tap aimed at these dots would land elsewhere: ${misaimed.join('; ')}`);
  }
  /* The demo's rotation covers six of the twelve sites, so the other six
     are the never-used state, drawn empty rather than at the pale end of
     the ramp - and every site it did use carries a swatch. */
  if (map.never.length !== 6) {
    throw new Error(
      `${map.never.length} sites drawn as never used, expected the six this seed has never injected: ${map.never.join(', ')}`
    );
  }
  if (map.unshaded.length) {
    throw new Error(`used sites with no recency swatch: ${map.unshaded.join(', ')}`);
  }
  /* The other half of that, which is the criterion a colour ramp cannot
     meet on its own: a site never used is drawn empty rather than at the
     pale end of the ramp, so it is not merely the faintest fill. */
  if (map.shadedNever.length) {
    throw new Error(`sites never used but drawn with a fill: ${map.shadedNever.join(', ')}`);
  }

  ok('every dot on the injection map is separately tappable at 320px, and the sites the demo never used are drawn apart from the ones it did');
} catch (e) {
  fail('injection map recency', e);
} finally {
  await page.setViewportSize({ width: 440, height: 940 });
}
});

/* At 200% zoom a 390px phone leaves 195px. The greeting needs the foot's
   full width. The sun draws at 0.6 to leave room for the wordmark. */
await flow('the field at 200% zoom', async () => {
try {
  await page.setViewportSize({ width: 195, height: 844 });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-hello]');
  const zoomed = await page.evaluate(() => {
    const box = (sel) => document.querySelector(sel).getBoundingClientRect();
    const hello = box('[data-home-hello]');
    const hero = box('[data-home-hero]');
    const field = box('[data-home-field]');
    const sun = document.querySelector('[data-flag-sun]');
    /* The outermost ring's box, as drawn: the ring is a disc translated by
       half its size to centre on the corner and scaled by --sun-scale on
       the point, so its left edge is the corner minus the drawn radius. */
    const ring = sun?.firstElementChild?.getBoundingClientRect();
    return {
      helloWidth: hello.width,
      helloBelowField: hello.top >= field.bottom,
      heroInField: hero.bottom <= field.bottom && hero.left >= field.left,
      sunScale: getComputedStyle(sun).transform,
      ringWidth: ring ? ring.width : null
    };
  });
  /* The line's column at 195px is the screen minus the inset, the gear and
     the gap, about 95px; what the old header gave it was 0. */
  if (!(zoomed.helloWidth > 40)) throw new Error('the hello line has no width at 195px: ' + JSON.stringify(zoomed));
  if (!zoomed.helloBelowField) throw new Error('the hello line sits on the field: ' + JSON.stringify(zoomed));
  if (!zoomed.heroInField) throw new Error('the wordmark left the field: ' + JSON.stringify(zoomed));
  /* scale(0.6) on a 0x0 point is the matrix (0.6, 0, 0, 0.6, 0, 0). */
  if (!/^matrix\(0\.6, 0, 0, 0\.6, 0, 0\)$/.test(zoomed.sunScale)) {
    throw new Error('the sun is not drawn at 0.6 below 240px: ' + JSON.stringify(zoomed));
  }
  ok('at 195px the hello line has width, the wordmark stays in the field and the sun draws at 0.6');
} catch (e) {
  fail('the field at 200% zoom', e);
} finally {
  await page.setViewportSize({ width: 440, height: 940 });
}
});

/* Check era bounds and overlap on a filled journal (ADR-0049).
   Open bounds clamp to the first and last entries and the sheet
   explains the effective range. Clear seeded eras so a new era can
   leave both bounds open. Such an era overlaps every other era.
   Check the sheet names the conflict and blocks Save. */
await flow('eras', async () => {
try {
  await page.goto(BASE + '/settings/eras', { waitUntil: 'networkidle' });
  await booted();
  const startingRows = (await page.locator('[data-era]').allInnerTexts()).join('\n');
  if (!startingRows.includes('Before HRT')) {
    throw new Error(`the persona's own era should already be here, got: ${startingRows}`);
  }
  while (await page.locator('[data-era]').count()) {
    const countBefore = await page.locator('[data-era]').count();
    await page.locator('[data-era]').first().click();
    await page.click('[data-delete-era]');
    await page.click('[data-confirm-delete-era]');
    await page.waitForSelector('[data-confirm-delete]', { state: 'detached' });
    await page.waitForFunction((before) => document.querySelectorAll('[data-era]').length < before, countBefore);
  }
  await page.waitForSelector('[data-notice="eras-empty"]');

  // Both bounds left alone. An era with neither is the case that has to save
  // without a date being entered anywhere.
  await page.click('[data-add]');
  await page.fill('#era-name', 'all of it');
  if ((await page.locator('[data-era-resolved]').count()) === 0) {
    throw new Error('an era with an open bound should say what that comes to in the journal');
  }
  await page.click('[data-save-era]');
  await page.waitForSelector('[data-era]');

  const firstRow = await page.locator('[data-era]').first().innerText();
  if (!firstRow.includes('all of it')) throw new Error(`the era should read back by name, got: ${firstRow}`);

  /* A second era with the same open bounds collides three ways in turn, and
     each answer has to name the era it hit rather than say "invalid". Closing
     one bound at a time walks from the open-start refusal, through the
     open-end one, to the plain overlap - no date typed anywhere, because
     each bound is a two-way choice. */
  await page.click('[data-add]');
  await page.fill('#era-name', 'earlier still');
  await page.waitForSelector('[data-era-conflict]');
  const conflictNow = () => page.locator('[data-era-conflict]').innerText();
  const openStartConflict = await conflictNow();
  if (!openStartConflict.includes('all of it')) {
    throw new Error(`the conflict should name the era it hit, got: ${openStartConflict}`);
  }
  if (!(await page.isDisabled('[data-save-era]'))) {
    throw new Error('save should be off while the era collides with another');
  }

  await page.click('[data-segmented="era-start"] [data-segment="day"]');
  const openEndConflict = await conflictNow();
  if (openEndConflict === openStartConflict) {
    throw new Error('an era given a start of its own should stop being refused as a second open start');
  }

  await page.click('[data-segmented="era-end"] [data-segment="day"]');
  const overlapConflict = await conflictNow();
  if (overlapConflict === openEndConflict || !overlapConflict.includes('all of it')) {
    throw new Error(`an era inside another should be refused as an overlap naming it, got: ${overlapConflict}`);
  }
  if (!(await page.isDisabled('[data-save-era]'))) {
    throw new Error('save should still be off while the era overlaps another');
  }

  /* Escape and not a scrim click: the scrim's own handler ignores anything
     that did not land on the scrim itself, and a click at its centre lands
     on the sheet. */
  await page.keyboard.press('Escape');
  if (await page.locator('[data-discard-record]').count()) {
    await page.click('[data-discard-record]');
  }
  await page.waitForSelector('[data-sheet]', { state: 'detached' });

  // Deleting is a plain delete: nothing references an era, so nothing can
  // block it.
  await page.locator('[data-era]').first().click();
  await page.click('[data-delete-era]');
  await page.click('[data-confirm-delete-era]');
  await page.waitForSelector('[data-notice="eras-empty"]');

  ok('eras: an open bound is a choice, a collision is answered in the sheet, and deleting is not blocked');
} catch (e) {
  fail('eras', e);
}
});

/* The body map's stretch. Opened with no query it reads the last 30 days; the window row under
   the figure changes it, and the figure and the sentence follow. A span carried in from Look
   back stays one choice in the row, so trying another window never loses it. */
await flow('body map stretch', async () => {
try {
  // What the screen says for the picked region and what the figure paints, as one string.
  const reading = () =>
    [...document.querySelectorAll('[data-region-art]')].map((el) => el.dataset.regionArt + ':' + el.dataset.regionLevel).join(' ') +
    ' | ' + document.querySelector('[data-body-map-summary]')?.textContent.trim();
  const read = () => page.evaluate(reading);
  const until = (before, same) =>
    page.waitForFunction(
      ({ before, same }) => {
        const now =
          [...document.querySelectorAll('[data-region-art]')].map((el) => el.dataset.regionArt + ':' + el.dataset.regionLevel).join(' ') +
          ' | ' + document.querySelector('[data-body-map-summary]')?.textContent.trim();
        return same ? now === before : now !== before;
      },
      { before, same },
      { timeout: 5000 }
    );
  const changedFrom = (before) => until(before, false);
  const backTo = (before) => until(before, true);
  const segment = (value) => page.locator(`[data-segmented="body-map-stretch"] [data-segment="${value}"]`);

  await page.goto(BASE + '/body-map', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-body-map-summary]');
  if ((await segment('30').getAttribute('aria-checked')) !== 'true') {
    throw new Error('the body map is not opened on the last 30 days');
  }
  const month = await read();
  await segment('7').click();
  await changedFrom(month);
  await segment('365').click();
  await changedFrom(await read());
  await segment('30').click();
  await backTo(month);

  // Look back's span is the first choice and stays one while other windows are tried.
  const { dateInputValueFromEpochDay } = await import('../src/lib/data/epochDay.ts');
  const day = Math.floor(Date.now() / 86400000);
  const query = `from=${dateInputValueFromEpochDay(day - 9)}&to=${dateInputValueFromEpochDay(day - 3)}`;
  await page.goto(`${BASE}/body-map?${query}`, { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-body-map-summary]');
  if ((await segment('look-back').getAttribute('aria-checked')) !== 'true') {
    throw new Error('a body map opened from Look back is not on its span');
  }
  const carried = await read();
  await segment('90').click();
  await changedFrom(carried);
  await segment('look-back').click();
  await backTo(carried);
} catch (e) {
  fail('body map stretch', e);
}
});

/* The span offer: dragging or tapping a span on Look
   back's rail offers to name it, once, on the rail itself - never a Today
   notice or a tile. Two things worth walking that a unit test cannot reach
   from here: the offer really does stop coming back once dismissed for a
   span the person keeps returning to, and the link it opens really does
   carry the settled span's own two days into the era editor rather than a
   default. `eraOfferDue`'s own overlap arithmetic (lookBackSpan.test.ts) is
   what decides *whether* a span counts as handled; this only proves the
   screen wires that decision to the DOM. */
await flow('span offer', async () => {
try {
  const { dateInputValueFromEpochDay } = await import('../src/lib/data/epochDay.ts');

  /* A span the person set and no era already holds: the start handle
     stepped back by one key press, which commits through the same
     onChange a drag does. */
  const stepStart = async () => {
    const handle = page.locator('[data-span-handle="start"]');
    await handle.waitFor();
    await handle.focus();
    await page.keyboard.press('ArrowLeft');
  };

  // Dismissing the offer stops it coming back for the same span.
  await page.goto(BASE + '/stats', { waitUntil: 'networkidle' });
  await booted();
  await stepStart();
  await page.waitForSelector('[data-era-offer]');
  if (!(await page.locator('[data-era-offer-confirm]').count())) {
    throw new Error('the era offer has no way to name it');
  }
  await page.locator('[data-era-offer-dismiss]').click();
  await page.waitForSelector('[data-era-offer]', { state: 'detached' });
  /* One more step back: a span that overlaps the dismissed one. */
  await stepStart();
  await page.waitForTimeout(900);
  if (await page.locator('[data-era-offer]').count()) {
    throw new Error('a span already dismissed raised the offer again');
  }

  // Naming it opens the era editor with the settled span's own two dates,
  // read off the rail rather than assumed, since the grain a key steps by
  // depends on how long this demo build's rail is.
  await page.goto(BASE + '/stats', { waitUntil: 'networkidle' });
  await booted();
  await stepStart();
  await page.waitForSelector('[data-era-offer]');
  const settled = await page.locator('[data-span-timeline]').evaluate((el) => ({
    start: Number(el.dataset.spanStart),
    end: Number(el.dataset.spanEnd)
  }));
  await page.locator('[data-era-offer-confirm]').click();
  await page.waitForURL('**/settings/eras?**');
  await page.waitForSelector('#era-name');
  const gotStart = await dateValue(page.locator('input[name="era-start"]'));
  const gotEnd = await dateValue(page.locator('input[name="era-end"]'));
  const wantStart = dateInputValueFromEpochDay(settled.start);
  const wantEnd = dateInputValueFromEpochDay(settled.end);
  if (gotStart !== wantStart || gotEnd !== wantEnd) {
    throw new Error(`the era editor opened with the wrong dates: got ${gotStart}..${gotEnd}, wanted ${wantStart}..${wantEnd}`);
  }
  if (new URL(page.url()).search) throw new Error('the query parameters that opened the era editor were never stripped');

  // Cancelled rather than saved, so this leaves no era behind for later flows.
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-sheet]', { state: 'detached' });

  ok('span offer: dismissing stops it, and naming a span opens the editor with its own two dates');
} catch (e) {
  fail('span offer', e);
}
});

/* Tap and drag-to-select use different event paths. Exercise both against the
   same destinations. The wear animation starts after the worker confirms the write. */
async function openQuickAdd(path = '/') {
  await fresh(path);
  await page.locator('[data-nav-fab]').click();
  await page.waitForSelector('[data-fan-target="mood-3"]');
}

/** Press the add button, slide onto a target, let go - one pointer, never
    lifted, which is the gesture the fan exists for. */
async function slideToTarget(selector) {
  const from = await page.locator('[data-nav-fab]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.waitForSelector('[data-fan]');
  /* The fan is in the DOM before it has finished arriving, and it arrives by
     travelling: measuring it mid-transition reads a box up to
     --motion-distance-md away from where it settles, which is enough to aim
     the drag into the gap between two cards. */
  await page.waitForTimeout(500);
  const to = await page.locator(selector).boundingBox();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.waitForSelector(`${selector}[class*="is-armed"]`, { timeout: 4000 });
  await page.mouse.up();
}

await flow('quick add mood', async () => {
try {
  await openQuickAdd();
  await page.locator('[data-fan-target="mood-4"]').click();
  // The seeded face is on the first step, where a new entry opens.
  await page.waitForSelector('[data-entry-step="today"] [data-mood="4"][aria-checked="true"]');
  ok('quick add: a mood opens the editor seeded with it');
} catch (e) { fail('quick add mood', e); }
});

await flow('quick add today', async () => {
try {
  await openQuickAdd();
  await page.locator('[data-fan-target="mood-3"]').click();
  // The seeded face is on the first step, where a new entry opens.
  await page.waitForSelector('[data-entry-step="today"] [data-mood="3"][aria-checked="true"]');
  ok("quick add: a mood is how today's entry starts, seeded with it");
} catch (e) { fail('quick add today', e); }
});

await flow('quick add backdate', async () => {
try {
  await openQuickAdd();
  await page.locator('[data-choose="another-day"]').click();
  /* A disabled placeholder holds #backdate's id until the date-picker chunk lands and swaps
     in the real, value-bound field - so wait for a value rather than for the selector, the
     same shape as the skeleton wait above. */
  await page.waitForFunction(() => (document.querySelector('#backdate'))?.value, null, { timeout: 8000 });
  const wanted = await dateValue(page.locator('#backdate'));
  if (!wanted) throw new Error('the backdate field was empty');
  await page.locator('[data-choose="date"]').click();
  await toTheRest();
  if (!page.url().includes('/entry/new/')) throw new Error(`backdate went to ${page.url()}`);
  ok('quick add: a backdated entry still opens the editor on that day');
} catch (e) { fail('quick add backdate', e); }
});

await flow('quick add failed write', async () => {
try {
  /* A write that did not land must not borrow the animation of one that
     did. Forced through the demo build's own switch rather than by breaking
     the journal, so this checks the branch and not the wreckage: no mark
     flies, the control never wears a tick, and it says so instead. */
  await fresh('/stats');
  await page.evaluate(() => (document.documentElement.dataset.demoFail = 'wear'));
  await page.locator('[data-nav-fab]').click();
  await page.waitForSelector('[data-fan]');
  await page.locator('[data-choose="wear"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-nav-fab]')?.className.includes('is-refusing'),
    null,
    { timeout: 8000 }
  );
  if (await page.locator('[data-fan-flight]').count()) {
    throw new Error('a failed write sent the mark flying anyway');
  }
  /* A failure is announced too, and it is the same region rather than a
     second one: a screen reader user gets told either way. */
  const spoken = await page.locator('[data-quick-add-status]').textContent();
  if (!spoken?.trim()) throw new Error('a failed write said nothing to a screen reader');
  const refused = await page.locator('[data-nav-fab]').evaluate((node) => ({
    shaking: node.className.includes('is-refusing'),
    catching: node.className.includes('is-catching')
  }));
  if (!refused.shaking) throw new Error('the add control did not answer the failure');
  if (refused.catching) throw new Error('the add control played the landed animation on a failure');
  if (await page.locator('[data-nav-fab] [data-add-mark="check"][data-shown]').count()) {
    throw new Error('a failed write wore the landed mark');
  }
  if (!(await page.locator('[data-nav-fab] [data-add-mark="alert"][data-shown]').count())) {
    throw new Error('a failed write did not wear the refused mark');
  }
  await page.evaluate(() => delete document.documentElement.dataset.demoFail);
  ok('quick add: a write that fails says so, and borrows none of the landed animation');
} catch (e) { fail('quick add failed write', e); }
});

await flow('quick add dose', async () => {
try {
  await openQuickAdd();
  await page.locator('[data-choose="dose"]').click();
  await page.waitForSelector('[data-save-dose]');
  ok('quick add: a dose reaches the dose log with its editor already open');
} catch (e) { fail('quick add dose', e); }
});

/* Restores the fill-every-feature state, placed here before the access-mode
   flows for the same reason the recovery-key flow dodges fresh(): those
   flows leave the journal gated, and a gated journal has no demo bar to
   reset with. The jump restores the state the suite has run on since its
   early flows, so nothing written before this point outlives it. */
await flow('restore the full fixture', async () => {
try {
  await fresh('/stats');
  await page.click('[data-fill-every-feature]');
  await page.waitForURL(BASE + '/more', { timeout: 120000 });
  await booted();
  ok('the full fixture is restored for the flows that follow');
} catch (e) { fail('restore the full fixture', e); }
});

await flow('the appointment record', async () => {
try {
  /* The appointment record (ADR-0066): write a
     visit down, edit it, and throw it away.

     The kind suggestions are the half worth walking. Nothing ships in
     either language, so the chip row can only exist once this journal has
     named a kind itself - which means starting from a screen that has
     none and watching one appear, rather than asserting a seeded list. */
  await fresh('/health/appointments');
  /* Counted rather than assumed empty: earlier flows in this walk have
     written consults, and a consult is one of these rows now (ADR-0066). */
  const before = await page.locator('[data-appointment]').count();
  if (await page.locator('[data-kind="ortopeda"]').count()) {
    throw new Error('a kind nobody has ever typed here was offered as a suggestion');
  }

  await page.click('[data-add]');
  await page.waitForSelector('#appointment-kind');
  await page.fill('#appointment-kind', 'ortopeda');
  await page.fill('#appointment-place', 'Poradnia');
  await page.click('[data-save-appointment]');
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-appointment]').length === n,
    before + 1,
    { timeout: 8000 }
  );
  // text-under-test: the row has to show the kind that was typed, which is
  // the whole of what a free-text field with no shipped list can promise.
  const row = page.locator('[data-appointment]', { hasText: 'ortopeda' }); // text-under-test
  if ((await row.count()) !== 1) throw new Error('the appointment that was just written is not on the list');

  /* The room's field and back control: the verb row opens it and its own back returns here.

     Took the second way in with it. The room used to be offered by the prep list as well,
     and pressing back from there was what told smartBack apart from a hardcoded link to
     /health/appointments; the prep list is a section of this screen now, so the room has
     exactly one entry point and that distinction is no longer observable from the app at
     all. What is left to walk is what the room owes its reader either way - a field, one
     back control, and a return to the screen it was opened from. */
  await page.locator('[data-list-row="in-the-room"]').click();
  await page.waitForSelector('[data-in-the-room]');
  if ((await page.locator('[data-screen-back]').count()) !== 1) {
    throw new Error('the room has no back control');
  }
  const roomField = page.locator('[data-field-blind]');
  const roomFieldBox = await roomField.boundingBox();
  const appRootBox = await page.locator('[data-app-root]').boundingBox();
  if (!roomFieldBox || !appRootBox || roomFieldBox.width < appRootBox.width * 0.9) {
    throw new Error('the room has no field under its header');
  }
  await page.click('[data-screen-back]');
  await page.waitForURL('**/health/appointments');
  await page.waitForSelector('[data-appointment]');

  await page.goto(BASE + '/health/appointments', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-appointment-item]');

  /* Editing opens on what is stored, on the appointment's own screen, and the kind just used is offered as a chip - the only
     suggestion the app is entitled to make, since nothing ships in either
     language. Tapping one fills the field rather than storing anything of
     its own. */
  await row.click();
  await page.waitForSelector('[data-appointment-screen]', { timeout: 8000 });
  await page.waitForSelector('[data-kind="ortopeda"]', { timeout: 8000 });
  if ((await page.inputValue('#appointment-place')) !== 'Poradnia') {
    throw new Error('the editor did not open on the appointment that was stored');
  }
  await page.fill('#appointment-kind', '');
  await page.click('[data-kind="ortopeda"]');
  const filled = await page.inputValue('#appointment-kind');
  if (filled !== 'ortopeda') throw new Error(`a kind chip filled the field with ${JSON.stringify(filled)}`);

  await page.fill('#appointment-kind', 'ortopeda dziecięcy');
  await page.click('[data-save-appointment]');
  await page.waitForSelector('[data-appointment-screen] [data-section-heading]:has-text("ortopeda dziecięcy")', { timeout: 8000 }); // text-under-test
  await page.click('[data-screen-back]');
  await page.waitForSelector('[data-appointment]:has-text("ortopeda dziecięcy")', { timeout: 8000 }); // text-under-test

  await page.locator('[data-appointment]', { hasText: 'ortopeda dziecięcy' }).click(); // text-under-test
  await page.waitForSelector('[data-delete-appointment]');
  await page.click('[data-delete-appointment]');
  await page.click('[data-confirm-delete-appointment]');
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-appointment]').length === n,
    before,
    { timeout: 8000 }
  );
  ok('appointments: written, suggested from your own previous kinds, edited and deleted');
} catch (e) { fail('the appointment record', e); }
});

await flow('the calendar handoff', async () => {
try {
  /* The calendar handoff (ADR-0067): the
     sheet's default title stays neutral until the person changes it, and
     an edited title and a typed time both reach the file that gets
     shared. Runs against the appointment surface; the surgery date and a
     letter's unlock day share this same component rather than a second
     implementation. */
  await fresh('/health/appointments');
  await page.click('[data-add]');
  await page.waitForSelector('#appointment-kind');
  await page.fill('#appointment-kind', 'ginekolog');
  await fillDate(page, '#appointment-date', '2026-11-03');
  await page.click('[data-save-appointment]');
  await page.waitForSelector('[data-appointment]:has-text("ginekolog")', { timeout: 8000 }); // text-under-test
  await page.locator('[data-appointment]', { hasText: 'ginekolog' }).click(); // text-under-test

  await page.waitForSelector('[data-add-to-calendar]');
  await page.click('[data-add-to-calendar]');
  await page.waitForSelector('#calendar-handoff-title');
  const defaultTitle = await page.inputValue('#calendar-handoff-title');
  if (!defaultTitle || /ginekolog/i.test(defaultTitle)) {
    throw new Error(`the default title names the appointment rather than staying neutral: ${JSON.stringify(defaultTitle)}`);
  }
  await page.fill('#calendar-handoff-title', 'Wizyta u lekarza');
  await page.evaluate(() => {
    const targetInfo = (target) => target instanceof Element
      ? { tag: target.tagName, id: target.id, data: [...target.attributes].map(({ name }) => name).filter((name) => name.startsWith('data-')).slice(0, 6) }
      : null;
    const trace = { events: [], types: ['pointerdown', 'pointerup', 'click', 'input', 'focusin', 'invalid'] };
    trace.capture = (event) => {
      const picker = document.querySelector('[data-time-picker]');
      if (!picker && event.target?.id !== 'calendar-handoff-time') return;
      trace.events.push({
        type: event.type, at: Math.round(performance.now()), target: targetInfo(event.target),
        insidePicker: !!picker?.contains(event.target),
        entry: picker?.querySelector('[data-time-picker-entry]')?.value ?? null,
        field: document.querySelector('#calendar-handoff-time')?.value ?? null
      });
      if (trace.events.length > 32) trace.events.shift();
    };
    window.__calendarPickerTrace = trace;
    for (const type of trace.types) document.addEventListener(type, trace.capture, true);
  });
  const evaluateDiagnostic = async (callback) => {
    let timer;
    try {
      return await Promise.race([
        page.evaluate(callback),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('calendar picker diagnostic exceeded 5000ms')), 5000);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    await fillTime(page, '#calendar-handoff-time', '09:15');
  } catch (error) {
    try {
      const state = await evaluateDiagnostic(() => {
        const picker = document.querySelector('[data-time-picker]');
        const surface = picker?.closest('[data-sheet]') ?? picker;
        const field = document.querySelector('#calendar-handoff-time');
        const entry = picker?.querySelector('[data-time-picker-entry]');
        const active = document.activeElement;
        return {
          field: field?.value ?? null,
          entry: entry ? { value: entry.value, valid: entry.validity.valid, message: entry.validationMessage } : null,
          picker: picker ? {
            box: picker.getBoundingClientRect().toJSON(),
            inert: !!picker.closest('[inert]'),
            animations: surface.getAnimations().slice(0, 4).map((animation) => ({ state: animation.playState, time: animation.currentTime }))
          } : null,
          focus: active ? { tag: active.tagName, id: active.id, insidePicker: !!picker?.contains(active) } : null,
          events: window.__calendarPickerTrace?.events ?? []
        };
      });
      console.log('CALENDAR PICKER FAILURE ' + JSON.stringify(state));
    } catch (diagnosticError) {
      console.log('CALENDAR PICKER DIAGNOSTICS UNAVAILABLE: ' + diagnosticError.message);
    }
    throw error;
  } finally {
    await evaluateDiagnostic(() => {
      const trace = window.__calendarPickerTrace;
      if (!trace) return;
      for (const type of trace.types) document.removeEventListener(type, trace.capture, true);
      delete window.__calendarPickerTrace;
    }).catch(() => {});
  }

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.locator('[data-share-to-calendar]').click()
  ]);
  if (!download.suggestedFilename().endsWith('.ics')) {
    throw new Error(`the calendar handoff is not named as an .ics file: ${download.suggestedFilename()}`);
  }
  const ics = await readFile(await download.path(), 'utf8');
  if (!ics.includes('SUMMARY:Wizyta u lekarza')) {
    throw new Error('the shared file does not carry the edited title');
  }
  if (!ics.includes('DTSTART:20261103T091500')) {
    throw new Error(`the shared file does not carry the day and time that were set: ${ics.match(/^DTSTART[^\r\n]*/m)?.[0]}`);
  }

  // The editor sheet stayed open behind the handoff sheet the whole time -
  // this is cleanup, not a fresh open.
  await page.waitForSelector('[data-delete-appointment]');
  await page.click('[data-delete-appointment]');
  await page.click('[data-confirm-delete-appointment]');
  ok('calendar handoff: the default title stays neutral, an edited title and time reach the shared file');
} catch (e) { fail('the calendar handoff', e); }
});

await flow('in the room', async () => {
try {
  /* In the room: the standing prep list read
     one question per screen, and what gets jotted arriving in the debrief
     attributed to the question it was typed under.

     Two questions of this flow's own, and it walks forward to find the
     first of them rather than assuming a position: the standing list is
     whatever the demo jump and the flows above have left on it, and this
     one appends to the end of it. */
  await fresh('/health/appointments');

  const ASKED = 'ask about the dose';
  const REFERRAL = 'ask about the referral';
  let questionCount = await page.locator('[data-appointment-item]').count();
  for (const question of [ASKED, REFERRAL]) {
    /* The prep list's own add, beside its heading - `[data-add]` in the screen header books
       an appointment. */
    await page.click('[data-add-prep]');
    await page.waitForSelector('#appointment-prep-input');
    await page.fill('#appointment-prep-input', question);
    await page.click('[data-save-appointment-item]');
    questionCount += 1;
    // The row landing is what says the write went through. Navigating on
    // the click alone would leave every check below passing over a shorter
    // list than the one this flow thinks it wrote.
    await page.waitForFunction(
      (n) => document.querySelectorAll('[data-appointment-item]').length === n,
      questionCount,
      { timeout: 8000 }
    );
  }

  /* The way in, offered once there is a question to read. Also the control
     case for the chromeless check below: the bar has to be here first, or
     its absence in the room proves nothing. */
  if (!(await page.locator('[data-app-nav]').count())) {
    throw new Error('the visit screen has no tab bar, so losing one in the room would say nothing');
  }
  await page.waitForSelector('[data-list-row="in-the-room"]');

  /* A visit today, so the room has an appointment to attribute answers to.
     The date field opens on today already, so saving without touching it is
     what books one for this morning. */
  const appointmentsBefore = await page.locator('[data-appointment]').count();
  await page.click('[data-add]');
  await page.waitForSelector('#appointment-kind');
  await page.fill('#appointment-kind', 'endokrynolog');
  await page.click('[data-save-appointment]');
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-appointment]').length === n,
    appointmentsBefore + 1,
    { timeout: 8000 }
  );

  await page.waitForSelector('[data-list-row="in-the-room"]', { timeout: 8000 });
  await page.click('[data-list-row="in-the-room"]');
  await page.waitForSelector('[data-in-the-room]', { timeout: 8000 });

  if (await page.locator('[data-app-nav]').count()) {
    throw new Error('the room kept the tab bar, which is four ways to leave it by accident');
  }
  if ((await page.locator('[data-room-question]').count()) !== 1) {
    throw new Error('the room is showing more than one question at a time');
  }

  const questionOnScreen = async () => (await page.textContent('[data-room-question]')).trim();
  let steps = 0;
  while ((await questionOnScreen()) !== ASKED) {
    if (steps > 60) throw new Error('walked the whole prep list without reaching the question just written');
    await page.click('[data-room-next]');
    steps += 1;
  }

  /* Advanced past with the field left alone, which has to leave nothing
     behind: this question must not reach the debrief below. */
  await page.click('[data-room-next]');
  await page.waitForFunction(
    (t) => document.querySelector('[data-room-question]')?.textContent.trim() === t,
    REFERRAL,
    { timeout: 8000 }
  );

  const ANSWER = 'she is writing it this week';
  await page.fill('[data-room-answer]', ANSWER);

  /* Back one and forward again: the answer belongs to its question rather
     than to the field, so it survives the walk. */
  await page.click('[data-room-previous]');
  await page.waitForFunction(
    (t) => document.querySelector('[data-room-question]')?.textContent.trim() === t,
    ASKED,
    { timeout: 8000 }
  );
  if ((await page.inputValue('[data-room-answer]')) !== '') {
    throw new Error('a question nobody answered is showing somebody else\'s answer');
  }
  await page.click('[data-room-next]');
  await page.waitForFunction(
    (t) => document.querySelector('[data-room-question]')?.textContent.trim() === t,
    REFERRAL,
    { timeout: 8000 }
  );
  if ((await page.inputValue('[data-room-answer]')) !== ANSWER) {
    throw new Error('walking back and forward lost what was jotted');
  }

  /* Leaving the screen entirely and coming back: the in-page previous/next walk above never
     remounts the component, so it cannot catch an answer only held in module state getting
     lost - or wiped by this screen's own empty state - the moment it remounts.

     The header's own back control, not `page.goto`: a `goto` is a full browser navigation
     and reloads the document, which would wipe the module state under test along with
     everything else - proving nothing about "survives back and return" beyond what a killed
     process already covers elsewhere. The client-side route change this control makes is
     what "the same app process" actually means here. */
  await page.click('[data-screen-back]');
  await page.waitForSelector('[data-list-row="in-the-room"]');
  await page.click('[data-list-row="in-the-room"]');
  await page.waitForSelector('[data-in-the-room]', { timeout: 8000 });
  steps = 0;
  while ((await questionOnScreen()) !== REFERRAL) {
    if (steps > 60) throw new Error('walked the whole prep list without reaching the question just written, after returning');
    await page.click('[data-room-next]');
    steps += 1;
  }
  if ((await page.inputValue('[data-room-answer]')) !== ANSWER) {
    throw new Error('leaving the room and coming back lost what was jotted');
  }

  // The one way out, which carries what was jotted into the debrief.
  await page.click('[data-room-done]');
  // The debrief opens on the first step like any new entry; its scaffold is with the note.
  await toTheRest();
  await page.waitForSelector('#ed-note', { timeout: 8000 });
  await page.waitForFunction(
    (answer) => document.querySelector('#ed-note')?.value.includes(answer),
    ANSWER,
    { timeout: 8000 }
  );
  const note = await page.inputValue('#ed-note');
  if (!note.includes(REFERRAL)) throw new Error('the answer reached the debrief without its question: ' + note);
  if (note.indexOf(REFERRAL) > note.indexOf(ANSWER)) {
    throw new Error('the answer is printed above the question it answers: ' + note);
  }
  if (note.includes(ASKED)) {
    throw new Error('a question advanced past without an answer still reached the debrief: ' + note);
  }

  /* Left unsaved on purpose - the entry is not this flow's to write - and
     the visit it was booked for is taken back off the record, so the flows
     after this one see the appointment list they would have seen. */
  await page.goto(BASE + '/health/appointments', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-appointment]', { hasText: 'endokrynolog' }).first().click(); // text-under-test: the visit this flow booked
  await page.waitForSelector('[data-delete-appointment]');
  await page.click('[data-delete-appointment]');
  await page.click('[data-confirm-delete-appointment]');
  await page.waitForFunction(
    (n) => document.querySelectorAll('[data-appointment]').length === n,
    appointmentsBefore,
    { timeout: 8000 }
  );

  /* And with that visit gone there is nothing today for an answer to belong
     to, so the questions are still readable and the field is not offered -
     rather than taking what somebody types and dropping it on the way out.
     Deterministic here because this flow just deleted the one appointment it
     booked, and neither demo seed writes one on today. */
  await page.goto(BASE + '/health/appointments/in-the-room', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-room-question]', { timeout: 8000 });
  if (await page.locator('[data-room-answer]').count()) {
    throw new Error('the room offered a field to jot in on a day with no visit to attach it to');
  }
  if (!(await page.locator('[data-room-done]').count())) throw new Error('the room lost its way out');
  ok('in the room: the prep list one question per screen, chromeless, and a jotted answer reaching the debrief under its own question');
} catch (e) { fail('in the room', e); }
});

await flow('cycle tracking opt-in', async () => {
try {
  /* Cycle tracking stays out of sight until it is asked for. The demo journal is transfemme
     by construction - estradiol, no testosterone - so by default not one surface names the
     cycle log, while the log itself keeps its records and its direct URL. Two ways in,
     walked one after the other: the explicit opt-in switch in Settings, and an active
     testosterone episode, which surfaces it with the switch back off. */
  /* Cycle tracking is hosted on Changes instead of having a row on More, so "the hub does not name it" is now structural and an
     absence check there would pass whatever this gate did. What is left to walk is the
     surface that does name it behind the gate, and `cycle-events` is a handle this flow
     goes on to wait for - so its absence here means something (and a deleted handle cannot
     assert it is gone). */
  await fresh('/care');
  if ((await page.locator('[data-cycle-event]').count()) || (await page.locator('[data-list-row="cycle-events"]').count())) {
    throw new Error('the changes screen named the cycle log with no testosterone and no opt-in');
  }
  if (await page.locator('[data-cycle-events-link]').count()) {
    throw new Error('regimen linked the cycle log without a testosterone episode');
  }

  // The direct URL still answers, records intact - hiding a row never
  // closes a screen. `data-cycle-event` only names a row inside
  // the strip's current week now, and the
  // fixture's events land roughly monthly, so a week can hold none by
  // chance; `data-cycle-events-today` is the row the non-empty branch
  // always draws regardless of which week that is.
  await page.goto(BASE + '/health/cycle-events', { waitUntil: 'networkidle' });
  if ((await page.locator('[data-cycle-events-today]').count()) === 0) {
    throw new Error('the cycle log lost its records behind the hidden row');
  }

  // Way in one: the explicit opt-in, for someone no regimen speaks for.
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await openFeatures();
  await page.locator('[data-cycle-tracking-toggle] [role="switch"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-cycle-tracking-toggle] [role="switch"]')?.getAttribute('aria-checked') === 'true',
    null,
    { timeout: 8000 }
  );
  await page.goto(BASE + '/care', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-list-row="cycle-events"]', { timeout: 8000 });

  // Explicit off stays off, including during the testosterone episode below.
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await openFeatures();
  await page.locator('[data-cycle-tracking-toggle] [role="switch"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-cycle-tracking-toggle] [role="switch"]')?.getAttribute('aria-checked') === 'false',
    null,
    { timeout: 8000 }
  );
  ok('cycle tracking: hidden by default, surfaced by the opt-in, records and direct URL untouched');
} catch (e) { fail('cycle tracking opt-in', e); }
});

await flow('cycle tracking testosterone', async () => {
try {
  const daysAgoIso = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  /* An explicit off choice keeps the regimen's offer hidden. Turning the
     choice on with a keyboard then restores the offer. */
  async function checkCycleOffers(shown, locale) {
    await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
    await booted();
    await page.locator(`[data-segment="${locale}"]`).click();
    await page.waitForFunction((language) =>
      document.querySelector('[data-nav-item="home"] [data-nav-label]')?.textContent === (language === 'pl' ? 'Dzisiaj' : 'Today'), locale);
    await booted();
    if (await page.locator('[data-sheet]').count()) {
      await page.keyboard.press('Escape');
      await page.locator('[data-sheet]').waitFor({ state: 'detached' });
    }
    await openFeatures();
    const switchName = locale === 'pl' ? 'Śledzenie cyklu' : 'Cycle tracking';
    const cycleSwitch = page.getByRole('switch', { name: switchName });
    await cycleSwitch.waitFor();
    const announced = await cycleSwitch.getAttribute('aria-checked');
    if (announced !== String(shown)) {
      throw new Error(`${locale} cycle switch announced ${announced}, expected ${shown}`);
    }

    await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
    await booted();
    await page.waitForSelector('[data-episode]');
    const regimenOffer = page.locator('[data-cycle-events-link]');
    if (shown) await regimenOffer.waitFor();
    if (Boolean(await regimenOffer.count()) !== shown) {
      throw new Error(`${locale} regimen cycle offer visibility disagreed`);
    }
    if (shown) {
      const name = locale === 'pl' ? /Cykl/ : /Cycle/;
      if (await page.getByRole('link', { name }).count() === 0) throw new Error(`${locale} regimen cycle offer has no announced name`);
    }
    await page.goto(BASE + '/care', { waitUntil: 'networkidle' });
    await booted();
    await page.waitForSelector('[data-hosted-reserve="care"]', { state: 'attached' });
    if (shown) await page.locator('[data-list-row="cycle-events"]').waitFor();
    if (Boolean(await page.locator('[data-list-row="cycle-events"]').count()) !== shown) {
      throw new Error(`${locale} changes cycle offer visibility disagreed`);
    }
    if (shown) {
      const name = locale === 'pl' ? /Cykl/ : /Cycle/; // the row's own title, since the all-events row left Changes
      if (await page.getByRole('link', { name }).count() === 0) throw new Error(`${locale} changes cycle offer has no announced name`);
    }

    await page.goto(BASE + '/entry/new/today', { waitUntil: 'networkidle' });
    await booted();
    // The cards are on a new entry's body step; the body map is there either way.
    await toEntryStepWith(page, '[data-editor-section="body"], [data-contextual="cycle-event"]');
    const cyclePanel = page.locator('[data-contextual="cycle-event"]');
    if (Boolean(await cyclePanel.count()) !== shown) throw new Error(`${locale} entry cycle prompt visibility disagreed`);
    if (shown) {
      const chipNames = locale === 'pl' ? ['Krwawienie', 'Plamienie', 'Pusto'] : ['Period', 'Spotting', 'Clear'];
      for (const name of chipNames) {
        if (await cyclePanel.getByRole('button', { name, pressed: false }).count() !== 1) {
          throw new Error(`${locale} entry cycle control ${name} lost its announced name or state`);
        }
      }
    }

    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    await booted();
    await page.locator('[data-edit-today]').click();
    await page.waitForSelector('[data-home-editing]');
    const todayCycle = page.locator('[data-edit-add="cycle-events"], [data-edit-pinned-row="cycle-events"]');
    if (shown) await todayCycle.first().waitFor();
    if (Boolean(await todayCycle.count()) !== shown) throw new Error(`${locale} Today cycle offer visibility disagreed`);
    if (shown) {
      const name = locale === 'pl' ? /(?:Przypnij|Odepnij).*Cykl/ : /(?:Pin|Unpin).*Cycle/;
      if (await page.getByRole('button', { name }).count() === 0) throw new Error(`${locale} Today cycle offer has no announced name`);
    }
  }

  await fresh('/settings');
  await openFeatures();
  const initialSwitch = page.locator('[data-cycle-tracking-toggle] [role="switch"]');
  await initialSwitch.waitFor();
  if (await initialSwitch.getAttribute('aria-checked') === 'false') {
    await initialSwitch.click();
    await page.waitForFunction(() => document.querySelector('[data-cycle-tracking-toggle] [role="switch"]')?.getAttribute('aria-checked') === 'true');
  }
  await initialSwitch.click();
  await page.waitForFunction(() => document.querySelector('[data-cycle-tracking-toggle] [role="switch"]')?.getAttribute('aria-checked') === 'false');
  await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
  await booted();
  await page.click('[data-add]');
  await page.click('[data-own]');
  await page.waitForSelector('#regimen-drug');
  await page.fill('#regimen-drug', 'Testosterone cypionate');
  await page.fill('#regimen-dose', '100');
  await page.fill('#regimen-dose-unit', 'mg');
  await page.fill('#regimen-route', 'im');
  await page.fill('#regimen-interval', 'weekly');
  await fillDate(page, '#regimen-start', daysAgoIso(2));
  await page.click('[data-save-regimen]');
  // The editor sheet saves in place: wait for the episode to be listed, or
  // the next goto races the write and the regimen is never saved.
  await page.locator('[data-episode]', { hasText: 'Testosterone' }).first().waitFor({ timeout: 8000 }); // text-under-test: the drug I just typed
  await page.waitForFunction(() => !document.querySelector('[data-cycle-events-link]'), null, { timeout: 8000 });
  await checkCycleOffers(false, 'en');
  await checkCycleOffers(false, 'pl');
  await page.goto(BASE + '/settings', { waitUntil: 'networkidle' });
  await openFeatures();
  const cycleSwitch = page.locator('[data-cycle-tracking-toggle] [role="switch"]');
  await cycleSwitch.waitFor();
  if (await cycleSwitch.getAttribute('aria-checked') !== 'false') {
    throw new Error('explicit off did not survive an active testosterone regimen');
  }
  await cycleSwitch.focus();
  await cycleSwitch.press('Space');
  await page.waitForFunction(
    () => document.querySelector('[data-cycle-tracking-toggle] [role="switch"]')?.getAttribute('aria-checked') === 'true',
    null,
    { timeout: 8000 }
  );
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await openFeatures();
  if (await page.locator('[data-cycle-tracking-toggle] [role="switch"]').getAttribute('aria-checked') !== 'true') {
    throw new Error('cycle choice did not survive reload');
  }
  await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-cycle-events-link]', { timeout: 8000 });
  await checkCycleOffers(true, 'pl');
  await checkCycleOffers(true, 'en');

  await page.goto(BASE + '/care', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-list-row="cycle-events"]', { timeout: 8000 });

  // End the episode the way the concurrent-episodes flow does: an end date
  // of yesterday, so it stops being active today, saved from the editor.
  await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
  await page.locator('[data-episode]', { hasText: 'Testosterone' }).first().click(); // text-under-test: the drug I just typed
  await page.waitForSelector('#regimen-end');
  await fillDate(page, '#regimen-end', daysAgoIso(1));
  await page.click('[data-save-regimen]');
  await page.waitForSelector('#regimen-end', { state: 'detached', timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('[data-cycle-events-link]'), null, { timeout: 8000 });

  await page.goto(BASE + '/care', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-list-row="cycle-events"]', { timeout: 8000 });
  ok('cycle tracking: explicit off hides regimen offer; keyboard on restores it');
} catch (e) { fail('cycle tracking testosterone', e); }
});


await flow('changes noticed axis', async () => {
try {
  /* The effects axis on "changes you've noticed". Quick add's effects row went with, so
     what is left of this flow is the axis, which needs a bare persona with one estradiol
     episode far enough back for a change to be marked against it. */
  const localIso = (daysAgo = 0) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  /* Back to the bare persona, which alone gives the "no regimen yet" this
     flow needs (demo-persona-has-no-doses-or-procedures): by this point in
     the suite "Fill every feature" has been running since around flow 100,
     and its own estradiol episode started 500 days ago. The effects
     timeline anchors on the earliest HRT episode in the whole journal
     (hrtAnchor.test.ts), so the episode this flow adds is the anchor only
     if the journal starts bare. Nothing later in this file reads regimen,
     dose or injection-map state, so resetting here does not cost any flow
     after it. */
  await fresh('/body/hair-removal'); // any settings-area route boots the shell before the demo bar is queried
  await page.click('[data-reset-demo]');
  await page.waitForURL(BASE + '/');
  await booted();

  // Add an active estradiol regimen episode starting today
  await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
  await page.click('[data-add]');
  await page.click('[data-own]');
  await page.waitForSelector('#regimen-drug');
  await page.fill('#regimen-drug', 'Estradiol valerate');
  await page.fill('#regimen-dose', '4');
  await page.fill('#regimen-dose-unit', 'mg');
  await page.fill('#regimen-route', 'oral');
  await page.fill('#regimen-interval', 'daily');
  await page.click('[data-save-regimen]');
  await page.waitForSelector('[data-episode]', { timeout: 8000 });

  // Move the anchor episode to 400 days ago (>12 months)
  await page.goto(BASE + '/care/regimen', { waitUntil: 'networkidle' });
  await page.locator('[data-episode]').first().click();
  await page.waitForSelector('#regimen-start');
  await fillDate(page, '#regimen-start', localIso(400));
  await page.click('[data-save-regimen]');
  await page.waitForTimeout(500);

  /* The axis at the top of "changes you've noticed". It runs on the journal this flow has just left behind - a
     bare persona with one estradiol episode 400 days ago and nothing marked
     against it - which is why it sits inside this flow rather than in one of
     its own: a later flow would have to rebuild that journal to get an empty
     line to start from.

     What only a browser can answer here: that a mark drawn on the axis opens
     the same sheet the row below it opens, and that clearing the marker takes
     the mark off the line. The arithmetic behind the positions is
     noticedAxis.test.ts's. */
  await page.goto(BASE + '/care/changes', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-noticed-axis]');
  if ((await page.locator('[data-noticed-mark]').count()) !== 0) {
    throw new Error('the axis drew a mark on a journal with nothing marked');
  }

  await page.locator('[data-effect-group="feminizing::body_shape"] [aria-expanded]').first().click();
  const effectRow = page.locator('[data-list-row="breast_development"]');
  await effectRow.waitFor();
  /* Read rather than written down: the name is catalogue copy, and a
     walkthrough that spells it out fails the day it is reworded. */
  const effectName = (await effectRow.locator('[data-row-title]').first().textContent()).trim();
  await effectRow.click();
  await page.waitForSelector('#effect-date');
  await fillDate(page, '#effect-date', localIso(120));
  await page.click('[data-save-effect]');
  await page.waitForSelector('[data-noticed-mark="breast_development"]', { timeout: 8000 });

  const mark = page.locator('[data-noticed-mark="breast_development"]');
  const markLabel = await mark.getAttribute('aria-label');
  if (!markLabel || !markLabel.includes(effectName)) {
    throw new Error(`the mark announced itself as "${markLabel}", which does not name ${effectName}`);
  }

  // The drawing is a way into the record, not only a picture of it.
  await mark.click();
  await page.waitForSelector('[data-clear-effect]', { timeout: 8000 });
  await page.click('[data-clear-effect]');
  await page.waitForSelector('[data-noticed-mark="breast_development"]', { state: 'detached', timeout: 8000 });

  // Clearing is the one removal on this screen that used to have no way back.
  await page.waitForSelector('[data-toast-kind="record-deleted"] [data-toast-action]', { timeout: 8000 });
  await page.click('[data-toast-kind="record-deleted"] [data-toast-action]');
  await page.waitForSelector('[data-noticed-mark="breast_development"]', { timeout: 8000 });

  ok('personal effects: a change marked from the list lands on the axis, its mark opens the editor again, and clearing it can be undone');
} catch (e) { fail('changes noticed axis', e); }
});



await flow('quick add wear session', async () => {
try {
  /* The wear session is the one target that reads the journal before it
     draws itself, because it is two things: nothing running, so this
     starts; something running, so this stops it. Both resolve in place, and
     the whole point of it being here is that a session started late is a
     session recorded wrong - so this checks it never leaves the screen, and
     that the row comes back saying the other thing. */
  // Quick add repeats the last wear kind, so log a finished session first.
  await fresh('/body/wear');
  await page.locator('[data-add]').click();
  await page.locator('[data-sheet] [data-segment="backfill"]').click();
  await page.locator('#wear-duration').fill('1');
  await page.locator('[data-save-wear-session]').click();
  await page.waitForSelector('[data-sheet]', { state: 'detached' });

  await page.goto(BASE + '/stats', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-nav-fab]').click();
  await page.waitForSelector('[data-choose="wear"]:enabled', { timeout: 8000 });
  const startLabel = (await page.locator('[data-choose="wear"]').textContent()).trim();
  if (await page.locator('[data-choose="wear"][data-wear-running]').count()) {
    throw new Error('Quick add offered Stop before this flow started a session');
  }
  await page.locator('[data-choose="wear"]').click();
  await page.waitForSelector('[data-fan-flight]', { timeout: 8000 });
  if (!page.url().includes('/stats')) throw new Error(`starting a session left for ${page.url()}`);

  await page.locator('[data-nav-fab]').click();
  await page.waitForSelector('[data-choose="wear"][data-wear-running]', { timeout: 8000 });
  const stopLabel = (await page.locator('[data-choose="wear"]').textContent()).trim();
  if (stopLabel === startLabel) throw new Error(`the row still says "${stopLabel}" with a session running`);
  await page.locator('[data-choose="wear"]').click();
  await page.waitForSelector('[data-fan-flight]', { timeout: 8000 });

  await page.goto(BASE + '/body/wear', { waitUntil: 'networkidle' });
  await booted();
  /* [data-skeleton] used to match nothing - Skeleton.svelte only ever wrote
     `class="skeleton"` - so this wait was a no-op from its first tick.
     Skeleton.svelte now stamps data-skeleton on its own root,
     chosen over pointing this wait at something wear-log-specific because
     every other screen that shows a Skeleton while loading gets the same
     real wait for free. */
  await page.waitForFunction(() => !document.querySelector('[data-skeleton]'), null, { timeout: 8000 });
  if (!(await page.getByRole('heading', { level: 1 }).count())) throw new Error('the wear log did not render');
  ok('quick add: a wear session starts and stops in place, and the row says which');
} catch (e) { fail('quick add wear session', e); }
});

await flow('quick add slide to a row', async () => {
try {
  await fresh('/');
  await slideToTarget('[data-choose="another-day"]');
  await page.waitForSelector('#backdate');
  ok('quick add: pressing and sliding onto a row runs it, with no second tap');
} catch (e) { fail('quick add slide to a row', e); }
});

await flow('quick add slide to a mood', async () => {
try {
  await fresh('/');
  await slideToTarget('[data-fan-target="mood-2"]');
  // The seeded face is on the first step, where a new entry opens.
  await page.waitForSelector('[data-entry-step="today"] [data-mood="2"][aria-checked="true"]');
  ok('quick add: the slide crosses the mood row too, and picks off it');
} catch (e) { fail('quick add slide to a mood', e); }
});

await flow('quick add press without a slide', async () => {
try {
  /* Letting go over the button itself chooses nothing, which is what makes
     one rule serve both gestures: the fan stays up to be tapped. */
  await fresh('/');
  const fab = await page.locator('[data-nav-fab]').boundingBox();
  await page.mouse.move(fab.x + fab.width / 2, fab.y + fab.height / 2);
  await page.mouse.down();
  await page.waitForSelector('[data-fan]');
  await page.mouse.up();
  await page.waitForTimeout(300);
  if (!(await page.locator('[data-fan-target="mood-3"]').count())) {
    throw new Error('releasing on the button chose something, or closed the fan');
  }
  ok('quick add: releasing without going anywhere leaves the fan up to tap');
} catch (e) { fail('quick add press without a slide', e); }
});

/* Set the shell's --inset-* tokens because desktop Chromium reports zero
   safe-area insets. Check the rendered content and bar against those values. */
const CUTOUT = { top: 48, right: 0, bottom: 24, left: 0 };

async function withSimulatedInsets(fn) {
  await page.evaluate((cutout) => {
    for (const [side, px] of Object.entries(cutout)) {
      document.documentElement.style.setProperty(`--inset-${side}`, `${px}px`);
    }
  }, CUTOUT);
  try {
    return await fn();
  } finally {
    await page.evaluate(() => {
      for (const side of ['top', 'right', 'bottom', 'left']) {
        document.documentElement.style.removeProperty(`--inset-${side}`);
      }
    });
  }
}

/* Every measurement below is taken against the app frame, never against the
   window. The two are not the same thing here: this suite runs the demo
   build, whose review bar sits above the app and pushes it down the page, so
   a check written as "content starts at least 48px down" passes on the bar's
   own height while the inset it claims to be testing is ignored. That is not
   a hypothetical - it is what the first version of these four checks did,
   and three of them passed that way. */
async function appFrame() {
  return page.evaluate(() => {
    const { top, bottom } = document.querySelector('[data-app-root]').getBoundingClientRect();
    return { top, bottom };
  });
}

await flow('top inset clears content', async () => {
try {
  await fresh('/more');
  await withSimulatedInsets(async () => {
    const app = await appFrame();
    /* The hub's own first content, not a wrapper's padding: whatever a
       screen is built from has to start below the cutout. */
    const contentTop = await page
      .getByRole('heading', { level: 2 })
      .first()
      .evaluate((node) => node.getBoundingClientRect().top);
    const safeFrom = app.top + CUTOUT.top;
    if (contentTop < safeFrom) {
      throw new Error(`More hub content starts ${safeFrom - contentTop}px inside a ${CUTOUT.top}px cutout`);
    }
    ok('a screen renders clear of the top inset');
  });
} catch (e) { fail('top inset clears content', e); }
});

await flow('bottom inset clears the bar', async () => {
try {
  await fresh('/more');
  await withSimulatedInsets(async () => {
    const app = await appFrame();
    const barBottom = await page
      .locator('[data-app-nav]')
      .evaluate((node) => node.getBoundingClientRect().bottom);
    const safeTo = app.bottom - CUTOUT.bottom;
    if (barBottom > safeTo) {
      throw new Error(`the bar ends ${barBottom - safeTo}px inside the ${CUTOUT.bottom}px bottom inset`);
    }
    ok('the bar floats clear of the bottom inset');
  });
} catch (e) { fail('bottom inset clears the bar', e); }
});

await flow('bar clearance survives a full scroll', async () => {
try {
  await fresh('/more');
  await withSimulatedInsets(async () => {
    /* The scroll region reserves the bar's whole footprint, so the last
       thing on a screen is reachable rather than sitting under it. Measured
       after scrolling to the end, because padding being declared is not the
       same claim as content clearing. */
    const lastRowBottom = await page.evaluate(async () => {
      const main = document.querySelector('[data-app-scroll-region]');
      main.scrollTop = main.scrollHeight;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      /* The hub's rows are ListRow now, whose own handle is data-list-row rather than a
         hub-specific attribute. */
      const rows = document.querySelectorAll('[data-list-row]');
      return rows[rows.length - 1].getBoundingClientRect().bottom;
    });
    const barTop = await page
      .locator('[data-app-nav]')
      .evaluate((node) => node.getBoundingClientRect().top);
    if (lastRowBottom > barTop) {
      throw new Error(`the last row ends ${lastRowBottom - barTop}px under the bar`);
    }
    ok('scrolled to the end, the last row still clears the bar');
  });
} catch (e) { fail('bar clearance survives a full scroll', e); }
});

await flow('Home keeps the flag out of the status bar', async () => {
try {
  await fresh('/');
  await withSimulatedInsets(async () => {
    const app = await appFrame();
    /* This used to assert the opposite. Home's field was the one deliberate bleed, so the
       sun's centre landed on the window's own corner and the rings ran up behind the status
       bar - and the bar's icons, which Android draws in one tint over whatever the app
       painted, crossed two to four of them and disappeared.

       So the claim is now the plain one every other screen makes with it, every field
       having stopped crossing the inset in the same pass: nothing Home paints, decoration
       included, starts above the line the field's own floor sets. */
    const { headerTop, sunPaintedTop, greetingTop } = await page.evaluate(() => {
      /* The outermost ring is a whole disc in layout terms and only its
         bottom-left quarter is painted (clip-path on .sun i), so the box
         reaches a full radius above the centre while nothing up there is
         drawn. The painted edge is the centre line, which is the box's
         own middle. */
      const ring = document.querySelector('[data-flag-sun] i');
      const box = ring?.getBoundingClientRect();
      return {
        headerTop: document.querySelector('[data-home-header]').getBoundingClientRect().top,
        sunPaintedTop: box ? box.top + box.height / 2 : null,
        greetingTop: document.querySelector('[data-home-hero]').getBoundingClientRect().top
      };
    });
    /* Not the whole cutout: `--field-bleed-top` is the slack the status bar
       leaves under its own icons, which every field takes back
       (theme/base.css). At this CUTOUT that is the full 12px, so the line
       the field and the sun have to stay below is the cutout less that. */
    const bleed = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--field-bleed-top'))
    );
    const safeFrom = app.top + CUTOUT.top;
    const fieldFloor = safeFrom - bleed;
    if (headerTop < fieldFloor) {
      throw new Error(
        `Home's field starts ${fieldFloor - headerTop}px above its floor in a ${CUTOUT.top}px cutout (bleed ${bleed})`
      );
    }
    if (sunPaintedTop === null) {
      throw new Error('Home drew no sun to measure');
    }
    /* Half a pixel of slack: the ring's diameter can be fractional, so the
       centre line lands on a half pixel while the field's top does not. */
    if (sunPaintedTop < fieldFloor - 0.5) {
      throw new Error(`the sun paints ${fieldFloor - sunPaintedTop}px above the field's floor`);
    }
    if (greetingTop < safeFrom) {
      throw new Error(`the greeting sits ${safeFrom - greetingTop}px inside the cutout`);
    }
    ok('Home starts below the inset, sun included, so the status bar sits on the page');
  });
} catch (e) { fail('Home keeps the flag out of the status bar', e); }
});

/* The one screen over the unprompted registry. This is a browser, so the notify column is
   the interesting half here: its switches are absent rather than shown and inert, since a
   browser cannot fire a scheduled notification while the app is closed - what the
   walkthrough can hold on web is that absence plus the screen still saying why. The Home
   column is not Android-only and keeps working, the same as when it was its own screen; its
   switches themselves are Android-and-web and are held by registry.test.ts and each
   producer's own test. */
await flow('the unprompted registry view', async () => {
try {
  await fresh('/settings');
  await page.locator('[data-list-row="notifications"]').click();
  await page.waitForSelector('[data-screen]');
  if ((await page.getByRole('heading', { level: 1 }).count()) === 0) {
    throw new Error('the merged screen rendered no heading');
  }
  if (await page.locator('[data-notification]').count()) {
    throw new Error('a notification toggle rendered on web, where it can never fire');
  }
  if (await page.locator('[data-quiet-hours]').count()) {
    throw new Error('quiet hours rendered on web, over notifications that cannot happen');
  }

  /* The Home column beside it, on the same screen, in the same load: its
     rows are what Home may show and are not Android-only. Not a
     hand-counted total: the registry's own claim is that a later ticket
     adds one array entry and no markup, and a number here would make that a
     walkthrough edit. registry.test.ts owns the list; what this holds is
     that the screen drew the registry rather than nothing. */
  const tiles = await page.locator('[data-live-tile]').count();
  if (tiles < 3) throw new Error('the show column drew ' + tiles + ' rows');
  for (const key of ['wrapped', 'on-this-day', 'stock-notice']) {
    if (!(await page.locator(`[data-live-tile="${key}"]`).count())) {
      throw new Error(key + ' is missing from the show column');
    }
  }
  /* And Today's own thirteen are not here any more:
     a live tile is arranged in the editor on the page it draws on. */
  for (const key of ['dose-panel', 'wear-timer']) {
    if (await page.locator(`[data-live-tile="${key}"]`).count()) {
      throw new Error(key + ' is still switched here as well as in Today\'s editor');
    }
  }
  /* Remaining prompts that came off Settings' Tracking section. The
     roadmap's milestone prompt moved onto the roadmap, the binder cue onto Wear. */
  for (const key of ['roadmap-milestone-sync', 'wear-duration-cue']) {
    if (await page.locator(`[data-prompt="${key}"]`).count()) {
      throw new Error('the ' + key + ' prompt is still on the notifications screen');
    }
  }
  for (const key of ['guided-prompts']) {
    if (!(await page.locator(`[data-prompt="${key}"]`).count())) {
      throw new Error('the ' + key + ' prompt did not arrive with the rest');
    }
  }
  if (await page.locator('[data-prompt="wear-duration-cue"]').count()) {
    throw new Error('the binder cue switch still appears in Notifications');
  }
  await page.goto(BASE + '/body/wear', { waitUntil: 'networkidle' });
  const cue = page.locator('[data-wear-cue-switch] [role="switch"]');
  await cue.waitFor();
  const beforeCue = await cue.getAttribute('aria-checked');
  await cue.click();
  if ((await cue.getAttribute('aria-checked')) === beforeCue) {
    throw new Error('the binder cue switch on Wear did not change');
  }
  await page.reload({ waitUntil: 'networkidle' });
  if ((await page.locator('[data-wear-cue-switch] [role="switch"]').getAttribute('aria-checked')) === beforeCue) {
    throw new Error('the binder cue switch on Wear did not persist');
  }

  ok('the notification registry stays on its screen; the binder cue switch persists on Wear');
} catch (e) { fail('the unprompted registry view', e); }
});

/* File a canvas image through the real chooser and encrypted store (ADR-0065).
   Find and open it, then delete it and check that the seeded list count returns. */
await flow('a place for paper', async () => {
try {
  await fresh('/media/documents');
  await page.locator('[data-add]').waitFor();
  const paperBefore = await page.locator('[data-list-row]').count();

  const page1994 = await labSlipImage(['CITY HOSPITAL', 'Diagnosis, 1994']);
  page.once('filechooser', (chooser) =>
    chooser.setFiles({ name: 'scan_0142.png', mimeType: 'image/png', buffer: page1994 })
  );
  await page.locator('[data-add]').click();
  await page.waitForSelector('#document-title');

  /* Refused with no title, which is the whole of what makes a document
     findable again: search matches the title and nothing else. */
  if (!(await page.locator('[data-save-document]').isDisabled())) {
    throw new Error('a document with no title can be saved');
  }

  await page.locator('#document-title').fill('Diagnosis, 1994');
  // Years before this journal's own first entry, which is the case the
  // editable date exists for.
  await fillDate(page, '#document-day', '1994-06-30');
  await page.locator('[data-save-document]').click();
  /* Counted rather than waited for, and found by its own text in JS, for
     the reason the flow below spells out: the demo persona files paper of
     its own, so a bare `[data-list-row]` wait is already
     satisfied and `first()` is somebody else's document - this one is
     dated 1994 and sorts last. */
  await page.waitForFunction((before) => document.querySelectorAll('[data-list-row]').length > before, paperBefore);
  const paperRows = page.locator('[data-list-row]');
  const filed = (await paperRows.allTextContents()).findIndex((text) => text.includes('1994'));
  if (filed === -1) throw new Error('the row does not carry the day on the paper');
  await paperRows.nth(filed).click();
  await page.waitForSelector('[data-document-page]', { timeout: 15000 });

  /* allows a 48px thumbnail in each row. Wait for the uploaded scan to decode so this check
     cannot pass before its preview arrives. Full pages still belong behind the row's
     deliberate tap. */
  await page.goBack({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-list-row]');
  await page.waitForFunction(() => {
    const row = [...document.querySelectorAll('[data-list-row]')].find((node) => node.textContent.includes('1994'));
    const image = row?.querySelector('img');
    return image?.complete && image.naturalWidth > 0;
  });
  const invalidPreview = await page.locator('[data-list-row] img, [data-list-row] canvas').evaluateAll((previews) =>
    previews.some((preview) => {
      const bounds = preview.getBoundingClientRect();
      const parent = preview.parentElement;
      const container = parent?.getBoundingClientRect();
      return !(preview instanceof HTMLImageElement) || !parent || !container ||
        container.width <= 0 || container.height <= 0 || container.width > 48 || container.height > 48 ||
        bounds.width <= 0 || bounds.height <= 0 || bounds.width > 48 || bounds.height > 48 ||
        getComputedStyle(parent).overflow !== 'hidden' || getComputedStyle(preview).objectFit !== 'cover';
    })
  );
  if (invalidPreview) {
    throw new Error('document rows must keep page previews inside 48px thumbnails');
  }

  const stillThere = (await page.locator('[data-list-row]').allTextContents()).findIndex((text) => text.includes('1994'));
  await page.locator('[data-list-row]').nth(stillThere).click();
  await page.waitForSelector('[data-delete-document]');
  await page.locator('[data-delete-document]').click();
  await page.locator('[data-confirm-delete-document]').click();
  await page.waitForURL('**/media/documents');
  // Back to the row count this flow started with - the seeded persona
  // document, not an empty list.
  await page.waitForFunction((before) => document.querySelectorAll('[data-list-row]').length === before, paperBefore);

  ok('a document is filed with a title and a day from 1994, opens on its own page, and deleting it takes it off the list');
} catch (e) { fail('a place for paper', e); }
});

/* The camera button beside the plus: a page photographed through the
   in-page camera sheet lands in the same import sheet as a picked file. Headless
   Chromium has no camera, so the sheet offers its file fallback and the shot comes
   through that - the same path as a shot, one file, one document. */
await flow('a page scanned for paper', async () => {
try {
  await fresh('/media/documents');
  await page.locator('[data-scan]').waitFor();
  const rowsBefore = await page.locator('[data-list-row]').count();

  await page.locator('[data-scan]').click();
  await page.locator('[data-progress-file]').waitFor();
  const letter = await labSlipImage(['TAX OFFICE', 'Letter, 2003']);
  page.once('filechooser', (chooser) =>
    chooser.setFiles({ name: 'camera.png', mimeType: 'image/png', buffer: letter })
  );
  await page.locator('[data-progress-file]').click();
  await page.waitForSelector('#document-title');
  await page.locator('#document-title').fill('Letter, 2003');
  await page.locator('[data-save-document]').click();
  await page.waitForFunction((before) => document.querySelectorAll('[data-list-row]').length > before, rowsBefore);
  const filed = (await page.locator('[data-list-row]').allTextContents()).findIndex((text) => text.includes('Letter, 2003'));
  if (filed === -1) throw new Error('the scanned page did not become a document');
  await page.locator('[data-list-row]').nth(filed).click();
  await page.waitForSelector('[data-document-page]', { timeout: 15000 });

  await page.waitForSelector('[data-delete-document]');
  await page.locator('[data-delete-document]').click();
  await page.locator('[data-confirm-delete-document]').click();
  await page.waitForURL('**/media/documents');
  await page.waitForFunction((before) => document.querySelectorAll('[data-list-row]').length === before, rowsBefore);

  ok('a page taken with the camera button becomes one document that opens on its own page');
} catch (e) { fail('a page scanned for paper', e); }
});

/* Import bytes that sniff as PDF despite a .png name. An unreadable
   PDF still shows its icon, notice, size and export action (ADR-0065).
   fresh() leaves the seeded document in SQLite, so wait for the row
   count to increase, then read row text inside the page. */
await flow('a document can be a PDF', async () => {
try {
  await fresh('/media/documents');
  await page.locator('[data-add]').waitFor();
  const rowCountBefore = await page.locator('[data-list-row]').count();
  const pdfBytes = Buffer.from(makeUnreadablePdf());
  page.once('filechooser', (chooser) =>
    chooser.setFiles({ name: 'scan_0143.png', mimeType: 'image/png', buffer: pdfBytes })
  );
  await page.locator('[data-add]').click();
  await page.waitForSelector('#document-title');
  await page.locator('#document-title').fill('Postanowienie sądu');
  await fillDate(page, '#document-day', '2025-02-14');
  await page.locator('[data-save-document]').click();

  await page.waitForFunction(
    (before) => document.querySelectorAll('[data-list-row]').length > before,
    rowCountBefore
  );
  const rows = page.locator('[data-list-row]');
  const ourIndex = (await rows.allTextContents()).findIndex((text) => text.includes('Postanowienie sądu'));
  if (ourIndex === -1) throw new Error('the newly filed document does not appear in the list');
  await rows.nth(ourIndex).click();
  await page.waitForSelector('[data-document-unreadable]');  if (await page.locator('[data-document-page]').count()) {
    throw new Error('a PDF nothing could draw is showing a page image');
  }
  // No byte size on the screen: sizes are Export's.
  if (/\b\d+(?:[.,]\d+)?\s?(?:KB|MB)\b/.test(await page.locator('main').innerText())) {
    throw new Error('the document screen shows a byte size');
  }

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    page.locator('[data-export-document]').click()
  ]);
  if (!download.suggestedFilename().endsWith('.pdf')) {
    throw new Error(`the exported file is not named as a PDF: ${download.suggestedFilename()}`);
  }
  const exported = await readFile(await download.path());
  if (!exported.equals(pdfBytes)) throw new Error('the exported bytes do not match what was filed');

  await page.locator('[data-delete-document]').click();
  await page.locator('[data-confirm-delete-document]').click();
  await page.waitForURL('**/media/documents');
  // Not the empty notice (the seeded document is still there) - just that
  // ours is gone, read the same way it was found above.
  if ((await page.locator('[data-list-row]').allTextContents()).some((text) => text.includes('Postanowienie sądu'))) {
    throw new Error('the deleted PDF document is still in the list');
  }

  ok('a PDF, named .png by the picker, is filed by its real bytes, says it cannot be drawn, and exports unchanged');
} catch (e) { fail('a document can be a PDF', e); }
});

/* ADR-0065: a PDF this renderer can read. Its first page is drawn at import and stored, so
   the screen has something to show at once, and the pager turns the rest. Three pages
   rather than two, so "next, next, back" lands somewhere it has been and somewhere it has
   not.

   The page number is read off the indicator and the pixels off the canvas: a viewer that
   ignored the button would keep the same picture, and both pages here are the same layout
   with different words on them. */
await flow('looking at a PDF', async () => {
try {
  await fresh('/media/documents');
  await page.locator('[data-add]').waitFor();
  const readableBefore = await page.locator('[data-list-row]').count();

  page.once('filechooser', (chooser) =>
    chooser.setFiles({
      name: 'opinia.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from(makePdf(['Page one', 'Page two', 'Page three']))
    })
  );
  await page.locator('[data-add]').click();
  await page.waitForSelector('#document-title');
  await page.locator('#document-title').fill('Opinia psychiatryczna');
  await fillDate(page, '#document-day', '2025-06-02');
  await page.locator('[data-save-document]').click();
  // Counted, and found by its own text, for the reason the two flows above
  // give: the persona's own paper is already in this list.
  await page.waitForFunction((before) => document.querySelectorAll('[data-list-row]').length > before, readableBefore);

  /* The list draws each document's own page since - ADR-0065's amendment, which the audit
     asked for after measuring what a column of identical paper glyphs cost. A PDF's
     thumbnail is its first page, drawn once at import, so a filed PDF has one waiting. */
  await page.waitForSelector('[data-list-row] img', { timeout: 15000 });

  const opinionRows = page.locator('[data-list-row]');
  const opinion = (await opinionRows.allTextContents()).findIndex((text) => text.includes('Opinia psychiatryczna'));
  if (opinion === -1) throw new Error('the PDF that was just filed does not appear in the list');
  await opinionRows.nth(opinion).click();
  // The thumbnail stored at import, which is what the screen has before a
  // megabyte of renderer has even loaded.
  await page.waitForSelector('[data-document-page]');
  await page.waitForSelector('[data-document-page-canvas="drawn"]');

  const pageInk = () =>
    page.evaluate(() => {
      const canvas = document.querySelector('[data-document-page-canvas]');
      const context = canvas.getContext('2d');
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 128) dark += 1;
      return dark;
    });

  const count = () => page.locator('[data-page-count]').textContent();
  if (!/1.*3/.test(await count())) throw new Error(`the page indicator does not read as page 1 of 3: ${await count()}`);
  const firstInk = await pageInk();
  if (firstInk === 0) throw new Error('the first page drew nothing at all');

  await page.locator('[data-page-forward]').click();
  await page.waitForFunction(
    (ink) => {
      const canvas = document.querySelector('[data-document-page-canvas]');
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 128) dark += 1;
      return dark !== ink;
    },
    firstInk,
    { timeout: 15000 }
  );
  if (!/2.*3/.test(await count())) throw new Error(`the page indicator did not follow to page 2: ${await count()}`);

  await page.locator('[data-page-back]').click();
  await page.waitForFunction(() => /1/.test(document.querySelector('[data-page-count]')?.textContent ?? ''));

  // No text layer anywhere on the screen (ADR-0065): the page is pixels,
  // so there is nothing on it to select and nothing to read back.
  const pageText = await page.evaluate(() => {
    const canvas = document.querySelector('[data-document-page-canvas]');
    return canvas.parentElement.innerText.trim();
  });
  if (pageText.includes('Page one') || pageText.includes('Page two')) {
    throw new Error(`the viewer has a text layer: ${pageText}`);
  }

  await page.locator('[data-delete-document]').click();
  await page.locator('[data-confirm-delete-document]').click();
  await page.waitForURL('**/media/documents');
  await page.waitForFunction((before) => document.querySelectorAll('[data-list-row]').length === before, readableBefore);

  ok('a PDF draws its first page at import, turns to page 2 and back, and has no text layer on any of them');
} catch (e) { fail('looking at a PDF', e); }
});
/* ADR-0068: a custom goal is the person's own words, so it can be reworded and it can be
   removed - and removing it unfiles the paper filed against it without destroying the
   paper.

   Only a browser can prove the last part end to end. The node tier knows the UPDATE runs;
   what it cannot see is that the document's own screen then draws the "file this somewhere"
   row rather than the "what this was filed under is gone" one, which is the same nulled
   column read through two screens and a picker. */
await flow('a roadmap goal reworded and removed', async () => {
try {
  await fresh('/transition/roadmap');
  // The built-in goal at the end of this flow needs the Polish steps on.
  await polishSteps(true);
  await page.locator('[data-add-goal="legal"]').click();
  await page.getByPlaceholder('Your step').fill('Get the referal reissued');
  await page.getByRole('button', { name: 'Add step' }).click();

  const misspelt = page.locator('[data-goal]').filter({ hasText: 'Get the referal reissued' }); // text-under-test: fixture text, typed by this flow two lines up
  await misspelt.waitFor();
  const goalId = await misspelt.getAttribute('data-goal');

  // Reworded from inside the sheet, and the row underneath follows.
  await page.locator(`[data-open-goal="${goalId}"]`).click();
  await page.waitForSelector('[data-goal-sheet-status]');
  if (!(await page.locator('[data-save-goal]').isDisabled())) {
    throw new Error('the save button offers to write the wording that is already stored');
  }
  await page.locator('#goal-text').fill('Get the referral reissued');
  await page.locator('[data-save-goal]').click();
  await page.waitForFunction(
    (id) => document.querySelector(`[data-goal="${id}"]`)?.textContent?.includes('Get the referral reissued'),
    goalId
  );
  await page.keyboard.press('Escape');

  // A piece of paper, filed under that goal.
  await page.goto(BASE + '/media/documents', { waitUntil: 'networkidle' });
  await booted();
  const referral = await labSlipImage(['CITY HOSPITAL', 'Referral']);
  page.once('filechooser', (chooser) =>
    chooser.setFiles({ name: 'scan_0207.png', mimeType: 'image/png', buffer: referral })
  );
  await page.locator('[data-add]').click();
  await page.waitForSelector('#document-title');
  // A title of its own, since the demo persona already files a referral of
  // its own and `.first()` on this list would open that one.
  await page.locator('#document-title').fill('Referral, reissued');
  await page.locator('[data-save-document]').click();
  await page.waitForSelector('[data-list-row]');
  await page.locator('[data-list-row]').filter({ hasText: 'Referral, reissued' }).click(); // text-under-test: fixture text, the title typed above
  await page.waitForSelector('[data-pick-document-target]');
  await page.locator('[data-pick-document-target]').click();
  await page.locator(`[data-pick-target="goal:${goalId}"]`).click();
  await page.waitForFunction(
    () => document.querySelector('[data-document-link]')?.textContent?.includes('Get the referral reissued')
  );
  await page.locator('[data-save-document]').click();
  const documentUrl = page.url();

  // The goal's sheet lists it, and the confirmation counts it before it goes.
  await page.goto(BASE + '/transition/roadmap', { waitUntil: 'networkidle' });
  await booted();
  await page.locator(`[data-open-goal="${goalId}"]`).click();
  await page.waitForSelector('[data-goal-sheet-status]');
  await page.locator('[data-delete-goal]').click();
  /* The count is the whole reason this confirmation says more than "this cannot be undone",
     and it is read off the button's own handle rather than out of the sentence: gripping
     the plural copy would let a rewording of it pass this flow for free. */
  await page.waitForSelector('[data-confirm-delete-goal]');
  const unfiles = await page.locator('[data-confirm-delete-goal]').getAttribute('data-unfiles');
  if (unfiles !== '1') {
    throw new Error(`the confirmation counts ${unfiles} documents to unfile, not the one filed here`);
  }
  await page.locator('[data-confirm-delete-goal]').click();
  await page.waitForFunction((id) => !document.querySelector(`[data-goal="${id}"]`), goalId);

  /* The paper is still there and still openable, and its link row is the
     one that offers a target rather than the one that reports a broken
     link (ADR-0065's "gone" state, which a restored archive can still
     reach and a delete here must not). */
  await page.goto(documentUrl, { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-document-link]');
  const linkRow = await page.locator('[data-document-link]').textContent();
  if (linkRow.includes('gone') || linkRow.includes('Get the referral reissued')) { // text-under-test: document_target_gone
    throw new Error(`the document still claims a link to the deleted goal: ${linkRow}`);
  }
  if (!(await page.locator('#document-title').inputValue()).includes('Referral, reissued')) {
    throw new Error('the document did not survive its goal being deleted');
  }

  await page.locator('[data-delete-document]').click();
  await page.locator('[data-confirm-delete-document]').click();
  await page.waitForURL('**/media/documents');

  /* Neither control on a built-in goal, ever (ADR-0068). Asserted against a
     sheet that is provably open - `[data-goal-sheet-status]` is the handle
     that says so - since an absence checked against a screen that never
     rendered proves nothing. */
  await page.goto(BASE + '/transition/roadmap', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-open-goal="pl-legal-final-copy"]').click();
  await page.waitForSelector('[data-goal-sheet-status="pl-legal-final-copy"]');
  if (await page.locator('[data-save-goal]').count()) throw new Error('a built-in goal offers a way to reword it');
  if (await page.locator('[data-delete-goal]').count()) throw new Error('a built-in goal offers a way to delete it');

  ok('a custom goal is reworded from its sheet, deleting it unfiles the paper filed against it without destroying it, and a built-in goal has neither control');
} catch (e) { fail('a roadmap goal reworded and removed', e); }
});

/* Test choosing, skipping and later editing a photo's journal day. The image metadata is
   stripped. Run before device-bound access, which requires a WebAuthn PRF unlock headless
   Chromium cannot complete. */
await flow("a photo's day, on screen", async () => {
try {
  const skipPhoto = await tinyPhoto(page, '#c94f7c');
  const datedPhoto = await tinyPhoto(page, '#2b6cb0');

  await fresh('/');
  await page.locator('[data-nav-fab]').click();
  await page.locator('[data-fan-target="mood-3"]').click();
  await toTheRest();
  await openSection('photos');

  /* Skip leaves the override unset, so the photo inherits this entry's own day - exactly
     the behaviour the scope note describes and shipped in older versions's tokens ever
     touched the sheet. */
  page.once('filechooser', (chooser) => chooser.setFiles({ name: 'skip.png', mimeType: 'image/png', buffer: skipPhoto }));
  await page.locator('[data-add-photo]').click();
  await page.waitForSelector('[data-photo-day-skip]');
  await page.locator('[data-photo-day-skip]').click();
  await page.waitForSelector('[data-photo-day-skip]', { state: 'detached' });

  /* A day given at import, well outside the demo journal's own span so the
     cell it lands on cannot be mistaken for anything already there. */
  page.once('filechooser', (chooser) => chooser.setFiles({ name: 'dated.png', mimeType: 'image/png', buffer: datedPhoto }));
  await page.locator('[data-add-photo]').click();
  await page.waitForSelector('[data-photo-day-save]');
  await fillDate(page, '#entry-photo-day-prompt', '1994-03-15');
  await page.locator('[data-photo-day-save]').click();
  await page.waitForSelector('[data-photo-day-save]', { state: 'detached' });

  await toTheRest();
  await page.locator('#ed-note').fill('Playwright dated this photo.');
  await page.locator('[data-save]').click();
  await page.waitForSelector('[data-home-hello]');

  /* The gallery orders by the photo's own day, not the day it was imported on - 1994 only
     shows up here if that held. */
  await page.goto(BASE + '/media/photos', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-photo-cell]');
  const datedCell = page.locator('[data-photo-cell][aria-label*="1994"]');
  await datedCell.waitFor();
  if (!(await datedCell.getAttribute('aria-label')).includes('March')) {
    throw new Error(`the picked day did not land on the photo: ${await datedCell.getAttribute('aria-label')}`);
  }

  /* Editable afterwards, from the one place a photo's own day is shown: the
     calendar affordance on its cell, prefilled with what was just set. */
  await datedCell.locator('xpath=../button[@data-photo-edit-day]').click();
  await page.waitForSelector('[data-photo-day-edit-save]');
  const prefilled = await dateValue(page.locator('#photo-day-edit'));
  if (prefilled !== '1994-03-15') throw new Error(`the edit sheet did not prefill the photo's day: ${prefilled}`);

  await fillDate(page, '#photo-day-edit', '1994-04-20');
  await page.locator('[data-photo-day-edit-save]').click();
  await page.waitForSelector('[data-photo-day-edit-save]', { state: 'detached' });
  await page.waitForSelector('[data-photo-cell][aria-label*="1994"]');
  const movedLabel = await page.locator('[data-photo-cell][aria-label*="1994"]').getAttribute('aria-label');
  if (!movedLabel.includes('April')) throw new Error(`editing the day afterwards did not move the photo: ${movedLabel}`);

  ok("import asks for a photo's day, a skip leaves the entry's own, and the day is editable afterwards from the gallery");
} catch (e) { fail("a photo's day, on screen", e); }
});

await flow("the photo-day sheets at 200% zoom", async () => {
try {
  await page.setViewportSize({ width: 195, height: 844 });
  await fresh('/');
  await page.locator('[data-nav-fab]').click();
  await page.locator('[data-fan-target="mood-3"]').click();
  await toTheRest();
  await openSection('photos');
  const zoomPhoto = await tinyPhoto(page, '#c94f7c');
  page.once('filechooser', (chooser) => chooser.setFiles({ name: 'zoom.png', mimeType: 'image/png', buffer: zoomPhoto }));
  await page.locator('[data-add-photo]').click();
  await page.waitForSelector('[data-photo-day-save]');
  await expectNoHorizontalOverflow('[data-sheet]');
  const saveBox = await page.locator('[data-photo-day-save]').boundingBox();
  const skipBox = await page.locator('[data-photo-day-skip]').boundingBox();
  if (saveBox.x + saveBox.width > 195) throw new Error(`Save sits outside the 195px viewport: ${JSON.stringify(saveBox)}`);
  if (skipBox.x + skipBox.width > 195) throw new Error(`Skip sits outside the 195px viewport: ${JSON.stringify(skipBox)}`);
  await page.locator('[data-photo-day-skip]').click();
  await page.waitForSelector('[data-photo-day-skip]', { state: 'detached' });

  await page.goto(BASE + '/media/photos', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-photo-cell]');
  await page.locator('[data-photo-cell]').first().locator('xpath=../button[@data-photo-edit-day]').click();
  await page.waitForSelector('[data-photo-day-edit-save]');
  await expectNoHorizontalOverflow('[data-sheet]');
  const editSaveBox = await page.locator('[data-photo-day-edit-save]').boundingBox();
  if (editSaveBox.x + editSaveBox.width > 195) {
    throw new Error(`the edit sheet's Save sits outside the 195px viewport: ${JSON.stringify(editSaveBox)}`);
  }
  await page.locator('[data-photo-day-edit-save]').click();

  ok('both photo-day sheets stay inside the viewport and operable at what 200% zoom leaves of a 390px phone');
} catch (e) { fail("the photo-day sheets at 200% zoom", e); }
finally {
  await page.setViewportSize({ width: 440, height: 940 });
}
});

/* The photo library: one grid over all six tables that hold a photograph, and the wipe over
   any two of them.

   On the full fixture, which is the only journal that has all six - the persona writes
   entry and milestone photographs only, which is why the flow near the top of this file
   sees no chip row and should not.

   Gripped by `data-photo-source` rather than by the words on the tiles. One assertion does
   read a label, because the label carrying the source is the thing the ticket asks for and
   a handle cannot say whether it says anything. */
await flow('the photo library', async () => {
try {
  /* Seeded here rather than relying on the "Fill every feature" run near the
     top of this file: everything between the two - an archive round trip, a
     Daylio import, the discard flows - replaces the journal, so by this
     point it holds the persona's entry and milestone photographs alone. */
  await page.goto(BASE + '/body/hair-removal', { waitUntil: 'networkidle' });
  await booted();
  await page.click('[data-fill-every-feature]');
  await page.waitForURL('**/more', { timeout: 120000 });
  await booted();

  await page.goto(BASE + '/media/photos', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-photo-key]');

  // The grid paints 30 cells first. Load the rest before comparing it with
  // the total above it or checking every source in the seeded journal.
  while (await page.locator('[data-photo-grid-more]').count()) {
    const before = await page.locator('[data-photo-key]').count();
    await page.locator('[data-photo-grid-more]').dispatchEvent('click');
    await page.waitForFunction((count) => document.querySelectorAll('[data-photo-key]').length > count, before);
  }

  const sourcesOn = async () =>
    page.locator('[data-photo-source]').evaluateAll((cells) => cells.map((cell) => cell.dataset.photoSource));
  const everySource = await sourcesOn();
  for (const source of ['entry', 'milestone', 'hairRemoval', 'tryout', 'procedure', 'video', 'progress']) {
    if (!everySource.includes(source)) {
      throw new Error(`the library is missing its ${source} photographs: ${JSON.stringify([...new Set(everySource)])}`);
    }
  }

  /* "Every photo in your journal" as a number the screen can be held to:
     what it counts above the grid is what the grid draws. */
  const stated = (await page.locator('[data-photo-count]').textContent()).match(/\d+/);
  if (!stated || Number(stated[0]) !== everySource.length) {
    throw new Error(`the count says ${stated?.[0]} over a grid of ${everySource.length}`);
  }

  const removalLabel = await page
    .locator('[data-photo-source="hairRemoval"] [data-photo-cell]')
    .first()
    .getAttribute('aria-label');
  if (!removalLabel?.includes('Hair removal')) {
    throw new Error(`a tile does not say where its photograph came from: ${removalLabel}`);
  }

  // The chip row, and what one chip leaves on screen.
  const drawnChips = await page
    .locator('[data-photo-chip]')
    .evaluateAll((chips) => chips.map((chip) => chip.dataset.photoChip));
  if (JSON.stringify(drawnChips) !== JSON.stringify(['everything', 'body', 'progress', 'hair', 'tryouts', 'surgery', 'video', 'starred'])) {
    throw new Error(`the chip row is not the eight this journal has: ${JSON.stringify(drawnChips)}`);
  }
  await page.locator('[data-photo-chip="starred"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-photo-key]').length === 2);
  const starredSources = await sourcesOn();
  if (JSON.stringify(starredSources) !== JSON.stringify(['milestone', 'entry'])) {
    throw new Error(`Starred did not narrow to both owners: ${JSON.stringify(starredSources)}`);
  }
  await page.locator('[data-photo-chip="everything"]').click();
  await page.waitForFunction((total) => document.querySelectorAll('[data-photo-key]').length === total, everySource.length);
  await page.locator('[data-photo-chip="hair"]').click();
  /* Waited out rather than counted down: a narrowed-away tile is pinned out
     of the flow and fades, so it is still in the DOM for the length of its
     own outro (motion/narrow.ts) and a count taken too early catches it. */
  await page.waitForFunction(() => !document.querySelector('[data-photo-source="entry"]'));
  const narrowed = await sourcesOn();
  if (narrowed.some((source) => source !== 'hairRemoval')) {
    throw new Error(`Hair left something else on screen: ${JSON.stringify([...new Set(narrowed)])}`);
  }
  if (!new URL(page.url()).searchParams.get('source')) throw new Error('the chip is not in the query');

  // The library browses; comparing lives on Progress photos.
  if (await page.locator('[data-segment="compare"]').count()) throw new Error('the photo library still offers compare');

  // A video note plays rather than being picked. Back on Everything first:
  // the compare step that used to return to all is gone from this screen,
  // so the Hair chip is still on and a video note is not in it.
  await page.locator('[data-photo-chip="everything"]').click();
  await page.locator('[data-photo-video]').first().click();
  await page.waitForSelector('[data-sheet] video');

  await page.keyboard.press('Escape');

  /* Two shots of one pose on Progress photos, which the full fixture gives
     four of per pose: picked and wiped. The pair
     comes from the grid, so the wipe draws no earlier/later arrows here. */
  await page.goto(BASE + '/transition/progress-photos', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-progress-grid="front"] [data-photo-cell]');
  await page.locator('[data-segment="compare"]').click();
  const photoCells = page.locator('[data-progress-grid="front"] [data-photo-cell]');
  if ((await photoCells.count()) < 4) throw new Error('not enough progress photos to exercise both compare controls');
  await photoCells.nth(0).click();
  await photoCells.nth(2).click();
  await page.locator('[data-compare-open]').click();
  await page.waitForSelector('[data-photo-wipe]');
  const gap = await page.locator('[data-compare-gap]').textContent();
  if ((await page.locator('[data-wipe-date]').count()) !== 2 || !gap?.includes('apart')) {
    throw new Error('compare dates or gap missing');
  }
  if (await page.locator('[data-wipe-fallback]').count()) {
    throw new Error('the wipe fell back to side by side with two stored photographs');
  }
  if (await page.locator('[data-wipe-step]').count()) {
    throw new Error('progress photos still draw the wipe step arrows');
  }
  const handle = page.locator('[data-wipe-handle]');
  const startedAt = await handle.getAttribute('aria-valuenow');
  await handle.press('End');
  if ((await handle.getAttribute('aria-valuenow')) === startedAt) {
    throw new Error('the divider did not move on a key press');
  }

  ok('the photo library holds every source, says where each came from and narrows by chip; progress photos compare within a pose');
} catch (e) { fail('the photo library', e); }
});

/* The same chips over the export grid, so "Hair" alone can be made into a
   collage. Video notes are never in it: a collage decodes every frame as a
   photograph (journey-render.ts). */
await flow('the export grid narrowed by source', async () => {
try {
  await page.goto(BASE + '/media/photos/export', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-photo-key]');
  if (await page.locator('[data-photo-source="video"]').count()) {
    throw new Error('a video note reached the export grid');
  }
  await page.locator('[data-photo-chip="hair"]').click();
  await page.waitForFunction(() => !document.querySelector('[data-photo-source="entry"]'));
  const exportSources = await page
    .locator('[data-photo-source]')
    .evaluateAll((cells) => [...new Set(cells.map((cell) => cell.dataset.photoSource))]);
  if (exportSources.some((source) => source !== 'hairRemoval')) {
    throw new Error(`the export grid did not narrow: ${JSON.stringify(exportSources)}`);
  }
  if (!(await page.locator('[data-generate]').count())) throw new Error('the narrowed export cannot be made');

  ok('the journey export reads the library, narrows by the same chips and leaves video notes out');
} catch (e) { fail('the export grid narrowed by source', e); }
});

/* The recovery key, made and removed from Settings (ADR-0054).

   Before the access-mode flow rather than after it, for that flow's own reason: it leaves
   the journal in PIN mode with no way back, so anything after it meets a gate instead of
   the app.

   What only a real browser can check here is the pair of facts the node tier cannot see:
   that minting reaches the live session's data key through journalDataKey() rather than
   finding nothing on a screen that was reached by a goto, and that the characters are on
   screen exactly once - leaving the shown state has to lose them, because nothing stores
   them. */
await flow('the recovery key', async () => {
try {
  await fresh('/settings');
  await page.locator('a[href="/settings/security"]').click();
  await page.waitForSelector('[data-security-list]');

  const row = page.locator('[data-list-row="recovery-key"]');
  if (!(await row.count())) throw new Error('Security offers no recovery-key row');

  await page.locator('a[href="/settings/recovery-key"]').click();
  await page.waitForSelector('[data-make-recovery-key]');
  await page.locator('[data-make-recovery-key]').click();
  await page.locator('#current-protection-secret').fill('demo');
  await page.locator('[data-confirm-current-protection]').click();

  /* The key itself, gripped by its handle rather than by its copy. Its shape is the
     assertion: five groups of five from the Crockford alphabet, which is what
     recoveryKey.ts guarantees and what somebody has to be able to read off the screen. */
  const shown = (await page.locator('[data-recovery-key]').innerText()).trim();
  if (!/^[0-9A-Z]{5}(-[0-9A-Z]{5}){4}$/.test(shown)) {
    throw new Error('the key on screen is not five groups of five: ' + shown);
  }
  if (!(await page.locator('[data-print-recovery-key]').count())) {
    throw new Error('the shown key offers no way to print it');
  }

  await page.locator('[data-recovery-key-done]').click();
  await page.waitForSelector('[data-list-row="remove-recovery-key"]');

  /* Shown once, and this is the half of that claim a browser can prove:
     acknowledging it leaves a screen with no key on it, and coming back to
     the screen fresh does not bring the characters back - the file holds a
     wrap and nothing else. */
  await page.locator('[data-recovery-key]').waitFor({ state: 'detached' });
  await page.locator('a[href="/settings/security"]').click();
  await page.waitForSelector('[data-security-list]');
  await page.locator('a[href="/settings/recovery-key"]').click();
  await page.waitForSelector('[data-list-row="remove-recovery-key"]');
  if (await page.locator('[data-recovery-key]').count()) {
    throw new Error('reopening the screen showed the key again');
  }

  /* Removing it, through the confirm the copy promises. The row going is
     the assertion, and the handle it asserts on is live until the click -
     the absence is checked against a screen that has redrawn, not against a
     handle that was deleted with the thing it named. */
  await page.locator('[data-list-row="remove-recovery-key"]').click();
  await page.waitForSelector('[data-confirm-revoke]');
  await page.locator('[data-confirm-revoke]').click();
  await page.waitForSelector('[data-make-recovery-key]');
  await page.locator('[data-list-row="remove-recovery-key"]').waitFor({ state: 'detached' });

  ok('a recovery key is made once, shown once, and removed from Settings');
} catch (e) { fail('the recovery key', e); }
});

/* The licence notices: About links to them, the build wrote one row per bundled package,
   and a row opens the text its licence asks to travel with the app. Svelte is the package
   the check names because every chunk carries its runtime, so a notices list without it
   means the build read the wrong graph. Before the access-mode flow for the reason the
   recovery key gives: after it, every screen is a gate. */
await flow('licence notices', async () => {
try {
  await fresh('/settings');
  await page.locator('[data-list-row="about"]').click();
  for (const [link, expected] of [
    ['privacy', 'https://engender.app/en/privacy/'],
    ['source', 'https://github.com/engender-app/engender']
  ]) {
    const href = await page.locator(`[data-about-link="${link}"]`).getAttribute('href');
    if (href !== expected) {
      throw new Error(`About's ${link} link goes to ${href}`);
    }
  }
  await page.locator('[data-about-link="licences"]').click();
  await page.waitForURL('**/settings/licences');
  await page.waitForSelector('[data-licence="svelte"]');
  const rows = await page.locator('[data-licence]').count();
  if (rows < 20) throw new Error(`the notices list has ${rows} rows`);
  await page.locator('[data-licence="svelte"]').click();
  const text = page.locator('[data-licence-text]').first();
  await text.waitFor();
  if (!(await text.innerText()).includes('Permission is hereby granted')) {
    throw new Error('svelte opens no MIT text');
  }
  ok(`About links to ${rows} licence notices, and a row opens its text`);
} catch (e) { fail('licence notices', e); }
});

/* The problem report: About opens it once About has left, the block shows the text, and
   the mail draft carries that same text to the support address. */
await flow('problem report', async () => {
try {
  await fresh('/settings');
  await page.locator('[data-list-row="about"]').click();
  await page.locator('[data-about-report]').click();
  const block = page.locator('[data-problem-report-text]');
  await block.waitFor();
  const text = await block.textContent();
  if (!text.startsWith('Version: 9.9.9-walkthrough\nPlatform: Web\n')) throw new Error(`the report starts ${JSON.stringify(text.slice(0, 60))}`);
  if (!text.trimEnd().endsWith('What happened:')) throw new Error('the report has no line to fill in');
  const href = await page.locator('[data-problem-report-send]').getAttribute('href');
  const url = new URL(href);
  if (url.protocol !== 'mailto:' || url.pathname !== 'help@engender.app') throw new Error(`the draft goes to ${href.slice(0, 40)}`);
  const body = new URLSearchParams(url.search.replaceAll('+', '%2B')).get('body').replaceAll('\r\n', '\n');
  if (body !== text) throw new Error('the mail body is not the text shown');
  ok('About opens the problem report, and the mail draft carries the text it shows');
} catch (e) { fail('problem report', e); }
});

/* A crash on one start, the notice on the next. The errors are dispatched rather than
   thrown so the suite's no-page-errors check keeps meaning what it says, but they reach
   the app's own listeners as a real one would. */
await flow('crash notice', async () => {
try {
  await fresh('/');
  await page.evaluate(() => {
    const at = (name) => {
      const error = new Error('Dr Kowalska said 42');
      error.name = name;
      error.stack = `${name}: Dr Kowalska said 42\n    at readTile (${location.origin}/_app/immutable/chunks/walk.js:1:2345)`;
      return error;
    };
    window.dispatchEvent(new ErrorEvent('error', { error: at('TypeError') }));
    window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: at('RangeError') }));
  });
  await page.waitForFunction(() => localStorage.getItem('engender-last-crash')?.includes('RangeError'));
  const stored = await page.evaluate(() => localStorage.getItem('engender-last-crash'));
  if (/Kowalska|42/.test(stored)) throw new Error('the message reached storage: ' + stored);

  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  const notice = page.locator('[data-crash-notice]');
  await notice.waitFor();
  await page.waitForFunction(() => localStorage.getItem('engender-last-crash') === null);
  await notice.getByRole('button', { name: 'See the report' }).click();
  const block = page.locator('[data-problem-report-text]');
  await block.waitFor();
  const text = await block.textContent();
  if (!/\nLast error: RangeError \(9\.9\.9-walkthrough, \d{4}-\d\d-\d\d\)\n  chunks\/walk\.js:1:2345\n/.test(text)) {
    throw new Error('the report has no last error block: ' + JSON.stringify(text.slice(-160)));
  }
  await page.keyboard.press('Escape');
  await block.waitFor({ state: 'detached' });
  await notice.getByRole('button', { name: 'Dismiss' }).click();
  await notice.waitFor({ state: 'detached' });

  await page.reload({ waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-hello]');
  if (await page.locator('[data-crash-notice]').count()) throw new Error('the notice came back on the start after');

  /* Switched off on Notices and notifications, a crash leaves its record but Today says
     nothing about it. */
  await page.goto(BASE + '/settings/notifications', { waitUntil: 'networkidle' });
  await booted();
  const toggle = page.locator('[data-live-tile="crash-notice"]').getByRole('switch');
  if ((await toggle.getAttribute('aria-checked')) !== 'true') throw new Error('the crash notice is not on by default');
  await toggle.click();
  await page.waitForFunction(() => document.querySelector('[data-live-tile="crash-notice"] [role="switch"]')?.getAttribute('aria-checked') === 'false');
  await page.evaluate(() => localStorage.setItem('engender-last-crash', JSON.stringify({ type: 'TypeError', frames: ['chunks/walk.js:1:1'], appVersion: '9.9.9-walkthrough', day: '2026-12-03' })));
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await booted();
  await page.waitForSelector('[data-home-hello]');
  await page.waitForTimeout(1500);
  if (await page.locator('[data-crash-notice]').count()) throw new Error('the notice showed while switched off');
  await page.goto(BASE + '/settings/notifications', { waitUntil: 'networkidle' });
  await booted();
  await page.locator('[data-live-tile="crash-notice"]').getByRole('switch').click();
  ok('an error on one start leaves its type and location, never its message, the next start offers it once, and its switch silences it');
} catch (e) { fail('crash notice', e); }
});

/* Run last. This flow changes the journal to PIN mode and checks
   its gate, throttle and unlock. Leaving PIN mode through Security
   would require the four-character demo passphrase, which correctly
   fails the real eight-character minimum. Later flows would meet
   the gate. */
await flow('access mode', async () => {
try {
  await fresh('/settings');
  await page.locator('a[href="/settings/security"]').click();
  await page.waitForSelector('[data-security-list]');

  /* Biometrics is Android-only - a desktop browser has no
     platform prompt behind it, so the toggle must not exist here at all
     rather than sit there doing nothing. This is also as much of the
     consent-flow gating as this suite can reach: the ask itself lives
     behind NativeKeyGate and SessionUnlock's `android` checks, which nothing
     in this browser tier can become true for. */
  if (await page.getByRole('switch', { name: 'Biometrics' }).count()) {
    throw new Error('a biometrics toggle rendered on a build with no Android platform behind it');
  }

  /* The screenshot blocker (screen-capture-guard/01) is Android-only for the
     same reason: FLAG_SECURE has no web equivalent, so the row must not exist
     here rather than offer a toggle that does nothing. Asked by the row, not
     by its words, so a reworded switch cannot slip past. */
  if (await page.locator('[data-list-row="screen-capture"]').count()) {
    throw new Error('a screenshot-blocker toggle rendered on a build with no Android platform behind it');
  }

  /* Changing access mode. The demo journal opens under a
     passphrase, so the module offers the other two and marks this one as
     current - which is also the assertion that it reads the mode off the
     keystore rather than tracking it separately. */
  await page.locator('a[href="/settings/access-mode"]').click();
  await page.waitForSelector('[data-access-modes]');
  if (await page.locator('[data-list-row="passphrase"]').count()) {
    throw new Error('the module offered the mode the journal is already on');
  }
  const currentLine = await page.locator('[data-access-current]').innerText();
  if (!/passphrase|hasło/i.test(currentLine)) throw new Error('the module names the wrong current mode: ' + currentLine);

  await page.locator('[data-list-row="pin"]').click();
  await page.waitForSelector('[data-access-chosen="pin"]');

  await page.locator('[data-access-chosen="pin"]').waitFor();
  await page.waitForSelector('[data-access-export-note]');

  /* Split choosing a mode from typing its secret into two screens. "Pick another way"
     first, to prove the consequence screen really returns to the bare list rather than only
     ever moving forward. */
  await page.locator('[data-access-back]').click();
  await page.waitForSelector('[data-access-modes]');
  await page.locator('[data-list-row="pin"]').click();
  await page.waitForSelector('[data-access-chosen="pin"]');

  await page.locator('[data-access-continue]').click();
  await page.waitForSelector('[data-access-secret="pin"]');

  /* A mismatch on the second entry, which has to land back on "choose four
     digits" rather than some third state - and back from the secret screen
     has to return to the consequence screen with PIN still the chosen mode,
     not to the bare list. */
  await typePin('1234');
  await typePin('4321');
  const mismatch = await page.locator('[data-access-status]').innerText();
  if (mismatch.trim() === '') throw new Error('a mismatched PIN confirmation said nothing');

  await page.locator('[data-access-secret-back]').click();
  await page.waitForSelector('[data-access-chosen="pin"]');
  await page.locator('[data-access-continue]').click();
  await page.waitForSelector('[data-access-secret="pin"]');

  await typePin('1234');
  await typePin('1234');
  await page.locator('#current-protection-secret').fill('demo');
  await page.locator('[data-confirm-current-protection]').click();
  await page.waitForSelector('[data-security-list]');

  /* The retired gate's preference is gone rather than merely unread: a 4-digit hash in
     plaintext beside the encrypted journal was an offline-guessable secret, and deletes the
     row (migration v43). */
  const bootMirror = await page.evaluate(() => JSON.parse(localStorage.getItem('engender-boot-prefs') || '{}'));
  if ('pinHash' in bootMirror) throw new Error('the retired PIN hash is in the plaintext boot mirror');

  /* A cold start, not a navigation: the PIN gate has to be what renders once
     boot surveys the keystore and finds it says `pin`. The demo build's own
     passphrase must not open it any more - that is the rewrap having happened
     rather than a second keystore appearing beside the first.

     Not booted() from here down. The retired app-lock gate rendered *after*
     boot reached `ready`, so waiting for the app and then finding a gate over
     it was the right shape. A PIN is an access mode now, so its gate is a
     boot state: `ready` is exactly what does not happen until the PIN is
     right, and booted() would sit here for its full 30 seconds. Wait for the
     pad. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-pin-pad]');
  if (await page.locator('[data-home-hello]').count()) throw new Error('Home rendered behind the gate');

  await typePin('9999');
  await page.waitForSelector('[data-pin-status="wrong"]');
  await typePin('9999');
  await page.waitForSelector('[data-pin-status="throttled"]');
  if (await page.locator('[data-key="1"]:not([disabled])').count()) {
    throw new Error('pad still accepting attempts during the wait');
  }

  await page.waitForSelector('[data-key="1"]:not([disabled])', { timeout: 8000 });

  /* A reload is the cheapest thing a guesser can do, so the count has to
     outlive one. Forged rather than earned: waiting out a real doubling
     would make the assertion a race against the clock. */
  if (!(await page.evaluate(() => localStorage.getItem('engender-pin-attempts')))) {
    throw new Error('the wrong-attempt count never reached storage');
  }
  await page.evaluate(() =>
    localStorage.setItem(
      'engender-pin-attempts',
      JSON.stringify({ wrongAttempts: 6, acceptingFrom: Date.now() + 30000 })
    )
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-pin-status="throttled"]');

  await page.evaluate(() => localStorage.removeItem('engender-pin-attempts'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-pin-pad]');
  /* Every reload above stopped at this gate, so the starts that never got in have long
     passed two and the gate offers the problem report. */
  await page.waitForSelector('[data-gate-report]');
  await typePin('1234');
  /* The right PIN is what makes boot finish, so this is the one place in the
     flow where waiting for the app is the assertion. */
  await booted();
  await page.waitForSelector('[data-home-hello]');
  await page.waitForFunction(() => localStorage.getItem('engender-failed-starts') === null);

  /* The mode reads back off the keystore from the other side too: PIN is
     current now, so the module must have stopped offering it and must say so.
     This is the last thing the suite does, so the journal is left in PIN mode
     deliberately - see the note at the top of this flow. */
  /* Settings has no pointer left in the More hub - the gear at
     the end of Today's foot is the way in now, and this flow is already on
     Today, having just cleared the gate above. */
  await page.locator('[data-home-gear]').click();
  await page.locator('a[href="/settings/security"]').click();
  if (!/PIN/i.test(await page.locator('[data-list-row="access-mode"]').innerText())) {
    throw new Error('the security row does not name PIN as the mode');
  }
  await page.locator('a[href="/settings/access-mode"]').click();
  await page.waitForSelector('[data-access-modes]');
  if (await page.locator('[data-list-row="pin"]').count()) {
    throw new Error('the module still offered PIN while the journal was in PIN mode');
  }
  const nowLine = await page.locator('[data-access-current]').innerText();
  if (!/PIN/i.test(nowLine)) throw new Error('the module does not name PIN as current: ' + nowLine);

  /* And the change-my-PIN row is the one that appears in PIN mode, where the
     passphrase row appeared before. */
  if (!(await page.locator('[data-list-row="change-pin"]').count())) {
    throw new Error('PIN mode offers no way to change the PIN');
  }

  ok('the access mode changes, PIN gates a cold start, throttles wrong PINs and opens on the right one');
} catch (e) { fail('access mode', e); }
});

/* Run after the PIN-mode flow. fresh() preserves journal and key
   state (ADR-0054). Create a recovery key while unlocked, reload to the
   PIN gate, recover into the forced mode picker and choose device-bound.
   The note below explains the demo boot limit for device-key loss. */
await flow('the recovery key at the gate', async () => {
try {
  /* No fresh() here, and that is the first thing this flow taught: fresh()
     ends in booted(), and the journal this one inherits is in PIN mode, so a
     load lands on the pad and booted() never resolves. The flow hung on its
     own first line and reported it as an anonymous 30s timeout. Getting in
     with the PIN is the prerequisite rather than the subject here - the
     subject is getting in without it, twice, further down. */
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-pin-pad]');
  await typePin('1234');
  await booted();
  await page.waitForSelector('[data-home-hello]');

  /* Settings has no pointer left in the More hub - the gear at
     the end of Today's foot is the way in now, and this flow is already on
     Today, having just cleared the gate above. */
  await page.locator('[data-home-gear]').click();
  await page.locator('a[href="/settings/security"]').click();
  await page.waitForSelector('[data-security-list]');
  await page.locator('a[href="/settings/recovery-key"]').click();
  await page.waitForSelector('[data-make-recovery-key]');
  await page.locator('[data-make-recovery-key]').click();
  await typePin('1234');
  const written = (await page.locator('[data-recovery-key]').innerText()).trim();
  await page.locator('[data-recovery-key-done]').click();
  await page.waitForSelector('[data-list-row="remove-recovery-key"]');

  /* Back to Home before the reload, so the route waiting behind the gate is
     Home rather than the screen the key was minted on - what this checks
     after the recovery is that the app came back, and Home is the least
     ambiguous evidence of that.

     Clicked rather than goto'd, which is the second thing this flow taught:
     a goto to a different path is a full document load, so it cold-boots
     the app and lands on the gate. Two steps here were written with goto
     and both waited 30 seconds for a screen that was sitting behind a PIN
     pad. */
  await page.locator('[data-nav-item="home"]').click();
  await page.waitForSelector('[data-home-hello]');

  /* The gate the flow above left the journal behind: PIN mode, so a cold
     load asks for four digits. The written key is offered here because one
     exists, and it was not offered before this flow minted one. */
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-pin-pad]');
  if (!(await page.locator('[data-use-recovery-key]').count())) {
    throw new Error('the PIN gate offered no way to use a recovery key');
  }
  await page.locator('[data-use-recovery-key]').click();
  await page.waitForSelector('[data-recovery-key-input]');

  /* A typo first, because the two failures are the point: this one has to
     come back as "check what you typed" and leave the field usable, not as
     a key that belongs to another journal. */
  await page.fill('[data-recovery-key-input]', written.slice(0, -1) + (written.endsWith('0') ? '1' : '0'));
  await page.locator('[data-submit-recovery-key]').click();
  await page.waitForFunction(() => document.querySelector('[data-recovery-key-error]')?.textContent?.trim());
  if (!(await page.locator('[data-recovery-key-input]').count())) {
    throw new Error('a mistyped key left no field to correct');
  }

  await page.fill('[data-recovery-key-input]', written);
  await page.locator('[data-submit-recovery-key]').click();

  /* Not Home. A recovery unlock owes a new access mode first, with no way
     past - the PIN it just got in without is still the journal's only other
     door. */
  await page.waitForSelector('[data-post-recovery-setup]');
  await booted();
  if (await page.locator('[data-home-hello]').count()) {
    throw new Error('a recovery unlock reached Home without choosing an access mode');
  }
  /* Recovery unlock is chromeless until the access chooser takes over. This
     checks the initial closed state. Flow 18 exercises clearing an open fan. */
  if (await page.locator('[data-fan]').count()) {
    throw new Error('the quick-add fan is floating over the post-recovery access-mode screen');
  }

  /* Device-bound from the forced module, which is the mode this browser can
     move to. The offer to make a recovery key must NOT appear after it:
     this journal has one, and offering a second would be the screen failing
     to read the file it was written from. */
  await page.locator('[data-access-modes] [data-list-row="device-bound"]').click();
  await page.locator('[data-access-submit]').click();
  await page.waitForSelector('[data-home-hello]');
  if (await page.locator('[data-recovery-offer]').count()) {
    throw new Error('the device-bound offer appeared on a journal that already has a recovery key');
  }

  /* A production build reaches device recovery after losing its local
     key. Demo boot instead mints a passphrase keystore and lands on
     its gate. The gates gallery renders both device recovery states
     with a real recovery wrap, and Node tests recoveryKeyState.
     This walkthrough checks written-key recovery and forced mode
     selection through the gate it can reach. */

  ok('a written key opens a journal whose PIN is gone, is refused when mistyped, and owes a new access mode before the app comes back');
} catch (e) { fail('the recovery key at the gate', e); }
});


if (errors.length) fail('no uncaught page errors', errors.slice(0, 6).join('; '));

if (timings.length !== PICKED.length) fail('all selected flows ran', `${timings.length} of ${PICKED.length}`);
const failures = finish('ALL FLOWS PASS');
await writeResult(failures);
await browser.close();
await server.close();
process.exit(failures ? 1 : 0);
