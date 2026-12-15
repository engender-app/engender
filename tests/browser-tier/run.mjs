/* Browser tier: the Node tier (vitest.config.ts) cannot
   exercise the encrypted SQLite driver, which needs a real browser's OPFS. This script serves
   the probe pages in this directory over a standalone dev server, drives
   a real Chromium through them with Playwright, and prints PASS/FAIL
   lines like tests/walkthrough.test.mjs. Run with `npm run test:browser`.

   One dev server and one browser for the whole file; each ticket adds its
   own probe page + a `run(...)` block below rather than its own script. */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createReporter, launchChromium } from '../browser-harness.mjs';
import { readyAttr, resultGlobal } from '../probe-handshake.mjs';
import { builtArchiveRecovery } from './archive-built-recovery.mjs';
import { browserRecoverySource, browserRecoveryDestination, assertRecoveryResult } from './archive-recovery.mjs';
import { checkRadioGroup } from './radio-controls.mjs';
import { entryContextualText } from './entry-contextual-text.mjs';
import { focusSwaps } from './focus-swaps.mjs';
import { trashRestore } from './trash-restore.mjs';
import { settingsActions } from './settings-actions.mjs';
import { focusArrival } from './focus-arrival.mjs';
import { coldUnlock } from './cold-unlock.mjs';
import { firstRunSetup } from './first-run-setup.mjs';
import { firstRunBuiltSetup } from './first-run-built-setup.mjs';
import { verifyWarmSchema } from '../warm-schema-check.mjs';

/** A probe's casingOf() reading (casing.ts) says the line is cased: the
    element under it is stroked in the role's edge, over the same geometry,
    two pixels wider in all. */
const isCased = (c) =>
  c?.found && c.expected !== null && c.casing === c.expected && c.widens === 2 && c.sameGeometry === true;

const here = dirname(fileURLToPath(import.meta.url));
const { ok, fail, finish, block } = createReporter();

const server = await createServer({ configFile: `${here}/browser-tier.vite.config.ts`, server: { port: 0 } });
await server.listen();
const port = server.config.server.port;

/* Fake camera and microphone, for probe: video notes record through getUserMedia, and the
   only way to exercise the real capture path headlessly is to give Chromium a synthetic
   device and pre-grant the permission. Inert for every other probe here - none of them ask
   for a media device. The fake camera produces a moving pattern with a tone on the audio
   track, which is exactly what a re-encode has to carry over. */
const browser = await launchChromium({
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required'
  ]
});
const page = await (await browser.newContext()).newPage();

/* Race the probe's wait against pageerror. An import failure can stop
   publish(), so report the actual error with the probe name immediately.
   The continuous walkthrough collects page errors separately. */
let onPageError;
page.on('pageerror', (error) => onPageError?.(error));

/** Loads `path`, waits for `name`'s ready attribute to appear, and reads
    `name`'s result global off `window` (tests/probe-handshake.mjs derives
    both from `name`, the same way the probe page publishing them does).
    Reload the same page and call again to check persistence. */
async function load(path, name, timeout = 30_000) {
  const failure = new Promise((_resolve, reject) => {
    onPageError = reject;
  });
  try {
    await Promise.race([
      (async () => {
        await page.goto(`http://localhost:${port}${path}`, { waitUntil: 'networkidle' });
        await page.waitForSelector(`body[${readyAttr(name)}]`, { state: 'attached', timeout });
      })(),
      failure
    ]);
  } finally {
    onPageError = undefined;
  }
  return page.evaluate((key) => window[key], resultGlobal(name));
}
const reload = () => page.reload({ waitUntil: 'networkidle' });

await block('named focus after content swaps', 36, async () => {
  for (const motion of ['reduce', 'full'])
    for (const result of await focusSwaps(browser, `http://localhost:${port}`, motion)) ok(`${motion}: ${result}`);
});

await block('Trash restore admits one write, reports failure and collapses', 14, async () => {
  for (const motion of ['reduce', 'full'])
    for (const result of await trashRestore(browser, `http://localhost:${port}`, motion)) ok(`${motion}: ${result}`);
});

await block('Empty Trash, Reset appearance and Check for updates', 8, async () => {
  for (const result of await settingsActions(browser, `http://localhost:${port}`)) ok(result);
});

await block('cold unlock focuses the arrived screen', 1, async () => {
  for (const result of await focusArrival(browser)) ok(result);
});

await block('layout managers follow navigation and gates', 1, async () => {
  await import('../tools/manager-lifecycle-check.mjs');
  ok('navigation, Back, legacy links, focus, chooser cleanup and lock/unlock');
});

await block('old addresses land on the unknown-address screen', 1, async () => {
  await import('../tools/old-addresses-check.mjs');
  ok('every removed route id renders not-found at its own address');
});

await block('first-run credentials survive stale and simultaneous tabs', 8, async () => {
  for (const result of await firstRunSetup(browser, `http://localhost:${port}`)) {
    ok(`first-run ownership: ${JSON.stringify(result)}`);
  }
  ok(`compiled first-run flow: ${JSON.stringify(await firstRunBuiltSetup(browser))}`);
});

await block('cold authentication respects newer locks', 5, async () => {
  for (const mode of await coldUnlock(browser, `http://localhost:${port}`)) {
    ok(`${mode} cold authentication cancels after a newer lock and accepts a fresh attempt`);
  }
});

await block('private reopening checks schema before journal access', 4, async () => {
  for (const result of await verifyWarmSchema()) ok(`warm schema: ${JSON.stringify(result)}`);
});

await block('Archive after browser installation loss', 2, async () => {
  const origin = `http://localhost:${port}`;
  const source = await browserRecoverySource(browser, origin);
  const destination = await browserRecoveryDestination(browser, origin, source);
  assertRecoveryResult(destination);
  const built = await builtArchiveRecovery(browser, source);
  ok(`compiled app restores Archive after installation loss through first-run UI: ${JSON.stringify(built)}`);
  ok(`password-only Archive recovery: independent Chromium contexts, ${destination.sections} sections, ${destination.attachments} attachments, usable image/audio/video/document, rejected and interrupted imports`);
  console.log(`RECOVERY ${JSON.stringify({ revision: execFileSync('git', ['-C', resolve(here, '../..'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), runtime: browser.version(), source: 'web', destination: 'web', producer: 'manual', sourceIdentity: source.identity, destinationIdentity: destination.identity, sourceDestroyed: true, ...destination })}`);
});

await block('rendered screen contracts', 192, async () => {
  const result = await load('/screen-mount.html', 'screen-mount');
  for (const [suite, expected] of Object.entries({ direction: 72, home: 58, calendar: 68 })) {
    const cases = result[suite];
    if (!Array.isArray(cases)) throw new Error(`${suite}: ${cases?.error ?? 'missing results'}`);
    if (cases.length !== expected) throw new Error(`${suite}: expected ${expected} checks, received ${cases.length}`);
    for (const item of cases) {
      if (item.passed) ok(`${suite}: ${item.name}`);
      else fail(`${suite}: ${item.name}`, item.error ?? 'rendered contract failed');
    }
  }
});

await block('Safe space optional Good moments', 10, async () => {
  const result = await load('/screen-mount.html?safe-space=1', 'screen-mount');
  if (!Array.isArray(result.safeSpace)) throw new Error(result.error ?? 'missing Safe space results');
  for (const item of result.safeSpace) {
    if (item.passed) ok(item.name);
    else fail(item.name, item.error ?? 'rendered Safe space contract failed');
  }
});

await block('Look back after the functional audit trim', 11, async () => {
  const result = await load('/screen-mount.html?look-back=1', 'screen-mount');
  if (!Array.isArray(result.lookBack)) throw new Error(result.error ?? 'missing Look back results');
  for (const item of result.lookBack) {
    if (item.passed) ok(item.name);
    else fail(item.name, item.error ?? 'rendered Look back contract failed');
  }
});

await block('late reads on Good moments and Tryouts, light and dark', 12, async () => {
  for (const theme of ['light', 'dark']) {
    const result = await load(`/screen-mount.html?late-reads=1&theme=${theme}`, 'screen-mount');
    if (!Array.isArray(result.lateReads)) throw new Error(result.error ?? 'missing late-reads results');
    for (const item of result.lateReads) {
      if (item.passed) ok(`${theme}: ${item.name}`);
      else fail(`${theme}: ${item.name}`, item.error ?? 'rendered late-reads contract failed');
    }
  }
});

await block('rendered screen contracts at 230px', 2, async () => {
  const previous = page.viewportSize();
  try {
    await page.setViewportSize({ width: 230, height: 900 });
    const result = await load('/screen-mount.html?narrow=1', 'screen-mount');
    if (!Array.isArray(result.narrow)) throw new Error(result.error ?? 'missing narrow results');
    for (const item of result.narrow) {
      if (item.passed) ok(item.name);
      else fail(item.name, item.error ?? 'rendered narrow contract failed');
    }
  } finally {
    await page.setViewportSize(previous);
  }
});

await block('release blockers 03 duplicate display values', 10, async () => {
  const result = await load('/duplicate-keys.html', 'duplicate-keys');
  for (const item of result.cases) {
    if (item.passed) ok(item.name);
    else fail(item.name, item.error ?? 'the rendered values did not match');
  }
});

await block('clinician summary headings and changes noticed', 2, async () => {
  const result = await load('/clinician-summary-dossier.html', 'clinician-summary-dossier');
  for (const item of result.cases) {
    if (item.passed) ok(item.name);
    else fail(item.name, item.error ?? 'the rendered dossier did not match');
  }
});

await block('archived wear kinds', 8, async () => {
  const r = await load('/wear-labels.html', 'wear-labels-probe');
  if (r.error) throw new Error(r.error);
  const unknownKinds = ['future-wear', 'constructor', '__proto__', 'toString'];
  const unknown = r.accessorResults;
  const rendered = r.rendered;
  const check = (condition, label) => condition ? ok(label) : fail(label, JSON.stringify(r));
  check(unknown.length === 4 && unknownKinds.every(kind =>
    unknown.some(row => row.kind === kind && row.labels?.length === 10 && row.labels.every(label => label === kind))),
    'all wear labels preserve unknown archived kinds, including inherited property names');
  check(unknown.every(row => row.safety?.facts.length === 0 && row.safety.source === ''),
    'unknown wear kinds receive no invented safety advice');
  const messages = JSON.parse(await readFile(`${here}/../../messages/en.json`, 'utf8'));
  const labelKeys = [
    'wear_kind', 'wear_session_add_aria', 'wear_session_new_sheet', 'wear_session_edit_sheet',
    'wear_session_running_sheet', 'wear_session_running_card', 'wear_session_delete_sheet',
    'wear_session_reminder_title', 'tile_wear_title', 'coming_back_wear_row'
  ];
  check(r.known.length === 3 && r.known.every(row =>
    row.labels.length === 10 && row.labels.every((label, index) => label === messages[`${labelKeys[index]}_${row.kind}`])),
    'known wear kinds retain every catalogue translation');
  check(r.known.every(row => row.safety.facts.length === 3 &&
    row.safety.facts.every((fact, index) => fact.text === messages[`wear_facts_${row.kind}_${index + 1}`] && /^\d{4}-\d{2}-\d{2}$/.test(fact.reviewedOn)) &&
    row.safety.source === messages[`wear_facts_${row.kind}_source`]),
    'known wear kinds retain their safety facts and sources');
  const everyKind = (field) => rendered.length === 4 && unknownKinds.every(kind =>
    rendered.some(row => row.kind === kind && row[field] === true));
  check(everyKind('running'), 'the Wear screen renders running sessions with unknown kinds');
  check(everyKind('add'), 'the Wear screen names its add control for an unknown latest kind');
  check(everyKind('row'), 'the Wear screen renders completed sessions with unknown kinds');
  check(everyKind('hub'), 'the More hub renders running wear sessions with unknown kinds');
});

await block('failed encrypted pool initialization preserves journal data', 8, async () => {
  const r = await load('/pool-initialization.html', 'pool-initialization');
  if (r.error) throw new Error(r.error);
  const failed = (scenario) => scenario.events.find((event) => event.event === 'attach-failed');
  const check = (condition, label) => condition ? ok(label) : fail(label, JSON.stringify(r));
  check(failed(r.teardown)?.error.includes('Access Handles cannot be created'), 'the pool probe exercises real OPFS lock contention');
  check(r.teardown.result.preserved && !r.teardown.events.some((event) => event.event === 'destructive-cleanup'), 'failed initialization preserves an existing encrypted journal while its old owner closes');
  check(failed(r.late)?.acquiredAfterContention === 7 && failed(r.late)?.liveHandles === 0, 'failed initialization waits for and releases all seven late access handles');
  check(r.late.result.preserved, 'partial handle acquisition preserves the encrypted journal');
  check([r.teardown, r.late].every((scenario) => scenario.result.reopened && scenario.result.liveHandles === 0), 'preserved journals survive successful close and reopen without leaked handles');
  check([r.teardown, r.late].every((scenario) => scenario.result.wrongKeyRejected), 'preserved journals still reject another data key');
  check(r.driver.latched, 'the production worker warms without acquiring handles and keeps an open failure through queued queries');
  check(r.driver.preserved, 'the production worker leaves the old owner journal readable and persistent');
});

await block('interrupted encrypted writes recover their hot journal', 7, async () => {
  const r = await load('/hot-journal.html', 'hot-journal');
  if (r.error || r.locks.error) throw new Error(r.error ?? r.locks.error);
  const recovery = r.recovery;
  const path = '/hot-journal-synthetic.sqlite3';
  const file = (slots, name) => slots.find((slot) => slot.name === name);
  const check = (condition, label) => condition ? ok(label) : fail(label, JSON.stringify(r));
  check(JSON.stringify(r.locks.locks) === '[0,0,1,1,0]', 'SAHPool reserved-lock answers follow idle, shared, reserved, spilled and rolled-back ownership');
  check(recovery.contention, 'another worker cannot acquire the live writer pool');
  check(recovery.inside[0].n === 512 && recovery.inside[0].bytes > 1000000, 'the interrupted transaction changes every synthetic row');
  check(file(recovery.interrupted, `${path}-journal`)?.bytes > 4096 && file(recovery.interrupted, path)?.bytes > file(recovery.before, path)?.bytes && file(recovery.before, path)?.hash !== file(recovery.interrupted, path)?.hash, 'worker termination leaves a hot journal beside a database changed by cache spill');
  check(recovery.after[0].n === 512 && recovery.after[0].bytes === 5012 && recovery.marked[0].n === 0, 'reopening restores all rows and bytes from before the interrupted transaction');
  check(JSON.stringify(recovery.integrity) === '[{"integrity_check":"ok"}]', 'the recovered encrypted database passes integrity_check');
  check(!file(recovery.recovered, `${path}-journal`) && file(recovery.before, path)?.bytes === file(recovery.recovered, path)?.bytes, 'SQLite removes the recovered journal and restores the database size');
});

await block('covered weekly dose slots agree across rendered screens', 2, async () => {
  for (const dose of ['yesterday', 'today']) {
    const r = await load(`/dose-slot-screens.html?dose=${dose}`, 'dose-slot-screens');
    if (r.error) throw new Error(r.error);
    if (r.results?.length !== 3 || r.next !== r.today + 7) throw new Error(JSON.stringify(r));
    ok(`${dose} patch dose: Today panel/pin, Care and Transition state the next uncovered weekly slot`);
  }
});

// --- FTS5 + OPFS mechanics, against a synthetic table -----------
await block('FTS5 and OPFS in the browser', 5, async () => {
  const first = await load('/', 'probe');
  if (first.error) throw new Error(first.error);

  if (first.markerExisted === false) ok('sqlite3mc opens a fresh database backed by OPFS');
  else fail('sqlite3mc opens a fresh database backed by OPFS', 'marker row already existed on first load');

  const { fts5 } = first;
  if (fts5.gesla === 1) ok("FTS5 remove_diacritics folds ą/ę/ś in 'zażółć gęślą jaźń'");
  else fail("FTS5 remove_diacritics folds ą/ę/ś in 'zażółć gęślą jaźń'", `got ${fts5.gesla} match(es)`);

  if (fts5.lozku === 0) ok('FTS5 does not fold ł (ADR-0005: no canonical decomposition)');
  else fail('FTS5 does not fold ł (ADR-0005: no canonical decomposition)', `got ${fts5.lozku} match(es), expected 0`);

  if (fts5.zazolc === 0) ok("'zazolc' finds nothing without app-level folding, confirming ADR-0005's premise");
  else fail("'zazolc' finds nothing without app-level folding, confirming ADR-0005's premise", `got ${fts5.zazolc} match(es)`);

  await reload();
  const second = await load('/', 'probe');
  if (second.error) throw new Error(second.error);
  if (second.markerExisted === true) ok('OPFS survives a full page reload');
  else fail('OPFS survives a full page reload', 'marker row was gone after reload');
});

await block('production foreign key enforcement', 4, async () => {
  const r = await load('/foreign-keys.html', 'foreign-keys-probe');
  if (r.error) throw new Error(r.error);
  if (r.encryptedOpen === 1) ok('sqlite3mc enables foreign keys before migrations');
  else fail('sqlite3mc enables foreign keys before migrations', String(r.encryptedOpen));
  if (r.encryptedAfterMigration === 1 && r.violations.length === 0)
    ok('migrations leave enforcement on and no foreign key violations');
  else fail('migrations leave enforcement on and no foreign key violations', JSON.stringify(r));
  if (Object.values(r.children).every((count) => count === 0))
    ok('session, procedure and checklist deletions remove their child rows');
  else fail('session, procedure and checklist deletions remove their child rows', JSON.stringify(r.children));
  if (r.manifest.length === 0) ok('deleted session photos do not travel in the next archive');
  else fail('deleted session photos do not travel in the next archive', JSON.stringify(r.manifest));
});

await block('Replace boot housekeeping on encrypted OPFS', 7, async () => {
  const result = await load('/housekeeping.html', 'housekeeping');
  if (result.error) throw new Error(result.error);
  for (const check of result.checks) {
    if (check.ok) ok(check.name);
    else fail(check.name, check.detail);
  }
  if (result.checks.length !== 7) throw new Error(`Expected 7 housekeeping checks, got ${result.checks.length}`);
});

// --- the real driver + boot() against the real schema -----------
await block('encrypted SQLite driver and boot', 9, async () => {
  const first = await load('/driver.html', 'driver-probe');
  if (first.error) throw new Error(first.error);

  /* Compared against the migration list rather than a literal. This read `=== 6`, so it had
     been failing since v7 and saying nothing useful while it did - a hardcoded schema
     version is exactly what goes stale first, and it collides between branches besides. */
  if (first.userVersion === first.latestSchemaVersion)
    ok(`boot() opens the database and migrates it to the current schema (v${first.userVersion})`);
  else
    fail(
      'boot() opens the database and migrates it to the current schema',
      `user_version is ${first.userVersion}, migrations.ts says ${first.latestSchemaVersion}`
    );

  if (first.markerExisted === false) ok('boot() runs against a fresh database on first load');
  else fail('boot() runs against a fresh database on first load', 'marker entry already existed');

  ok(`navigator.storage.persist() resolved (denied: ${first.persistDenied})`);

  // Run()'s changes/lastInsertRowid contract, which the
  // journal's throw-on-unknown-id behaviour sits on (ADR-0002/0017).
  const rc = first.runContract;
  if (rc.insertChanges === 1 && rc.updateChanges === 1 && rc.missChanges === 0)
    ok('run() reports changes truthfully for an insert, a hit and a miss');
  else fail('run() reports changes truthfully for an insert, a hit and a miss', JSON.stringify(rc));
  if (rc.lastInsertRowid === rc.rowidByUuid && typeof rc.lastInsertRowid === 'number')
    ok('run() reports lastInsertRowid as the row just inserted (checked against its uuid)');
  else fail('run() reports lastInsertRowid as the row just inserted (checked against its uuid)', JSON.stringify(rc));

  /* Two transactions started at once, over the driver the app ships. Before the fix the
     second BEGIN failed with "cannot start a transaction within a transaction" and its
     ROLLBACK discarded the first one's insert, so both halves of this - nothing rejected,
     both rows committed - are what the regression would break. */
  const ct = first.concurrentTransactions;
  if (ct.rejected.length === 0 && ct.committed === 2)
    ok('two transactions started at once both commit, one after the other');
  else fail('two transactions started at once both commit, one after the other', JSON.stringify(ct));

  const contract = first.driverContractChecks;
  if (contract.length >= 20 && contract.every((check) => check.ok))
    ok('the production web driver passes the shared journal and ownership contract');
  else fail('the production web driver passes the shared journal and ownership contract', JSON.stringify(contract.filter((check) => !check.ok)));

  // The recap counts and buckets with window functions,
  // and this build is the only one that can tell us whether it has them.
  if (first.windowFunctionRun >= 1) ok('the WASM build has the window functions the recap reads with');
  else fail('the WASM build has the window functions the recap reads with', JSON.stringify(first.windowFunctionRun));

  await reload();
  const second = await load('/driver.html', 'driver-probe');
  if (second.error) throw new Error(second.error);
  if (second.markerExisted === true) ok('data written before a reload is still there after boot() re-runs');
  else fail('data written before a reload is still there after boot() re-runs', 'marker entry was gone after reload');
});

