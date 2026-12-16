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
  // RFC 6761 reserves .invalid: the name never resolves.
  ['sveltekit-redirect.invalid', 'SvelteKit\'s base for parsing a redirect target when there is no origin'],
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
  'http://github.com/ljharb/shell-quote',
  'http://scripts.sil.org/OFL',
  'http://underscorejs.org/',
  'http://www.apache.org/',
  'http://www.apache.org/licenses/',
  'http://www.apache.org/licenses/LICENSE-2.0',
  'https://github.com/GoogleChromeLabs/wasm-feature-detect',
  'https://github.com/JuliaMath/openlibm/graphs/contributors',
  'https://github.com/Outfitio/Outfit-Fonts',
  'https://github.com/Rich-Harris/estree-walker',
  'https://github.com/Rich-Harris/estree-walker/graphs/contributors',
  'https://github.com/Rich-Harris/is-reference',
  'https://github.com/Rich-Harris/magic-string',
  'https://github.com/Rich-Harris/periscopic',
  'https://github.com/Rich-Harris/zimmerframe/graphs/contributors',
  'https://github.com/TooTallNate/util-deprecate',
  'https://github.com/TrySound/postcss-value-parser',
  'https://github.com/alexeyraspopov/picocolors',
  'https://github.com/antfu',
  'https://github.com/antfu/strip-literal',
  'https://github.com/antonk52/lilconfig',
  'https://github.com/cacjs/cac',
  'https://github.com/component/escape-html',
  'https://github.com/css-modules/generic-names',
  'https://github.com/css-modules/icss-utils',
  'https://github.com/css-modules/postcss-modules',
  'https://github.com/css-modules/postcss-modules-extract-imports',
  'https://github.com/css-modules/postcss-modules-local-by-default',
  'https://github.com/css-modules/postcss-modules-scope',
  'https://github.com/css-modules/postcss-modules-values',
  'https://github.com/darkskyapp/string-hash',
  'https://github.com/egoist',
  'https://github.com/expressjs/cors',
  'https://github.com/fb55/entities',
  'https://github.com/follow-redirects/follow-redirects',
  'https://github.com/googlefonts/nunito',
  'https://github.com/gulpjs/glob-parent',
  'https://github.com/guybedford/es-module-lexer',
  'https://github.com/huntabyte',
  'https://github.com/inikulin',
  'https://github.com/inikulin/parse5',
  'https://github.com/jaredhanson/utils-merge',
  'https://github.com/jonathanong/ee-first',
  'https://github.com/jonschlinkert/fill-range',
  'https://github.com/jonschlinkert/is-extglob',
  'https://github.com/jonschlinkert/is-number',
  'https://github.com/jonschlinkert/normalize-path',
  'https://github.com/jridgewell/resolve-uri',
  'https://github.com/jridgewell/sourcemaps',
  'https://github.com/jshttp/on-finished',
  'https://github.com/jshttp/statuses',
  'https://github.com/jshttp/vary',
  'https://github.com/lodash/lodash',
  'https://github.com/lukeed/mri',
  'https://github.com/lukeed/mrmime',
  'https://github.com/lukeed/polka',
  'https://github.com/lukeed/resolve.exports',
  'https://github.com/lukeed/sirv',
  'https://github.com/lukeed/totalist',
  'https://github.com/lydell/js-tokens',
  'https://github.com/mathiasbynens/cssesc',
  'https://github.com/micromatch/anymatch',
  'https://github.com/micromatch/braces',
  'https://github.com/micromatch/is-glob',
  'https://github.com/micromatch/to-regex-range',
  'https://github.com/motdotla/dotenv-expand',
  'https://github.com/paulmillr/chokidar',
  'https://github.com/paulmillr/readdirp',
  'https://github.com/pillarjs/encodeurl',
  'https://github.com/pillarjs/finalhandler',
  'https://github.com/pillarjs/parseurl',
  'https://github.com/postcss/postcss-import',
  'https://github.com/postcss/postcss-load-config',
  'https://github.com/postcss/postcss-selector-parser',
  'https://github.com/rich-harris/devalue/graphs/contributors',
  'https://github.com/rollup/plugins',
  'https://github.com/rollup/plugins/graphs/contributors',
  'https://github.com/sagemathinc/http-proxy-3',
  'https://github.com/sapphi-red/artichokie',
  'https://github.com/sapphi-red/fresh-import',
  'https://github.com/sapphi-red/host-validation-middleware',
  'https://github.com/senchalabs/connect',
  'https://github.com/sindresorhus/binary-extensions',
  'https://github.com/sindresorhus/bundle-name',
  'https://github.com/sindresorhus/default-browser',
  'https://github.com/sindresorhus/default-browser-id',
  'https://github.com/sindresorhus/define-lazy-prop',
  'https://github.com/sindresorhus/is-binary-path',
  'https://github.com/sindresorhus/is-docker',
  'https://github.com/sindresorhus/is-inside-container',
  'https://github.com/sindresorhus/is-wsl',
  'https://github.com/sindresorhus/object-assign',
  'https://github.com/sindresorhus/open',
  'https://github.com/sindresorhus/run-applescript',
  'https://github.com/sindresorhus/wsl-utils',
  'https://github.com/stream-utils/unpipe',
  'https://github.com/sveltejs/kit/graphs/contributors',
  'https://github.com/sveltejs/svelte/graphs/contributors',
  'https://github.com/sveltejs/zimmerframe',
  'https://github.com/sxzz',
  'https://github.com/sxzz/obug',
  'https://github.com/tglide',
  'https://github.com/thlorenz/convert-source-map',
  'https://github.com/tinylibs/tinyexec',
  'https://github.com/unjs/mlly',
  'https://github.com/unjs/std-env',
  'https://github.com/unjs/ufo',
  'https://github.com/vitejs/launch-editor',
  'https://github.com/vitest-dev/vitest',
  'https://github.com/voidzero-dev/vite-task',
  'https://github.com/webpack/loader-utils',
  'https://github.com/websockets/ws',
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
const WWW_LINK_CONTEXT = /startsWith\(["'`]www\.["'`]\)/;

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
