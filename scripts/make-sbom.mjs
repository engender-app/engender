/* A CycloneDX 1.6 software bill of materials for a release, in one JSON file:

   - every package package-lock.json pins, with its registry URL and the
     integrity digest the lockfile records (dev-only packages get scope
     "optional", since the shipped app does not run them);
   - the WebAssembly built from source by wasm/build.sh: SQLite, SQLite3
     Multiple Ciphers, the Tesseract core, pdf.js's OpenJPEG decoder,
     OpenJPEG and hash-wasm, with the URL and the pinned commit or SHA-256
     the script fetches. The app ships these builds, not npm's prebuilt
     copies of the same libraries, which the lockfile part still lists;
   - the Android runtime classpath, as Gradle resolves it for the release
     variant (`:app:dependencies --configuration releaseRuntimeClasspath`).

   Everything is read from files and from that one Gradle report, so two runs
   on one tree give the same components in the same order. Only the timestamp
   and serial number differ. release.yml runs it before package-release.mjs,
   so the file is in SHA256SUMS and under the provenance attestation.

   Run `node scripts/make-sbom.mjs <out.json> [--version <v>]` from the
   repository root; it calls Gradle, which needs `npx cap update android`
   to have run (release.yml's step does). */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../..');

/** @param {string} type @param {string} name @param {string} version */
const purl = (type, name, version) => {
  const [first, ...rest] = name.split('/');
  const encoded = rest.length ? `${encodeURIComponent(first)}/${rest.join('/')}` : first;
  return `pkg:${type}/${encoded}@${version}`;
};

/** SHA-512 in a lockfile's `integrity` field is base64; CycloneDX wants hex.
    @param {string | undefined} integrity */
function integrityHash(integrity) {
  const match = /^sha(256|384|512)-(.+)$/.exec(integrity ?? '');
  if (!match) return [];
  return [{ alg: `SHA-${match[1]}`, content: Buffer.from(match[2], 'base64').toString('hex') }];
}

/** The npm packages the lockfile pins.
    @param {{ packages: Record<string, any> }} lock
    @returns {{ components: any[], direct: string[] }} */
export function npmComponents(lock) {
  const components = [];
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!path.startsWith('node_modules/') || !entry.version) continue;
    const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const ref = purl('npm', name, entry.version);
    const hashes = integrityHash(entry.integrity);
    components.push({
      type: 'library',
      'bom-ref': ref,
      name,
      version: entry.version,
      purl: ref,
      scope: entry.dev ? 'optional' : 'required',
      ...(hashes.length ? { hashes } : {}),
      ...(entry.license ? { licenses: [{ expression: entry.license }] } : {}),
      ...(entry.resolved ? { externalReferences: [{ type: 'distribution', url: entry.resolved }] } : {})
    });
  }
  const top = lock.packages[''] ?? {};
  const wanted = new Set([...Object.keys(top.dependencies ?? {}), ...Object.keys(top.devDependencies ?? {})]);
  const direct = components.filter((c) => wanted.has(c.name) && lock.packages[`node_modules/${c.name}`]?.version === c.version).map((c) => c['bom-ref']);
  return { components, direct };
}

/** The sources wasm/build.sh fetches: a `fetch <url> <sha256> <file>` and a
    `clone <url> <commit> <dir>` call each.
    @param {string} script the text of wasm/build.sh */
export function wasmComponents(script) {
  const joined = script.replace(/\\\n\s*/g, ' ');
  const components = [];
  for (const [, url, sha] of joined.matchAll(/^fetch (\S+)\s+([0-9a-f]{64}) \S+$/gm)) {
    const file = url.slice(url.lastIndexOf('/') + 1).replace(/\.zip$/, '');
    // sqlite-src-3500400 is SQLite 3.50.4: two digits per component after the first.
    const sqlite = /^sqlite-src-(\d)(\d{2})(\d{2})(\d{2})$/.exec(file);
    const cipher = /^sqlite3mc-(\d+\.\d+\.\d+)-sqlite-.+-amalgamation$/.exec(file);
    const name = sqlite ? 'sqlite' : cipher ? 'sqlite3mc' : file;
    const version = sqlite ? `${sqlite[1]}.${Number(sqlite[2])}.${Number(sqlite[3])}` : cipher ? cipher[1] : file;
    components.push(wasmComponent(name, version, url, [{ alg: 'SHA-256', content: sha }]));
  }
  for (const [, url, commit] of joined.matchAll(/^clone (\S+)\s+([0-9a-f]{40}) \S+$/gm)) {
    const name = url.slice(url.lastIndexOf('/') + 1).replace(/\.git$/, '');
    components.push(wasmComponent(name, commit, url, []));
  }
  return components;
}