// --- folded search against the WASM SQLite, via the journal ----
await block('folded search through SQLite', 12, async () => {
  const r = await load('/search.html', 'search-probe');
  if (r.error) throw new Error(r.error);

  const eq = (label, actual, expected) => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) ok(label);
    else fail(label, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };

  // The case FTS5 cannot do on its own: probe proves plain FTS5
  // returns nothing for 'zazolc' and for ł. Through the fold, both land.
  eq("'lozko' finds 'łóżko' in the WASM build", r.folded.lozko, [r.ids.bed]);
  eq("'zazolc' finds 'zażółć' in the WASM build", r.folded.zazolc, [r.ids.gesla]);
  eq("'cwiczenia' finds 'ćwiczenia' in the WASM build", r.folded.cwiczenia, [r.ids.cwiczenia]);
  eq('prefix matching works in the WASM build', r.folded.prefix, [r.ids.cwiczenia]);
  eq('typing the accented form folds the same way', r.folded.accentedInput, [r.ids.bed]);
  eq('a matched tag finds the entry carrying it', r.tagOnly, [r.ids.tagged]);

  // A letter foldText does not cover has to stay one token, or the word it
  // sits in stops matching itself.
  eq("'Müller' finds the note it was typed from", r.unfolded.asTyped, [r.ids.muller]);
  eq("'muller' finds it too, unicode61 folding ü on both sides", r.unfolded.asAscii, [r.ids.muller]);
  eq('the fold still reaches ł in that same note', r.unfolded.polishInSameNote, [r.ids.muller]);

  eq('editing a note leaves none of the old text in the index', r.afterEdit.old, []);
  eq('editing a note indexes the new text', r.afterEdit.new, [r.ids.bed]);
  eq('a deleted entry leaves the index', r.afterDelete, []);
});

// --- crypto primitives, and hash-wasm's no-network-fetch claim -
await block('crypto primitives and local WASM', 3, async () => {
  const requestUrls = [];
  const onRequest = (req) => requestUrls.push(req.url());
  page.on('request', onRequest);

  const result = await load('/crypto.html', 'crypto-probe');
  page.off('request', onRequest);
  if (result.error) throw new Error(result.error);

  if (result.archiveKeyLength === 32 && result.pinKeyLength === 32) ok('Argon2id derives a 32-byte key for both the archive and PIN parameter sets');
  else fail('Argon2id derives a 32-byte key for both the archive and PIN parameter sets', `got archive=${result.archiveKeyLength} pin=${result.pinKeyLength}`);

  if (result.roundTripOk) ok('AES-256-GCM round-trips a real derived key through encrypt/decrypt');
  else fail('AES-256-GCM round-trips a real derived key through encrypt/decrypt', 'decrypted text did not match');

  const wasmRequests = requestUrls.filter((u) => u.includes('.wasm'));
  if (wasmRequests.length === 0) ok('hash-wasm makes no separate request for its WASM - it is bundled as base64, not fetched');
  else fail('hash-wasm makes no separate request for its WASM - it is bundled as base64, not fetched', wasmRequests.join(', '));
});

// --- normalize() against a real canvas, and the OPFS store -----
await block('photo normalization and OPFS storage', 23, async () => {
  const r = await load('/photos.html', 'photos-probe');
  if (r.error) throw new Error(r.error);

  const size = (s) => `${s.width}x${s.height}`;

  if (r.inputUnchanged) ok('normalization leaves the caller’s picked bytes intact');
  else fail('normalization leaves the caller’s picked bytes intact');

  if (size(r.bigFull) === '2048x1536') ok('a 4000x3000 photo normalizes to 2048px on the long edge (ADR-0008)');
  else fail('a 4000x3000 photo normalizes to 2048px on the long edge (ADR-0008)', `got ${size(r.bigFull)}`);

  if (size(r.smallFull) === '300x200') ok('a photo smaller than the cap is not upscaled');
  else fail('a photo smaller than the cap is not upscaled', `got ${size(r.smallFull)}`);

  if (size(r.bigThumb) === '320x240' && r.thumbIsSmallerFile)
    ok('a thumbnail is generated alongside, small enough that the grid never decodes a full photo');
  else fail('a thumbnail is generated alongside', `${size(r.bigThumb)}, smaller file: ${r.thumbIsSmallerFile}`);

  // The fixture has to carry EXIF in, or "no EXIF out" proves nothing.
  if (r.inputMarkers.includes('APP1/Exif')) ok('the orientation fixture really does carry EXIF going in');
  else fail('the orientation fixture really does carry EXIF going in', JSON.stringify(r.inputMarkers));

  // Segment by segment: EXIF and XMP ride in APP1
  // Photoshop/IPTC in APP13, free text in COM. None may survive.
  const carried = [...r.outputMarkers, ...r.thumbMarkers].filter((name) => !name.startsWith('APP2/ICC_PROFILE'));
  if (carried.length === 0)
    ok('normalize() leaves no EXIF, GPS, IPTC or comment metadata in the photo or its thumbnail');
  else
    fail(
      'normalize() leaves no EXIF, GPS, IPTC or comment metadata in the photo or its thumbnail',
      JSON.stringify(carried)
    );

  // The one segment that does survive, and where it comes from. Both
  // fixtures have to be what they claim, or the inference is circular.
  if (r.strippedSourceHadNone && r.forgedSourceCarriedIt)
    ok('the ICC fixtures are what they claim: one source with no profile, one with a forged profile');
  else
    fail(
      'the ICC fixtures are what they claim',
      `stripped had none: ${r.strippedSourceHadNone}, forged carried it: ${r.forgedSourceCarriedIt}`
    );

  if (r.encoderAddsProfile)
    ok(`the ${r.iccProfileLength}-byte ICC profile comes from the encoder: a source with none comes back with one`);
  else fail('the ICC profile comes from the encoder', 'a source with no profile came back with none either');

  if (!r.forgedProfileSurvived)
    ok("a source's own ICC profile does not survive the re-encode, so no device name can ride in on one");
  else
    fail(
      "a source's own ICC profile does not survive the re-encode",
      'the forged profile came back out, so profiles are carried over from the photo'
    );

  if (size(r.rotatedSize) === '50x100')
    ok('EXIF orientation 6 is baked into the pixels: a 100x50 landscape stores as a 50x100 portrait');
  else
    fail(
      'EXIF orientation 6 is baked into the pixels: a 100x50 landscape stores as a 50x100 portrait',
      `got ${size(r.rotatedSize)} - if it is 100x50 the tag was dropped without applying it`
    );

  if (r.heic?.name === 'UnsupportedImageError' && /HEIC/.test(r.heic.message))
    ok('HEIC is refused by name with a message that says what to do, not silently dropped');
  else fail('HEIC is refused by name with a message that says what to do', JSON.stringify(r.heic));

  if (r.junk?.name === 'UnsupportedImageError') ok('a file that is not an image is refused the same way');
  else fail('a file that is not an image is refused the same way', JSON.stringify(r.junk));

  if (JSON.stringify(r.readBack) === '[1,2,3,4,5]' && r.listed.includes('probe.jpg'))
    ok('the OPFS store writes, lists and reads a photo back byte for byte');
  else fail('the OPFS store writes, lists and reads a photo back byte for byte', JSON.stringify(r.readBack));

  if (r.readMissing === null) ok('reading a file that is not there answers null rather than throwing');
  else fail('reading a file that is not there answers null rather than throwing', JSON.stringify(r.readMissing));

  if (!r.listedAfterRemove.includes('probe.jpg') && r.removeMissingWasQuiet)
    ok('remove takes the file, and removing what is not there stays quiet');
  else fail('remove takes the file, and removing what is not there stays quiet', JSON.stringify(r.listedAfterRemove));

  // The safety property: the sweep deletes everything the store lists, so
  // the store must see only its own directory - never the SAHPool
  // directory holding the database.
  const photoRoot = String(r.photoDirectory).split('/')[0];
  const poolDir = r.rootNames.find((n) => n.includes('sahpool') || n.includes('mc-pool'));
  if (r.rootNames.includes(photoRoot) && poolDir && !r.listed.includes(poolDir))
    ok(`photos live in ${r.photoDirectory}/, so the sweep can never see the database pool (${poolDir}/)`);
  else
    fail(
      'photos live in their own directory, so the sweep can never see the database pool',
      `root: ${JSON.stringify(r.rootNames)}, store listed: ${JSON.stringify(r.listed)}`
    );

  if (r.storedPhotoIsCiphertext) ok('the photo file on raw OPFS carries no JPEG signature - ciphertext, not a photo');
  else fail('the photo file on raw OPFS carries no JPEG signature', 'raw bytes start with a JPEG SOI marker');

  // The whole path, end to end, on the real driver and real OPFS.
  const rt = r.roundTrip;
  if (rt.photoCount === 1 && rt.fileName === rt.expectedFileName)
    ok('a normalized photo attaches to an entry and reads back under its opaque uuid name');
  else fail('a normalized photo attaches to an entry and reads back', JSON.stringify(rt));

  if (r.thumbFromStore && `${r.thumbFromStore.width}x${r.thumbFromStore.height}` === '320x213' && r.fullIsStoredToo)
    ok('the thumbnail loads from the store at 320px, so the Progress grid never decodes the full photo');
  else
    fail(
      'the thumbnail loads from the store at 320px',
      `${JSON.stringify(r.thumbFromStore)}, full stored: ${r.fullIsStoredToo}`
    );

  if (r.filesAfterDelete.length === 0) ok('deleting the entry takes the photo and its thumbnail off real storage');
  else fail('deleting the entry takes the photo and its thumbnail off real storage', JSON.stringify(r.filesAfterDelete));

  const sweptToKeptOnly =
    r.filesAfterSweep.length === 2 && r.filesAfterSweep.every((n) => n.startsWith(r.keptPhotoId));
  if (sweptToKeptOnly) ok('the boot sweep reclaims a file no row references, against real OPFS');
  else fail('the boot sweep reclaims a file no row references, against real OPFS', JSON.stringify(r.filesAfterSweep));

  /* The picker, driven through a real file dialog. Two files rather than one, because an
     entry holds several photos and the input is set multiple; the bytes are handed straight
     to normalize, which is what editor will do with them. A 1x1 PNG is enough - what is
     being tested is that bytes survive the trip, not what they depict. */
  const pngBuffer = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );

  page.once('filechooser', async (chooser) => {
    await chooser.setFiles([
      { name: 'first.png', mimeType: 'image/png', buffer: pngBuffer },
      { name: 'second.png', mimeType: 'image/png', buffer: pngBuffer }
    ]);
  });
  await page.click('#pick');
  await page.waitForFunction(() => window.__pickerResult !== undefined, null, { timeout: 5000 });
  const picked = await page.evaluate(() => window.__pickerResult);

  if (picked.error) throw new Error(`picker: ${picked.error}`);
  // 0x89 'P' 'N' 'G' - the bytes arrive as the file's own, not re-encoded
  // by the picker, which only reads them.
  if (picked.count === 2 && JSON.stringify(picked.firstBytes) === JSON.stringify([137, 80, 78, 71]))
    ok('the web picker returns the raw bytes of every file chosen, ready for normalize()');
  else fail('the web picker returns the raw bytes of every file chosen', JSON.stringify(picked));

  if (picked.normalizedSizes.length === 2 && picked.normalizedSizes.every((s) => s.width === 1 && s.height === 1))
    ok('picked bytes go straight into normalize() with no filename or MIME type involved');
  else fail('picked bytes go straight into normalize()', JSON.stringify(picked.normalizedSizes));
});

// --- "Back up now" to a folder, with an OPFS handle standing in for the picked one --
await block('backing up to a picked folder on the web', 6, async () => {
  const r = await load('/web-folder-backup.html', 'web-folder-backup-probe');
  if (r.error) throw new Error(r.error);

  if (r.access === 'granted' && r.keptName === 'picked-backups')
    ok('a directory handle keeps its name through IndexedDB and the browser grants it with no prompt');
  else fail('a directory handle survives IndexedDB and is granted', JSON.stringify({ access: r.access, kept: r.keptName }));

  if (r.backup?.outcome === 'ok' && r.listed?.length === 1 && r.listed[0] === r.backup.fileName && /^backup-auto-.*\.gnd$/.test(r.listed[0]))
    ok(`the backup is written, read back and opened, and lands as ${r.listed[0]}`);
  else fail('the backup is written, read back and opened', JSON.stringify({ backup: r.backup, listed: r.listed }));

  if (r.opened?.entries === 1 && r.opened.note === 'w folderze' && r.opened.photos === 2)
    ok('the file in the folder opens with the saved backup password, with the entry and both photo files');
  else fail('the file in the folder opens with the saved backup password', JSON.stringify(r.opened));

  if (r.passwordInPayload === false) ok('the backup password is not inside the backup');
  else fail('the backup password is not inside the backup', String(r.passwordInPayload));

  if (JSON.stringify(r.recorded) === '[1765000000000]' && typeof r.lastSuccessAt === 'number')
    ok("the backup is recorded at the snapshot's time, and the folder keeps when it last got one");
  else fail('the backup is recorded', JSON.stringify({ recorded: r.recorded, lastSuccessAt: r.lastSuccessAt }));

  const kept = r.retention;
  const foreign = 'auto-journal-2026-01-01-20260101T090000Z.gnd';
  if (
    kept?.written?.length === 5 &&
    JSON.stringify(kept.listed) === JSON.stringify([...kept.written, foreign].sort()) &&
    JSON.stringify(kept.foreignBytes) === '[7,7,7]'
  )
    ok('after six more backups the folder holds the five newest of its own, and a file it did not write is untouched');
  else fail('retention keeps five of its own', JSON.stringify(kept));

  if (kept?.lastFailure?.kind === 'lost-access' && kept.lastFailure.at === 1765100000000)
    ok('a blocked backup and its time are kept with the folder');
  else fail('a blocked backup is kept with the folder', JSON.stringify(kept?.lastFailure));

  if (r.afterForget === null) ok('a reset forgets the folder');
  else fail('a reset forgets the folder', JSON.stringify(r.afterForget));
});

// --- folder sync on the web, with OPFS handles standing in for the picked folder --
await block('folder sync on the web', 7, async () => {
  const r = await load('/web-folder-sync.html', 'web-folder-sync-probe', 60_000);
  if (r.error) throw new Error(r.error);

  const files = (r.listing ?? []).filter((entry) => entry.kind === 'file');
  if (
    files.length === 2 &&
    files.every((entry) => entry.size > 0 && Number.isFinite(entry.lastModified) && entry.lastModified <= r.now) &&
    files[1].lastModified > files[0].lastModified &&
    r.listing.some((entry) => entry.kind === 'directory')
  )
    ok('a directory handle kept in IndexedDB lists its files, each with its size and getFile().lastModified');
  else fail('a kept handle lists files with modification times', JSON.stringify(r.listing));

  if (r.syncDefault?.enabled === false) ok('folder sync is off until switched on');
  else fail('folder sync is off by default', JSON.stringify(r.syncDefault));

  if (r.firstSync?.outcome === 'merged' && r.firstSync.name === 'auto-phone-journal-2026-12-04-20261204T080000Z.gnd' &&
      JSON.stringify(r.notesAfter) === JSON.stringify(['z przeglądarki', 'z telefonu']))
    ok("another device's archive is merged on the real driver, and this browser's own backup beside it is not");
  else fail("another device's archive is merged", JSON.stringify({ first: r.firstSync, notes: r.notesAfter }));

  if (r.secondSync === 'none' && r.syncKept?.last?.outcome === 'merged' && r.syncKept.position?.tried?.length === 1)
    ok('the position and the last outcome are kept through IndexedDB, and the same archive is not merged twice');
  else fail('the position is kept', JSON.stringify({ second: r.secondSync, kept: r.syncKept }));

  if (r.syncInArchive === false) ok('a backup written with folder sync on carries none of its state');
  else fail('folder sync state is in no archive', String(r.syncInArchive));

  if (r.afterNewFolder?.enabled === true && r.afterNewFolder.position?.through === 0 && r.afterForget?.enabled === false)
    ok('another folder starts the position over and keeps the switch; a reset forgets both');
  else fail('another folder and a reset', JSON.stringify({ newFolder: r.afterNewFolder, forget: r.afterForget }));

  const late = r.afterLateOutcome;
  if (late?.enabled === false && late.position?.through === 0 && late.last?.at === 1)
    ok("an outcome that ends after another pick and a switch-off records itself without moving the new folder's position or the switch");
  else fail('a late outcome leaves the new folder alone', JSON.stringify(late));
});

