/* engender ships WebAssembly modules built from source by wasm/build.sh
   with Debian trixie's emscripten and clang, in place of the copies npm
   installs: SQLite3 Multiple Ciphers (@evolu/sqlite-wasm), the Tesseract
   core (tesseract.js-core), pdf.js's OpenJPEG decoder (pdfjs-dist) and
   hash-wasm's hashes. F-Droid rebuilds them with the same Debian packages,
   so its APK can match the one we sign.

   node scripts/wasm.mjs build [--native]
     Builds into the cache directory unless it already holds this build.
     Runs build.sh in a debian:trixie container (podman or docker), or on
     this machine with --native, which needs the packages build.sh lists.

   node scripts/wasm.mjs fetch [--release <version>]
     Development shortcut: downloads the release's build instead, checks it
     against the release's checksums and its build attestation, and puts it in
     the same cache directory, marked FETCHED. CI and release builds refuse
     a cache with that mark. ENGENDER_WASM_MIRROR=http://127.0.0.1:<port> takes the
     assets from a loopback server instead, for trying it before a release
     carries them; the checks still run.

   node scripts/wasm.mjs pack <directory>
     The release workflow's: packs the cache directory into the release asset.

   The postinstall step (prepare-vendor-assets.mjs) calls installWasm(),
   which copies the build over npm's files and fails if there is none. */
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const sources = join(root, 'wasm');

/** The npm releases build.sh rebuilds. A bump needs build.sh to follow. */
const BUILT_FOR = { '@evolu/sqlite-wasm': '2.2.4', 'tesseract.js-core': '7.0.0', 'pdfjs-dist': '4.10.38', 'hash-wasm': '4.13.0' };

/** Written into a cache directory by `fetch`, never by `build`. */
export const FETCHED_MARK = 'FETCHED';

/** Written into node_modules by installWasm: where the installed build came from. */
const SOURCE_MARK = '.engender-wasm-source';

/** Names the build that the files in wasm/ describe. */
function sourcesId() {
  const hash = createHash('sha256');
  for (const name of readdirSync(sources).sort()) hash.update(`${name}\0`).update(readFileSync(join(sources, name)));
  return hash.digest('hex').slice(0, 16);
}

/** The cache directory for the build that the files in wasm/ describe. */
export function wasmDir() {
  if (process.env.ENGENDER_WASM_DIR) return resolve(process.env.ENGENDER_WASM_DIR);
  return join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'engender', 'wasm', sourcesId());
}

/** The release asset holding this checkout's build. Named by the sources, so
    a release whose wasm/ differs has no asset a checkout could mistake for its own. */
export function wasmAssetName() {
  return `engender-wasm-${sourcesId()}.tar.gz`;
}

/** False when dir holds no finished build; throws when it holds one that has
    changed since: a file added, missing or altered against its SHA256SUMS.
    @param {string} dir */
export function hasVerifiedBuild(dir) {
  const sums = join(dir, 'SHA256SUMS');
  if (!existsSync(sums)) return false;
  const listed = new Map(readFileSync(sums, 'utf8').trim().split('\n').map((line) => {
    const [digest, name] = line.split(/\s+/);
    return [name, digest];
  }));
  const present = readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name !== 'SHA256SUMS' && name !== FETCHED_MARK && statSync(join(dir, name)).isFile());
  const stray = present.filter((name) => !listed.has(name));
  const missing = [...listed.keys()].filter((name) => !present.includes(name));
  const changed = present.filter((name) => listed.has(name) &&
    createHash('sha256').update(readFileSync(join(dir, name))).digest('hex') !== listed.get(name));
  if (stray.length || missing.length || changed.length) {
    throw new Error(`The WebAssembly build in ${dir} does not match its SHA256SUMS ` +
      `(not listed: ${stray.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}; changed: ${changed.join(', ') || 'none'}). ` +
      'Delete that directory and build again.');
  }
  return true;
}

