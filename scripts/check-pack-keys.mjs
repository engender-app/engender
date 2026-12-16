/* A pull request check that no country pack drops a key a release shipped. Journals store
   step and institution keys against ticks and filed documents, so a key in a released
   pack has to stay known: as a step or an institution, as an old key in `renamed`, or in
   `retired` when the step is gone on purpose. Each pack.json in the latest release tag
   reachable from HEAD is compared with the working tree; a key that existed only between
   releases never reached anyone and is free to go.

   CI checks out the whole history with its tags. With no release tag the check cannot
   compare anything, which passes locally and fails in CI. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lostKeys } from '../src/lib/data/packSchema.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PACKS = 'src/lib/data/packs';

/**
 * The latest release before HEAD, and every key one of its packs had that the working
 * tree's pack no longer knows.
 * @param {string} [root]
 * @returns {{ release: string | null, problems: string[] }}
 */
export function packKeyProblems(root = ROOT) {
  /** @param {string[]} args */
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  let release;
  try {
    release = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', 'HEAD').trim();
  } catch {
    return { release: null, problems: [] };
  }
  const files = git('ls-tree', '-r', '--name-only', release, '--', PACKS)
    .split('\n')
    .filter((file) => file.endsWith('/pack.json'));
  const problems = [];
  for (const file of files) {
    const before = JSON.parse(git('show', `${release}:${file}`));
    if (!existsSync(join(root, file))) {
      problems.push(`${file}: the ${before.key} pack shipped in ${release} and is gone`);
      continue;
    }
    const after = JSON.parse(readFileSync(join(root, file), 'utf8'));
    for (const key of lostKeys(before, after)) {
      problems.push(`${file}: ${key} shipped in ${release} and is now in none of steps, institutions, renamed or retired`);
    }
  }
  return { release, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { release, problems } = packKeyProblems();
  if (release === null) {
    console.log(`${process.env.CI ? 'FAIL' : 'SKIP'} no release tag in the history to compare the packs with`);
    process.exit(process.env.CI ? 1 : 0);
  }
  for (const problem of problems) console.log(`FAIL ${problem}`);
  if (problems.length > 0) {
    console.log('Rename a reworded step in `renamed`, or list a step that is gone in `retired`.');
    process.exit(1);
  }
  console.log(`PASS every pack keeps the keys ${release} shipped`);
}
