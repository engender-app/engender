/* Release artifacts: names, checksums, Android permissions and signatures,
   and one version value across artifacts. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { wasmAssetName } from './wasm.mjs';

// Public certificate digests recorded from rc.1 artifacts and Play Console.
// Keep the GitHub APK and AAB upload roles separate even while they match.
export const RELEASE_SIGNERS = Object.freeze({
  apk: '093e1e2967ca72559e0bef57e0a99d2584f08b4ba4c662ffbca7101ac4446f86',
  aab: '093e1e2967ca72559e0bef57e0a99d2584f08b4ba4c662ffbca7101ac4446f86'
});

/**
 * @param {string} version
 */
export function expectedArtifactNames(version) {
  return [
    `engender-web-${version}.tar.gz`,
    `engender-web-sourcemaps-${version}.tar.gz`,
    `engender-android-mapping-${version}.txt`,
    `engender-src-${version}.tar.gz`,
    `engender-sbom-${version}.cdx.json`,
    `engender-android-release-${version}.apk`,
    `engender-android-release-${version}.aab`,
    wasmAssetName()
  ];
}

/**
 * @param {string} text
 */
export function parseSums(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s{2}(.+)$/.exec(line.trim());
    if (match) map.set(match[2], match[1]);
  }
  return map;
}

/**
 * @param {string} path
 */
function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The complete installed set, including AndroidX merge-ins.
 * @param {string} applicationId
 */
export function expectedAndroidPermissions(applicationId = 'dev.engender.app') {
  return ['CAMERA', 'MODIFY_AUDIO_SETTINGS', 'POST_NOTIFICATIONS', 'RECEIVE_BOOT_COMPLETED',
    'RECORD_AUDIO', 'SCHEDULE_EXACT_ALARM', 'USE_BIOMETRIC', 'USE_FINGERPRINT', 'WAKE_LOCK']
    .map(name => `android.permission.${name}`)
    .concat(`${applicationId}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`);
}

/** Permissions the APK may hold only up to an SDK level (AndroidManifest.xml says why). */
const ANDROID_PERMISSION_CAPS = new Map([['android.permission.USE_FINGERPRINT', '27']]);

/** Check aapt2's uses-permission rows, not source-manifest declarations.
 * @param {string} dump
 * @param {string} applicationId
 */
export function androidPermissionSetProblems(dump, applicationId = 'dev.engender.app') {
  const rows = new Map([...dump.matchAll(/^uses-permission(?:-sdk-\d+)?: name='([^']+)'(?: maxSdkVersion='(\d+)')?/gm)]
    .map(match => [match[1], match[2]]));
  const expected = new Set(expectedAndroidPermissions(applicationId));
  return [...[...rows.keys()].filter(name => !expected.has(name)).map(name => `Unexpected APK permission: ${name}`),
    ...[...expected].filter(name => !rows.has(name)).map(name => `Missing APK permission: ${name}`),
    ...[...ANDROID_PERMISSION_CAPS].filter(([name, cap]) => rows.has(name) && rows.get(name) !== cap)
      .map(([name, cap]) => `APK permission ${name} must stop at SDK ${cap}, found ${rows.get(name) ?? 'no cap'}`)];
}

/** @param {string} apk @param {string} applicationId */
export function androidPermissionProblems(apk, applicationId = 'dev.engender.app') {
  try {
    return androidPermissionSetProblems(execFileSync('aapt2', ['dump', 'permissions', apk],
      { encoding: 'utf8', stdio: 'pipe' }), applicationId);
  } catch {
    return [`Cannot inspect APK permissions with aapt2: ${apk}`];
  }
}

/** Check the requested OCR names, including any additional web OCR assets.
 * @param {string} apk
 * @param {string} webBuildDir
 */
