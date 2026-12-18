/* red-team C1: workflow files are the release chain's trust root. These
   checks hold the shape that keeps a fork PR, a comment or a stray secret
   away from the signing and deploy credentials. No YAML library is in the
   tree, so workflows are split by indentation: top-level keys at column 0,
   job names at two spaces under `jobs:`. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const dir = join(root, '.github/workflows');
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
/** Comments may name what a job does not have. */
const uncommented = (source: string) => source.replace(/^\s*#.*$/gm, '');
const text = (f: string) => readFileSync(join(dir, f), 'utf8');

function jobsOf(source: string): Record<string, string> {
  const lines = source.split('\n');
  const start = lines.findIndex((l) => l === 'jobs:');
  const out: Record<string, string> = {};
  let current: string | null = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line) && line.trim() !== '') break;
    const m = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) { current = m[1]; out[current] = ''; }
    else if (current) out[current] += line + '\n';
  }
  return out;
}

/** The `on:` block: every line from `on:` to the next column-0 key. */
function triggers(source: string): string {
  const lines = source.split('\n');
  const start = lines.findIndex((l) => /^on:/.test(l));
  const end = lines.findIndex((l, i) => i > start && /^\S/.test(l) && !l.startsWith('#'));
  return lines.slice(start, end).join('\n');
}

/* Two rules that used to be tests here, a 40-hex SHA on every uses: and
   persist-credentials: false on every checkout, are zizmor's now (unpinned-uses
   under .github/zizmor.yml, and artipacked), run by scripts/check-workflows.mjs. */

/** Secrets that may be referenced by a job that is not in `environment: release`. */
const SECRET_FINDINGS = ['SCREENSHOTS_TOKEN'];

/** pack-issue.yml is the one workflow that reacts to an issue. It runs the default branch's
    own script, reads the issue only as data, and holds the pack App's credentials in an
    environment of their own; the tests below hold it to exactly that. */
const ISSUE_WORKFLOW = 'pack-issue.yml';