// --- the archive, packed on the real platform and downloaded --
await block('packing and downloading an archive', 10, async () => {
  const r = await load('/archive.html', 'archive-probe');
  if (r.error) throw new Error(r.error);

  /* Format version 2: the payload's preferences
     changed shape (the active preset became the list of scales it stood
     for), which moved the version this probe writes and reads without
     touching the body layout it is actually checking here. See
     src/lib/data/archive/codec.ts's own comment on archiveCodecV2. */
  if (r.header.formatVersion === 2 && r.spansChunks)
    ok(`a real journal packs into ${r.header.totalChunks} chunks of ${r.header.chunkSize} bytes (${r.archiveLength} bytes, ${r.packMs}ms including the KDF)`);
  else fail('a real journal packs into several chunks', JSON.stringify(r.header));

  const manifest = JSON.stringify(r.manifest);
  if (manifest === JSON.stringify(r.unpacked) && r.photoMatches)
    ok('every photo and thumbnail comes back out of the archive, byte for byte, through the browser\'s own WebCrypto');
  else fail('every photo and thumbnail comes back out of the archive', `${manifest} in, ${JSON.stringify(r.unpacked)} out`);

  if (r.entry?.note === 'zażółć gęślą jaźń' && r.entry.dims?.femininity === 60 && r.entry.tags?.includes('e-happy'))
    ok('the entry round-trips with its note, dimension values and tags');
  else fail('the entry round-trips with its note, dimension values and tags', JSON.stringify(r.entry));

  if (r.preferences?.name === 'Alicja' && r.preferences.theme === 'dark' && !('pinHash' in r.preferences) && !r.pinHashInPlaintext)
    ok('portable preferences travel and the PIN hash appears nowhere in the file (ADR-0003)');
  else fail('portable preferences travel and the PIN hash appears nowhere in the file', JSON.stringify(r.preferences));

  if (r.wrongPassword?.name === 'DecryptionFailedError' && r.wrongPassword.message === 'wrong password')
    ok('a wrong password fails with nothing but "wrong password"');
  else fail('a wrong password fails with nothing but "wrong password"', JSON.stringify(r.wrongPassword));

  /* The same archive restored into another journal on the real platform, where a Replace is
     a dozen deletes and every insert inside one BEGIN/COMMIT through the SQLite worker. */
  const restored = r.restored ?? {};
  if (
    restored.entries === 1 &&
    restored.note === 'zażółć gęślą jaźń' &&
    restored.dims?.femininity === 60 &&
    restored.tags?.includes('e-happy') &&
    restored.milestones === 1 &&
    restored.photos === 2 &&
    /* Six built-in gender dimensions today (src/lib/data/vocabulary/
       builtinTemplates.ts's BUILT_IN_DIMENSIONS) - social_recognition
       was retired from the defaults in 512f4f73. */
    restored.builtInDimensions === 6 &&
    restored.photoBytesMatch
  )
    ok('a Replace installs the archive over the encrypted driver and OPFS: rows, photo bytes and the built-ins it kept by key');
  else fail('a Replace installs the archive over the encrypted driver and OPFS', JSON.stringify(restored));

  if (restored.searchHits === 1)
    ok("a restored note is in the search index, folded by the import rather than carried in the file");
  else fail('a restored note is in the search index', JSON.stringify(restored.searchHits));

  const second = r.afterSecondImport ?? {};
  if (
    second.entries === restored.entries &&
    second.photos === restored.photos &&
    second.tagRows === restored.tagRows &&
    second.milestones === restored.milestones
  )
    ok('merging the same archive again on the real platform changes nothing');
  else fail('merging the same archive again changes nothing', `${JSON.stringify(restored)} then ${JSON.stringify(second)}`);

  // The archive really becomes a file: a click, a download, and bytes on
  // disk that plain Node - which knows nothing about this app - can read
  // the header of, which is the whole point of the header being plaintext.
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#deliver')]);
  const saved = await download.path();
  const bytes = await readFile(saved);
  const delivery = await page.evaluate(() => window.__deliveryResult);

  if (download.suggestedFilename() === `backup-${delivery.localDay}.gnd` && delivery.delivery === 'downloaded')
    ok(`the archive downloads as ${download.suggestedFilename()}`);
  else fail('the archive downloads under a dated name', `${download.suggestedFilename()}, ${JSON.stringify(delivery)}`);

  const magic = bytes.subarray(0, 6).toString('latin1');
  const headerJson = JSON.parse(bytes.subarray(12, 12 + bytes.readUInt32BE(8)).toString('utf8'));
  // Version byte read raw off the file, deliberately not through the app's
  // own decoder (see this block's own comment above) - 2, same as r.header
  // .formatVersion above, for the same format-version-2 reason.
  if (bytes.length === r.archiveLength && magic === 'GDIARY' && bytes.readUInt16BE(6) === 2 && headerJson.totalChunks === r.header.totalChunks)
    ok('the downloaded file is the archive, and its version, KDF parameters and salt read without a password');
  else fail('the downloaded file is the archive with a readable plaintext header', `${bytes.length} bytes, magic ${magic}`);

  // Cross-platform archive round-trips now run in the Android tier, where
  // one probe can boot both the web and Android storage stacks in one app.
  console.log('INFO  cross-platform archive round-trips are verified in tests/android-tier');
});

// --- at-rest encryption, gated by the closed-app scan -
await block('journal encryption at rest', 10, async () => {
  const r = await load('/encryption.html', 'encryption-probe');
  if (r.error) throw new Error(r.error);

  if (r.keystoreRoundTrips) ok('the keystore file round-trips: unlock returns the same data key that was created');
  else fail('the keystore file round-trips', 'unlocked key differs from the created one');

  // F-08: the web database cipher is pinned rather than left to
  // sqlite3mc's compiled default.
  if (r.cipher === 'chacha20') ok(`the web database cipher is pinned explicitly (${r.cipher})`);
  else fail('the web database cipher is pinned explicitly', `got ${JSON.stringify(r.cipher)}`);

  // F-08's compatibility risk: a journal written under sqlite3mc's implicit
  // cipher default - what every journal on disk was written under before
  // this ticket - still opens now that the cipher is pinned to chacha20.
  if (r.cipherCompat?.cipher === 'chacha20' && r.cipherCompat?.readBack === 'sentinel-cipher-compat-8420')
    ok('a database written under the pre-pin implicit cipher default still opens under the pinned cipher');
  else fail('a database written under the implicit cipher default still opens pinned', JSON.stringify(r.cipherCompat));

  if (r.searchHitsWhileOpen >= 1) ok(`FTS5 searches the encrypted journal while it is open (${r.searchHitsWhileOpen} hits)`);
  else fail('FTS5 searches the encrypted journal while it is open', `got ${r.searchHitsWhileOpen} hits`);

  /* The claim gate itself. Every persistent file the closed app left -
     SAHPool pool files (database, side files, the pre-migration copy),
     encrypted photos, the keystore - and every localStorage value, scanned
     for seeded entry text, lab strings, a reminder title, a milestone
     name, a preference value, a half-written draft's note, photo body text
     and the JPEG signature. */
  const dirtyFiles = r.scan.filter((f) => f.found.length > 0);
  if (r.scan.length >= 3 && dirtyFiles.length === 0)
    ok(`closed-app scan: no protected content readable in any of ${r.scan.length} OPFS files (pre-migration copy included)`);
  else
    fail(
      'closed-app scan: no protected content readable in any OPFS file',
      dirtyFiles.map((f) => `${f.path}: ${f.found.join(', ')}`).join('; ') || `only ${r.scan.length} files scanned`
    );

  /* Both mirrors have to be on the scan's plate for a clean scan to mean
     anything: the boot cache, and the entry-draft mirror an editor leaves
     behind mid-edit - the one writer that puts
     journal text in localStorage at all. */
  const dirtyKeys = r.localStorageScan.filter((k) => k.found.length > 0);
  if (r.bootCachePresent && r.draftMirrorPresent && dirtyKeys.length === 0)
    ok('closed-app scan: the localStorage boot mirror and the entry-draft mirror hold none of the protected content');
  else
    fail(
      'closed-app scan: localStorage holds none of the protected content',
      dirtyKeys.map((k) => `${k.key}: ${k.found.join(', ')}`).join('; ') ||
        `mirrors written: boot cache ${r.bootCachePresent}, entry draft ${r.draftMirrorPresent}`
    );

  if (r.draftMirrorRestored === 'sentinel-draft-note-half-written-5583' && r.draftMirrorUnderWrongKey === null)
    ok('the encrypted entry-draft mirror restores under the journal key and reads as no draft under any other');
  else
    fail(
      'the encrypted entry-draft mirror restores under the journal key only',
      JSON.stringify({ restored: r.draftMirrorRestored, wrongKey: r.draftMirrorUnderWrongKey })
    );

  if (r.wrongPassphrase?.name === 'DecryptionFailedError' && r.wrongPassphrase.message === 'wrong password')
    ok('a wrong passphrase fails with nothing but "wrong password"');
  else fail('a wrong passphrase fails with nothing but "wrong password"', JSON.stringify(r.wrongPassphrase));

  if (r.reopenedNote === 'sentinel-note-woke-up-early-9351' && r.reopenedPhotoIntact)
    ok('the right passphrase brings back the journal and its photos through a full close');
  else fail('the right passphrase brings back the journal', JSON.stringify({ note: r.reopenedNote, photo: r.reopenedPhotoIntact }));

  if (r.oldPassphraseAfterRewrap?.name === 'DecryptionFailedError' && r.noteAfterRewrap === 'sentinel-note-woke-up-early-9351')
    ok('changing the passphrase rewraps the data key: old passphrase dead, journal untouched and readable');
  else
    fail(
      'changing the passphrase rewraps the data key',
      JSON.stringify({ old: r.oldPassphraseAfterRewrap, note: r.noteAfterRewrap })
    );

  if (r.wrongRawKey !== null) ok('a wrong raw key is refused by SQLite rather than read as garbage');
  else fail('a wrong raw key is refused by SQLite', 'a query under a random key succeeded');
});

// --- Unsupported legacy storage remains untouched -----------------------
await block('legacy storage refusal', 3, async () => {
  const r = await load('/legacy-storage.html', 'legacy-storage-probe');
  if (r.error) throw new Error(r.error);
  if (r.refused) ok('legacy storage refuses boot before setup or unlock');
  else fail('legacy storage refuses boot', JSON.stringify(r));
  if (r.demoRefused) ok('demo builds also refuse legacy storage without resetting it');
  else fail('demo builds preserve legacy storage', JSON.stringify(r));
  if (r.unchanged) ok('all legacy file names and bytes survive refusal');
  else fail('legacy refusal leaves files untouched', JSON.stringify(r));
});

// --- when a waiting release may take over ------------
await block('release update guard', 5, async () => {
  const r = await load('/update.html', 'update-probe');
  if (r.error) throw new Error(r.error);

  /* The fixture first. Without a second release genuinely installed and
     waiting behind the first, everything below passes for the wrong reason. */
  if (r.secondReleaseWaiting) ok('a second release installs and waits behind the one running the page');
  else fail('a second release installs and waits', 'no worker ever reached registration.waiting');

  // Update while blocked, which is the whole point of the ticket.
  if (r.offeredWhileBlocked === false && r.appliedWhileBlocked === false && r.reloadsWhileBlocked === 0)
    ok('with a write in flight the update is neither offered nor applied');
  else
    fail(
      'with a write in flight the update is neither offered nor applied',
      JSON.stringify({ offered: r.offeredWhileBlocked, applied: r.appliedWhileBlocked, reloads: r.reloadsWhileBlocked })
    );

  /* And the consequence in the browser rather than in the app's own opinion
     of itself: the waiting worker is still waiting, and the page is still
     controlled by the release it loaded on. */
  if (r.stillWaitingAfterBlockedAttempt && r.controllerUnchanged)
    ok('the waiting worker really did not activate: same controller, still waiting');
  else
    fail(
      'the waiting worker does not activate during a write',
      JSON.stringify({ waiting: r.stillWaitingAfterBlockedAttempt, sameController: r.controllerUnchanged })
    );

  // Update when idle. Nothing happened between the two but the write landing.
  if (r.offeredOnceIdle) ok('the update is offered once the write lands, without anything else happening');
  else fail('the update is offered once the journal is idle', 'updateReady() stayed false');

  if (r.appliedWhenIdle && r.controllerChanged && r.nothingLeftWaiting && r.reloadsWhenIdle === 1)
    ok('applying it when idle hands the page to the new worker and reloads once');
  else
    fail(
      'applying the update when idle hands the page over',
      JSON.stringify({
        applied: r.appliedWhenIdle,
        controllerChanged: r.controllerChanged,
        nothingWaiting: r.nothingLeftWaiting,
        reloads: r.reloadsWhenIdle
      })
    );
});

// --- forward migration, refusal and the copy ---------
await block('release migration and rollback', 10, async () => {
  const r = await load('/migration.html', 'migration-probe');
  if (r.error) throw new Error(r.error);

  const before = ['sentinel-migration-note-before-the-update-5514'];
  const both = [...before, 'sentinel-migration-note-written-after-the-copy-8820'].sort();

  if (r.startingVersion === r.shippedVersion && JSON.stringify(r.startingNotes) === JSON.stringify(before))
    ok(`the fixture is a journal on the shipped schema (v${r.startingVersion}) with an entry in it`);
  else
    fail(
      'the fixture is a journal on the shipped schema',
      JSON.stringify({ version: r.startingVersion, notes: r.startingNotes })
    );

  if (r.forwardVersion === r.nextVersion && JSON.stringify(r.notesAfterForward) === JSON.stringify(before))
    ok('newer code migrates the older journal forward and the entry survives it');
  else
    fail(
      'newer code migrates an older journal forward, preserving data',
      JSON.stringify({ version: r.forwardVersion, notes: r.notesAfterForward })
    );

  if (r.copyAfterForward === true && r.copyAfterCleanBoot === false)
    ok('the pre-migration copy outlives the boot that migrated and goes on the next clean one');
  else
    fail(
      'the pre-migration copy is kept until the next clean boot',
      JSON.stringify({ afterMigrating: r.copyAfterForward, afterCleanBoot: r.copyAfterCleanBoot })
    );

  if (r.refusal && r.refusal.found === r.nextVersion && r.refusal.known === r.shippedVersion)
    ok('older code refuses a journal a newer schema touched, naming both versions');
  else fail('older code refuses a journal created by a newer schema', JSON.stringify(r.refusal));

  if (JSON.stringify(r.notesAfterRefusal) === JSON.stringify(before) && r.copyAfterRefusal === false)
    ok('the refusal leaves the journal exactly as it was, and takes no copy');
  else
    fail('the refusal changes nothing', JSON.stringify({ notes: r.notesAfterRefusal, copy: r.copyAfterRefusal }));

  if (
    typeof r.brokenMigration === 'string' &&
    r.brokenMigration !== 'nothing was thrown' &&
    r.versionAfterFailure === r.nextVersion
  )
    ok(`a failing migration rolls its step back and leaves the schema at v${r.versionAfterFailure}`);
  else
    fail(
      'a failing migration leaves the schema where it was',
      JSON.stringify({ thrown: r.brokenMigration, version: r.versionAfterFailure })
    );

  if (r.interruptedRestoreRefused === true && r.copyAfterInterruptedRestart === true && r.versionAfterInterruptedRestart === 0)
    ok('an interrupted restore refuses empty first-run migration and retains its readable recovery copy on restart');
  else fail('interrupted restore retains explicit recoverable state', JSON.stringify(r));

  if (r.copyAfterFailure === true && r.copyAfterRetry === true)
    ok('the failure leaves a copy, and the retry does not spend it on a worse one');
  else
    fail(
      'a failed migration leaves a recoverable pre-migration copy',
      JSON.stringify({ afterFailure: r.copyAfterFailure, afterRetry: r.copyAfterRetry })
    );

  /* The box this exists to close: the copy verifies under the data key, goes
     back as the live journal, and what comes up is the journal from before -
     the entry written after the copy was taken is gone, which is how a
     restore that moved bytes tells itself from one that did nothing. */
  if (
    JSON.stringify(r.notesBeforeRestore) === JSON.stringify(both) &&
    JSON.stringify(r.notesAfterRestore) === JSON.stringify(before) &&
    r.versionAfterRestore === r.nextVersion
  )
    ok('the copy goes back as the live journal and the previous visible journal is what opens');
  else
    fail(
      'the app gets back to the previous visible journal',
      JSON.stringify({
        before: r.notesBeforeRestore,
        after: r.notesAfterRestore,
        version: r.versionAfterRestore
      })
    );

  if (r.copyAfterRestoredBoot === false)
    ok('and the restored journal coming up clean is what finally retires the copy');
  else fail('a clean boot after the restore retires the copy', JSON.stringify(r.copyAfterRestoredBoot));
});

// --- the photo journey export, against a real canvas and MediaRecorder ---
await block('photo journey export', 20, async () => {
  const r = await load('/journey.html', 'journey-probe');
  if (r.error) throw new Error(r.error);

  const size = (s) => `${s.width}x${s.height}`;
  // JPEG survives a re-encode, so a flat colour comes back near it, not on it.
  const near = (got, want) => got.every((channel, i) => Math.abs(channel - want[i]) <= 16);
  /* VP8 is looser still: 4:2:0 chroma subsampling plus a full RGB-YUV-RGB
     round trip moves a flat red by about twenty per channel. Wide enough to
     accept that, nowhere near wide enough to confuse red with green or blue,
     which are what this is telling apart. */
  const nearInVideo = (got, want) => got.every((channel, i) => Math.abs(channel - want[i]) <= 32);
  const RED = [220, 40, 40];
  const GREEN = [40, 200, 80];
  const BLUE = [50, 80, 220];
  const SURROUND = [23, 21, 26];
  const MISSING = [43, 40, 48];

  if (r.collageSignature.join() === '255,216,255' && r.collageType === 'image/jpeg')
    ok('a collage comes back as real JPEG bytes, not a canvas nobody encoded');
  else fail('a collage comes back as real JPEG bytes', `${r.collageType}, starts ${r.collageSignature}`);

  if (size(r.collageSize) === size(r.expectedCollageSize))
    ok(`the collage is the size collageLayout() measured (${size(r.collageSize)})`);
  else fail('the collage is the size collageLayout() measured', `${size(r.collageSize)} vs ${size(r.expectedCollageSize)}`);

  const [first, second, third, empty] = r.cellColours;
  if (near(first, RED) && near(second, GREEN) && near(third, BLUE))
    ok('the cells hold the photos in journey order, oldest first');
  else fail('the cells hold the photos in journey order', JSON.stringify(r.cellColours.slice(0, 3)));

  if (near(empty, SURROUND)) ok('and a grid slot past the end of the journey stays empty rather than repeating a photo');
  else fail('a grid slot past the end of the journey stays empty', JSON.stringify(empty));

  // A portrait photo in a square cell: cropped to its centre, so the corner
  // of the cell is inside the photo. Letterboxing would leave the surround.
  if (near(r.portraitCornerColour, GREEN))
    ok(`a portrait photo is cropped to fill its square cell, not letterboxed (${r.coverOfPortrait.sHeight | 0}px taken from ${1200}px)`);
  else fail('a portrait photo is cropped to fill its square cell', JSON.stringify(r.portraitCornerColour));

  if (r.collageProgress.join() === '1,2,3') ok('progress is reported per photo, so a long export can say where it is');
  else fail('progress is reported per photo', JSON.stringify(r.collageProgress));

  // ADR-0008 leaves no original to go back to, so the export can only read
  // the stored files - and it reads the full photos, not the thumbnails the
  // grid draws, because a 320px thumbnail in a 360px cell would be visible.
  if (r.readsWereFullPhotos.every((name) => !name.includes('-thumb')))
    ok('the export consumes the stored full-size photos, never a thumbnail or an original (ADR-0008)');
  else fail('the export consumes the stored full-size photos', JSON.stringify(r.readsWereFullPhotos));

  if (r.missingPhotoStillRendered && near(r.gapColour, MISSING))
    ok('a photo with no file, reclaimed or never stored, leaves a gap rather than failing the whole export');
  else fail('a photo with no file leaves a gap', `rendered: ${r.missingPhotoStillRendered}, ${JSON.stringify(r.gapColour)}`);

  /* Out-of-scope line: no "upscaling beyond what the already-normalized source photos
     support". A 200px photo in a 360px cell sits at 200px, so the cell corner is still
     surround. */
  if (near(r.tinyCentreColour, GREEN) && near(r.tinyCornerColour, SURROUND))
    ok(`a photo smaller than its cell is centred at its own size, not stretched to fill (200px in a ${r.tinyCell}px cell)`);
  else
    fail(
      'a photo smaller than its cell is not stretched to fill',
      `centre ${JSON.stringify(r.tinyCentreColour)}, corner ${JSON.stringify(r.tinyCornerColour)}`
    );

  if (r.abortRejected)
    ok('and a recording in flight can be abandoned, so a minutes-long timelapse is not a trap');
  else fail('a recording in flight can be abandoned', `abortRejected: ${r.abortRejected}`);

  // --- the timelapse -----------------------------------------------------
  if (r.timelapseSupported) ok('MediaRecorder can record WebM here, which is what the timelapse option needs');
  else fail('MediaRecorder can record WebM here', 'timelapseSupported() said no');

  if (r.timelapseSignature.join() === '26,69,223,163' && r.timelapseType === 'video/webm')
    ok('a timelapse comes back as a real WebM file (EBML header)');
  else fail('a timelapse comes back as a real WebM file', `${r.timelapseType}, starts ${r.timelapseSignature}`);

  if (size(r.firstFrame) === `${r.timelapseEdge}x${r.timelapseEdge}`)
    ok(`the recorded video decodes at ${r.timelapseEdge}x${r.timelapseEdge}`);
  else fail('the recorded video decodes at the timelapse edge', size(r.firstFrame));

  if (nearInVideo(r.firstFrame.centre, RED))
    ok('and its first frame is the oldest photo, on the canvas before recording started');
  else fail('the first frame is the oldest photo', JSON.stringify(r.firstFrame.centre));

  const recordedOrder = r.recordedColours.map((colour) => [RED, GREEN, BLUE].findIndex((want) => nearInVideo(colour, want)))
    .filter((colour, index, colours) => index === 0 || colour !== colours[index - 1]);
  if (recordedOrder.join() === '0,1,2')
    ok('every photograph survives asynchronous reads in the recorded video, in order and without blank frames');
  else fail('every photograph survives in the recorded video', JSON.stringify(r.recordedColours));

  // Recording is real time (MediaRecorder has no other clock), so three
  // photos at 700ms each cannot come back in less than about two seconds.
  if (r.recordingTookMs >= 2000) ok(`recording runs in real time, as the duration estimate says (${r.recordingTookMs}ms for 3 photos)`);
  else fail('recording runs in real time', `${r.recordingTookMs}ms for 3 photos at 700ms each`);

  // --- generating is not sharing --------------
  if (r.shareCallsAfterGenerating === 0)
    ok('a collage and a timelapse both exist and nothing has been shared: generating transmits nothing');
  else fail('generating transmits nothing', `navigator.share was called ${r.shareCallsAfterGenerating} time(s)`);

  if (r.fileNames.collage === 'journey-2025-08-13.jpg' && r.fileNames.timelapse === 'journey-2025-08-13.webm')
    ok('the files are named for a journey rather than a journal, so neither reads as a backup');
  else fail('the files are named for a journey', JSON.stringify(r.fileNames));

  await page.click('#share');
  await page.waitForFunction(() => window.__journeyShareResult !== undefined);
  const shared = await page.evaluate(() => window.__journeyShareResult);

  if (shared.delivery === 'shared' && shared.shareCalls === 1)
    ok('and it takes a click on the share button to hand the file over - once');
  else fail('a click on the share button hands the file over', JSON.stringify(shared));

  if (shared.sharedFile?.name === 'journey-2025-08-13.jpg' && shared.sharedFile.type === 'image/jpeg' && shared.sharedFile.size > 0)
    ok('what the share sheet receives is the generated collage itself, named and typed for what it is');
  else fail('the share sheet receives the generated collage', JSON.stringify(shared.sharedFile));
});

