/* Package a signed tag into a web bundle, source archive and checksums
   (ADR-0022). Build the web bundle twice and require matching digests.
   Checksum all output files, including signed Android artifacts
   already in the output directory.

   Run `node scripts/package-release.mjs`; with `--web-only` it builds and
   packs just the web bundle and prints its digest. On an untagged checkout,
   set `ENGENDER_VERSION=<version>` to exercise the packaging path. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appVersion, isReleaseVersion } from './app-version.mjs';
import { assertNotFetched } from './wasm.mjs';

/** Text that must never reach a downloadable artifact, whatever holds it. */
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /-----BEGIN PGP PRIVATE KEY BLOCK-----/,
  // Gradle signing properties can contain passwords.
  /storePassword\s*=/,
  /keyPassword\s*=/
];

/** File names that are a private key or a store holding one. */
const SECRET_NAMES = /\.(jks|keystore|p12|pfx|pem|key)$/i;

/** Where the release is assembled. Gitignored, since a release needs a tree
    with nothing in it that the tag does not name. */
const out = 'dist/release';

const version = appVersion();
if (!isReleaseVersion(version)) {
  console.error(
    `Refusing to package ${version}. A release needs a signed v<semver> tag on an ` +
      'unedited tree, or ENGENDER_VERSION set deliberately (ADR-0022).'
  );
  process.exit(1);
}

assertNotFetched();

const run = (command, args, env) =>
  execFileSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, ...env } });

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Every file under `path`, recursively, as paths. */
function walk(path, files = []) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

/** `npm run build`, told which version it is building. */
function build() {
  run('npm', ['run', 'build'], { ENGENDER_VERSION: version });
}

/** `build/` as one file, packed the one way every bundle is (pack-bundle.sh). */
function packWebBundle(path) {
  run('bash', ['scripts/pack-bundle.sh', 'build', path]);
}

/** The build's source maps (source-maps.mjs), packed the same reproducible way. */
function packSourceMaps(path) {
  run('bash', ['scripts/pack-bundle.sh', 'sourcemaps', path]);
}

/** The tagged tree as `git archive` writes it, which is the commit's contents
    and nothing a working tree may have added. */
function packSource(path) {
  run('sh', [
    '-c',
    `git archive --format=tar --prefix=engender-${version}/ HEAD | gzip --no-name --best > ${JSON.stringify(path)}`
  ]);
}

/** Anything in the artifacts that looks like a key, a password or a store. */
function secretsIn(directory) {
  const problems = [];
  for (const file of walk(directory)) {
    if (SECRET_NAMES.test(file)) {
      problems.push(`${file} is named like a private key or a keystore`);
      continue;
    }
    // Compressed artifacts are read as bytes; a PEM header survives as text
    // in anything uncompressed and is what an accident looks like.
    const text = readFileSync(file, 'latin1');
    for (const pattern of SECRETS) {
      if (pattern.test(text)) problems.push(`${file} contains ${pattern.source}`);
    }
  }
  return problems;
}

mkdirSync(out, { recursive: true });
/* Clear what this script wrote last time and nothing else. A second run at a different
   version would otherwise checksum and publish the previous version's tarballs alongside
   its own, while anything left in the directory has to survive. */
for (const name of readdirSync(out)) {
  if (/^(engender-(web|src)-.*\.tar\.gz|SHA256SUMS|\.reproducibility-check\.tar\.gz)$/.test(name)) {
    rmSync(join(out, name));
  }
}

const webBundle = join(out, `engender-web-${version}.tar.gz`);
const sourceArchive = join(out, `engender-src-${version}.tar.gz`);
const sourceMaps = join(out, `engender-web-sourcemaps-${version}.tar.gz`);

/* --web-only is the release workflow's independent rebuild: the same build and
   the same packing as below, on a runner that shares nothing with the package
   job, printing the bundle's digest for deploy-web to compare. */
if (process.argv.includes('--web-only')) {
  console.log(`\n=== Building ${version}, web bundle only ===`);
  build();
  packWebBundle(webBundle);
  console.log(`web_sha256=${sha256(webBundle)}`);
  process.exit(0);
}

console.log(`\n=== Building ${version} ===`);
build();
packWebBundle(webBundle);
packSourceMaps(sourceMaps);
packSource(sourceArchive);

console.log('\n=== Building it again, to see whether the tag is enough to rebuild it ===');
const second = join(out, '.reproducibility-check.tar.gz');
build();
packWebBundle(second);
const [once, twice] = [sha256(webBundle), sha256(second)];
rmSync(second);
if (once !== twice) {
  console.error(
    `\nThe two builds of ${version} differ (${once.slice(0, 12)} vs ${twice.slice(0, 12)}).\n` +
      'Something in the build is reading the clock or the filesystem order. A checksum\n' +
      'over a bundle that cannot be rebuilt is worth less than it looks, so this stops here.'
  );
  process.exit(1);
}
console.log(`Both builds: ${once}`);

const leaked = secretsIn(out);
if (leaked.length) {
  console.error('\nRefusing to publish. Found in the artifacts:');
  for (const problem of leaked) console.error(`  ${problem}`);
  process.exit(1);
}

/* Last, so it covers whatever else is in the directory - a signed APK included - and never
   itself. */
const sums = readdirSync(out)
  .filter((name) => name !== 'SHA256SUMS' && statSync(join(out, name)).isFile())
  .sort()
  .map((name) => `${sha256(join(out, name))}  ${name}`);
writeFileSync(join(out, 'SHA256SUMS'), `${sums.join('\n')}\n`);

console.log(`\n=== ${version} ===`);
for (const line of sums) console.log(line);
console.log(`\nIn ${out}, with SHA256SUMS. No key, password or keystore in any of it.`);
