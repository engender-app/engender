/* Lints every workflow and local action under .github/ with the two tools
   that read them the way GitHub does:

   - actionlint: expression and type errors (an undefined `needs` output, a
     misspelt context), shellcheck on every `run:` block.
   - zizmor: template injection, credentials left in the checkout, unpinned
     actions, dangerous triggers. Offline, so a run depends on the files and
     nothing else; the audits that ask GitHub about a pinned commit are left
     to Dependabot. Its settings are .github/zizmor.yml.

   tests/workflow-policy.test.ts keeps the rules that are specific to this
   repo. Run `node scripts/check-workflows.mjs [dir]`. CI installs both tools
   in the node job (ci.yml); locally put actionlint on PATH
   (https://github.com/rhysd/actionlint/releases). zizmor falls back to
   `uvx zizmor==<version>`. */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The versions ci.yml installs. */
export const ACTIONLINT = '1.7.12';
export const ZIZMOR = '1.33.1';

/** @param {string} command @param {string[]} args @param {string} cwd @param {boolean} quiet */
function run(command, args, cwd, quiet) {
  const result = spawnSync(command, args, { cwd, stdio: quiet ? 'ignore' : 'inherit' });
  if (result.error) return { missing: true, code: null };
  return { missing: false, code: result.status };
}

/** Both tools on `dir`'s .github, or on this repository's. Returns the failures, one line each.
    @param {string} [dir] @param {{ quiet?: boolean }} [options]
    @returns {string[]} */
export function lintWorkflows(dir = '.', { quiet = false } = {}) {
  const cwd = resolve(dir);
  const failures = [];

  if (!quiet) console.log(`actionlint ${ACTIONLINT}`);
  const lint = run('actionlint', ['-color'], cwd, quiet);
  if (lint.missing) failures.push(`actionlint is not on PATH. Install ${ACTIONLINT} from https://github.com/rhysd/actionlint/releases`);
  else if (lint.code !== 0) failures.push('actionlint found problems');

  if (!quiet) console.log(`\nzizmor ${ZIZMOR}`);
  const args = ['--offline', '--config', resolve(cwd, '.github/zizmor.yml'), '.github'];
  let audit = run('zizmor', args, cwd, quiet);
  if (audit.missing) audit = run('uvx', [`zizmor==${ZIZMOR}`, ...args], cwd, quiet);
  if (audit.missing) failures.push(`zizmor is not on PATH and uvx is not installed. Install zizmor ${ZIZMOR}`);
  else if (audit.code !== 0) failures.push('zizmor found problems');

  return failures;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = lintWorkflows(process.argv[2]);
  for (const failure of failures) console.error(failure);
  process.exitCode = failures.length ? 1 : 0;
}