// --- the video note re-encode ---------------------------
await block('video note re-encode', 10, async () => {
  const r = await load('/video-notes.html', 'video-note-probe');
  if (r.error) throw new Error(r.error);

  if (r.fileName === '11111111-2222-3333-4444-555555555555.webm' && r.mp4FileName === '11111111-2222-3333-4444-555555555555.mp4')
    ok('a video note is stored under an opaque <uuid> named for its container, .webm or .mp4');
  else fail('a video note is named for its container', `${r.fileName} ${r.mp4FileName}`);

  if (r.captured && r.sourceSize > 0)
    ok(`the fake camera gives a real clip to work on (${(r.sourceSize / 1024) | 0}KB)`);
  else fail('the fake camera gives a real clip', `captured: ${r.captured}, ${r.sourceSize} bytes`);

  /* A file over the ceiling is compressed further rather than accepted as-is. Size is the
     whole point, so this is the assertion that matters. */
  if (r.reencodedSize !== null && r.reencodedSize < r.sourceSize)
    ok(
      `re-encoding compresses an oversized capture rather than accepting it (${(r.sourceSize / 1024) | 0}KB to ${(r.reencodedSize / 1024) | 0}KB)`
    );
  else fail('re-encoding compresses an oversized capture', `${r.sourceSize} to ${r.reencodedSize}`);

  if (r.reencodedType === 'video/webm')
    ok('and it lands in the same container, so the stored .webm means what its name says');
  else fail('the re-encode lands in the same container', String(r.reencodedType));

  /* Smaller alone would also describe a black file, so the marker quadrant
     has to survive: this proves the re-encode carried the picture over. */
  const green = ([, g]) => g > 120;
  if (r.reencodedFrame && green(r.reencodedFrame.marker))
    ok('the re-encoded file is still the same video, not an empty one of the right length');
  else fail('the re-encoded file is still the same video', JSON.stringify(r.reencodedFrame));

  // 480p in, 480p out. 1080p is a cap, and upscaling would only
  // spend bits on detail that is not there (ADR-0008's rule for photos).
  if (r.reencodedFrame?.height === r.sourceFrame.height && r.reencodedFrame.height < r.maxShortEdge)
    ok(`a capture below the ${r.maxShortEdge}p cap keeps its own size rather than being upscaled to it`);
  else
    fail(
      'a capture below the cap keeps its own size',
      `${JSON.stringify(r.sourceFrame)} to ${JSON.stringify(r.reencodedFrame)}`
    );

  if (r.targetForOversized && r.targetForOversized.audioBitsPerSecond > 0)
    ok('the target comes from limits.ts, so the probe exercises the real decision');
  else fail('the target comes from limits.ts', JSON.stringify(r.targetForOversized));

  /* A video note is video AND audio. reencode.ts has to mute the <video> it plays to
     satisfy the autoplay policy, so this is the check that the mute does not also silence
     the track it carries over - the failure it guards against would store every note
     without its sound. */
  if (r.sourceHasAudio && r.reencodedHasAudio)
    ok('the re-encode carries the audio over, so speech survives what the picture gives up');
  else
    fail(
      'the re-encode carries the audio over',
      `source had audio: ${r.sourceHasAudio}, re-encode had audio: ${r.reencodedHasAudio}`
    );

  if (r.cutMs !== null && r.sourceMs > 1500 && r.cutMs <= 1200)
    ok(`a clip past the limit keeps only what plays before it (${Math.round(r.sourceMs)} ms to ${Math.round(r.cutMs)} ms)`);
  else fail('the web re-encode cuts at the limit', `${r.sourceMs} ms to ${r.cutMs} ms`);

  if (r.undecodableGivesNull)
    ok('and a file the browser cannot decode yields null, so an oversized capture is kept rather than lost');
  else fail('a file the browser cannot decode yields null', `got ${r.undecodableGivesNull}`);
});

// --- the control kit, measured rather than assumed ------
/* The 48px floor is the one thing in this ticket that cannot be read off a
   stylesheet: min-height on a class says nothing about what the element it
   ends up on actually measures, which is exactly how the switch shipped 48px
   tall and 44px wide, and how the Gecko slider thumb ended up at 20px. So
   every control on the fixture page gets its rendered box read, and the
   pressed and held states get driven with a real pointer. */
await block('control kit', 23, async () => {
  await page.goto(`http://localhost:${port}/controls.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-controls-ready]', { state: 'attached' });

  const TOUCH = 48;
  /* Both axes for anything a finger lands on. `.btn`, `.slider`, `.list-row`
     and the fields run the width of the screen, so only their height is in
     question - a width assertion on them would measure the card. */
  const CONTROLS = [
    ['.btn', 'height'],
    ['.icon-btn', 'both'],
    ['.switch', 'both'],
    ['.segment', 'both'],
    ['.pin-key', 'both'],
    ['.slider', 'height'],
    ['.input', 'height']
  ];
  /* Controls this ticket handed to the screen tickets rather than redesigning.
     Measured anyway: "check the rest rather than assuming" asks for the
     number, and an owner is not a number. A failure here is a finding for
     whoever owns the control, not for this ticket to fix. */
  const HANDED_ON = [
    ['.list-row', 'height'],
    ['.mood-btn', 'both'],
    ['.tag-chip', 'both'],
    ['.toast-action', 'both']
  ];

  /* A hit test rather than a rect. The rect is what the element occupies; the
     target is what answers a finger, and the two differ wherever a control
     extends its target past its own box - which is how the switch's 28px
     track sits in a 48px target, and how the tag chip and the toast's action
     reach the floor without the visible pill growing. So: take each control's
     centre, probe a point half the floor away on each axis under test, and
     require the control to be what is there. That also catches a target
     something else is sitting on top of, which a rect cannot see at all. */
  const measured = await page.evaluate(
    ({ controls, touch }) => {
      const reach = touch / 2 - 1;
      return controls.map(([selector, axis]) => {
        const els = [...document.querySelectorAll(selector)];
        const misses = [];
        let smallest = null;
        for (const el of els) {
          /* elementFromPoint reads the viewport, and this page is several
             screens tall, so a control has to be brought into it first. */
          el.scrollIntoView({ block: 'center' });
          const r = el.getBoundingClientRect();
          const size = `${Math.round(r.width * 10) / 10}x${Math.round(r.height * 10) / 10}`;
          if (smallest === null || r.width * r.height < smallest.area) {
            smallest = { area: r.width * r.height, size };
          }
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const points =
            axis === 'both'
              ? [[cx, cy - reach], [cx, cy + reach], [cx - reach, cy], [cx + reach, cy]]
              : [[cx, cy - reach], [cx, cy + reach]];
          for (const [x, y] of points) {
            const hit = document.elementFromPoint(x, y);
            if (!hit || (hit !== el && !el.contains(hit))) {
              misses.push(`${size} at (${Math.round(x - cx)}, ${Math.round(y - cy)})`);
            }
          }
        }
        return { selector, axis, count: els.length, misses, smallest: smallest?.size };
      });
    },
    { controls: [...CONTROLS, ...HANDED_ON], touch: TOUCH }
  );

  for (const m of measured) {
    if (m.count === 0) {
      fail(`${m.selector} is on the page to be measured`, 'no elements matched');
      continue;
    }
    const owned = HANDED_ON.some(([selector]) => selector === m.selector);
    const what = owned
      ? `${m.selector} answers across ${TOUCH}px, though it belongs to a screen ticket`
      : `${m.selector} answers across ${TOUCH}px on every instance`;
    if (m.misses.length === 0) {
      ok(`${what} (${m.count} of them, smallest box ${m.smallest})`);
    } else {
      fail(what, `${m.misses.length} probe(s) landed elsewhere: ${m.misses.slice(0, 3).join(', ')}`);
    }
  }

  /* The press..btn's transform is the one moved onto a token, and a token that resolves to
     nothing is a control with no press at all - which is the state found on Android and no
     test could see. */
  const pressed = await page.evaluate(() => {
    const read = (el) => getComputedStyle(el).transform;
    const btn = document.querySelector('.btn');
    const rest = read(btn);
    const depth = getComputedStyle(document.documentElement).getPropertyValue('--press-depth-wide').trim();
    return { rest, depth };
  });
  const declared = (await readFile(new URL('../../src/lib/motion/press.css', import.meta.url), 'utf8'))
    .match(/--press-depth-wide:\s*([\d.]+)/)?.[1];
  if (pressed.depth === declared)
    ok(`the wide press depth resolves to what press.css declares (${declared})`);
  else fail('the wide press depth resolves to what press.css declares', `${pressed.depth} vs ${declared}`);
  if (pressed.rest === 'none') ok('a button at rest carries no transform of its own');
  else fail('a button at rest carries no transform', pressed.rest);

  /* Held, with a finger on the thumb. All of it was built as transitions on a
     state class, and a state class nothing sets is a design that exists only
     in the stylesheet. */
  const thumb = page.locator('[data-case="slider-hundred"] .slider-thumb');
  await thumb.scrollIntoViewIfNeeded();
  const box = await thumb.boundingBox();
  const readout = page.locator('[data-case="slider-hundred"] .dim-value');
  const parked = await readout.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  const held = await readout.boundingBox();
  const ring = await thumb.evaluate((el) => getComputedStyle(el).boxShadow);
  const holding = await page.locator('[data-case="slider-hundred"] .slider').evaluate((el) =>
    el.classList.contains('is-holding')
  );
  await page.mouse.up();
  await page.waitForTimeout(500);
  const home = await readout.boundingBox();

  if (holding) ok('a finger on the thumb puts the whole control into its held state');
  else fail('a finger on the thumb puts the control into its held state', 'is-holding never appeared');

  const travelled = parked.x - held.x;
  if (travelled > 40)
    ok(`the readout travels from the edge to the thumb while held (${Math.round(travelled)}px)`);
  else fail('the readout travels to the thumb while held', `moved ${Math.round(travelled)}px`);

  const overThumb = Math.abs(held.x + held.width / 2 - (box.x + box.width / 2));
  if (overThumb < 6) ok(`the readout lands centred over the thumb (${overThumb.toFixed(1)}px off)`);
  else fail('the readout lands centred over the thumb', `${overThumb.toFixed(1)}px off`);

  /* And goes home on release, which is the half a one-way check would miss. */
  if (Math.abs(home.x - parked.x) < 1) ok('and goes back to the edge when the finger comes off');
  else fail('the readout goes back to the edge on release', `${(home.x - parked.x).toFixed(1)}px off`);

  if (/0px 0px 0px 9px/.test(ring)) ok('the held thumb carries its ring rather than a scale');
  else fail('the held thumb carries its ring', ring);

  /* The segmented control's pill is one element that crosses the set, and it
     is measured in JavaScript because a segment is as wide as its word. A pill
     that never moves is the failure this catches. */
  const pill = page.locator('[data-case="segmented"] .segment-pill').first();
  await pill.scrollIntoViewIfNeeded();
  const pillBefore = await pill.boundingBox();
  await page.locator('[data-case="segmented"] [data-segment="year"]').click();
  await page.waitForTimeout(500);
  const pillAfter = await pill.boundingBox();
  const slid = pillAfter.x - pillBefore.x;
  if (slid > 20) ok(`the segmented pill crosses to the chosen segment (${Math.round(slid)}px)`);
  else fail('the segmented pill crosses to the chosen segment', `moved ${Math.round(slid)}px`);
  /* Against the segment's own box rather than against `scale`. The pill used
     to stretch by scaling and the check read the scale back, which stopped
     being able to fail the moment the mechanic became two scheduled insets
     (2026-09-08) - a pill with no `scale` at all computes to `none` and
     passed whatever its width was. Its width is the claim, so measure it. */
  const seat = await page.locator('[data-case="segmented"] [data-segment="year"]').boundingBox();
  const slack = Math.max(Math.abs(pillAfter.width - seat.width), Math.abs(pillAfter.x - seat.x));
  /* 2px of sub-pixel layout, not a threshold with an opinion: a pill that
     stayed stretched is most of the track out, so anything under about ten
     would catch it, and the measured slack here is 0.8. */
  if (slack < 2)
    ok(`and it settles on that segment's own box rather than staying stretched (${slack.toFixed(1)}px off)`);
  else fail("the pill settles on the segment's own box", `${slack.toFixed(1)}px off`);

  /* One ruler mark per stop, which is the claim the coarser step rests on. */
  const marks = await page.evaluate(() => ({
    hundred: document.querySelectorAll('[data-case="slider-hundred"] .slider-tick').length,
    ten: document.querySelectorAll('[data-case="slider-ten"] .slider-tick').length,
    here: document.querySelectorAll('[data-case="slider-hundred"] .slider-tick.is-here').length
  }));
  if (marks.hundred === 21 && marks.ten === 11)
    ok('the ruler draws one mark per stop (21 on 0-100, 11 on 0-10)');
  else fail('the ruler draws one mark per stop', JSON.stringify(marks));
  if (marks.here === 1) ok('exactly one mark is the one the thumb is standing on');
  else fail('exactly one mark is the one the thumb is standing on', `${marks.here} of them`);

  /* And the reduced-motion substitute, which is a token rather than a list of
     selectors precisely so that this can be one assertion. */
  const reduced = await page.evaluate(() => {
    document.documentElement.dataset.a11yMotion = 'reduce';
    const cs = getComputedStyle(document.documentElement);
    const depths = ['--press-depth', '--press-depth-wide', '--press-depth-add'].map((t) =>
      cs.getPropertyValue(t).trim()
    );
    delete document.documentElement.dataset.a11yMotion;
    return depths;
  });
  if (reduced.every((d) => d === '1'))
    ok('reduced motion takes all three press depths to 1, so no control moves');
  else fail('reduced motion takes all three press depths to 1', JSON.stringify(reduced));
});

// --- Segmented's radiogroup takes arrow keys ------
/* Still on controls.html from the block above. svelte-check's warning named
   two composite radiogroups Tab walked one stop per option rather than one
   stop for the group - this is the keyboard half a unit test can't see,
   since it needs a real DOM giving out real focus. */
await block('segmented keyboard nav', 4, async () => {
  const group = page.locator('[data-segmented="range"]');
  const week = group.locator('[data-segment="week"]');
  const month = group.locator('[data-segment="month"]');
  const year = group.locator('[data-segment="year"]');

  // A known baseline: the block above this one clicked Year, so pin it back
  // to Month rather than assume whichever segment an earlier check left active.
  await month.click();

  const tabindexes = await Promise.all(
    [week, month, year].map((seg) => seg.getAttribute('tabindex'))
  );
  if (JSON.stringify(tabindexes) === JSON.stringify(['-1', '0', '-1']))
    ok('only the selected segment (Month) is a tab stop');
  else fail('only the selected segment is a tab stop', JSON.stringify(tabindexes));

  await month.focus();
  await page.keyboard.press('ArrowRight');
  const afterRight = await year.getAttribute('aria-checked');
  if (afterRight === 'true') ok('ArrowRight moves the tab stop and the selection to the next segment');
  else fail('ArrowRight moves selection to the next segment', afterRight);

  await page.keyboard.press('ArrowRight');
  const wrapped = await week.getAttribute('aria-checked');
  if (wrapped === 'true') ok('ArrowRight wraps from the last segment back to the first');
  else fail('ArrowRight wraps to the first segment', wrapped);

  await page.keyboard.press('ArrowLeft');
  const afterLeft = await year.getAttribute('aria-checked');
  if (afterLeft === 'true') ok('ArrowLeft moves back to the previous segment');
  else fail('ArrowLeft moves back to the previous segment', afterLeft);
});

// --- MoodChips' radiogroup takes arrow keys -------
await block('U03 radio selection and disabled choices', 2, async () => {
  await checkRadioGroup(page, page.locator('[data-segmented="range"]'));
  ok('Segmented: Space, arrows, Tab re-entry and disabled choices');
  await checkRadioGroup(page, page.locator('.mood-picker'));
  ok('MoodPicker: Space, arrows, Tab re-entry and disabled choices');
});

await block('mood chips keyboard nav', 5, async () => {
  await page.goto(`http://localhost:${port}/kit.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-kit-ready]', { state: 'attached' });

  const faces = page.locator('[data-mood-chips] [data-mood]');
  const tabindexes = await faces.evaluateAll((els) => els.map((el) => el.getAttribute('tabindex')));
  if (JSON.stringify(tabindexes) === JSON.stringify(['-1', '-1', '-1', '0', '-1']))
    ok('only the picked mood (4) is a tab stop');
  else fail('only the picked mood is a tab stop', JSON.stringify(tabindexes));

  /* Today's pick opens the editor, so an
     arrow moves focus and the one tab stop without picking anything, and
     Enter or Space is the pick. */
  const four = faces.nth(3);
  const five = faces.nth(4);
  await four.focus();
  await page.keyboard.press('ArrowRight');
  const arrowState = await faces.evaluateAll((els) => ({
    checked: els.map((el) => el.getAttribute('aria-checked')),
    focused: els.indexOf(document.activeElement),
  }));
  if (arrowState.focused === 4 && arrowState.checked[3] === 'true' && arrowState.checked[4] === 'false')
    ok('ArrowRight moves focus to the next face and leaves the pick where it was');
  else fail('ArrowRight moves focus without picking', JSON.stringify(arrowState));

  const movedTabindex = await five.getAttribute('tabindex');
  if (movedTabindex === '0') ok('and the focused face becomes the one tab stop');
  else fail('the focused face becomes the one tab stop', movedTabindex);

  await page.keyboard.press('Enter');
  const picked = await five.getAttribute('aria-checked');
  if (picked === 'true') ok('Enter picks the focused face');
  else fail('Enter picks the focused face', picked);

  /* The keyboard equivalent of the click-to-clear a mistap relies on: Enter
     on a native <button> fires the same click handler a pointer would, so
     the already-picked face clears without any keydown wiring of its own. */
  await page.keyboard.press('Enter');
  const cleared = await five.getAttribute('aria-checked');
  if (cleared === 'false') ok('Enter on the picked face clears it, the same as a click would');
  else fail('Enter on the picked face clears it', cleared);
});

// --- A switch states one thing, once ------------------
/* Axe flagged every switch for carrying aria-pressed beside role="switch"
   and aria-checked (Melt's Toggle trigger added it), and a ListRow holding a
   switch for being a button with a button inside it. Both are facts about
   the rendered DOM and the focus order, so they are read here off the real
   page: no switch carries a second state, none sits inside another control,
   Tab reaches each one once and Space flips it once. */
await block('release blockers 09 switch semantics and keyboard', 5, async () => {
  await page.goto(`http://localhost:${port}/controls.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-controls-ready]', { state: 'attached' });

  const switches = page.locator('[data-case="switches"] [role="switch"]');
  const count = await switches.count();

  const pressed = await switches.evaluateAll((els) => els.filter((e) => e.hasAttribute('aria-pressed')).length);
  if (count > 0 && pressed === 0) ok(`none of the ${count} switches carries aria-pressed beside aria-checked`);
  else fail('no switch carries aria-pressed', `${pressed} of ${count}`);

  const nested = await switches.evaluateAll(
    (els) =>
      els.filter((e) => e.parentElement?.closest('button, a[href], [role="button"], [role="switch"], [role="checkbox"]')).length
  );
  if (nested === 0) ok('no switch sits inside another control (the kit row holding one is static)');
  else fail('no switch sits inside another control', `${nested} nested`);

  /* Walk Tab from the element before the card and record what takes focus
     until it leaves the card again. */
  await page.evaluate(() => {
    const card = document.querySelector('[data-case="switches"]');
    const before = document.createElement('button');
    before.dataset.tabStart = '';
    card?.before(before);
    before.focus();
  });
  const stops = [];
  for (let i = 0; i < count + 3; i++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const a = document.activeElement;
      if (!a?.closest('[data-case="switches"]')) return null;
      return `${a.getAttribute('role') ?? a.tagName}:${a.getAttribute('aria-label') ?? ''}`;
    });
    if (stop === null) break;
    stops.push(stop);
  }
  await page.evaluate(() => document.querySelector('[data-tab-start]')?.remove());
  const switchStops = stops.filter((s) => s.startsWith('switch:'));
  if (stops.length === count && new Set(switchStops).size === count)
    ok(`Tab reaches each of the ${count} switches once and nothing else in their rows`);
  else fail('Tab reaches each switch once', JSON.stringify(stops));

  const row = page.locator('[data-list-row="gallery-switch-row"] [role="switch"]');
  const before = await row.getAttribute('aria-checked');
  await row.focus();
  await page.keyboard.press('Space');
  const after = await row.getAttribute('aria-checked');
  if (before === 'true' && after === 'false') ok('Space flips the row\'s switch once (true to false)');
  else fail('Space flips the switch once', `${before} -> ${after}`);

  await page.keyboard.press('Space');
  const back = await row.getAttribute('aria-checked');
  if (back === 'true') ok('a second Space flips it back, so one press is one change');
  else fail('a second Space flips it back', back);
});

