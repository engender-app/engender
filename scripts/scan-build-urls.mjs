/* Static scan of the built JS, CSS and wasm for http(s):// literals.

   The runtime checks (CSP, verify-build's request log) only see code paths a
   test happens to run. A dependency that carries a remote address on a path
   nobody exercises would pass them all. This reads every emitted byte
   instead and fails on a host that is not listed below. Each entry says why
   it is there; a new one needs the same.

   node scripts/scan-build-urls.mjs [build-dir] */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCANNED = /\.(?:js|mjs|css|wasm)$/;

/** Hosts that may appear in built output, each with the reason it is there. */
export const ALLOWED_HOSTS = new Map([
  // XML and spec namespace identifiers. Parsers compare them as strings;
  // nothing fetches them.
  ['www.w3.org', 'XML/SVG/MathML/XHTML namespaces in Svelte and pdf.js'],
  ['ns.adobe.com', 'XMP/XFA namespaces in pdf.js'],
  ['www.xfa.org', 'XFA schema namespaces in pdf.js'],

  // Placeholders and parsers inside libraries, never requested.
  ['example.com', 'base for new URL() in Capacitor, to parse relative paths'],
  ['fallback.com', 'Capacitor default when window is undefined (SSR), never fetched'],
  ['${', 'a `http://${text}` template in pdf.js and core-js that makes a bare www. link in PDF text parseable; the host is data from the file'],

  // Text in the app's licence and credits screens, and links in library
  // error messages. Shown as text or opened by a tap in the browser.
  ['github.com', 'repository and licence links in the licences screen, core-js and the engender repo link'],
  ['creativecommons.org', 'licence link in the licences screen'],
  ['scripts.sil.org', 'OFL link in the licences screen'],
  ['openfontlicense.org', 'OFL link in the licences screen'],
  ['www.apache.org', 'licence text in the licences screen'],
  ['underscorejs.org', 'licence text in the licences screen'],
  ['jquery.org', 'licence text in the licences screen'],
  ['ionic.io', 'licence text in the licences screen'],
  ['lukeed.com', 'author link in the licences screen'],
  ['mathiasbynens.be', 'author link in the licences screen'],
  ['paulmillr.com', 'author link in the licences screen'],
  ['sindresorhus.com', 'author link in the licences screen'],
  ['beneb.info', 'author link in the licences screen'],
  ['www.bouncycastle.org', 'licence link in the licences screen'],
  ['svelte.dev', 'documentation links in Svelte runtime error messages'],
  ['sqlite.org', 'documentation link in the SQLite wasm worker error text'],
  ['capacitorjs.com', 'documentation link in a Capacitor error message'],
  ['www.npmjs.com', 'banner comment in hash-wasm, the Argon2 build'],

  // The app's own addresses, shown as links the person taps.
  ['engender.app', 'the support link in More'],
  ['journal.engender.app', 'the hosted origin the app compares location.origin against before its same-origin usage ping'],
  ['addons.mozilla.org', 'link to the Firefox PWA add-on in the install help'],

  // The Resources screen: helplines and information sites. The person taps a
  // link and the browser opens it; the app makes no request.
  ['116111.pl', 'Resources: helpline'],
  ['116sos.pl', 'Resources: helpline'],
  ['centrumwsparcia.pl', 'Resources: support centre'],
  ['genderdysphoria.fyi', 'Resources: information'],
  ['pmc.ncbi.nlm.nih.gov', 'Resources: research article'],
  ['transfemscience.org', 'Resources: information'],
  ['translifeline.org', 'Resources: helpline'],
  ['tranzycja.pl', 'Resources: information'],
  ['www.lambdawarszawa.org', 'Resources: support'],
  ['www.mindinsomerset.org.uk', 'Resources: helpline'],
  ['www.transfuzja.org', 'Resources: information'],
  ['zaimki.pl', 'Resources: pronoun reference']
]);

/** Scheme, then a host that ends at the first path, query, port or quote
    character. A template literal's `${` counts as the host. */
const URL_LITERAL = /https?:\/\/([^\s/?#:"'`\\<>(),;\]}]*)/g;

/**
 * @param {string} dir
 * @param {string[]} files
 * @returns {string[]}
 */
function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (SCANNED.test(entry.name)) files.push(full);
  }
  return files;
}

/**
 * Every URL literal in `text` whose host is not allowed.
 * @param {string} text
 */
export function disallowedUrls(text) {
  const found = new Set();
  for (const match of text.matchAll(URL_LITERAL)) {
    const host = match[1].startsWith('${') ? '${' : match[1].toLowerCase();
    if (!ALLOWED_HOSTS.has(host)) found.add(match[0]);
  }
  return [...found];
}

/**
 * `{ file, url }` for each disallowed literal under `buildDir`.
 * @param {string} buildDir
 */
export function scanBuiltUrls(buildDir = 'build') {
  /** @type {{ file: string, url: string }[]} */
  const problems = [];
  for (const file of walk(buildDir)) {
    // latin1 keeps every byte one character, so wasm data segments match too.
    for (const url of disallowedUrls(readFileSync(file, 'latin1'))) problems.push({ file, url });
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = scanBuiltUrls(process.argv[2] ?? 'build');
  for (const { file, url } of problems) console.log(`FAIL remote URL in built output: ${url} (${file})`);
  if (problems.length) process.exit(1);
  console.log(`OK no remote URL outside the allowlist in the built JS, CSS and wasm`);
}