export function androidOcrAssetProblems(apk, webBuildDir = 'build') {
  let required = ['tesseract/worker.min.js', 'tesseract/tesseract-core.wasm.js',
    'tesseract/lang-data/eng.traineddata',
    'tesseract/lang-data/pol.traineddata'];
  let packagedOcrDir = 'tesseract';
  const manifest = join(webBuildDir, 'tesseract/assets.json');
  if (existsSync(manifest)) {
    const { generation } = JSON.parse(readFileSync(manifest, 'utf8'));
    if (!/^[a-f0-9]{64}$/.test(generation)) return ['Invalid OCR generation'];
    required = ['tesseract.esm.min.js', 'worker.min.js', 'tesseract-core.wasm.js',
      'lang-data/eng.traineddata', 'lang-data/pol.traineddata']
      .map(name => `tesseract/${generation}/${name}`).concat('tesseract/assets.json');
    packagedOcrDir = `tesseract/${generation}`;
  }
  const problems = required.filter((path) => !existsSync(join(webBuildDir, path)))
    .map((path) => `Missing web OCR asset: ${path}`);
  const paths = new Set(required);
  /** @param {string} directory @param {string} prefix */
  function collect(directory, prefix) {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) collect(join(directory, entry.name), path);
      else paths.add(path);
    }
  }
  collect(join(webBuildDir, packagedOcrDir), packagedOcrDir);
  let packaged;
  try {
    packaged = new Set(execFileSync('unzip', ['-Z1', apk], { encoding: 'utf8', stdio: 'pipe' }).split(/\r?\n/));
  } catch {
    return [...problems, `Cannot inspect APK OCR assets: ${apk}`];
  }
  for (const path of paths) {
    if (!packaged.has(`assets/public/${path}`)) problems.push(`Missing APK OCR asset: assets/public/${path}`);
  }
  return problems;
}

const ARM_ABIS = ['armeabi-v7a', 'arm64-v8a'];

/** The published APK carries the ARM ABIs only (build.gradle's release ndk block):
 * x86 and x86_64 are emulator ABIs, and their libsqlcipher.so was 10.7 MB of it.
 * @param {string} apk */