// --- bar and donut hover interactivity ---------------------------
/* A mouse hover and a keyboard focus are both real DOM events Playwright can
   drive; a finger is the one input this suite has to fake, since headless
   Chromium has nothing to tap with. dispatchEvent gives pointerType: 'touch'
   directly rather than trying to coax a real touch out of the mouse, which
   is what a synthetic PointerEvent is for. */
await block('chart hover interactivity', 10, async () => {
  await page.goto(`http://localhost:${port}/kit.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-kit-ready]', { state: 'attached' });

  // The gallery's mood strip: step 1 is 2 of 34, under the strip's own 10%
  // floor for printing a static percentage - the case the tooltip exists for.
  const narrowSegment = page.locator('[data-strip-step="1"]');
  await narrowSegment.hover();
  const tooltipText = await page.locator('[data-strip-tooltip]').textContent();
  if (tooltipText?.replace(/\s+/g, ' ').trim() === '2 · 6%')
    ok('hovering a segment too narrow for its own label shows count and percent in a tooltip');
  else fail('hovering a narrow segment shows count and percent', tooltipText);

  const segmentHighlighted = await narrowSegment.evaluate((el) => el.classList.contains('is-hovered'));
  if (segmentHighlighted) ok('the hovered segment carries a visible highlight');
  else fail('the hovered segment carries a visible highlight', segmentHighlighted);

  await page.locator('[data-chart="ordered-strip"] .kit-ordered-ends').hover();
  const tooltipGone = (await page.locator('[data-strip-tooltip]').count()) === 0;
  if (tooltipGone) ok('moving the pointer off the segment closes the tooltip');
  else fail('moving the pointer off the segment closes the tooltip', await page.locator('[data-strip-tooltip]').count());

  await narrowSegment.dispatchEvent('pointerup', { pointerType: 'touch' });
  const tappedOpen = await page.locator('[data-strip-tooltip]').count();
  if (tappedOpen === 1) ok('a touch tap is the segment\'s equivalent of a hover: it opens the tooltip');
  else fail('a touch tap opens the tooltip', tappedOpen);

  await narrowSegment.dispatchEvent('pointerup', { pointerType: 'touch' });
  const tappedClosed = await page.locator('[data-strip-tooltip]').count();
  if (tappedClosed === 0) ok('tapping the same segment again closes the tooltip');
  else fail('tapping the same segment again closes the tooltip', tappedClosed);

  // The gallery's "Share by tag" donut: 'work' is its largest slice, 34 of 76.
  // Scoped to that one chart - the gallery renders more than one donut, and
  // an unscoped .kit-donut-total would be ambiguous between them.
  const workDonut = page.locator('[data-chart="donut"]:has([data-donut-slice="work"])');
  const legendButton = workDonut.locator('[data-donut-slice="work"]');
  const arc = workDonut.locator('[data-donut-arc="work"]');
  const shareBefore = await legendButton.locator('.kit-donut-share').textContent();

  await legendButton.hover();
  const shareHovered = await legendButton.locator('.kit-donut-share').textContent();
  const arcHoveredWhileLegendHovered = await arc.evaluate((el) => el.classList.contains('is-hovered'));
  if (shareHovered === `${shareBefore} · 34` && arcHoveredWhileLegendHovered)
    ok('hovering a donut legend row reveals its count and highlights its arc');
  else
    fail(
      'hovering a legend row reveals its count and highlights its arc',
      `share: ${shareHovered}, arc highlighted: ${arcHoveredWhileLegendHovered}`
    );

  await workDonut.locator('.kit-donut-total').hover();
  const shareAfterLeave = await legendButton.locator('.kit-donut-share').textContent();
  if (shareAfterLeave === shareBefore) ok('moving the pointer off the legend row hides the count again');
  else fail('moving the pointer off the legend row hides the count again', shareAfterLeave);

  await arc.dispatchEvent('pointerup', { pointerType: 'touch' });
  const shareAfterArcTap = await legendButton.locator('.kit-donut-share').textContent();
  if (shareAfterArcTap === `${shareBefore} · 34`)
    ok('tapping the arc itself is also a touch equivalent, not only its legend row');
  else fail('tapping the arc is also a touch equivalent', shareAfterArcTap);
  await arc.dispatchEvent('pointerup', { pointerType: 'touch' });

  await legendButton.focus();
  await page.keyboard.press('Enter');
  const shareAfterEnter = await legendButton.locator('.kit-donut-share').textContent();
  if (shareAfterEnter === `${shareBefore} · 34`)
    ok('Enter on the focused legend row is the keyboard path to the same reveal');
  else fail('Enter on the focused legend row reveals the count', shareAfterEnter);

  await page.keyboard.press('Enter');
  const shareAfterSecondEnter = await legendButton.locator('.kit-donut-share').textContent();
  if (shareAfterSecondEnter === shareBefore) ok('Enter again toggles the reveal back off');
  else fail('Enter again toggles the reveal back off', shareAfterSecondEnter);
});

// --- what a grid of photos actually reads ---------
await block('thumbnail grid', 5, async () => {
  await page.setViewportSize({ width: 400, height: 600 });
  const thumbs = await load('/thumbs.html', 'thumbs');
  if (thumbs.error) throw new Error(thumbs.error);

  const { onMount, atBottom, backAtTop } = thumbs;

  /* The claim the ticket is about: a tile far below the fold has not been
     read, so the screen costs a screenful rather than a journal. */
  if (!thumbs.lastTileReadOnMount && onMount.names.length < thumbs.tiles)
    ok(`only tiles near the viewport read on mount (${onMount.names.length} of ${thumbs.tiles})`);
  else
    fail(
      'only tiles near the viewport read on mount',
      `${onMount.names.length} of ${thumbs.tiles} read, last tile read: ${thumbs.lastTileReadOnMount}`
    );

  /* And they leave together. One observer callback, one Svelte flush, one
     readMany - the same property the Node tier counts against a fake, here
     against a real layout crossing a real margin. */
  if (onMount.batches === 1) ok('the whole screenful leaves as a single readMany');
  else fail('the whole screenful leaves as a single readMany', `${onMount.batches} batches`);

  /* The photo whose file is gone still draws: a placeholder, not a gap. */
  if (onMount.drawn === onMount.names.length - 1 && onMount.placeholders >= 1)
    ok('a photo with no stored file still renders as a placeholder');
  else
    fail(
      'a photo with no stored file still renders as a placeholder',
      `${onMount.drawn} images, ${onMount.placeholders} placeholders, ${onMount.names.length} read`
    );

  if (atBottom.names.length > onMount.names.length)
    ok(`scrolling down reads the tiles it reaches (${atBottom.names.length} of ${thumbs.tiles})`);
  else fail('scrolling down reads the tiles it reaches', `still ${atBottom.names.length}`);

  /* No leak, and no unbounded growth either: a tile scrolled well past
     revokes its URL, so a pass over the whole grid ends where it began. */
  if (backAtTop.live === onMount.live)
    ok(`a scroll through the grid and back leaves the blob URLs where they were (${backAtTop.live})`);
  else
    fail(
      'a scroll through the grid and back leaves the blob URLs where they were',
      `${onMount.live} on mount, ${atBottom.live} at the bottom, ${backAtTop.live} back at the top`
    );
});

// --- a read declares what it computes --
try {
  const live = await load('/live-reads.html', 'live-reads-probe');
  if (live.error) throw new Error(live.error);

  const read = live.readLifecycle;
  if (read.firstAttempts === 2 && read.firstRetryDelayMs >= 45 && !read.failedDuringFirstRetry)
    ok('a query preserves the first real read rejection retry');
  else fail('a query preserves the first real read rejection retry', JSON.stringify(read));
  if (read.valueAfterMountedWrite === read.expectedAfterMountedWrite && read.laterFailureAttempts === 1 && read.staleAfterLaterFailure)
    ok('a mounted query follows writes and reports later rejections without another retry');
  else fail('a mounted query follows writes and reports later rejections without another retry', JSON.stringify(read));
  if (read.disposedResultIgnored)
    ok('disposing a query rejects its older in-flight answer');
  else fail('disposing a query rejects its older in-flight answer', JSON.stringify(read));

  // The stock screen's read, against the write it used to miss: a projection
  // reads the episode history through regimen.getEpisodes().
  if (live.projection.runsAfter > live.projection.runsBefore)
    ok('editing a regimen episode re-reads the stock projection the stock screen shows');
  else
    fail(
      'editing a regimen episode re-reads the stock projection the stock screen shows',
      live.projection.error ?? `still ${live.projection.runsAfter} run(s)`
    );

  // And the one deliberate narrowing still narrows, in both directions.
  if (live.narrowed.afterMilestone === live.narrowed.runsBefore)
    ok('a narrowed query ignores a write to a table it deliberately does not watch');
  else
    fail(
      'a narrowed query ignores a write to a table it deliberately does not watch',
      `${live.narrowed.runsBefore} run(s) before the milestone, ${live.narrowed.afterMilestone} after`
    );

  if (live.narrowed.afterEntry > live.narrowed.afterMilestone)
    ok('a narrowed query still re-runs for the table it does watch');
  else
    fail(
      'a narrowed query still re-runs for the table it does watch',
      live.narrowed.error ?? `still ${live.narrowed.afterEntry} run(s)`
    );

  /* A read fed the ids a live list beside it holds depends on that list as well as on its
     own tables. Both halves have to reach it. */
  if (live.feltSense.runsAfterTryout > live.feltSense.runsBefore && live.feltSense.latestDay === live.feltSense.expectedDay)
    ok('a read fed a live list re-runs for the list it reads and for the table it asks');
  else
    fail(
      'a read fed a live list re-runs for the list it reads and for the table it asks',
      live.feltSense.error ??
        `${live.feltSense.runsBefore} run(s) before the tryout, ${live.feltSense.runsAfterTryout} after, ` +
          `latest day ${live.feltSense.latestDay} rather than ${live.feltSense.expectedDay}`
    );
} catch (e) {
  fail('live reads', e.message ?? String(e));
}

// ---: a web lock closes the database and lets go of the key ---
for (const cpu of [1, 4]) {
  const label = cpu === 1 ? 'web lock' : 'web lock, CPU throttled 4x';
  await block(label, 9, async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
    let lock;
    try {
      lock = await load('/session-lock.html', 'session-lock-probe');
    } finally {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await cdp.detach();
    }
    if (lock.error) throw new Error(lock.error);
    if (lock.heldOverLanded) ok(`${label}: a save in flight lands before the database closes`);
    else fail(`${label}: a save in flight lands before the database closes`, 'still pending after the lock');
    if (lock.oldDriverRefuses) ok(`${label}: the closed database answers nothing (${lock.oldDriverRefuses})`);
    else fail(`${label}: the closed database answers nothing`, 'the old driver still answered a query');
    if (!lock.keyHandedOut) ok(`${label}: the locked session hands out no key`);
    else fail(`${label}: the locked session hands out no key`, 'session.key.current was still set');
    if (!lock.mirrorWhileLocked.ready && lock.mirrorWhileLocked.tags === 0) ok(`${label}: the vocabulary mirror is empty while locked`);
    else fail(`${label}: the vocabulary mirror is empty while locked`, JSON.stringify(lock.mirrorWhileLocked));
    if (lock.whileLockedWaited && lock.stored.includes('written while locked') && lock.stored.includes('held over the lock'))
      ok(`${label}: a save made while locked waits and lands on the reopened journal`);
    else fail(`${label}: a save made while locked waits and lands on the reopened journal`, JSON.stringify({ waited: lock.whileLockedWaited, stored: lock.stored }));
    if (lock.capturedLate === null && lock.stored.includes('captured before the lock'))
      ok(`${label}: a save holding the journal from before the lock lands on the reopened database`);
    else fail(`${label}: a save holding the journal from before the lock lands on the reopened database`, String(lock.capturedLate));
    if (lock.mirrorFollowed === null) ok(`${label}: the mirror refreshes against the reopened journal`);
    else fail(`${label}: the mirror refreshes against the reopened journal`, lock.mirrorFollowed);
    if (lock.roundsLanded) ok(`${label}: five lock and unlock rounds lose no write`);
    else fail(`${label}: five lock and unlock rounds lose no write`, JSON.stringify(lock.rounds));
    const reopen = lock.rounds.map((round) => Math.round(round.reopenMs)).sort((a, b) => a - b);
    const closing = lock.rounds.map((round) => Math.round(round.lockMs)).sort((a, b) => a - b);
    ok(`${label}: reopen ${reopen.join('/')} ms (median ${reopen[2]}), lock ${closing.join('/')} ms`);
  });
}

// --- a revisit paints the last answer, a lock forgets it ----
try {
  const live = await load('/live-reads.html', 'live-reads-probe');
  if (live.error) throw new Error(live.error);
  const { firstVisit, revisit, afterWrite, afterLock } = live.lastResults;

  if (firstVisit.loading) ok('a query asked for the first time starts loading');
  else fail('a query asked for the first time starts loading', `had ${firstVisit.value} before any read`);

  if (!revisit.loading && revisit.value === firstVisit.answered && revisit.error === null)
    ok('the same query asked again has its last answer in the frame it is created');
  else fail('the same query asked again has its last answer in the frame it is created', JSON.stringify(revisit));

  if (afterWrite.loading) ok('a write to a table the answer read takes it away');
  else fail('a write to a table the answer read takes it away', `painted ${afterWrite.value}`);

  if (afterLock.loading) ok('after a lock the first visit reads fresh');
  else fail('after a lock the first visit reads fresh', `painted ${afterLock.value}`);
} catch (e) {
  fail('last answers', e.message ?? String(e));
}

// --- a seeded query declares its tables on the
// first pass, so it settles in one run rather than discovering a late read
// and paying for a second ---------------------------------------------------
try {
  const live = await load('/live-reads.html', 'live-reads-probe');
  if (live.error) throw new Error(live.error);

  /* Every count here includes the one closure call d30529d8 added: a new
     query runs its closure once against a journal that answers nothing, only
     to learn its last-answer key, before the real run. Two runs became
     three, one became two, and the saving from seeding is unchanged. */
  if (live.seeding.unseededRuns === 3) ok('an unseeded query over a read with reads past its first await settles at three runs: the key-learning call, the run, the late read');
  else fail('an unseeded query over a read with reads past its first await settles at three runs: the key-learning call, the run, the late read', `${live.seeding.unseededRuns} run(s)`);

  if (live.seeding.seededRuns === 2) ok('the same read, seeded with its own table list, settles at two runs: the key-learning call and the run');
  else fail('the same read, seeded with its own table list, settles at two runs: the key-learning call and the run', `${live.seeding.seededRuns} run(s)`);

  if (live.seeding.compareRuns === 2)
    ok("/compare's recap-then-dayAverages shape settles at two runs unseeded, the key-learning call and the run, since dayAverages reads no table recap doesn't");
  else
    fail(
      "/compare's recap-then-dayAverages shape settles at two runs unseeded, the key-learning call and the run, since dayAverages reads no table recap doesn't",
      `${live.seeding.compareRuns} run(s)`
    );
} catch (e) {
  fail('seeded live reads', e.message ?? String(e));
}

// --- search waits for the typist ------------------
try {
  const live = await load('/live-reads.html', 'live-reads-probe');
  if (live.error) throw new Error(live.error);

  const { debounce } = live;

  if (debounce.runsAfterTenKeystrokes === debounce.runsBeforeTyping + 1)
    ok('typing ten characters fires one debounced run rather than ten');
  else
    fail(
      'typing ten characters fires one debounced run rather than ten',
      `${debounce.runsBeforeTyping} run(s) before, ${debounce.runsAfterTenKeystrokes} after`
    );

  if (debounce.clearedWithoutWaitingTheDebounce) ok('clearing the query lands within a flush, without waiting out the debounce');
  else fail('clearing the query lands within a flush, without waiting out the debounce', 'debounced value was not cleared yet');

} catch (e) {
  fail('search waits for the typist', e.message ?? String(e));
}

// --- a dependent read waits for its record
await block('detail draft', 3, async () => {
  const detail = await load('/detail-draft.html', 'detail-draft-probe');
  if (detail.error) throw new Error(detail.error);

  /* The race itself, still there in the raw reading: the entries read has
     nothing to look up while the tryout is undefined, so it answers with
     nothing and the gate reads that as the empty state. If this ever stops
     being true the check below is asserting nothing. */
  if (detail.rawEmptyBeforeRecord)
    ok('a read that hangs off a record does answer empty before the record lands');
  else
    fail(
      'a read that hangs off a record does answer empty before the record lands',
      `branches were ${detail.rawBranches?.join(' -> ')}`
    );

  // And what detailDraft.ts's answersFor puts in its place: an answer read
  // for anything but the record on screen is still loading.
  if (detail.gatedEmptyBeforeRecord === false)
    ok('waiting on the record shows the placeholder over that gap, never the empty state');
  else
    fail(
      'waiting on the record shows the placeholder over that gap, never the empty state',
      `branches were ${detail.gatedBranches?.join(' -> ')}`
    );

  if (detail.entriesFound > 0) ok('the entries in the tryout range arrive either way');
  else fail('the entries in the tryout range arrive either way', 'no entries found in range');
});

// --- a field cannot render a control
// without an association - Field.svelte mints the id when a screen has no
// reason to name one, and hands the same string to the label and the
// control either way.
await block('field association', 5, async () => {
  await page.goto(`http://localhost:${port}/controls.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-controls-ready]', { state: 'attached' });

  const fields = await page.evaluate(() => {
    const card = document.querySelector('[data-case="fields"]');
    const labels = [...card.querySelectorAll('label.field-label[for]')].map((l) => {
      const forId = l.getAttribute('for');
      return { for: forId, hasTarget: !!(forId && card.querySelector(`#${CSS.escape(forId)}`)) };
    });
    const legends = [...card.querySelectorAll('span.field-label[id]')].map((s) => s.id);
    const mintedInputs = [...card.querySelectorAll('input[placeholder^="No id given"]')].map((i) => i.id);
    return { labels, legends, mintedInputs };
  });

  if (fields.labels.length >= 2 && fields.labels.every((l) => l.hasTarget))
    ok('every field label carries a for that names a real id inside the same field');
  else fail('every field label carries a for that names a real id inside the same field', JSON.stringify(fields.labels));

  if (fields.legends.length >= 1 && fields.legends.every((id) => !!id))
    ok('a legend field still mints an id, for the group beneath it to point an aria-labelledby at');
  else fail('a legend field still mints an id for its group', JSON.stringify(fields.legends));

  if (
    fields.mintedInputs.length === 2 &&
    fields.mintedInputs[0] &&
    fields.mintedInputs[1] &&
    fields.mintedInputs[0] !== fields.mintedInputs[1]
  )
    ok('two fields given no id mint two different ones rather than colliding');
  else fail('two fields given no id mint two different ones', JSON.stringify(fields.mintedInputs));

  const explicit = await page.evaluate(
    () => !!document.querySelector('#c-name') && !!document.querySelector('label[for="c-name"]')
  );
  if (explicit) ok('a field given an explicit id uses it verbatim rather than minting over it');
  else fail('a field given an explicit id uses it verbatim rather than minting over it', 'not found');

  const hiddenField = await page.evaluate(() => {
    const label = document.querySelector('label[for="c-hidden"]');
    const input = document.querySelector('#c-hidden');
    if (!label || !input) return null;
    const rect = label.getBoundingClientRect();
    return { hasClass: label.classList.contains('visually-hidden'), offscreen: rect.width <= 1 || rect.height <= 1 };
  });
  if (hiddenField?.hasClass && hiddenField.offscreen)
    ok('a hidden field still gives its control a real for/id pair, just off screen');
  else fail('a hidden field still gives its control a real for/id pair, just off screen', JSON.stringify(hiddenField));
});

/* "A section with no rows renders no DOM" is an acceptance criterion, and it is a DOM fact
   about the real component rather than anything the node tier can see - dayRows.ts imports
   paraglide and $lib, neither of which resolves under vitest.config.ts. The gallery fixture
   already mounts DayRecords.svelte against the real cascade, so this drives it. */
await block('day composition', 9, async () => {
  await page.goto(`http://localhost:${port}/day.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-day-ready]', { state: 'attached' });

  /* The maximal fixture's own claim first, because every count below rests
     on it: it is meant to hold every registered section, and registering an
     area adds one. Without this, an area added and not seeded would leave
     the assertions below measuring a day that is no longer the widest one,
     and they would keep passing while doing it. */
  const coverage = await page.evaluate(() => {
    const controls = document.querySelector('[data-day-sections]');
    return {
      sections: Number(controls?.getAttribute('data-day-sections')),
      covered: Number(controls?.getAttribute('data-day-covered'))
    };
  });
  if (coverage.sections > 0 && coverage.covered === coverage.sections)
    ok(`the maximal day fills every registered section (${coverage.covered})`);
  else
    fail(
      'the maximal day fills every registered section - seed the new area in day-gallery.svelte',
      JSON.stringify(coverage)
    );

  const shape = async (name) => {
    await page.selectOption('select[aria-label="Day"]', name);
    await page.waitForTimeout(120);
    return page.evaluate(() => {
      /* The overflow sheet holds a second copy of the list and is in the DOM
         whether or not it is open, so everything here counts inside the card
         rather than across the document. */
      const card = document.querySelector('[data-list-card]');
      const rowsIn = (root) => (root ? [...root.querySelectorAll('[data-day-row]')] : []);
      return {
        dayCards: document.querySelectorAll('[data-day-card]').length,
        listCards: document.querySelectorAll('[data-list-card]').length,
        headings: document.querySelectorAll('[data-section-heading]').length,
        rows: rowsIn(card).length,
        keys: rowsIn(card).map((r) => r.getAttribute('data-day-row')),
        more: document.querySelectorAll('[data-day-more]').length,
        moreLabel: document.querySelector('[data-day-more] .kit-row-title')?.textContent ?? null,
        sheetOpen: document.querySelectorAll('[data-sheet]').length
      };
    });
  };

  const sparse = await shape('sparse');
  if (sparse.dayCards === 1 && sparse.listCards === 0 && sparse.headings === 0 && sparse.rows === 0)
    ok('a day with only an entry draws the day card and nothing else at all');
  else fail('a day with only an entry draws the day card and nothing else at all', JSON.stringify(sparse));

  const typical = await shape('typical');
  if (typical.dayCards === 1 && typical.listCards === 1 && typical.headings === 1)
    ok('a day with other records adds exactly one heading and one card, however many kinds it holds');
  else
    fail(
      'a day with other records adds exactly one heading and one card, however many kinds it holds',
      JSON.stringify(typical)
    );

  if (typical.keys.join() === 'dose-d1,wear-w1' && typical.more === 0)
    ok('a day inside the cap shows every row it has and offers no overflow');
  else fail('a day inside the cap shows every row it has and offers no overflow', JSON.stringify(typical));

  const maximal = await shape('maximal');
  if (maximal.listCards === 1 && maximal.headings === 1)
    ok('a maximal day is still one heading and one card, not a section per area');
  else fail('a maximal day is still one heading and one card, not a section per area', JSON.stringify(maximal));

  if (maximal.rows === 5 && maximal.more === 1)
    ok('a day past the cap shows five rows and one way to the rest');
  else fail('a day past the cap shows five rows and one way to the rest', JSON.stringify(maximal));

  await page.click('[data-day-more]');
  await page.waitForTimeout(320);
  const opened = await page.evaluate(() => {
    const sheet = document.querySelector('[data-sheet]');
    const photoGroup = sheet?.querySelector('[data-day-row="tryout-photos-ty1"]');
    return {
      open: !!sheet,
      rows: sheet ? sheet.querySelectorAll('[data-day-row]').length : 0,
      keys: sheet ? [...sheet.querySelectorAll('[data-day-row]')].map((r) => r.getAttribute('data-day-row')) : [],
      tryoutPhotoCount: photoGroup?.querySelector('.day-count')?.textContent
    };
  });
  if (opened.open && opened.rows > maximal.rows)
    ok(`the overflow opens a sheet holding the whole list, all ${opened.rows} rows`);
  else fail('the overflow opens a sheet holding the whole list', JSON.stringify(opened));

  /* The count on that row is what is hidden, not what exists: the whole list the sheet
     drew, less the five the card showed. Both halves are read from the page and the
     arithmetic is the assertion, because the card's label and the sheet's list are two code
     paths over one day - a sheet that drew ten rows would leave the card's "21 more"
     disagreeing with it and fail here.

     Written out as numbers until the day held 24 rows and the label said 19, and both were
     literals here. Registering the appointment and document areas made it 26 and 21, the
     app was right both times, and the test failed on main for weeks naming the numbers it
     had been told rather than the ones the screen drew. */
  const hidden = opened.rows - maximal.rows;
  if (maximal.moreLabel && maximal.moreLabel.includes(String(hidden)))
    ok(`the overflow row counts what is hidden rather than what the day holds (${hidden} of ${opened.rows})`);
  else
    fail(
      'the overflow row counts what is hidden rather than what the day holds',
      `${maximal.moreLabel} against ${hidden} hidden of ${opened.rows}`
    );

  const photoRows = opened.keys.filter((k) => k.startsWith('tryout-photos-')).length;
  const doseRows = opened.keys.filter((k) => k.startsWith('dose-')).length;
  if (photoRows === 1 && opened.tryoutPhotoCount === '3' && doseRows === 2)
    ok('three tryout photos are one row and two doses are two rows');
  else fail('three tryout photos are one row and two doses are two rows', JSON.stringify(opened));
});

/* A dose row names the drug it carries, so concurrent regimens at the same amount and route
   stay two rows before either is opened, and a dose nothing attributes to says so instead
   of inventing a name. The fixture states the attribution facts directly - they are what
   the route resolves with attributeDrug and passes down; what this drives is the wording,
   which lives in dayRows.ts and is the part a node-tier test cannot reach (dayRows.ts
   imports paraglide and $lib). */
await block('day dose rows name their drug', 3, async () => {
  await page.goto(`http://localhost:${port}/day.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-day-ready]', { state: 'attached' });
  await page.selectOption('select[aria-label="Day"]', 'concurrent');
  await page.waitForTimeout(120);

  const doseRowTexts = await page.evaluate(() =>
    [...document.querySelectorAll('[data-day-row^="dose-"]')].map((row) => ({
      key: row.getAttribute('data-day-row'),
      title: row.querySelector('.kit-row-title')?.textContent ?? null,
      subs: [...row.querySelectorAll('.kit-row-sub')].map((sub) => sub.textContent ?? '')
    }))
  );

  const named = (drug) => doseRowTexts.find((row) => row.title?.startsWith(drug));
  const names = ['Estradiol valerate', 'Spironolactone', 'Progesterone'].map(named);
  if (names.every(Boolean) && new Set(names.map((row) => row.key)).size === 3)
    ok('three concurrent medications at one amount and route stay identifiable by name');
  else fail('three concurrent medications at one amount and route stay identifiable by name', JSON.stringify(doseRowTexts));

  const ambiguous = doseRowTexts.find((row) => row.key === 'dose-cd4');
  if (
    ambiguous &&
    ambiguous.title?.startsWith('50 mg') &&
    ambiguous.subs.some((sub) => sub.includes('more than one regimen was running'))
  )
    ok('a dose two regimens could both explain says so instead of naming one');
  else fail('a dose two regimens could both explain says so instead of naming one', JSON.stringify(ambiguous));

  const uncovered = doseRowTexts.find((row) => row.key === 'dose-cd5');
  if (
    uncovered &&
    uncovered.title?.startsWith('50 mg') &&
    uncovered.subs.some((sub) => sub.includes('No regimen episode covers this date'))
  )
    ok('a dose older than every episode says so rather than borrowing today’s regimen');
  else fail('a dose older than every episode says so rather than borrowing today’s regimen', JSON.stringify(uncovered));
});

// --- the voice benchmark engine ---------------
await block('voice benchmark engine', 6, async () => {
  const r = await load('/voice-benchmark.html', 'voice-benchmark-probe');
  if (r.error) throw new Error(r.error);

  /* The claim the node tier cannot make: opus, a webm container and a
     resample down to the analysis rate leave the measurement alone. The
     oscillator is at 185 Hz, so anything outside a hertz or two of that is
     the round trip having changed the answer. */
  if (r.medianHz !== null && Math.abs(r.medianHz - 185) <= 2)
    ok(`a recorded, stored and decoded take still measures its own pitch (${r.medianHz.toFixed(2)} Hz against 185)`);
  else fail('a stored and decoded take still measures its own pitch', `${r.medianHz} Hz`);

  if (r.sampleRate === 16000 && Math.abs(r.decodedSeconds - 4) < 0.6)
    ok(`decodeTake resamples to 16 kHz and keeps the take's length (${r.decodedSeconds.toFixed(2)}s)`);
  else fail("decodeTake resamples to 16 kHz and keeps the take's length", `${r.sampleRate} Hz, ${r.decodedSeconds}s`);

  if (r.storedBytes > 0)
    ok(`what gets stored is a real file rather than an empty one (${(r.storedBytes / 1024).toFixed(1)}KB)`);
  else fail('what gets stored is a real file', `${r.storedBytes} bytes`);

  if (r.passageFailed.length === 0 && r.semitoneSd !== null && r.semitoneSd < 0.6)
    ok('a steady take clears the gate after the round trip, and reads as steady');
  else fail('a steady take clears the gate after the round trip', `${JSON.stringify(r.passageFailed)}, sd ${r.semitoneSd}`);

  /* The gauge is the other half of the flow: it has to have seen the take
     arrive in pieces and agree with the gate about it, or the screen would
     be encouraging a take the save then rejects. */
  if (r.liveFrames > 100 && r.liveVoicedSeconds > 1.5 && r.liveFailedWhileSteady.length === 0)
    ok(`the live gauge tracked the same take frame by frame and agreed (${r.liveVoicedSeconds.toFixed(2)}s held)`);
  else
    fail(
      'the live gauge tracked the same take and agreed',
      `${r.liveFrames} frames, ${r.liveVoicedSeconds}s, ${JSON.stringify(r.liveFailedWhileSteady)}`
    );

  if (r.loudPeak >= 0.98 && r.loudFailed.includes('clipping'))
    ok(`a take pushed into the rails is caught while it is happening (peak ${r.loudPeak.toFixed(3)})`);
  else fail('a take pushed into the rails is caught while it is happening', `peak ${r.loudPeak}, ${JSON.stringify(r.loudFailed)}`);
});

// --- the chain a take was recorded through ----
await block('capture chain', 2, async () => {
  const r = await load('/voice-benchmark.html', 'voice-benchmark-probe');
  if (r.error) throw new Error(r.error);

  /* The one thing only a browser can answer: what a real MediaStreamTrack
     says about itself. The shape is the device, the microphone and one
     token per constraint (audio/captureChain.ts). */
  if (/^[^|]+\| [^|]+\| ec=(on|off|\?) ns=(on|off|\?) agc=(on|off|\?)$/.test(r.captureChain ?? ''))
    ok(`a take records the chain it was made through (${r.captureChain})`);
  else fail('a take records the chain it was made through', String(r.captureChain));

  /* And the three flags are read back off the track rather than restated
     from what was requested: the same device opened with the browser's
     voice-call processing left on is a different chain. This is what has to
     be true for a device that refuses the unprocessed request and opens
     anyway, which is ADR-0061's case. */
  const { unprocessed, processed } = r.openedChains ?? {};
  if (unprocessed && processed && unprocessed !== processed)
    ok(`the flags come off the track: unprocessed (${unprocessed}) is not the processed path (${processed})`);
  else fail('the flags come off the track rather than from the request', `${unprocessed} against ${processed}`);
});

// --- the stored track, and the figure drawn on
//     the absolute axis, both off a real recording -------------------------
await block('voice figure', 7, async () => {
  const r = await load('/voice-benchmark.html', 'voice-benchmark-probe');
  if (r.error) throw new Error(r.error);
  const f = r.figure;

  /* Four seconds of oscillator at four points a second, less the frames at
     the end that YIN needs the samples after to compute. A track much
     shorter than that means the downsampling lost most of the take. */
  if (r.storedPoints >= 13 && r.storedPoints <= 17 && r.storedVoicedPoints === r.storedPoints)
    ok(`a real recording stores a track of its whole passage (${r.storedPoints} points over ${r.storedSpanSeconds.toFixed(2)}s)`);
  else
    fail(
      'a real recording stores a track of its whole passage',
      `${r.storedPoints} points, ${r.storedVoicedPoints} voiced, ${r.storedSpanSeconds}s`
    );

  /* The point of storing it: what comes back out is the take, not a
     smoothed version of it. The oscillator is at 185 Hz and the median of
     four frames cannot move that by more than the tracker's own error. */
  if (r.storedWorstHzError !== null && r.storedWorstHzError <= 2)
    ok(`the stored track reads back as the take it came from (worst point off by ${r.storedWorstHzError.toFixed(2)} Hz)`);
  else fail('the stored track reads back as the take it came from', `worst error ${r.storedWorstHzError} Hz`);

  /* The axis is absolute. On the old relative axis a steady voice sat in
     the middle of the box whatever it was, so the one assertion that tells
     the two apart is where 185 Hz landed: the figure has to draw it where
     bands.ts puts it on the fixed 70-330 Hz axis, not in the middle of the
     box wherever the voice happens to be. */
  if (f.traceMeanY !== null && Math.abs(f.traceMeanY - f.expectedY) < 2)
    ok(`the live trace lands where the axis puts 185 Hz (y ${f.traceMeanY.toFixed(1)} against ${f.expectedY.toFixed(1)})`);
  else fail('the live trace lands where the axis puts 185 Hz', `y ${f.traceMeanY} against ${f.expectedY}`);

  if (f.traceRuns >= 1 && f.tracePoints > 100)
    ok(`the trace is drawn from the frames the microphone delivered (${f.tracePoints} points in ${f.traceRuns} run(s))`);
  else fail('the trace is drawn from the frames the microphone delivered', JSON.stringify(f));

  if (f.populationBands === 0 && f.comfortMarks === 3)
    ok('the figure draws the personal comfort bracket without population bands');
  else fail('the figure draws the personal comfort bracket without population bands', JSON.stringify(f));


  /* The take drawn afterwards: the trace from the stored track, the median
     and the p10-p90 pair. */
  if (r.take.traceRuns >= 1 && r.take.hasMedian === 1 && r.take.spanEdges === 2 && r.take.saysNoTrack === 0)
    ok('a finished take draws its stored track with the median and the p10-p90 pair');
  else fail('a finished take draws its stored track with the median and the span', JSON.stringify(r.take));

  /* And the one state no benchmark can be moved out of: taken before the
     column existed, so there is nothing to draw and the screen says it. */
  const bare = r.takeWithoutTrack;
  if (bare.saysNoTrack === 1 && bare.traceRuns === 0 && bare.hasMedian === 0)
    ok('a benchmark from before the column says so instead of drawing an empty field');
  else fail('a benchmark from before the column says so rather than drawing an empty field', JSON.stringify(bare));

});

await block('entry capture ownership', 14, async () => {
  // This probe waits for the real one-minute video cap on the web recorder after its other capture cases.
  const r = await load('/entry-capture.html', 'entry-capture-probe', 120_000);
  if (r.error) throw new Error(r.error);
  for (const row of r.late) {
    const closed = row.refusal || (row.tracks.length > 0 && row.tracks.every(state => state === 'ended'));
    if (row.requested === 1 && row.pending && closed && row.recorders === 0 &&
        row.attachedToReplacement === 0 && row.delayedFeedback === 0)
      ok(`${row.kind}: ${row.taps} pending taps and late ${row.refusal ? 'refusal' : 'permission'} leave no detached capture`);
    else fail('pending entry capture owns its late result', JSON.stringify(row));
  }
  for (const row of r.failures) {
    if (row.tracks.length >= 2 && row.tracks.every(state => state === 'ended') && row.retryEnabled &&
        row.feedback === (row.failure === 'teardown-stop' ? 0 : 1) &&
        (row.failure === 'teardown-stop' || row.retried))
      ok(`video ${row.failure}: tracks close, current owner can retry, teardown reports no delayed feedback`);
    else fail('video failure releases ownership', JSON.stringify(row));
  }
  for (const row of r.healthy) {
    if (row.count === 1 && row.bytes > 0 && row.encrypted && row.storedPlayback && row.tracks.every(state => state === 'ended'))
      ok(`${row.kind}: refusal retries into capture, playback, encrypted save and stored playback`);
    else fail('healthy entry capture and save', JSON.stringify(row));
  }
  if (r.intervals === 0 && r.capTimers === 0) ok('entry capture leaves no countdown or cap timer');
  else fail('entry capture timers stop', JSON.stringify({ intervals: r.intervals, capTimers: r.capTimers }));
  if (r.cap.bytes > 0 && r.cap.tracks.length === 2 && r.cap.tracks.every(state => state === 'ended'))
    ok('the actual one-minute video cap stops every track and retains capture bytes');
  else fail('actual video duration cap', JSON.stringify(r.cap));
});

// --- closing the microphone when the screen goes -
await block('mic teardown', 7, async () => {
  const r = await load('/mic-teardown.html', 'mic-teardown-probe');
  if (r.error) throw new Error(r.error);
  const { teardown, throwingRecorder, practice, benchmark } = r;

  if (teardown.streamOpened && teardown.trackStates.every((s) => s === 'ended'))
    ok('a screen destroyed while the microphone is still opening leaves no track running');
  else
    fail(
      'a screen destroyed while the microphone is still opening leaves no track running',
      JSON.stringify(teardown)
    );

  if (teardown.intervalsArmed === 0)
    ok('and arms no poll interval for a take nobody is on screen for any more');
  else fail('no poll interval is armed for a take nobody is on screen for', `${teardown.intervalsArmed} armed`);

  if (throwingRecorder.threw && throwingRecorder.trackStates.every((s) => s === 'ended'))
    ok("a recorder that throws on stop() still leaves its tracks stopped");
  else
    fail(
      "a recorder that throws on stop() still leaves its tracks stopped",
      JSON.stringify(throwingRecorder)
    );

  for (const [name, take] of [['practice', practice], ['benchmark', benchmark]]) {
    if (take.opens === 1 && take.disabledWhileOpening)
      ok(`${name}: two quick taps open one microphone and disable Record while opening`);
    else fail(`${name}: duplicate microphone open is guarded`, JSON.stringify(take));
    if (take.trackStates.length > 0 && take.trackStates.every((state) => state === 'ended'))
      ok(`${name}: leaving the screen closes every microphone track`);
    else fail(`${name}: microphone tracks close on destroy`, JSON.stringify(take));
  }

});

// --- the draft mirror's stale-removal repro,
//     and that clearing it on save (EntryEditor.svelte's fix) closes it.
await block('stale draft mirror after save', 10, async () => {
  const r = await load('/draft-mirror.html', 'draft-mirror-probe');
  if (r.error) throw new Error(r.error);
  const { before, after } = r;

  // --- before the fix: an unmount skipped after a successful save makes
  //     the next save throw. ---
  if (before.photoGoneAfterFirstSave) ok('the first save really removes the photo from the journal');
  else fail('the first save really removes the photo from the journal', JSON.stringify(before));

  if (!before.mirrorClearedBySave) ok('a successful save does not clear the draft mirror by itself, before the fix');
  else fail('a successful save does not clear the draft mirror by itself, before the fix', JSON.stringify(before));

  if (before.mirrorMatchedTheResumedRoute) ok('draftMatchesRoute re-associates the surviving mirror on resume');
  else fail('draftMatchesRoute re-associates the surviving mirror on resume', JSON.stringify(before));

  if (before.staleRemovalReapplied)
    ok('applyPersistedDraft reapplies the already-actioned removal onto the resumed draft');
  else
    fail(
      'applyPersistedDraft reapplies the already-actioned removal onto the resumed draft',
      JSON.stringify(before)
    );

  if (before.resaveThrewUnknownPhoto)
    ok(`the sequence reproduces: the re-save throws (${before.resaveError})`);
  else fail('the sequence reproduces: the re-save throws', JSON.stringify(before));

  // --- after the fix: the mirror exists only for work that has not been
  //     saved, and a re-save after a killed process does not throw. ---
  if (after.photoGoneAfterFirstSave) ok('the first save still really removes the photo, after the fix');
  else fail('the first save still really removes the photo, after the fix', JSON.stringify(after));

  if (after.mirrorClearedBySave) ok('the fix clears the mirror the moment the save that made it stale lands');
  else fail('the fix clears the mirror the moment the save that made it stale lands', JSON.stringify(after));

  if (!after.mirrorMatchedTheResumedRoute)
    ok('with no mirror left to find, resume has nothing to reapply');
  else fail('with no mirror left to find, resume has nothing to reapply', JSON.stringify(after));

  if (!after.staleRemovalReapplied) ok('the resumed draft carries no stale removal id');
  else fail('the resumed draft carries no stale removal id', JSON.stringify(after));

  if (after.resaveError === null) ok('the re-save no longer throws');
  else fail('the re-save no longer throws', after.resaveError);
});

/* --- the metric reference, and that the sentence under a figure lands on that figure's own
       section. --- */
await block('voice metric reference links', 7, async () => {
  const r = await load('/voice-metrics.html', 'voice-metrics-probe');
  if (r.error) throw new Error(r.error);
  const { registered, figures, landings, listLink, route, sections, reviewed } = r;

  const listed = figures.map((f) => f.key);
  if (JSON.stringify(listed) === JSON.stringify(registered))
    ok(`every registered figure is in the list a take shows (${listed.join(', ')})`);
  else fail('every registered figure is in the list a take shows', JSON.stringify(listed));

  const blank = figures.filter((f) => f.stated.length === 0);
  if (blank.length === 0 && listLink?.href === route && listLink.text.length > 0)
    ok(`the list states seven figures and one way in (${listLink.text})`);
  else fail('the list states seven figures and one way in', JSON.stringify({ blank, listLink }));

  /* The claim only a browser can answer: every query key metricHref
     builds names a section that is really one of the seven mounted. The
     compare view renders two of these against its own labels; nothing but
     a rendered document can say the section exists. */
  const stray = landings.filter((l) => l.landsOn !== l.key);
  if (stray.length === 0)
    ok("every figure's own query names a real section of the reference sheet");
  else
    fail(
      "every figure's own query names a real section of the reference sheet",
      JSON.stringify(stray.map((l) => [l.key, l.href, l.landsOn]))
    );

  const halfExplained = sections.filter((s) => s.fields !== 7);
  if (sections.length === registered.length && halfExplained.length === 0)
    ok('all seven sections render all seven fields, none omitted');
  else
    fail(
      'all seven sections render all seven fields, none omitted',
      JSON.stringify(sections.map((s) => [s.key, s.fields]))
    );

  const pitch = sections.find((s) => s.key === 'pitch');
  if (sections.every((s) => s.populationBands === 0))
    ok('metric explanations draw no population bands or citations');
  else fail('metric explanations draw no population bands or citations', JSON.stringify(sections));

  /* Each section still explains its own measurement. */
  const spread = sections.find((s) => s.key === 'spread');
  if (
    spread?.tier === 'ownSeries' &&
    spread.populationBands === 0 &&
    spread.tierText.length > 20 &&
    spread.tierText !== pitch?.tierText &&
    spread.typicalText !== pitch?.typicalText
  )
    ok('an Own-series section reads differently from the Referenced one, in words');
  else fail('an Own-series section reads differently from the Referenced one, in words', JSON.stringify(spread));

  if (/\d/.test(reviewed)) ok(`the whole table carries one reviewed-on date (${reviewed})`);
  else fail('the whole table carries one reviewed-on date', JSON.stringify(reviewed));
});

/* --- the pitch density, and the figure blocks that replaced the definition list. --- */
await block('voice pitch density', 9, async () => {
  const r = await load('/voice-density.html', 'voice-density-probe');
  if (r.error) throw new Error(r.error);
  const { drawn, trackless, first, joined, broken } = r;

  if (drawn.densities === 1 && drawn.outlinePoints > 40 && drawn.marks.median === 1 && drawn.marks.span === 2)
    ok(`a take draws its own distribution, with the three marks on it (${drawn.outlinePoints} points)`);
  else fail('a take draws its own distribution, with the three marks on it', JSON.stringify(drawn));

  /* The whole reason the shape is drawn: the median is a percentile of it,
     so its mark has to end on the outline and not at some width of its
     own. Read off the rendered SVG, in the box's own units. */
  const on = drawn.onOutline;
  if (on && Math.abs(on.markEndsAt - on.outlineAt) < 2)
    ok(`the median mark ends on the outline, not across the box (${on.markEndsAt.toFixed(1)} against ${on.outlineAt.toFixed(1)})`);
  else fail('the median mark ends on the outline, not across the box', JSON.stringify(on));

  /* Use the chart ink as an outline only. */
  const outline = drawn.outlineInk;
  const spine = drawn.spineInk;
  if (
    outline?.width === '2px' &&
    outline.cap === 'square' &&
    outline.join === 'miter' &&
    outline.fill === 'none' &&
    outline.stroke === drawn.traceInk?.stroke &&
    spine?.width === '1px' &&
    spine.stroke !== outline.stroke
  )
    ok(`the shape is a 2px square-capped series with no fill, on a 1px guide spine (${outline.stroke})`);
  else fail('the shape is a 2px square-capped series with no fill, on a 1px guide spine', JSON.stringify({ outline, spine }));

  /* A line whose stripe is under 3:1 on the field is drawn on a casing in the role's edge -
     the trace, the density's outline and a figure's history line alike. Removing a casing
     fails here. */
  const cased = Object.entries(drawn.casings).filter(([, c]) => !isCased(c));
  if (drawn.edge && cased.length === 0)
    ok(`the trace, the outline and the history lines each sit on a casing in the role's edge (${drawn.edge})`);
  else fail("the trace, the outline and the history lines each sit on a casing in the role's edge", JSON.stringify({ edge: drawn.edge, cased }));

  if (drawn.bandsBehindShape === 0)
    ok('the density draws no population band');
  else fail('the density draws no population band', JSON.stringify(drawn.bandsBehindShape));

  /* Every benchmark from before schema v58 kept no frames. */
  if (trackless.densities === 0 && trackless.traces === 0 && trackless.said.length > 20)
    ok('a take with no stored track draws its sentence and no empty shape');
  else fail('a take with no stored track draws its sentence and no empty shape', JSON.stringify(trackless));

  if (first.blocks === 6 && first.stated === 6 && first.lines === 0 && first.pitchBlocks === 1)
    ok('a first benchmark draws six figures and no empty plot anywhere');
  else fail('a first benchmark draws six figures and no empty plot anywhere', JSON.stringify(first));

  /* No history plot carries a population band. */
  if (joined.lines >= 6 && joined.rings >= 6 && joined.stated === 6 && joined.bands === 0 && first.bands === 0)
    ok(`four joined takes draw a bandless history under every figure, ringed on this one (${joined.lines} lines)`);
  else fail('four joined takes draw a bandless history under every figure, ringed on this one', JSON.stringify(joined));

  /* ADR-0061, asserted where it is drawn rather than only where it is
     computed: one take on another chain and every figure loses its line at
     once, with a sentence in place of each. */
  if (broken.lines === 0 && broken.stated === 6 && broken.against.length === 6)
    ok('a change of capture chain takes the history off every figure at once');
  else fail('a change of capture chain takes the history off every figure at once', JSON.stringify(broken));
});

/* --- the own-series trends, and that a change of capture chain arrives as a break with a
       reason in it. --- */
await block('voice benchmark trends', 7, async () => {
  const r = await load('/voice-own-series.html', 'voice-own-series-probe');
  if (r.error) throw new Error(r.error);
  const { offered, registered, figures, single, neverMeasured, casing } = r;

  if (isCased(casing)) ok(`the area chart's line sits on a casing in its role's edge (${casing.casing})`);
  else fail("the area chart's line sits on a casing in its role's edge", JSON.stringify(casing));

  if (JSON.stringify(offered) === JSON.stringify(registered))
    ok(`the card offers every Own-series figure and nothing else (${offered.join(', ')})`);
  else fail('the card offers every Own-series figure and nothing else', JSON.stringify(offered));

  /* Five takes, three on one phone and two on another. What only a render
     can say: the history came out as two runs with a plot for each, every
     plot carrying a line, and what sits between them is words rather than
     a dotted join.

     A figure written as two numbers on two scales draws a plot per line
     rather than two lines on one, so its count is twice the runs - the
     resonances are the case, and the reason is that a pair placed against
     two ranges loses the value gutter and would leave the card with no
     hertz on it at all. */
  const perLine = { resonance: 2 };
  const drewBoth = registered.filter((key) => {
    const f = figures[key];
    return f.plots === 2 * (perLine[key] ?? 1) && f.lines.every((count) => count >= 1);
  });
  if (drewBoth.length === registered.length)
    ok('every figure draws the history as two runs, every plot with a line on it');
  else
    fail(
      'every figure draws the history as two runs, every plot with a line on it',
      JSON.stringify(registered.map((key) => [key, figures[key].plots, figures[key].lines]))
    );

  const named = registered.filter((key) => {
    const [gap, ...rest] = figures[key].breaks;
    return rest.length === 0 && gap?.reason === 'device' && gap.text.length > 40;
  });
  if (named.length === registered.length)
    ok(`the break between them names the phone as the reason ("${figures[registered[0]].breaks[0].text.slice(0, 48)}...")`);
  else fail('the break between them names the phone as the reason', JSON.stringify(registered.map((key) => [key, figures[key].breaks])));

  /* Checked on the rendered card rather than in the arithmetic: the pitch figure next door
     draws bands out of this same kit, so what stops one appearing here is the markup. */
  const banded = registered.filter((key) => figures[key].bandLike > 0);
  if (banded.length === 0) ok('no band, target region or heat ramp is drawn on any of the six');
  else fail('no band, target region or heat ramp is drawn on any of the six', JSON.stringify(banded));

  /* Native units, on the plot itself rather than under a finger: every plot has to carry
     the ends of its own scale, written in the figure's own unit (ADR-0012). A scrub readout
     would not do - a card that says nothing until it is touched is the axis-free strip
     already rejected. */
  const units = {
    span: /Hz/,
    spread: /semitone/,
    rate: /words/,
    resonance: /Hz/,
    room: /dB/,
    // The factor's own unit is the × it is written with, which is what
    // tells it apart from a bare 0-to-1 axis with no unit on it at all.
    scale: /×/
  };
  const wrongUnit = registered.filter((key) => {
    const f = figures[key];
    const printed = f.gutters.join(' ');
    /* A gutter per plot, not one on the card: what would fail here is a
       plot placed against a range whose numbers are printed somewhere
       else, or nowhere. */
    return !units[key].test(printed) || /\b0\.\d\b/.test(printed) || f.gutters.length !== f.plots;
  });
  if (wrongUnit.length === 0)
    ok(`every plot prints its own unit down its own side and no 0-to-1 axis (${figures.span.gutters[0]}; ${figures.resonance.gutters[0]})`);
  else
    fail(
      'every plot prints its own unit down its own side and no 0-to-1 axis',
      JSON.stringify(registered.map((key) => [key, figures[key].plots, figures[key].gutters]))
    );

  /* The two ends of the journal: one benchmark, and a figure nothing has
     ever measured. Both have to say which of the two they are rather than
     drawing an empty box. */
  if (single.plots === 0 && single.empty.length > 10 && neverMeasured.plots === 0 && neverMeasured.empty.length > 10 && single.empty !== neverMeasured.empty)
    ok('one benchmark and a figure never measured read as two different empty cards');
  else
    fail(
      'one benchmark and a figure never measured read as two different empty cards',
      JSON.stringify({ single: [single.plots, single.empty], neverMeasured: [neverMeasured.plots, neverMeasured.empty] })
    );
});

await block('entry contextual text survives typing and clears before save', 1, async () => {
  await entryContextualText(page, `http://localhost:${port}`);
  ok('new and existing entries preserve typed spaces and newlines, trim on save, and save cleared recovery without a note');
});

// --- a screen's own decision, read as a value -----
/* The first check here that mounts a whole screen and asks what it decided.
   Everything else in this file drives a module or a gallery; the entry
   editor is a component that only runs mounted. See entry-editor-probe.ts on
   why the assertions are on rows in SQLite rather than on the markup. */
await block('entry editor', 10, async () => {
  const r = await load('/entry-editor.html', 'entry-editor-probe');
  if (r.error) throw new Error(r.error);

  const eq = (label, actual, expected) => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) ok(label);
    else fail(label, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };

  eq('a committed entry survives navigation failure and offers navigation rather than another save', r.navigationFailure, {
    entryCount: 1,
    starred: true,
    debriefLinked: true,
    truthfulNotice: true,
    saveOffered: false,
    saveFailureReported: false,
    recoveryHref: '/'
  });

  /* A new entry saved from its first step. The face alone writes the mood and nothing else;
     a face and one moved scale write exactly that scale, and every scale left alone writes
     nothing. Both fail on an editor that opens on the note, which has no first step to
     finish on. */
  eq('a first step finished with a face alone saves that mood and nothing else', r.firstStepMoodOnly, {
    mood: 4, dims: {}, note: '', tags: [], shownValue: null
  });
  const moved = r.firstStepWithAScale;
  eq('a first step finished with a face and one moved scale saves exactly that scale', moved && {
    mood: moved.mood, scales: Object.keys(moved.dims).length, value: String(Object.values(moved.dims)[0]), note: moved.note
  }, { mood: 2, scales: 1, value: moved?.shownValue, note: '' });

  /* The second step. A save from it writes what the first step set and what the second
     added (a mode, a tag chosen on the page with no chip opened first, the note, the star),
     through the same finish control the first step has. Its parts stand in display order,
     the note and the attachments last, and a step back keeps the draft. All fail on the old
     single page, which has no tags open and the note first. */
  const second = r.secondStepSave;
  eq('a second step finished saves what both steps set', second && {
    mood: second.mood, scales: Object.keys(second.dims).length, note: second.note, tags: second.tags,
    mode: second.presentationId === r.shownPresentationId, starred: second.starred
  }, { mood: 3, scales: 1, note: 'written on the second step', tags: ['g-body-eu'], mode: true, starred: true });
  eq('the second step lists mode, tags, body, note, then photos, video, voice in that order', r.secondStepShape?.order, [
    'mode', 'tags', 'body', 'note', 'photos', 'video', 'voice'
  ]);
  eq('a new entry walks today, marks, body and writing (ticket 09)', r.secondStepShape?.steps, ['today', 'marks', 'body', 'writing']);
  eq('the way on from the first step waits for a face, takes the focus to the faces and says why (ticket 09)', r.wayOnWithoutAMood, {
    step: 'today', focusOnAFace: true, said: 'Pick a mood first.'
  });
  const marks = r.marksStepSave;
  eq('a save from the marks step writes the face and the tag, and nothing the later steps hold (ticket 09)', marks && {
    mood: marks.mood, tags: marks.tags, note: marks.note, mode: marks.presentationId, starred: marks.starred
  }, { mood: 3, tags: ['g-body-eu'], note: '', mode: null, starred: false });
  eq('a step back keeps the face and the note', r.secondStepShape?.backKeptDraft, true);
  eq('one finish control, the same node on every step', r.secondStepShape && {
    count: r.secondStepShape.footOnStep2, same: r.secondStepShape.finishSameNode
  }, { count: 1, same: true });
});

/* A step with nothing to show is not drawn. Every body region hidden and no card offered,
   on its own page load (?skipBody=1) so the hidden regions cannot reach the cases above:
   the walk goes from the marks step straight to the note, and the progress has three
   segments. It fails on an editor that draws the body step regardless. */
await block('a step with nothing to show is skipped', 2, async () => {
  const r = await load('/entry-editor.html?skipBody=1', 'entry-editor-probe');
  if (r.error) throw new Error(r.error);
  const v = r.bodyStepEmpty;
  const eq = (label, actual, expected) => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) ok(label);
    else fail(label, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };
  eq('the walk skips the body step', v?.steps, ['today', 'marks', 'writing']);
  eq('the progress counts the three steps shown', v?.segments, ['today', 'marks', 'writing']);
});

