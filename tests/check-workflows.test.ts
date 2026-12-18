/* scripts/check-workflows.mjs on small workflows of its own: one clean, and
   one for each defect class the lint is there for, so a lint that stopped
   reading would fail here. Skipped when the tools are not installed; CI
   installs them before the node tier. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs without types
import { ACTIONLINT, ZIZMOR, lintWorkflows } from '../scripts/check-workflows.mjs';

const root = resolve(__dirname, '..');
const has = (command: string, args: string[]) => !spawnSync(command, args, { stdio: 'ignore' }).error;
const toolsInstalled = has('actionlint', ['-version']) && (has('zizmor', ['--version']) || has('uvx', ['--version']));

const SHA = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7';
const workflow = (job: string) => `name: Fixture
on: pull_request
permissions:
  contents: read
jobs:
${job}`;

const CLEAN = workflow(`  a:
    runs-on: ubuntu-24.04
    outputs:
      value: \${{ steps.s.outputs.value }}
    steps:
      - uses: ${SHA}
        with:
          persist-credentials: false
      - id: s
        run: echo "value=1" >> "$GITHUB_OUTPUT"
  b:
    runs-on: ubuntu-24.04
    needs: [a]
    steps:
      - run: echo "$VALUE"
        env:
          VALUE: \${{ needs.a.outputs.value }}`);

const UNDEFINED_OUTPUT = CLEAN.replace('needs.a.outputs.value', 'needs.a.outputs.missing');
const TITLE_IN_RUN = CLEAN.replace('echo "$VALUE"', 'echo "${{ github.event.pull_request.title }}"');

const scratch = mkdtempSync(join(tmpdir(), 'check-workflows-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function lint(name: string, source: string): string[] {
  const dir = join(scratch, name);
  // actionlint takes a directory for a project only when it has a .git.
  mkdirSync(join(dir, '.git'), { recursive: true });
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  copyFileSync(join(root, '.github/zizmor.yml'), join(dir, '.github/zizmor.yml'));
  writeFileSync(join(dir, '.github/workflows/fixture.yml'), source);
  return lintWorkflows(dir, { quiet: true });
}

describe('the pinned linter versions agree', () => {
  const read = (path: string) => readFileSync(join(root, path), 'utf8');
  it('ci.yml and requirements.txt install the versions check-workflows.mjs names', () => {
    expect(read('.github/workflows/ci.yml')).toContain(`ACTIONLINT_VERSION: '${ACTIONLINT}'`);
    expect(read('.github/workflow-lint/requirements.txt')).toContain(`zizmor==${ZIZMOR} `);
  });
});

describe.skipIf(!toolsInstalled)('check-workflows', () => {
  it('passes a clean workflow', () => expect(lint('clean', CLEAN)).toEqual([]));
  it('actionlint fails an undefined needs output', () => expect(lint('output', UNDEFINED_OUTPUT)).toEqual(['actionlint found problems']));
  it('zizmor fails a pull request title inside run:', () => expect(lint('title', TITLE_IN_RUN)).toContain('zizmor found problems'));
  it('the repository itself passes', () => expect(lintWorkflows(root, { quiet: true })).toEqual([]));
});