export function androidAbiProblems(apk) {
  let entries;
  try {
    entries = execFileSync('unzip', ['-Z1', apk], { encoding: 'utf8', stdio: 'pipe' }).split(/\r?\n/);
  } catch {
    return [`Cannot inspect APK native libraries: ${apk}`];
  }
  const abis = new Set(entries.flatMap(entry => /^lib\/([^/]+)\//.exec(entry)?.[1] ?? []));
  return [
    ...ARM_ABIS.filter(abi => !abis.has(abi)).map(abi => `APK has no native libraries for ${abi}`),
    ...[...abis].filter(abi => !ARM_ABIS.includes(abi)).sort()
      .map(abi => `APK carries native libraries for ${abi}, which the published APK leaves out`)
  ];
}

/** Source maps go out as their own release asset (source-maps.mjs) and nowhere else: not
 * in the APK, and not in the web bundle that is served and precached.
 * @param {string} apk
 * @param {string} webBundle
 */
export function sourceMapProblems(apk, webBundle) {
  /** @param {string} artifact @param {string} command @param {string[]} args */
  const mapsIn = (artifact, command, args) => {
    if (!existsSync(artifact)) return [];
    try {
      return execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe' })
        .split(/\r?\n/)
        .filter((name) => name.endsWith('.map'))
        .map((name) => `Source map inside ${artifact.split('/').pop()}: ${name}`);
    } catch {
      return [`Cannot list ${artifact}`];
    }
  };
  return [...mapsIn(apk, 'unzip', ['-Z1', apk]), ...mapsIn(webBundle, 'tar', ['-tzf', webBundle])];
}

/** The release's R8 mapping file, which reads a crash report's Android frames back to
    source (NativeCrash.java). R8 writes a `# compiler: R8` header first.
    @param {string} mapping */
export function androidMappingProblems(mapping) {
  if (!existsSync(mapping)) return [];
  return readFileSync(mapping, 'utf8').startsWith('# compiler: R8')
    ? []
    : [`${mapping.split('/').pop()} is not an R8 mapping file`];
}

/**
 * @param {{version: string, releaseDir: string, androidBuildDir: string, versionCode: number, webBuildDir?: string}} input
 */
export function releaseArtifactProblems(input) {
  const { version, releaseDir, androidBuildDir, versionCode } = input;
  const problems = [];
  const expected = expectedArtifactNames(version);

  for (const name of expected) {
    if (!existsSync(join(releaseDir, name))) problems.push(`Missing artifact: ${name}`);
  }
  const apk = join(releaseDir, `engender-android-release-${version}.apk`);
  if (existsSync(apk)) {
    problems.push(...androidOcrAssetProblems(apk, input.webBuildDir), ...androidPermissionProblems(apk), ...androidAbiProblems(apk));
  }
  problems.push(...sourceMapProblems(apk, join(releaseDir, `engender-web-${version}.tar.gz`)));
  problems.push(...androidMappingProblems(join(releaseDir, `engender-android-mapping-${version}.txt`)));

  const sumsPath = join(releaseDir, 'SHA256SUMS');
  if (!existsSync(sumsPath)) {
    problems.push('Missing SHA256SUMS');
  } else {
    const sums = parseSums(readFileSync(sumsPath, 'utf8'));
    for (const name of expected) {
      const path = join(releaseDir, name);
      if (!existsSync(path)) continue;
      const listed = sums.get(name);
      if (!listed) {
        problems.push(`SHA256SUMS misses ${name}`);
      } else {
        const actual = sha256(path);
        if (listed !== actual) problems.push(`SHA256 mismatch for ${name}`);
      }
    }
  }

  for (const name of ['app-debug.apk', 'unsigned']) {
    for (const expectedName of expected) {
      if (expectedName.includes(name)) {
        problems.push(`Artifact name must never contain ${name}: ${expectedName}`);
      }
    }
  }

  // AGP does not write an output-metadata.json with version fields for
  // bundleRelease - only APK variants get one. The APK and the AAB share the
  // same defaultConfig (release.yml builds them in two Gradle runs that
  // differ only in -PengenderAllAbis), so checking the APK's
  // versionName/versionCode here covers both artifacts.
  const apkMeta = join(androidBuildDir, 'outputs/apk/release/output-metadata.json');
  if (!existsSync(apkMeta)) {
    problems.push(`Missing APK output metadata: ${apkMeta}`);
  } else {
    const parsed = JSON.parse(readFileSync(apkMeta, 'utf8'));
    const element = parsed?.elements?.[0];
    const gotName = String(parsed?.versionName ?? element?.versionName ?? '');
    const gotCode = Number(parsed?.versionCode ?? element?.versionCode ?? -1);
    if (gotName !== version) problems.push(`APK versionName is ${gotName}, expected ${version}`);
    if (gotCode !== versionCode) problems.push(`APK versionCode is ${gotCode}, expected ${versionCode}`);
  }

  return problems;
}

/**
 * @param {string} command
 * @param {string[]} args
 */
function run(command, args) {
  return execFileSync(command, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' });
}

/**
 * @param {string} command
 */
function commandExists(command) {
  try {
    execFileSync('sh', ['-c', `command -v ${command}`], { stdio: ['ignore', 'pipe', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

/** Signer digests from `apksigner verify --print-certs`. Older build-tools
 * number the signers (`Signer #1 ...`). Newer ones label each by its signing
 * scheme (`V3.0 Signer: ...`, as on the CI runner since image 20261111) or by
 * the SDK range it covers (`Signer (minSdkVersion=26, ...)`), and either can
 * repeat one certificate, so the result holds each digest once.
 * @param {string} output */
export function apkSignerFingerprints(output) {
  const lines = output.matchAll(/^(?:Signer (?:#\d+|\([^)\n]*\))|V\d+(?:\.\d+)? Signer:) certificate SHA-256 digest: ([a-f0-9]{64})\r?$/gm);
  return [...new Set([...lines].map(match => match[1]))];
}

/** Verify signatures and require exactly the recorded certificate per artifact.
 * The optional pins let tests use disposable signing keys; the CLI always uses
 * RELEASE_SIGNERS and offers no environment override.
 * @param {{apk: string, aab: string}} artifacts
 * @param {{apk: string, aab: string}} expected
 */
export function androidSignatureProblems({ apk, aab }, expected = RELEASE_SIGNERS) {
  const problems = [];
  /** @param {string} role @param {string[]} fingerprints @param {string} pin */
  function checkSigner(role, fingerprints, pin) {
    if (fingerprints.length !== 1 || fingerprints[0] !== pin) {
      problems.push(`${role} signer SHA-256 mismatch: expected ${pin}; found ${fingerprints.join(', ') || 'none'}`);
    }
  }
  if (!commandExists('apksigner')) {
    problems.push('apksigner is not available on PATH');
  } else {
    try {
      const result = run('apksigner', ['verify', '--print-certs', apk]);
      const fingerprints = apkSignerFingerprints(result);
      checkSigner('APK', fingerprints, expected.apk);
      if (!fingerprints.length) problems.push(`apksigner printed no signer digest: ${result.trim().split('\n').slice(0, 6).join(' | ')}`);
    } catch {
      problems.push(`APK signature verification failed: ${apk}`);
    }
  }

  if (!commandExists('jarsigner') || !commandExists('keytool')) {
    problems.push('jarsigner and keytool are required on PATH');
  } else {
    try {
      // Android certificates are self-signed, so CA trust is not required.
      // jarsigner exits zero for unsigned archives and partially signed ones.
      // Require verification and reject unchecked entries in a fixed language.
      const result = run('jarsigner', ['-J-Duser.language=en', '-J-Duser.country=US', '-verify', aab]);
      if (!result.includes('jar verified.') || result.includes('unsigned entries')) {
        throw new Error('AAB contains unsigned payload');
      }
      const certificates = run('keytool', ['-J-Duser.language=en', '-J-Duser.country=US',
        '-printcert', '-jarfile', aab]);
      // The recorded upload certificate is self-signed. Reject additional
      // certificates as well as missing ones instead of accepting any match.
      const fingerprints = [...certificates.matchAll(/^\s*SHA256: ((?:[A-F0-9]{2}:){31}[A-F0-9]{2})$/gm)]
        .map(match => match[1].replaceAll(':', '').toLowerCase());
      checkSigner('AAB', fingerprints, expected.aab);
    } catch {
      problems.push(`AAB signature verification failed: ${aab}`);
    }
  }

  return problems;
}

/** F-Droid ships the GitHub APK only if its signature, copied onto F-Droid's
 * own rebuild of the tag, still verifies. apksigcopier is the tool F-Droid
 * does that with, and the unsigned Gradle APK stands in for the rebuild here,
 * so this fails whenever signing changed bytes the signature covers.
 * @param {{apk: string, unsignedApk: string}} artifacts */
export function upstreamSignatureProblems({ apk, unsignedApk }) {
  if (!commandExists('apksigcopier')) return ['apksigcopier is not available on PATH'];
  try {
    run('apksigcopier', ['compare', apk, '--unsigned', unsignedApk]);
    return [];
  } catch {
    return [`The APK signature does not carry over to the unsigned build, so F-Droid cannot ship this APK: ${apk}`];
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = process.env.ENGENDER_VERSION?.trim();
  const versionCode = Number.parseInt(process.env.ENGENDER_VERSION_CODE ?? '', 10);
  if (!version || !Number.isInteger(versionCode)) {
    console.error('ENGENDER_VERSION and ENGENDER_VERSION_CODE are required.');
    process.exit(1);
  }

  const releaseDir = process.env.ENGENDER_RELEASE_DIR ?? 'dist/release';
  const androidBuildDir = process.env.ENGENDER_ANDROID_BUILD_DIR ?? 'android/app/build';
  const apk = join(releaseDir, `engender-android-release-${version}.apk`);
  const aab = join(releaseDir, `engender-android-release-${version}.aab`);

  const problems = releaseArtifactProblems({ version, releaseDir, androidBuildDir, versionCode });

  problems.push(...androidSignatureProblems({ apk, aab }));
  const unsignedApk = join(androidBuildDir, 'outputs', 'apk', 'release', 'app-release-unsigned.apk');
  problems.push(...upstreamSignatureProblems({ apk, unsignedApk }));

  for (const problem of problems) console.log(`FAIL ${problem}`);
  if (problems.length) {
    console.log(`\n${problems.length} release-artifact failure(s).`);
    process.exit(1);
  }
  console.log('PASS release artifacts have expected names, checksums, pinned signers, a signature F-Droid can carry over, Android permissions and version metadata.');
}