/** @param {boolean} native */
function build(native) {
  const dir = wasmDir();
  // A fetched build is development-only: building replaces it.
  if (hasVerifiedBuild(dir) && !existsSync(join(dir, FETCHED_MARK))) return console.log(`WebAssembly build already in ${dir}`);
  const partial = `${dir}.partial`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  if (native) {
    execFileSync('bash', [join(sources, 'build.sh'), partial], { stdio: 'inherit' });
  } else {
    const engine = ['podman', 'docker'].find((cmd) => spawnSync(cmd, ['--version']).status === 0);
    if (!engine) throw new Error('Building the WebAssembly modules needs podman or docker, or --native on Debian trixie');
    const packages = readFileSync(join(sources, 'debian-packages'), 'utf8').trim().split('\n').join(' ');
    // The build runs as this user's uid, so the files it leaves in the cache
    // are ours to replace or delete later. Rootless podman needs keep-id for
    // that uid to be the same on both sides; rootful docker maps it as is.
    const uid = process.getuid?.() ?? 1000;
    execFileSync(engine, ['run', '--rm', '--memory', '6g', ...(engine === 'podman' ? ['--userns=keep-id', '--user', 'root'] : []),
      '-v', `${sources}:/src:ro,Z`, '-v', `${partial}:/out:Z`, 'docker.io/library/debian:trixie', 'bash', '-c',
      `set -e; apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ${packages} > /dev/null
       useradd -m -o -u ${uid} builder; su builder -c 'bash /src/build.sh /out'`], { stdio: 'inherit' });
  }
  if (!hasVerifiedBuild(partial)) throw new Error('The WebAssembly build wrote no SHA256SUMS');
  rmSync(dir, { recursive: true, force: true });
  renameSync(partial, dir);
  console.log(`WebAssembly build in ${dir}`);
}

const OPENJPEG_START = 'var OpenJPEG = (() => {';
const OPENJPEG_END = '/* harmony default export */ const openjpeg = (OpenJPEG);';

/** Puts openjpeg.js in place of the copy pdf.js's worker bundle carries.
    @param {string} worker @param {string} openjpeg */
export function spliceOpenJpeg(worker, openjpeg) {
  const start = worker.indexOf(OPENJPEG_START);
  const end = worker.indexOf(OPENJPEG_END, start);
  const body = openjpeg.slice(openjpeg.indexOf(OPENJPEG_START)).replace(/\nexport default OpenJPEG;\s*$/, '\n');
  if (start === -1 || end === -1 || worker.indexOf(OPENJPEG_START, start + 1) !== -1 || !body.startsWith(OPENJPEG_START) || body.includes('export default')) {
    throw new Error("pdf.js's worker or openjpeg.js no longer has the shape spliceOpenJpeg expects");
  }
  return worker.slice(0, start) + body + worker.slice(end);
}

const HASH_WASM_BLOB = /^var name(\$\w+)? = "(\w+)";\nvar data\1 = "[A-Za-z0-9+/=]*";\nvar hash\1 = "[0-9a-f]{8}";$/gm;

/** Puts each built hash-wasm module in place of the base64 copy its ES
    module carries, with the short sha1 hash-wasm caches the module by.
    @param {string} dist @param {Map<string, Buffer>} built by module name */
export function spliceHashWasm(dist, built) {
  const names = [...dist.matchAll(HASH_WASM_BLOB)].map((match) => match[2]);
  if (names.length !== built.size || new Set(names).size !== names.length || !names.every((name) => built.has(name))) {
    throw new Error(`hash-wasm's dist no longer has the shape spliceHashWasm expects (dist: ${names.join(', ')}; built: ${[...built.keys()].join(', ')})`);
  }
  return dist.replace(HASH_WASM_BLOB, (_, suffix = '', name) => {
    /* The shape check above has seen every name in `built`. */
    const bytes = /** @type {Buffer} */ (built.get(name));
    const hash = createHash('sha1').update(bytes).digest('hex').slice(0, 8);
    return `var name${suffix} = "${name}";\nvar data${suffix} = "${bytes.toString('base64')}";\nvar hash${suffix} = "${hash}";`;
  });
}

