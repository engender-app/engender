/* Static scan of the built JS, CSS and wasm for http(s):// literals.

   The runtime checks (CSP, verify-build's request log) only see code paths a
   test happens to run. A dependency that carries a remote address on a path
   nobody exercises would pass them all. This reads every emitted byte
   instead and fails on any address that is not listed below. Each entry says
   why it is there; a new one needs the same. Hosts the project controls and
   spec namespaces are allowed whole; everything else is an exact URL or a
   path prefix, so a link to a third party's site does not open the whole
   site (nor a personal domain) to anything else.

   node scripts/scan-build-urls.mjs [build-dir] */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCANNED = /\.(?:js|mjs|css|wasm)$/;

/** Hosts allowed whole: spec namespace identifiers and the project's own sites. */
export const ALLOWED_HOSTS = new Map([
  // XML and spec namespace identifiers. Parsers compare them as strings;
  // nothing fetches them.
  ['www.w3.org', 'XML/SVG/MathML/XHTML namespaces in Svelte and pdf.js'],
  ['ns.adobe.com', 'XMP/XFA namespaces in pdf.js'],
  ['www.xfa.org', 'XFA schema namespaces in pdf.js'],
  // Reserved by IANA for documentation, and Capacitor's placeholders:
  // `new URL(path, "http://example.com")` parses a relative path, and
  // "http://fallback.com" is its origin when window is undefined.
  ['example.com', 'base for new URL() in Capacitor'],
  ['fallback.com', 'Capacitor origin when window is undefined (SSR)'],
  // The project's own addresses.
  ['engender.app', 'the support link in More'],
  ['journal.engender.app', 'the hosted origin the app compares location.origin against before its same-origin usage ping']
]);

/** Path prefixes allowed, for sites the project does not control. */
export const ALLOWED_PREFIXES = [
  ['https://svelte.dev/e/', 'documentation links in Svelte runtime error messages'],
  ['https://github.com/zloirock/core-js', 'core-js banner and licence link, bundled with pdf.js'],
  ['https://github.com/engender-app/', 'the repository link in About']
];

/** Exact URLs allowed. Each is text in the build, never requested. */
export const ALLOWED_URLS = new Set([
  // Library notices and documentation links.
  'https://capacitorjs.com/',
  'https://sqlite.org/wasm/doc/trunk/persistence.md#coop-coep',
  'https://www.npmjs.com/package/hash-wasm',
  'https://addons.mozilla.org/firefox/addon/pwas-for-firefox/',
  // The licences screen: the licence notices of bundled packages, copied
  // verbatim, with their authors' and repositories' addresses. Shown as text.
  'http://beneb.info',
  'http://creativecommons.org/publicdomain/zero/1.0/',
  'http://github.com/ljharb/shell-quote.git',
  'http://github.com/substack/node-commondir.git',
  'http://scripts.sil.org/OFL',
  'http://underscorejs.org/',
  'http://www.apache.org/',
  'http://www.apache.org/licenses/',
  'http://www.apache.org/licenses/LICENSE-2.0',
  'https://github.com/JuliaMath/openlibm/graphs/contributors',
  'https://github.com/Outfitio/Outfit-Fonts',
  'https://github.com/Rich-Harris/estree-walker',
  'https://github.com/Rich-Harris/estree-walker/graphs/contributors',
  'https://github.com/Rich-Harris/is-reference.git',
  'https://github.com/TrySound/postcss-value-parser.git',
  'https://github.com/ampproject/remapping.git',
  'https://github.com/antfu',
  'https://github.com/antfu/strip-literal.git',
  'https://github.com/antonk52/lilconfig',
  'https://github.com/css-modules/generic-names.git',
  'https://github.com/css-modules/icss-utils.git',
  'https://github.com/css-modules/postcss-modules-extract-imports.git',
  'https://github.com/css-modules/postcss-modules-local-by-default.git',
  'https://github.com/css-modules/postcss-modules-scope.git',
  'https://github.com/css-modules/postcss-modules-values.git',
  'https://github.com/css-modules/postcss-modules.git',
  'https://github.com/dominikg/tsconfck.git',
  'https://github.com/dominikg/tsconfck/graphs/contributors',
  'https://github.com/egoist',
  'https://github.com/googlefonts/nunito',
  'https://github.com/guybedford/es-module-lexer.git',
  'https://github.com/http-party/node-http-proxy.git',
  'https://github.com/huntabyte',
  'https://github.com/inikulin',
  'https://github.com/inikulin/parse5/graphs/contributors',
  'https://github.com/isaacs/isexe.git',
  'https://github.com/jridgewell/gen-mapping',
  'https://github.com/jridgewell/resolve-uri',
  'https://github.com/jridgewell/set-array',
  'https://github.com/jridgewell/sourcemap-codec.git',
  'https://github.com/jridgewell/trace-mapping.git',
  'https://github.com/lodash/lodash',
  'https://github.com/mathiasbynens/cssesc.git',
  'https://github.com/micromatch/anymatch',
  'https://github.com/motdotla/dotenv-expand',
  'https://github.com/paulmillr/chokidar.git',
  'https://github.com/postcss/postcss-import.git',
  'https://github.com/rich-harris/devalue/graphs/contributors',
  'https://github.com/rich-harris/magic-string',
  'https://github.com/rollup/plugins/graphs/contributors',
  'https://github.com/sapphi-red/artichokie.git',
  'https://github.com/sveltejs/kit/graphs/contributors',
  'https://github.com/sveltejs/svelte/graphs/contributors',
  'https://github.com/tglide',
  'https://github.com/unshiftio/requires-port',
  'https://github.com/vitejs/launch-editor.git',
  'https://github.com/webpack/loader-utils.git',
  'https://github.com/websockets/ws.git',
  'https://ionic.io',
  'https://jquery.org/',
  'https://lukeed.com',
  'https://mathiasbynens.be/',
  'https://openfontlicense.org',
  'https://paulmillr.com',
  'https://sindresorhus.com',
  'https://www.bouncycastle.org',
  // The Resources screen: helplines and information sites. The person taps a
  // link and the browser opens it; the app makes no request.
  'https://116111.pl/',
  'https://116sos.pl/',
  'https://centrumwsparcia.pl/',
  'https://genderdysphoria.fyi/',
  'https://pmc.ncbi.nlm.nih.gov/articles/PMC9553112/',
  'https://transfemscience.org/',
  'https://translifeline.org/',
  'https://tranzycja.pl/',
  'https://www.lambdawarszawa.org/wsparcie',
  'https://www.mindinsomerset.org.uk/our-services/mindline-trans/',
  'https://www.transfuzja.org/pomoc',
  'https://zaimki.pl/'
]);