/** @param {string} name @param {string} version @param {string} url @param {{ alg: string, content: string }[]} hashes */
function wasmComponent(name, version, url, hashes) {
  const ref = `wasm-source:${name}@${version}`;
  return {
    type: 'library',
    'bom-ref': ref,
    name,
    version,
    scope: 'required',
    ...(hashes.length ? { hashes } : {}),
    externalReferences: [{ type: hashes.length ? 'distribution' : 'vcs', url }],
    properties: [{ name: 'engender:built-from-source', value: 'wasm/build.sh' }]
  };
}

/** The libraries in `gradlew :app:dependencies` text, at the version Gradle
    resolved ("a -> b" means b).
    @param {string} graph */
export function androidComponents(graph) {
  const seen = new Map();
  for (const line of graph.split(/\r?\n/)) {
    const match = /[+\\]--- ([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+)(?::([^\s]+))?(?: -> ([^\s]+))?/.exec(line);
    if (!match) continue;
    const [, group, artifact, declared, resolved] = match;
    const version = resolved && !resolved.includes(':') ? resolved : resolved?.split(':').pop() ?? declared;
    if (!version) continue;
    const name = `${group}:${artifact}`;
    seen.set(`${name}@${version}`, { group, artifact, version });
  }
  return [...seen.values()]
    .sort((a, b) => {
      const x = `${a.group}:${a.artifact}@${a.version}`;
      const y = `${b.group}:${b.artifact}@${b.version}`;
      return x < y ? -1 : x > y ? 1 : 0;
    })
    .map(({ group, artifact, version }) => {
      const ref = `pkg:maven/${group}/${artifact}@${version}`;
      return { type: 'library', 'bom-ref': ref, group, name: artifact, version, purl: ref, scope: 'required' };
    });
}

/** @param {{ version: string, lock: any, buildScript: string, androidGraph: string, now?: Date, serial?: string }} input */
export function buildSbom({ version, lock, buildScript, androidGraph, now = new Date(), serial = randomUUID() }) {
  const npm = npmComponents(lock);
  const wasm = wasmComponents(buildScript);
  const android = androidComponents(androidGraph);
  // A reader that stopped matching its source would otherwise write a short file without a word.
  if (!npm.components.length || wasm.length < 6 || !android.length) {
    throw new Error(`SBOM sources came back thin: ${npm.components.length} npm, ${wasm.length} wasm, ${android.length} android components`);
  }
  const rootRef = `engender@${version}`;
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${serial}`,
    version: 1,
    metadata: {
      timestamp: now.toISOString(),
      component: {
        type: 'application',
        'bom-ref': rootRef,
        name: 'engender',
        version,
        licenses: [{ expression: lock.packages[''].license }]
      }
    },
    components: [...npm.components, ...wasm, ...android],
    dependencies: [{ ref: rootRef, dependsOn: [...npm.direct, ...wasm.map((c) => c['bom-ref']), ...android.map((c) => c['bom-ref'])] }]
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [out] = process.argv.slice(2);
  const flag = process.argv.indexOf('--version');
  if (!out || out.startsWith('--')) throw new Error('Usage: node scripts/make-sbom.mjs <out.json> [--version <version>]');
  const version = flag > 0 ? process.argv[flag + 1] : process.env.ENGENDER_VERSION;
  if (!version) throw new Error('No version: pass --version or set ENGENDER_VERSION');
  const androidGraph = execFileSync('./gradlew', [':app:dependencies', '--configuration', 'releaseRuntimeClasspath', '--console=plain'], {
    cwd: resolve(root, 'android'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const sbom = buildSbom({
    version,
    lock: JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8')),
    buildScript: readFileSync(resolve(root, 'wasm/build.sh'), 'utf8'),
    androidGraph
  });
  writeFileSync(out, `${JSON.stringify(sbom, null, 2)}\n`);
  console.log(`${out}: ${sbom.components.length} components`);
}