/** Copies the from-source build over the files npm installed. */
export function installWasm(modules = join(root, 'node_modules')) {
  const dir = wasmDir();
  if (!hasVerifiedBuild(dir)) {
    throw new Error(`No WebAssembly build in ${dir}. Run \`node scripts/wasm.mjs build\` first ` +
      '(about half an hour the first time, then kept in that cache), or `node scripts/wasm.mjs fetch` ' +
      'for the release\'s build when you are only developing, and install again.');
  }
  const fetched = existsSync(join(dir, FETCHED_MARK));
  if (fetched && (process.env.CI || process.env.GITHUB_ACTIONS)) {
    throw new Error(`The WebAssembly build in ${dir} was fetched from a release. CI and releases build it from source: ` +
      'delete that directory and run `node scripts/wasm.mjs build`.');
  }
  for (const [name, version] of Object.entries(BUILT_FOR)) {
    const installed = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8')).version;
    if (installed !== version) throw new Error(`wasm/build.sh builds for ${name} ${version}, but ${installed} is installed`);
  }
  const jswasm = join(modules, '@evolu/sqlite-wasm/sqlite-wasm/jswasm');
  // F-Droid's scanner may already have deleted npm's binaries; what matters
  // is that no file npm put here survives unreplaced.
  const built = readdirSync(join(dir, 'sqlite3'));
  const unreplaced = readdirSync(jswasm).filter((name) => !built.includes(name));
  if (unreplaced.length) throw new Error(`The SQLite build has no replacement for @evolu/sqlite-wasm's ${unreplaced.join(', ')}`);
  for (const name of built) copyFileSync(join(dir, 'sqlite3', name), join(jswasm, name));
  copyFileSync(join(dir, 'tesseract-core.wasm.js'), join(modules, 'tesseract.js-core/tesseract-core.wasm.js'));
  const worker = join(modules, 'pdfjs-dist/legacy/build/pdf.worker.mjs');
  writeFileSync(worker, spliceOpenJpeg(readFileSync(worker, 'utf8'), readFileSync(join(dir, 'openjpeg.js'), 'utf8')));
  // The ES module is the copy bundlers read (package.json "module").
  const hashWasm = join(modules, 'hash-wasm/dist/index.esm.js');
  const hashModules = new Map(readdirSync(join(dir, 'hash-wasm')).map((name) => [name.replace(/\.wasm$/, ''), readFileSync(join(dir, 'hash-wasm', name))]));
  writeFileSync(hashWasm, spliceHashWasm(readFileSync(hashWasm, 'utf8'), hashModules));
  writeFileSync(join(modules, SOURCE_MARK), fetched ? 'fetched\n' : 'built\n');
}

/** Stops a release package made over a fetched or unmarked install.
    @param {string} modules */
export function assertNotFetched(modules = join(root, 'node_modules')) {
  const mark = join(modules, SOURCE_MARK);
  const source = existsSync(mark) ? readFileSync(mark, 'utf8').trim() : 'unknown';
  if (source !== 'built') {
    throw new Error(`node_modules holds a WebAssembly build that is not marked as built from source (${source}). ` +
      'Releases need one: run `node scripts/wasm.mjs build`, then `npm ci`.');
  }
}

/** Packs the cache directory as the release asset, the way every bundle is packed.
    @param {string} outDir */
function pack(outDir) {
  const dir = wasmDir();
  if (existsSync(join(dir, FETCHED_MARK)) || !hasVerifiedBuild(dir)) throw new Error(`${dir} holds no from-source build to pack`);
  mkdirSync(outDir, { recursive: true });
  execFileSync('bash', [join(root, 'scripts/pack-bundle.sh'), dir, join(outDir, wasmAssetName())], { stdio: 'inherit' });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , command, ...args] = process.argv;
  if (command === 'build') build(args.includes('--native'));
  else if (command === 'pack' && args[0]) pack(args[0]);
  else if (command === 'fetch') {
    const at = args.indexOf('--release');
    if (at !== -1 && !args[at + 1]) throw new Error('usage: node scripts/wasm.mjs fetch [--release <version>]');
    // No top-level await: wasm-fetch.mjs imports this module, so this module
    // would wait on a module that is waiting on it.
    import('./wasm-fetch.mjs')
      .then(({ fetchWasm }) => fetchWasm({ release: at === -1 ? undefined : args[at + 1], mirror: process.env.ENGENDER_WASM_MIRROR }))
      .catch((error) => { console.error(error.message); process.exit(1); });
  } else throw new Error('usage: node scripts/wasm.mjs build [--native] | fetch [--release <version>] | pack <directory>');
}