describe('red-team C1: workflow policy', () => {
  it('finds the workflows', () => expect(files).toEqual(['ci.yml', 'codeql.yml', 'guard-recovery-proof.yml', 'live-integrity.yml', 'pack-issue.yml', 'release.yml', 'scorecard.yml']));

  it.each(files.filter((f) => f !== ISSUE_WORKFLOW))('%s has no pull_request_target, workflow_run or issue_comment trigger', (f) => {
    expect(triggers(text(f))).not.toMatch(/pull_request_target|workflow_run|issue_comment|issues:|discussion|repository_dispatch/);
  });

  it('pack-issue.yml triggers only on a newly opened issue and starts with no permissions', () => {
    expect(triggers(text(ISSUE_WORKFLOW)).trim()).toBe('on:\n  issues:\n    types: [opened]');
    expect(text(ISSUE_WORKFLOW)).toMatch(/^permissions: \{\}$/m);
  });

  it.each(files.filter((f) => f !== ISSUE_WORKFLOW))('%s declares top-level permissions as contents: read only', (f) => {
    const m = /^permissions:\n((?:  .+\n)+)/m.exec(text(f));
    expect(m, 'top-level permissions block').not.toBeNull();
    expect(m![1].trim()).toBe('contents: read');
  });

  it('the only jobs that hold a write permission are release.yml publish (contents: write) and attest (the two scopes attesting takes), pack-issue.yml pack (issues: write, to comment) and the two code scanning uploads (security-events: write)', () => {
    const writers = files.flatMap((f) => Object.entries(jobsOf(text(f))).flatMap(([name, body]) =>
      [...body.matchAll(/^    permissions:[^\n]*\n((?:      .+\n)*)/gm)].flatMap((m) =>
        m[0].split('\n').filter((l) => /write|write-all/.test(l)).map((l) => `${f}:${name}:${l.trim()}`))));
    expect(writers).toEqual([
      'codeql.yml:javascript-typescript:security-events: write',
      'codeql.yml:java-kotlin:security-events: write',
      'pack-issue.yml:pack:issues: write',
      'release.yml:attest:id-token: write',
      'release.yml:attest:attestations: write',
      'release.yml:publish:contents: write',
      'scorecard.yml:analysis:id-token: write',
      'scorecard.yml:analysis:security-events: write'
    ]);
  });

  it('secrets.* are only referenced from jobs in environment: release', () => {
    const offenders: string[] = [];
    for (const f of files) {
      for (const [name, body] of Object.entries(jobsOf(text(f)))) {
        const used = [...body.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]);
        const environment = f === ISSUE_WORKFLOW ? 'pack-bot' : 'release';
        if (used.length && !new RegExp(`^    environment: ${environment}\\s*$`, 'm').test(body)) {
          offenders.push(...used.filter((s) => !SECRET_FINDINGS.includes(s)).map((s) => `${f}:${name}:${s}`));
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('red-team gap B6: SCREENSHOTS_TOKEN is read only inside environment: release', () => {
    const offenders = Object.entries(jobsOf(text('release.yml'))).filter(([, body]) =>
      body.includes('secrets.SCREENSHOTS_TOKEN') && !/^    environment: release\s*$/m.test(body)).map(([n]) => n);
    expect(offenders).toEqual([]);
  });

  it('dependency review runs on pull requests only and allows exactly the licences check-licences.mjs does', () => {
    const job = jobsOf(text('ci.yml'))['dependency-review'];
    expect(job, 'dependency-review job').toBeDefined();
    expect(job).toMatch(/^    if: github\.event_name == 'pull_request'\s*$/m);
    expect(job).toMatch(/fail-on-severity: high/);
    const listed = /allow-licenses: >-\n((?:            .+\n)+)/.exec(job)![1].split(',').map((l) => l.trim()).filter(Boolean);
    // Read as text: the licence screen's screenshots are locked to that script's contents, so it exports nothing for this.
    const allowed = /const ALLOWED = new Set\(\[([^\]]+)\]\)/.exec(readFileSync(join(root, 'scripts/check-licences.mjs'), 'utf8'))![1].match(/'[^']+'/g)!.map((l) => l.slice(1, -1));
    expect(allowed.length).toBeGreaterThan(5);
    expect([...listed].sort()).toEqual([...allowed].sort());
  });

  it('the scanning workflows hold no secret and no environment; scorecard publishes its result', () => {
    for (const f of ['codeql.yml', 'scorecard.yml']) {
      expect(uncommented(text(f)), f).not.toMatch(/secrets\.|environment:/);
    }
    expect(triggers(text('codeql.yml'))).toMatch(/pull_request:[\s\S]*push:[\s\S]*schedule:/);
    expect(triggers(text('scorecard.yml'))).not.toMatch(/pull_request/);
    expect(uncommented(text('scorecard.yml'))).toMatch(/publish_results: true/);
  });

  it('ci.yml references no secret at all (it runs for fork pull requests)', () => {
    expect(text('ci.yml')).not.toMatch(/secrets\./);
    expect(text('guard-recovery-proof.yml')).not.toMatch(/secrets\./);
  });

  it('sign and publish check out no repository code and run no npm or node', () => {
    const jobs = jobsOf(text('release.yml'));
    for (const name of ['sign', 'publish']) {
      expect(jobs[name], name).toBeDefined();
      expect(jobs[name], name).not.toMatch(/actions\/checkout|actions\/setup-node|\bnpm\b|\bnpx\b|\bnode\b/);
      expect(jobs[name], name).toMatch(/^    environment: release\s*$/m);
    }
  });

  it('red-team E3: live-integrity.yml runs only on a schedule or by hand, with no secret and no environment', () => {
    const source = uncommented(text('live-integrity.yml'));
    expect(triggers(source)).toMatch(/schedule:/);
    expect(triggers(source)).toMatch(/workflow_dispatch:/);
    expect(triggers(source)).not.toMatch(/pull_request|push:/);
    expect(source).not.toMatch(/secrets\.|environment:|contents: write/);
  });

  it('red-team C2: rebuild-web, rebuild-android and verify-web hold no secret, no environment and no cache', () => {
    const jobs = jobsOf(text('release.yml'));
    for (const name of ['rebuild-web', 'rebuild-android', 'verify-web']) {
      expect(jobs[name], name).toBeDefined();
      expect(uncommented(jobs[name]), name).not.toMatch(/secrets\.|environment:|cache:|actions\/cache|contents: write/);
    }
  });
});