/* Android's back gesture between entry steps. Where a gesture can
   draw it (the Android bridge is connected; never on the web) the step Back leads
   to is mounted ahead, hidden, inert and out of the layout, so the gesture draws it without
   mounting anything and the release keeps it as the real step. A commit used to mount the
   step twice, once for the drawing and once on release; a gesture that starts before the
   step is mounted ahead mounts it once. Every release, and the Back key, leaves one step,
   no drawing and no inline motion style. On its own page load (?gesture=1). */
await block('back gesture mounts the step once', 18, async () => {
  const previous = page.viewportSize();
  try {
    // A short window, so every step is taller than it and a moved scroll would show.
    await page.setViewportSize({ width: 390, height: 420 });
    const r = await load('/entry-editor.html?gesture=1', 'entry-editor-probe', 60_000);
    if (r.error) throw new Error(r.error);
    const v = r.backGestures;
    const eq = (label, actual, expected) => {
      if (JSON.stringify(actual) === JSON.stringify(expected)) ok(label);
      else fail(label, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
    };
    eq('on the web, with no bridge to draw a gesture, nothing is mounted ahead', v.aheadOnTheWeb, false);
    eq('once the bridge connects, the last step mounts the step behind ahead without a step change', v.aheadOnceConnected, true);
    eq('a tap leaves the hidden step in place until the step it lands on has arrived', v.tapKeepsHidden, true);
    eq('an earlier step keeps nothing mounted ahead', v.nothingAheadOnAnEarlierStep, true);
    eq('a gesture from an earlier step mounts the step once, at its start, never twice', v.fromAnEarlierStep && [v.fromAnEarlierStep.aheadAtStart, v.fromAnEarlierStep.began, v.fromAnEarlierStep.mountsTotal], [false, true, 1]);
    eq('that commit leaves one step, no drawing, no inline styles', v.fromAnEarlierStep?.after, { steps: ['marks'], previews: 0, styled: 0 });
    eq('that commit takes the focus to the arriving step and leaves the scroll where it was', v.fromAnEarlierStep && [v.fromAnEarlierStep.focus, v.fromAnEarlierStep.scrollKept], ['title', true]);
    eq('the step Back leads to is mounted ahead: inert, hidden from screen readers, invisible, no height, unfocusable', v.aheadHidden, {
      inert: true, ariaHidden: true, visibility: 'hidden', height: 0, focusable: false, stageHeightIsStep: true
    });
    eq('mounting it ahead moves neither the scroll nor the focus of the shown step', v.aheadMountKept, { scrolled: true, scroll: true, focus: true });
    eq('a committed gesture from the last step mounts nothing while it runs and nothing on release', v.commit && [v.commit.aheadAtStart, v.commit.began, v.commit.mountsDuring, v.commit.mountsTotal], [true, true, 0, 0]);
    eq('a commit leaves one step, no drawing, no inline styles', v.commit?.after, { steps: ['body'], previews: 0, styled: 0 });
    eq('a commit takes the focus to the arriving step and leaves the scroll where it was', v.commit && [v.commit.focus, v.commit.scrollKept], ['title', true]);
    eq('a tap away from the step a commit kept plays its outro rather than hiding it', v.adoptedLeavesAsAStep, true);
    eq('a cancelled gesture mounts nothing', v.cancel && [v.cancel.began, v.cancel.mountsDuring, v.cancel.mountsTotal], [true, 0, 0]);
    eq('a cancel leaves the step it started on, no drawing, no inline styles', v.cancel?.after, { steps: ['writing'], previews: 0, styled: 0 });
    eq('a cancel keeps the focus and the scroll where they were', v.cancel && [v.cancel.focus, v.cancel.scrollKept], ['kept', true]);
    // A regression check rather than a fix: the Back key plays its own motion and mounted the step once before too.
    eq('the Back key mounts the step it plays in once', v.backKey?.mountsTotal, 1);
    eq('the Back key leaves one step, no drawing, no inline styles', v.backKey?.after, { steps: ['body'], previews: 0, styled: 0 });
  } finally {
    await page.setViewportSize(previous ?? { width: 1280, height: 720 });
  }
});

/* Box 5: a person who has unticked every scale gets the faces alone on a new entry's first
   step, with both ways on in view at 360x640. It is its own page load (?hideScales=1) in a
   phone-sized window, so unticking the scales cannot reach the cases above. It fails when
   the step draws the scales block regardless (a heading, a slider, a hint), and when the
   window pushes either control off the screen. */
await block('first step with every scale hidden', 7, async () => {
  const previous = page.viewportSize();
  try {
    await page.setViewportSize({ width: 360, height: 640 });
    const r = await load('/entry-editor.html?hideScales=1', 'entry-editor-probe');
    if (r.error) throw new Error(r.error);
    const v = r.firstStepEveryScaleHidden;
    const eq = (label, actual, expected) => {
      if (JSON.stringify(actual) === JSON.stringify(expected)) ok(label);
      else fail(label, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
    };
    eq('the window is the phone the box names', v.viewport, [360, 640]);
    eq('the five faces are drawn', v.faces, 5);
    eq('every face is rendered and inside the window', v.facesInView, true);
    eq('no scale row, no scale value and no "not ticked" hint', [v.sliders, v.dimValues, v.hints], [0, 0, 0]);
    eq('no heading for a block that is not there', v.headings, []);
    eq('the step holds the faces and nothing else (no empty container)', v.stepChildren.length, 1);
    eq('the finish control is on screen and at least 48 px tall', v.finish && { inView: v.finish.inView, tall: v.finish.height >= 48 }, { inView: true, tall: true });
    eq('the continue control is on screen and at least 48 px tall', v.cont && { inView: v.cont.inView, tall: v.cont.height >= 48 }, { inView: true, tall: true });
  } finally {
    await page.setViewportSize(previous ?? { width: 1280, height: 720 });
  }
});

/* The PDF renderer.

   Node cannot run any of this - the worker, the canvases and the font directory are all
   browser-side - and the walkthrough drives the screen rather than the renderer. What is
   left, and what is here, is that the library the app pinned actually draws a page from
   bytes, that its text comes out (which is a check on the local font directory, since the
   fixture names a standard face it does not carry), and that the two failures the screen
   has copy for really are the two the module produces. */
await block('PDF renderer', 8, async () => {
  const r = await load('/pdf.html', 'pdf');
  if (r.error) throw new Error(r.error);

  const { rendered, thumbnail } = r;

  if (rendered.pageCount === 3) ok('a PDF opens and counts its pages');
  else fail('a PDF opens and counts its pages', `${rendered.pageCount} pages`);

  if (rendered.longEdge === 800 && Math.abs(rendered.aspect - 0.707) < 0.01)
    ok(`a page draws at the size asked for, in the paper's own shape (${rendered.longEdge}px, ${rendered.aspect})`);
  else fail("a page draws at the size asked for, in the paper's own shape", JSON.stringify(rendered));

  /* Ink on both pages, and not the same page twice: page three says
     "Page three", which is wider than "Page one", so a viewer stuck on
     page one would report two identical fractions. */
  if (rendered.firstInk > 0.001 && rendered.thirdInk > rendered.firstInk)
    ok(
      `standard-font text draws from the app's own /pdf-fonts/, and page 3 is not page 1 again ` +
        `(${(rendered.firstInk * 100).toFixed(2)}% vs ${(rendered.thirdInk * 100).toFixed(2)}% ink)`
    );
  else
    fail(
      "standard-font text draws from the app's own /pdf-fonts/, and page 3 is not page 1 again",
      `${JSON.stringify(rendered)} - a blank page means the fonts were not found`
    );

  if (thumbnail?.jpeg && Math.max(thumbnail.width, thumbnail.height) === 320)
    ok(`the first page is stored as the same JPEG shape a photo's thumbnail is (${thumbnail.bytes} bytes)`);
  else fail("the first page is stored as the same JPEG shape a photo's thumbnail is", JSON.stringify(thumbnail));

  if (!r.openedUnreadable) ok('a file that only says %PDF- is refused rather than opened');
  else fail('a file that only says %PDF- is refused rather than opened', 'it opened');

  /* The half the import depends on: a document whose page cannot be drawn
     is still filed, so the thumbnail call answers null instead of
     throwing (documents/accept.ts). */
  if (r.unreadableThumbIsNull && r.refusedMissingPage)
    ok('an undrawable file answers with no thumbnail, and a page that is not there rejects');
  else
    fail(
      'an undrawable file answers with no thumbnail, and a page that is not there rejects',
      JSON.stringify({ unreadableThumbIsNull: r.unreadableThumbIsNull, refusedMissingPage: r.refusedMissingPage })
    );

  // Every Worker this probe's opens constructed is terminated - the leak
  // no other tier here would ever notice.
  const { created, terminated } = r.workerCounts;
  if (created > 0 && terminated === created)
    ok(`every PDF worker opened is terminated (${created} created, ${terminated} terminated)`);
  else fail('every PDF worker opened is terminated', JSON.stringify(r.workerCounts));

  const stillAttached = page.workers();
  if (stillAttached.length === 0) ok('no PDF worker is still attached to the page once every document is closed');
  else
    fail(
      'no PDF worker is still attached to the page once every document is closed',
      stillAttached.map((w) => w.url()).join(', ')
    );
});

// --- a long list renders a batch at a time ----
await block('batched list', 8, async () => {
  const r = await load('/batched-list.html', 'batched-list');
  if (r.error) throw new Error(r.error);

  const eq = (label, actual, expected) => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) ok(label);
    else fail(label, `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
  };

  /* Thirty of a hundred, which is the whole point: the rest of the list is
     read and in hand, and what is bounded is the DOM. */
  eq('a hundred rows arrive as one batch of thirty', r.onArrival, 30);

  if (r.grewOnScroll) ok('scrolling to the end of the rendered rows brings the next batch, unpressed');
  else fail('scrolling brings the next batch', JSON.stringify(r));
  eq('and brings exactly one batch, not the rest of the list', r.afterScroll, 60);

  if (r.grewOnPress) ok('the control at the end of the list brings a batch too');
  else fail('the control brings a batch', JSON.stringify(r));
  eq('and also exactly one', r.afterPress, 90);

  /* The exhausted state is reached rather than assumed: a list that never
     runs out would pass every check above while the control never left. */
  if (r.exhaustedCount === r.total && r.controlGoneWhenExhausted)
    ok('the list runs out at its own length and the control goes with it');
  else fail('the list exhausts and drops its control', JSON.stringify(r));

  /* A deep link's row (index 47, the second batch of thirty) renders in one step, not by
     growing a batch at a time. */
  eq('a deep link past the first batch renders exactly enough batches to include the row', r.onFocusArrival, 60);

  /* And leaving that expanded list and coming back with no link in hand
     restores what was actually grown and remembered - one batch, since
     nothing here ever pressed "more". */
  eq('a link-expanded list is not what a later, link-free visit remembers', r.onReturnAfterFocus, 30);
});

// --- the lock step splits choosing from typing --------
await block('the lock step splits in two', 2, async () => {
  /* The gates fixture, not a probe page: this is the
     real JournalGate over the real stylesheets, moved into the same
     first-run "choosing a mode" state the screenshot script drives. */
  await page.goto(`http://localhost:${port}/gates.html`, { waitUntil: 'networkidle' });
  await page.waitForSelector('body[data-gates-ready]', { state: 'attached' });
  await page.setViewportSize({ width: 320, height: 568 });

  /* The baseline did not create: GateScreen's mark and title plus PinPad's own touch-target
     keypad already overflow 320x568 on today's plain PIN unlock gate, in older versions's
     screen ever existed. Read before the split screen, so the check below is against what
     the shared gate shell actually costs rather than against the no-scroll rule states for
     the sizes it names - closing that rule needs GateScreen and PinPad sized for a short
     viewport, which is "the gates" look, not structural split. */
  await page.selectOption('select[aria-label="Scene"]', 'unlock-pin');
  await page.waitForSelector('[data-pin-pad]');
  const baseline = await page.locator('.app-main').evaluate((el) => el.scrollHeight);

  await page.selectOption('select[aria-label="Scene"]', 'unlock-passphrase');
  await page.selectOption('select[aria-label="Scene"]', 'access-choice');
  await page.locator('[data-list-row="pin"]').click();
  await page.waitForSelector('[data-access-chosen="pin"]');
  await page.locator('[data-access-continue]').click();
  await page.waitForSelector('[data-access-secret="pin"]');

  /* Screen two carries one instruction and the pad, and nothing else: the consequence and
     the export note both moved to screen one, and neither should have followed the pad
     here. */
  const carriedOver = await page.locator('.am-secret .am-notice, .am-secret [data-access-export-note]').count();
  if (carriedOver === 0) ok('the secret screen carries no consequence text or export note - both stayed on screen one');
  else fail('the secret screen carries no consequence text or export note', `${carriedOver} node(s) found`);

  const afterSplit = await page.locator('.app-main').evaluate((el) => el.scrollHeight);
  console.log(
    `INFO  PIN secret screen: ${afterSplit}px tall at 320 wide (today's plain PIN unlock gate: ${baseline}px). ` +
      "Neither fits ticket 29's 320x568/320x360 no-scroll sizes yet - GateScreen and PinPad need a short-viewport " +
      'treatment, tracked against ticket 34.'
  );
  if (afterSplit <= baseline) {
    ok('splitting the screen leaves the pad screen no taller than the gate shell already was');
  } else {
    fail(
      'splitting the screen leaves the pad screen no taller than the gate shell already was',
      `${afterSplit}px vs a ${baseline}px baseline`
    );
  }
});

// --- The gate's own prompt only where authentication is viable -
await block('Android biometric prompt and recovery gates', 7, async () => {
  /* 7 ok/fail calls: three states, the gate-held invariant, no sheet anywhere, no-lock
     silence then one fire after repair, and the three outcomes staying distinguishable.
     Lock-timing removed the consent question, so the prompt fires on its own wherever it
     can. */
  const r = await load('/android-consent.html', 'android-consent-probe');
  if (r.error) throw new Error(r.error);

  const expected = {
    healthy: { unlockCalls: 1, recoveryVisible: false },
    'no-lock': { unlockCalls: 0, recoveryVisible: true },
    invalidated: { unlockCalls: 0, recoveryVisible: true }
  };
  for (const [state, want] of Object.entries(expected)) {
    const got = r.cells[state];
    if (got && got.unlockCalls === want.unlockCalls && got.recoveryVisible === want.recoveryVisible)
      ok(`${state}: the prompt fired ${want.unlockCalls}x${want.recoveryVisible ? ', and the recovery action shows' : ''}`);
    else fail(state, `got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
  }

  const cases = [...Object.values(r.cells), r.repair];
  if (cases.every((c) => c.status === 'needs-authentication' && c.journal === null))
    ok('every case stays on the gate: no journal handle, no route content');
  else fail('every case stays on the gate', 'a case left needs-authentication or gained a journal');

  if (cases.every((c) => c.sheet === false)) ok('no sheet opens over the gate: there is no question left to ask');
  else fail('no sheet opens over the gate', JSON.stringify(cases.map((c) => c.sheet)));

  const u = r.repair;
  if (u.firedBeforeRepair === 0 && u.firedAfterRepair === 1)
    ok('no-lock fires nothing; once the lock is back, Check again is the one prompt and a cancel is not re-prompted');
  else fail('the prompt fires once the gate is healthy, and only then', JSON.stringify(u));

  if (u.cancelledOfferedRetry && u.failedStayedRetryGate && r.cells.invalidated.recoveryVisible)
    ok('cancelled and failed prompts offer retry while the invalidated key offers reset - three distinguishable states');
  else fail('cancellation, failure and key loss stay distinguishable', JSON.stringify(u));
});

// --- batching the demo seed's writes -----------------------
await block('demo seed write batching', 3, async () => {
  const r = await load('/demo-seed-batching.html', 'demo-seed-batching-probe');
  if (r.error) throw new Error(r.error);

  if (r.seededCount > 0) ok(`the persona seed writes entries (${r.seededCount})`);
  else fail('the persona seed writes entries', `got ${r.seededCount}`);

  if (r.reseededCount === r.seededCount)
    ok('batching the seed writes the same number of entries as running it unbatched');
  else
    fail(
      'batching the seed writes the same number of entries as running it unbatched',
      `unbatched wrote ${r.seededCount}, batched wrote ${r.reseededCount}`
    );

  // The defect: an entry-count liveQuery re-ran once per entry write when the
  // seed's writes landed unbatched, and `batchWrites` defers every one of
  // them to a single flush after the seed settles. Batched must land at
  // exactly one run; unbatched only has to clear an order-of-magnitude bar
  // (10x) rather than the exact write count, so this stays robust to the
  // persona fixture's own entry count changing later.
  if (r.batchedRuns === 1 && r.unbatchedRuns > r.batchedRuns * 10)
    ok(`batching collapses ${r.unbatchedRuns} live-query re-runs into ${r.batchedRuns}`);
  else
    fail(
      'batching collapses one re-run per write into one re-run for the whole seed',
      `unbatched: ${r.unbatchedRuns} run(s), batched: ${r.batchedRuns} run(s)`
    );
});

await browser.close();
await server.close();

await block('Read failures on the production Eras screen', 1, async () => {
  const { verifyReadFailures } = await import('../read-failures.mjs');
  await verifyReadFailures();
  ok('failure, stale rows, retry races, empty recovery and locked-gate concealment');
});

await block('Care composed medication read', 1, async () => {
  const { verifyCareRead } = await import('../care-read.mjs');
  await verifyCareRead();
  ok('Care waits for totals, keeps stale facts and refreshes every fact after a dose write');
});

await block('Cross-area source records', 1, async () => {
  const { verifySourceRecordLinks } = await import('../source-record-links.mjs');
  await verifySourceRecordLinks();
  ok('document targets, photo owners, provenance, deleted targets and return context');
});

await block('Care dose links keep drug and date context', 1, async () => {
  const { verifyCareDoseLinks } = await import('../care-dose-links.mjs');
  await verifyCareDoseLinks();
  ok('concurrent drugs, dose days, last and next dose links, days with nothing logged, unavailable states and block return');
});

await block('Timeline facts are selectable without precision tapping', 1, async () => {
  await import('../timeline-fact-selection.mjs');
  ok('care captions at the 48px floor, lane jumps, rail targets that own only what they draw, and the fact list');
});

await block('Look back stretch presets', 1, async () => {
  await import('../lookback-presets-check.mjs');
  ok('each preset sets the stretch it names on the door and on a reading, the rail travels, and the door keeps what the reading chose');
});

await block('Look back opens the days behind its charts', 1, async () => {
  await import('../lookback-opens-days-check.mjs');
  ok('a chart point and Enter open that day, a mood segment lists its entries, Back keeps the stretch, the door keeps its place');
});

await block('Compare swap and the stretch after', 1, async () => {
  await import('../compare-swap-check.mjs');
  ok('the swap exchanges the two periods and the figures roll to follow, and the stretch after side A is offered only when it ends by today');
});

await block('PIN count status', 1, async () => {
  const { verifyPinProgressStatus } = await import('../pin-progress-status.mjs');
  await verifyPinProgressStatus();
  ok('EN/PL count-only status updates through keyboard entry, backspace and refusal');
});

await block('Gates say what happened', 1, async () => {
  const { verifyGatesSayWhatHappened } = await import('../gates-say-what-happened.mjs');
  await verifyGatesSayWhatHappened();
  ok('boot failures speak a sentence, a failed reset shows in its sheet, a mode keeps its own error');
});

const failures = finish('ALL BROWSER-TIER CHECKS PASS');
process.exit(failures ? 1 : 0);
