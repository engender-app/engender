/* F-Droid rebuild attempt for build the public-source Android release path twice, compare
   bytes, and write a report whether or not the bytes match. Fails unless the
   two unsigned APKs are byte-identical: F-Droid publishes a version only when
   its own rebuild matches, so a drift found here is a missing F-Droid release
   found weeks late. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const REPORT_DIR = 'ci-logs';
const REPORT_PATH = join(REPORT_DIR, 'fdroid-rebuild.md');
const APK = 'android/app/build/outputs/apk/release/app-release-unsigned.apk';

function run(command, args, cwd = process.cwd()) {
  execFileSync(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function buildUnsignedRelease() {
  run('./gradlew', [':app:assembleRelease'], 'android');
}

function cleanAndroid() {
  run('./gradlew', [':app:clean'], 'android');
}

mkdirSync(REPORT_DIR, { recursive: true });

let digestOne = null;
let digestTwo = null;
let status = 'attempt-failed';
let notes = '';

try {
  cleanAndroid();
  buildUnsignedRelease();
  digestOne = sha256(APK);

  cleanAndroid();
  buildUnsignedRelease();
  digestTwo = sha256(APK);

  status = digestOne === digestTwo ? 'reproducible' : 'not-reproducible';
  notes =
    status === 'reproducible'
      ? 'Both unsigned APK builds are byte-identical.'
      : 'Unsigned APK builds differ. F-Droid publishes a version only when its rebuild matches, so this fails the check.';
} catch (error) {
  notes = error instanceof Error ? error.message : String(error);
}

const lines = [
  '# F-Droid rebuild report',
  '',
  `- Status: ${status}`,
  `- First build SHA256: ${digestOne ?? 'n/a'}`,
  `- Second build SHA256: ${digestTwo ?? 'n/a'}`,
  `- Note: ${notes}`,
  '',
  'Scope: two local unsigned Gradle builds reuse the same prepared web assets.',
  'This does not prove a clean F-Droid rebuild matches the published signed APK.',
  'The planned F-Droid route preserves the GitHub APK developer signature after',
  'reproducible-build verification. Channel switching remains unverified until',
  'that verification and installed-update checks in both directions pass.',
  'Play retains its separate signing key and update channel.'
];

writeFileSync(REPORT_PATH, `${lines.join('\n')}\n`);
console.log(`Wrote ${REPORT_PATH}`);

process.exitCode = status === 'reproducible' ? 0 : 1;
