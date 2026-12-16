/* `npm run pack:import <file>`: the emailed route into a pack pull request. Checks the file
   with the same rules as the issue form's Action, writes packs/<cc>/ on a new branch pack/<cc>-<day>
   and, unless --no-pr is given, pushes the branch and opens the pull request with `gh`.
   Run it from a clean checkout of the branch the pack should land on (main). */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { isCountryCode } from '../src/lib/data/packSchema.ts';
import { importPack, pullRequest } from './pack-import-lib.mjs';

const args = process.argv.slice(2);
const noPr = args.includes('--no-pr');
const file = args.find((arg) => !arg.startsWith('--'));
if (!file) {
  console.error('Usage: npm run pack:import <pack-file.json> [-- --no-pr]');
  process.exit(2);
}

const run = (command, commandArgs) => {
  const done = spawnSync(command, commandArgs, { stdio: 'inherit' });
  if (done.status !== 0) {
    console.error(`${command} ${commandArgs.join(' ')} failed`);
    process.exit(done.status ?? 1);
  }
};

const dirty = spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).stdout.trim();
if (dirty) {
  console.error('The checkout has uncommitted changes. Run this from a clean checkout.');
  process.exit(1);
}

const today = new Date().toISOString().slice(0, 10);
const text = readFileSync(file, 'utf8');
let cc;
try {
  cc = JSON.parse(text)?.pack?.key;
} catch {
  // importPack reports the bad JSON below.
}
const branch = `pack/${cc}-${today}`;
if (isCountryCode(cc)) run('git', ['switch', '-c', branch]);

const result = importPack(text, { today });
if (!result.ok) {
  console.error(`The pack file has these problems, and nothing was saved:\n\n${result.problems.map((line) => `- ${line}`).join('\n')}`);
  if (isCountryCode(cc)) {
    spawnSync('git', ['switch', '-']);
    spawnSync('git', ['branch', '-d', branch]);
  }
  process.exit(1);
}

run('git', ['add', `src/lib/data/packs/${result.cc}`]);
run('git', ['commit', '-m', `Pack ${result.cc}: from an emailed file`]);
if (noPr) {
  console.log(`Wrote src/lib/data/packs/${result.cc}/ and committed it on ${branch}. No pull request opened.`);
  process.exit(0);
}
const { title, body } = pullRequest({ cc: result.cc, from: 'an emailed file' });
run('git', ['push', '-u', 'origin', branch]);
run('gh', ['pr', 'create', '--title', title, '--body', body]);