/** A `http://${name}` template that makes a bare `www.` link in PDF text
    parseable, as bundled by pdf.js (its worker) and core-js. The host is text
    from the PDF being read, and only this exact shape, right after the
    startsWith("www.") test, is allowed: a template URL anywhere else could
    build a request to an address chosen at runtime. */
const WWW_LINK_TEMPLATE = /^http:\/\/\$\{[A-Za-z_$][\w$]*\}$/;
const WWW_LINK_CONTEXT = /startsWith\("www\."\)/;

/** A `https://${name}` template that turns an address a person typed on their
    comfort list into a link the phone's browser opens (webHref in
    src/lib/resources/comfortAction.ts). The app never requests it. Allowed
    only as the other branch of a test that the same name does not already
    start with http or https, the shape webHref bundles to. */
const COMFORT_LINK_TEMPLATE = /^https:\/\/\$\{([A-Za-z_$][\w$]*)\}$/;
/** @param {string} name */
const COMFORT_LINK_CONTEXT = (name) => new RegExp(`/\\^https\\?:/i\\.test\\(${name.replace(/\$/g, '\\$')}\\)\\?${name.replace(/\$/g, '\\$')}:\`$`);

/** A scheme with its address, or a protocol-relative `//host` right after a
    quote, backtick or opening bracket. An address ends at whitespace, a
    quote, a backtick, a backslash, an angle bracket or `)`. */
const ADDRESS = /(?:(?:https?|wss?|ftp):\/\/|(?<=["'`(])\/\/(?=[a-z0-9-]+\.[a-z]))[^\s"'`\\<>)]+/gi;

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
 * @param {string} url
 * @param {string} before the text just ahead of the address
 */
function allowed(url, before) {
  if (ALLOWED_URLS.has(url)) return true;
  if (ALLOWED_PREFIXES.some(([prefix]) => url.startsWith(prefix) && (prefix.endsWith('/') || /^[/?#]?$/.test(url.slice(prefix.length, prefix.length + 1))))) return true;
  if (WWW_LINK_TEMPLATE.test(url)) return WWW_LINK_CONTEXT.test(before.slice(-160));
  const comfort = COMFORT_LINK_TEMPLATE.exec(url);
  if (comfort && COMFORT_LINK_CONTEXT(comfort[1]).test(before)) return true;
  const host = /^(?:[a-z]+:)?\/\/([^/?#:]*)/i.exec(url)?.[1].toLowerCase() ?? '';
  return url.startsWith('http') && ALLOWED_HOSTS.has(host);
}

/**
 * Every address in `text` that is not allowed.
 * @param {string} text
 */
export function disallowedUrls(text) {
  const found = new Set();
  for (const match of text.matchAll(ADDRESS)) {
    const url = match[0].replace(/[.,;]+$/, '');
    if (!allowed(url, text.slice(Math.max(0, match.index - 160), match.index))) found.add(url);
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
