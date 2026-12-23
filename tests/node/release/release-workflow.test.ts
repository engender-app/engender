import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../../.github/workflows/release.yml', import.meta.url), 'utf8');

function replayPublish(version: string): string[] {
  const step = workflow.split('      - name: Publish\n')[1];
  // The run block is every line indented past the step's own keys.
  const lines = step.split('        run: |\n')[1].split('\n');
  const script = lines.slice(0, lines.findIndex((line) => line !== '' && !line.startsWith(' '.repeat(10)))).map((line) => line.slice(10)).join('\n');
  const root = mkdtempSync(join(tmpdir(), 'engender-publish-test-'));
  try {
    mkdirSync(join(root, 'dist/release'), { recursive: true });
    writeFileSync(join(root, 'dist/release-notes.md'), 'Synthetic release notes\n');
    writeFileSync(join(root, 'dist/release/SHA256SUMS'), 'synthetic checksums\n');
    const recorder = join(root, 'gh');
    writeFileSync(recorder, '#!/bin/sh\nprintf "%s\\0" "$@"\n');
    chmodSync(recorder, 0o755);
    const output = execFileSync('bash', ['--noprofile', '--norc', '-e', '-u', '-o', 'pipefail', '-c', script], {
      cwd: root,
      env: { PATH: `${root}:/usr/bin:/bin`, RELEASE_TAG: `v${version}`, ENGENDER_VERSION: version },
      encoding: 'utf8'
    });
    return output.split('\0').slice(0, -1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('release publication contract', () => {
  it("hands the build's R8 mapping to the release, before its checksums are written", () => {
    const build = workflow.split('\n  build:\n')[1].split('\n  sign:\n')[0];
    expect(build).toContain('cp android/app/build/outputs/mapping/release/mapping.txt dist/unsigned/');
    const pack = workflow.split('\n  package:\n')[1].split('\n  publish:\n')[0];
    const copied = pack.indexOf('cp unsigned/mapping.txt "dist/release/engender-android-mapping-$ENGENDER_VERSION.txt"');
    expect(copied).toBeGreaterThan(-1);
    expect(copied).toBeLessThan(pack.indexOf('node scripts/package-release.mjs'));
  });

  it('gates publication on CI alone, with no candidate evidence record', () => {
    expect(workflow).not.toContain('check-progressive-release.mjs');
    const build = workflow.slice(workflow.indexOf('\n  build:'), workflow.indexOf('\n  sign:'));
    expect(build).toContain('needs: [resolve, checks]');
  });

  it('warns about reviewed content past its limit before anything is built or published', () => {
    const check = workflow.indexOf('node scripts/check-reviewed-content.mjs');
    expect(check).toBeGreaterThan(workflow.indexOf('- run: npm ci'));
    expect(check).toBeLessThan(workflow.indexOf('- name: Build unsigned Android release artifacts'));
    const step = workflow.slice(workflow.lastIndexOf('\n      - ', check), workflow.indexOf('\n      - ', check));
    const compile = step.indexOf('node scripts/paraglide.mjs');
    const sync = step.indexOf('svelte-kit sync');
    expect(compile).toBeGreaterThanOrEqual(0);
    expect(sync).toBeGreaterThan(compile);
    expect(step.indexOf('node scripts/check-reviewed-content.mjs')).toBeGreaterThan(sync);
    expect(step).not.toContain('if:');
  });

  it('deploys stable web releases only after publication, with isolated credentials and serialized switches', () => {
    const deploy = workflow.slice(workflow.indexOf('\n  deploy-web:'), workflow.indexOf('\n  deploy-demo:'));
    expect(deploy).toContain('needs: [resolve, package, rebuild-web, verify-web, publish]');
    expect(deploy).toContain("if: ${{ !contains(inputs.tag, '-') }}");
    expect(deploy).toContain('environment: release');
    expect(deploy).toContain('group: journal-production');
    expect(deploy).toContain('cancel-in-progress: false');
    expect(deploy).toContain('contents: read');
    expect(deploy).toContain('bash scripts/deploy-web.sh');
    // The bytes and their digest come from this run, never from a release asset.
    expect(deploy).toContain('WEB_SHA256: ${{ needs.package.outputs.web_sha256 }}');
    expect(deploy).toContain('name: release');
    expect(deploy).not.toMatch(/gh release|SHA256SUMS|GH_TOKEN/);
    expect(deploy).not.toMatch(/WEB_SHA256: \$\{\{ (?!needs\.package\.outputs\.)/);
    expect(deploy).not.toContain('continue-on-error:');
    const pkg = workflow.slice(workflow.indexOf('\n  package:'), workflow.indexOf('\n  publish:'));
    expect(pkg).toContain('web_sha256: ${{ steps.web.outputs.web_sha256 }}');
    expect(workflow.slice(0, workflow.indexOf('\n  deploy-web:'))).not.toContain('secrets.VPS_');
  });

  describe('independent web rebuild (red-team C2)', () => {
    const job = (name: string) => {
      const start = workflow.indexOf(`\n  ${name}:`);
      expect(start, `job ${name}`).toBeGreaterThan(-1);
      const next = workflow.slice(start + 1).search(/\n  [a-z][a-z-]*:\n/);
      return next === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
    };
    const rebuild = job('rebuild-web').replace(/^\s*#.*$/gm, ''); // comments may name what the job lacks

    it('shares nothing with package: no secret, no environment, no cache, no artifact, no other build job', () => {
      expect(rebuild).toContain('needs: resolve\n');
      expect(rebuild).toContain('ref: ${{ needs.resolve.outputs.sha }}');
      expect(rebuild).not.toMatch(/environment:|secrets\.|cache:|actions\/cache|download-artifact|upload-artifact|\.\/\.github\/actions/);
      expect(rebuild).toMatch(/permissions:\n      contents: read\n/);
      expect(rebuild).toContain('node scripts/wasm.mjs build');
      expect(rebuild).toContain('- run: npm ci');
    });

    it('packs the web bundle through the same script package uses, and the demo through the same packer as build-demo', () => {
      expect(rebuild).toContain('node scripts/package-release.mjs --web-only');
      expect(rebuild).toContain('bash scripts/pack-bundle.sh build "dist/demo/engender-demo-$ENGENDER_VERSION.tar.gz"');
      expect(rebuild).toContain('npm run build:demo-hosting');
      expect(rebuild).toContain('web_sha256: ${{ steps.web.outputs.web_sha256 }}');
      expect(rebuild).toContain('demo_sha256: ${{ steps.demo.outputs.demo_sha256 }}');
      const packer = readFileSync(new URL('../../../scripts/pack-bundle.sh', import.meta.url), 'utf8');
      expect(packer).toContain('--sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 --format=gnu');
      const packageRelease = readFileSync(new URL('../../../scripts/package-release.mjs', import.meta.url), 'utf8');
      expect(packageRelease).not.toContain('tar --create');
      expect(packageRelease.match(/scripts\/pack-bundle\.sh/g)).toHaveLength(2);
    });

    it('gates publication and the deploy on the two web digests agreeing', () => {
      const verify = job('verify-web');
      expect(verify).toContain('needs: [package, rebuild-web]');
      expect(verify).toContain('PACKAGE_SHA256: ${{ needs.package.outputs.web_sha256 }}');
      expect(verify).toContain('REBUILD_SHA256: ${{ needs.rebuild-web.outputs.web_sha256 }}');
      expect(verify).toContain("bash scripts/require-same-digest.sh 'web bundle' \"$PACKAGE_SHA256\" \"$REBUILD_SHA256\"");
      expect(verify).not.toMatch(/environment:|secrets\./);
      expect(needsOf(job('publish'))).toContain('verify-web');
      const deploy = job('deploy-web');
      expect(deploy).toContain("bash scripts/require-same-digest.sh 'web bundle' \"$PACKAGE_SHA256\" \"$REBUILD_SHA256\"");
      expect(deploy.indexOf('require-same-digest.sh')).toBeLessThan(deploy.indexOf('scripts/deploy-web.sh'));
      expect(job('deploy-demo')).toContain("bash scripts/require-same-digest.sh 'demo bundle'");
      expect(job('deploy-demo')).toContain('REBUILD_SHA256: ${{ needs.rebuild-web.outputs.demo_sha256 }}');
    });
  });

  describe('live smoke after the deploys', () => {
    const smoke = workflow.slice(workflow.indexOf('\n  smoke-live:'));

    it('runs after both deploys, holds no secret, and never rolls back', () => {
      expect(needsOf(smoke)).toEqual(expect.arrayContaining(['deploy-web', 'deploy-demo']));
      expect(smoke).toContain("needs.deploy-web.result == 'success'");
      expect(smoke).not.toMatch(/environment:|secrets\.|cache:|rollback --previous[^'\n]*&&|journal-release\.mjs rollback[^'\n]*;/);
      expect(smoke).toContain('node scripts/smoke-live.mjs https://journal.engender.app');
      expect(smoke).toContain('node scripts/smoke-live.mjs https://demo.engender.app');
    });

    it('checks the demo only when the demo was deployed', () => {
      expect(smoke.split('- name: Boot the demo\n')[1]).toContain("needs.deploy-demo.result == 'success'");
    });
  });

  describe('a failed Google Play upload', () => {
    const upload = workflow.split('      - name: Upload App Bundle to Google Play closed testing\n')[1].split('\n      - name: Report a failed Google Play upload\n')[0];
    const report = workflow.split('      - name: Report a failed Google Play upload\n')[1].split('\n\n  build-demo:')[0];

    it('still does not block the release, and the next step fires only when it failed', () => {
      expect(upload).toContain('id: play');
      expect(upload).toContain('continue-on-error: true');
      expect(report).toContain("if: steps.play.outcome == 'failure'");
    });

    it('prints an error annotation and a job summary line naming the AAB', () => {
      const lines = report.split('        run: |\n')[1].split('\n').map((line) => line.slice(10)).join('\n');
      const root = mkdtempSync(join(tmpdir(), 'engender-play-report-'));
      try {
        const summary = join(root, 'summary.md');
        const output = execFileSync('bash', ['--noprofile', '--norc', '-e', '-u', '-o', 'pipefail', '-c', lines], {
          env: { PATH: '/usr/bin:/bin', ENGENDER_VERSION: '1.5.0', GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8'
        });
        expect(output).toMatch(/^::error title=Google Play upload failed::.*engender-android-release-1\.5\.0\.aab was not uploaded/m);
        const text = readFileSync(summary, 'utf8');
        expect(text).toContain('Google Play upload failed');
        expect(text).toContain('`engender-android-release-1.5.0.aab` was **not uploaded**');
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });

  describe('independent Android rebuild', () => {
    const job = (name: string) => {
      const start = workflow.indexOf(`\n  ${name}:`);
      expect(start, `job ${name}`).toBeGreaterThan(-1);
      const next = workflow.slice(start + 1).search(/\n  [a-z][a-z-]*:\n/);
      return next === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
    };
    const rebuild = () => job('rebuild-android').replace(/^\s*#.*$/gm, '');

    it('shares nothing with build: no secret, no environment, no cache, no artifact, no shared action', () => {
      expect(rebuild()).toContain('ref: ${{ needs.resolve.outputs.sha }}');
      expect(rebuild()).not.toMatch(/environment:|secrets\.|cache:|actions\/cache|download-artifact|upload-artifact|\.\/\.github\/actions/);
      expect(rebuild()).toMatch(/permissions:\n      contents: read\n/);
      expect(rebuild()).toContain('node scripts/wasm.mjs build');
      expect(rebuild()).toContain('- run: npm ci');
      expect(rebuild()).toContain('./gradlew :app:assembleRelease');
      expect(rebuild()).toContain('apk_sha256: ${{ steps.digest.outputs.apk_sha256 }}');
    });

    it('is a precondition of sign, which refuses before the key is touched unless both APK digests match', () => {
      const sign = job('sign');
      expect(needsOf(sign)).toContain('rebuild-android');
      expect(sign).toContain('REBUILD_APK_SHA256: ${{ needs.rebuild-android.outputs.apk_sha256 }}');
      const compare = sign.indexOf('"$UNSIGNED_APK_SHA256" != "$REBUILD_APK_SHA256"');
      expect(compare).toBeGreaterThan(-1);
      expect(sign.slice(compare, compare + 400)).toContain('exit 1');
      expect(compare).toBeLessThan(sign.indexOf('ANDROID_KEYSTORE_BASE64'));
    });
  });

  describe('public demo', () => {
    // One job: from its header to the next job's header, whatever job that is.
    const jobText = (name: string) => {
      const start = workflow.indexOf(`\n  ${name}:`);
      expect(start, `job ${name}`).toBeGreaterThan(-1);
      const next = workflow.slice(start + 1).search(/\n  [a-z][a-z-]*:\n/);
      return next === -1 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
    };
    const build = jobText('build-demo');
    const deploy = jobText('deploy-demo');

    it('builds the demo from the tagged commit for stable tags only, with no secret and no environment', () => {
      expect(build).toContain('needs: [resolve, checks]');
      expect(build).toContain("if: ${{ !contains(inputs.tag, '-') }}");
      expect(build).toContain('ref: ${{ needs.resolve.outputs.sha }}');
      expect(build).not.toMatch(/environment:|secrets\./);
      expect(build).toContain('contents: read');
      expect(build).toContain('npm ci');
      expect(build).toContain('npm run build:demo-hosting');
      expect(build).toContain('npx playwright-core install --with-deps chromium');
      expect(build.indexOf('npm run build:demo-hosting')).toBeLessThan(build.indexOf('node tests/guards/public-demo-check.mjs'));
      expect(build.indexOf('node tests/guards/public-demo-check.mjs')).toBeLessThan(build.indexOf('scripts/pack-bundle.sh'));
    });

    it('packs the build like the web bundle, records the digest as an output and uploads it', () => {
      expect(build).toContain('engender-demo-$ENGENDER_VERSION.tar.gz');
      expect(build).toContain('bash scripts/pack-bundle.sh build "dist/demo/engender-demo-$ENGENDER_VERSION.tar.gz"');
      expect(build).toContain('demo_sha256: ${{ steps.demo.outputs.demo_sha256 }}');
      expect(build).toContain('upload-artifact');
      expect(build).toContain('name: demo');
    });

    it('deploys after the Journal, from this run\'s artifact and digest, with the same environment and its own lock', () => {
      expect(deploy).toContain('needs: [resolve, build-demo, rebuild-web, deploy-web]');
      expect(deploy).toContain("if: ${{ !contains(inputs.tag, '-') }}");
      expect(deploy).toContain('environment: release');
      expect(deploy).toContain('group: demo-production');
      expect(deploy).not.toContain('journal-production');
      expect(deploy).toContain('cancel-in-progress: false');
      expect(deploy).toContain('DEMO_SHA256: ${{ needs.build-demo.outputs.demo_sha256 }}');
      expect(deploy).toContain('name: demo');
      expect(deploy).toContain('bash scripts/deploy-web.sh --demo "dist/engender-demo-$ENGENDER_VERSION.tar.gz" "$DEMO_SHA256"');
      expect(deploy).not.toMatch(/gh release|SHA256SUMS|GH_TOKEN|continue-on-error:/);
      expect(deploy).not.toMatch(/DEMO_SHA256: \$\{\{ (?!needs\.build-demo\.outputs\.)/);
      for (const name of ['VPS_HOST', 'VPS_PORT', 'VPS_USER', 'VPS_DEPLOY_KEY', 'VPS_KNOWN_HOSTS']) {
        expect(deploy).toContain(`${name}: \${{ secrets.${name} }}`);
      }
      expect(workflow.slice(0, workflow.indexOf('\n  deploy-web:'))).not.toContain('secrets.VPS_');
    });
  });

  it.each(['1.0.0-rc.1', '1.0.0-beta.2', '1.0.0-preview.7', '1.0.0-0'])('excludes %s from stable release discovery', (version) => {
    const args = replayPublish(version);
    expect(args.slice(0, 3)).toEqual(['release', 'create', `v${version}`]);
    expect(args).toContain('--prerelease');
    expect(args).toContain('--latest=false');
    expect(args).toContain('dist/release/SHA256SUMS');
  });

  it('keeps stable publication ordinary with default Latest behavior', () => {
    expect(replayPublish('1.0.0')).toEqual([
      'release', 'create', 'v1.0.0', '--verify-tag', '--title', 'engender 1.0.0',
      '--notes-file', 'dist/release-body.md', 'dist/release/SHA256SUMS'
    ]);
  });

  it('publishes verified GitHub artifacts before an optional Play closed testing release', () => {
    const github = workflow.indexOf('gh release create');
    const play = workflow.indexOf('- name: Upload App Bundle to Google Play closed testing');
    const verify = workflow.indexOf('node scripts/check-release-artifacts.mjs');
    expect(workflow.indexOf('node scripts/package-release.mjs')).toBeLessThan(verify);
    expect(verify).toBeLessThan(github);
    expect(workflow.indexOf('node scripts/package-release.mjs')).toBeLessThan(github);
    expect(github).toBeGreaterThan(-1);
    expect(play).toBeGreaterThan(github);
    const upload = workflow.slice(play);
    expect(workflow).toContain("PLAY_UPLOAD_ENABLED: ${{ secrets.PLAY_SERVICE_ACCOUNT_JSON != '' }}");
    expect(upload).toContain("if: env.PLAY_UPLOAD_ENABLED == 'true'");
    expect(upload).toContain('continue-on-error: true');
    expect(upload).toContain('track: Dla queerków');
    expect(upload).toContain('status: completed');
  });

  it('keeps signing secrets out of every dependency build and disables persisted credentials', () => {
    expect(workflow).toContain('persist-credentials: false');
    const steps = workflow.split(/\n      - /).slice(1);
    const signing = steps.filter((step) => step.includes('secrets.ANDROID_KEYSTORE_PASSWORD'));
    expect(signing).toHaveLength(1);
    expect(signing[0]).toContain('"$build_tools/apksigner" sign');
    expect(signing[0]).toContain('jarsigner');
    expect(signing[0]).not.toMatch(/npm|npx|gradlew/);
    expect(workflow).not.toContain('ANDROID_REQUIRE_SIGNING=true');
    expect(workflow).not.toMatch(/echo.*ANDROID_KEYSTORE.*GITHUB_ENV/);
    const build = steps.find((step) => step.includes('./gradlew'));
    expect(build).toBeDefined();
    expect(build).not.toContain('secrets.');
    expect(build).toContain('app-release-unsigned.apk');
    // The APK leaves the emulator ABIs out; the App Bundle keeps all four.
    expect(build).toMatch(/gradlew :app:assembleRelease (?![^\n]*engenderAllAbis)/);
    expect(build).toMatch(/gradlew :app:bundleRelease -PengenderAllAbis /);
  });

  it('validates the trigger tag and main ancestry without interpolating the tag into shell code', () => {
    expect(workflow).toContain('RELEASE_TAG: ${{ inputs.tag }}');
    expect(workflow).not.toContain('github.ref_name');
    expect(workflow).toContain('gh release create "$RELEASE_TAG"');
    for (const step of workflow.split(/\n      - /).slice(1)) {
      const script = step.slice(step.indexOf('run:'));
      if (step.includes('run:')) expect(script).not.toContain('${{ github.ref_name }}');
    }
    for (const action of workflow.matchAll(/uses: (actions\/[^@]+)@([^\s]+)/g)) {
      expect(action[2]).toMatch(/^[a-f0-9]{40}$/);
    }
  });
});

const checks = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');

describe('walkthrough CI coverage', () => {
  it('requires every isolated group without cancelling siblings after failure', () => {
    const browser = checks.slice(checks.indexOf('\n  browser:'), checks.indexOf('\n  guards:'));
    for (const group of ['journal', 'setup', 'features', 'actions']) {
      expect(browser).toContain(`name: walkthrough-${group}`);
      expect(browser).toContain(`args: --group ${group}`);
    }
    expect(browser).toContain('fail-fast: false');
    for (const group of ['journal', 'setup', 'features', 'actions']) {
      expect(browser).toMatch(new RegExp(`name: walkthrough-${group}\\n(?: {12}.*\\n)*? {12}bundle: walkthrough\\n`));
    }
    expect(checks).toMatch(/needs: \[screenshots, wasm, verified, builds, node, android, browser, guards, benchmark, webkit\]/);
    expect(checks).toContain("if (!passed(name, job)) failed = true");
    expect(workflow).toContain('uses: ./.github/workflows/ci.yml');
  });
});

describe('checks already passed are not run again', () => {
  const ciJobs = jobsOf(checks);

  it('skips only the test tiers, and only on a reuse the verified job found', () => {
    for (const name of ['builds', 'node', 'android', 'browser', 'guards', 'benchmark', 'webkit']) {
      expect(ciJobs[name], name).toContain("if: needs.verified.outputs.reuse != 'true'");
    }
    // A release installs this run's wasm, so neither it nor the screenshot check is skipped.
    expect(ciJobs.wasm).not.toContain('needs.verified');
    expect(ciJobs.screenshots).not.toContain('needs.verified');
    expect(ciJobs.results).toContain("job.result === 'skipped' &&\n            (process.env.REUSE === 'true' ||");
  });

  it('trusts a release commit only to a passed push to main, and a tree only to this repository', () => {
    expect(ciJobs.verified).toContain('event=push&branch=main&status=success');
    expect(ciJobs.verified).toContain('select(.workflow_run.head_repository_id == .workflow_run.repository_id)');
    expect(ciJobs.verified).toContain('|| found=0');
    expect(jobsOf(workflow).checks).toContain('actions: read');
  });

  it('records a tree only from a pull request that passed every tier', () => {
    expect(ciJobs.results).toContain("if: ${{ github.event_name == 'pull_request' && needs.verified.outputs.translations != 'true' && success() }}");
    expect(ciJobs.results).toContain('name: verified-tree-${{ needs.verified.outputs.tree }}');
  });
});

/* The structure that keeps a release honest. The workflow files are read as text, so these
   helpers slice them by job. */
function jobsOf(text: string): Record<string, string> {
  const body = text.split('\njobs:\n')[1] ?? '';
  const heads = [...body.matchAll(/^  ([a-z][a-z0-9-]*):\n/gm)];
  return Object.fromEntries(
    heads.map((head, i) => [head[1], body.slice(head.index, heads[i + 1]?.index ?? body.length)])
  );
}

const jobs = jobsOf(workflow);

/** Job names this job waits for, directly. */
function needsOf(job: string): string[] {
  const line = /^    needs: (.+)$/m.exec(job)?.[1] ?? '';
  return line.replace(/[[\]]/g, '').split(',').map((name) => name.trim()).filter(Boolean);
}

describe('release trigger', () => {
  it('runs only from workflow_dispatch, so the workflow file is the default branch\'s', () => {
    const on = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
    expect(on).toContain('workflow_dispatch:');
    expect(on).toContain('tag:');
    expect(on).not.toMatch(/\bpush:|\btags:|pull_request|schedule:|workflow_call:/);
  });

  it('refuses to start anywhere but the default branch, before anything else', () => {
    expect(jobs.resolve).toContain("if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)");
    expect(jobs.resolve).not.toMatch(/^    needs:/m);
    expect(jobs.resolve).not.toContain('environment:');
  });

  it('puts every other job behind the tag verification', () => {
    const reaches = (name: string, seen = new Set<string>()): boolean => {
      if (name === 'resolve') return true;
      if (seen.has(name)) return false;
      seen.add(name);
      return needsOf(jobs[name] ?? '').some((n) => reaches(n, seen));
    };
    for (const name of Object.keys(jobs)) expect(reaches(name), name).toBe(true);
  });

  it('verifies the tag with the default branch\'s own script, never one from the tagged commit', () => {
    expect(jobs.resolve).toContain('node scripts/resolve-release-tag.mjs "$RELEASE_TAG"');
    expect(jobs.resolve).toContain('RELEASE_TAG: ${{ inputs.tag }}');
    // The checkout is the dispatch ref (the default branch): no `ref:` pointing at the tag.
    expect(jobs.resolve).not.toMatch(/^\s+ref:/m);
    expect(jobs.resolve).not.toContain('npm');
  });

  it('builds the commit the tag names, tested by the same checks as a pull request', () => {
    expect(jobs.checks).toContain('uses: ./.github/workflows/ci.yml');
    expect(jobs.checks).toContain('ref: ${{ needs.resolve.outputs.sha }}');
    expect(jobs.build).toContain('ref: ${{ needs.resolve.outputs.sha }}');
    expect(jobs.package).toContain('ref: ${{ needs.resolve.outputs.sha }}');
    expect(needsOf(jobs.build)).toContain('checks');
  });
});

describe('the job that holds the signing key', () => {
  const holders = Object.entries(jobs).filter(([, job]) => /secrets\.ANDROID_KEY/.test(job));

  it('is the only job that reads the keystore, and it needs the release environment', () => {
    expect(holders.map(([name]) => name)).toEqual(['sign']);
    expect(jobs.sign).toContain('environment: release');
  });

  it('runs no repository code and installs nothing', () => {
    const job = jobs.sign;
    expect(job).not.toMatch(/\bnpm\b|\bnpx\b|gradlew|\bnode\b|actions\/checkout|actions\/setup-node/);
    expect(job).not.toMatch(/run:.*\bbash scripts\/|\.\/scripts\//);
    expect(job).not.toContain('GITHUB_PATH');
  });

  it('takes the unsigned artifacts by digest from the job that built them', () => {
    expect(jobs.sign).toContain('actions/download-artifact@');
    expect(jobs.sign).toContain('UNSIGNED_APK_SHA256: ${{ needs.build.outputs.apk_sha256 }}');
    expect(jobs.sign).toContain('UNSIGNED_AAB_SHA256: ${{ needs.build.outputs.aab_sha256 }}');
    expect(jobs.sign).toContain('sha256sum -c');
    expect(jobs.sign.indexOf('sha256sum -c')).toBeLessThan(jobs.sign.indexOf('ANDROID_KEYSTORE_BASE64'));
    expect(jobs.build).toMatch(/apk_sha256: \$\{\{ steps\.\w+\.outputs\.apk_sha256 \}\}/);
  });

  it('calls the signing tools by absolute path with a clean PATH', () => {
    const step = jobs.sign.slice(jobs.sign.indexOf('- name: Sign'));
    expect(step).toMatch(/export PATH="\$JAVA_HOME\/bin:\/usr\/bin:\/bin"/);
    for (const tool of ['zipalign', 'apksigner']) expect(step).toContain(`"$build_tools/${tool}"`);
    expect(step).toContain('"$JAVA_HOME/bin/jarsigner"');
    expect(step).not.toMatch(/^\s+(zipalign|apksigner|jarsigner)\b/m);
  });

  it('is the only place a signature is made, and the build job holds no secret at all', () => {
    expect(jobs.build).not.toMatch(/secrets\.|environment:/);
    expect(jobs.package).not.toMatch(/secrets\.|environment:/);
    for (const [name, job] of Object.entries(jobs)) {
      if (name !== 'sign') expect(job, name).not.toMatch(/apksigner sign|jarsigner|zipalign/);
    }
  });

  it('hands signed artifacts on by digest as well', () => {
    expect(jobs.sign).toMatch(/apk_sha256: \$\{\{ steps\.\w+\.outputs\.apk_sha256 \}\}/);
    expect(jobs.package).toContain('SIGNED_APK_SHA256: ${{ needs.sign.outputs.apk_sha256 }}');
    expect(jobs.package).toContain('sha256sum -c');
    expect(jobs.publish).toContain('SIGNED_APK_SHA256: ${{ needs.sign.outputs.apk_sha256 }}');
    expect(jobs.publish).toContain('sha256sum -c');
  });
});

describe('the job that attests build provenance', () => {
  const job = jobs.attest ?? '';
  const code = job.replace(/^\s*#.*$/gm, ''); // comments may name what the job lacks

  it('exists, and runs after the signed files and the web digests are settled', () => {
    expect(job).not.toBe('');
    expect(needsOf(job).sort()).toEqual(['package', 'resolve', 'sign', 'verify-web']);
  });

  it('holds only the three permissions attesting takes, and neither a secret nor an environment', () => {
    expect(code).toMatch(/permissions:\n      id-token: write\n      attestations: write\n      contents: read\n/);
    expect(code).not.toMatch(/environment:|secrets\.|contents: write/);
  });

  it('runs no repository code: no checkout, no install, no script', () => {
    expect(code).not.toMatch(/actions\/checkout|actions\/setup-|\bnpm\b|\bnpx\b|\bnode\b|\.\/\.github\/actions|\bbash scripts\//);
  });

  it('takes the files from the package job and checks them against the recorded digests first', () => {
    expect(code).toContain('name: release');
    expect(code).not.toContain('name: unsigned-android');
    expect(code).toContain('SIGNED_APK_SHA256: ${{ needs.sign.outputs.apk_sha256 }}');
    expect(code).toContain('SIGNED_AAB_SHA256: ${{ needs.sign.outputs.aab_sha256 }}');
    expect(code).toContain('WEB_SHA256: ${{ needs.package.outputs.web_sha256 }}');
    expect(code.indexOf('sha256sum -c')).toBeGreaterThan(-1);
    expect(code.indexOf('sha256sum -c')).toBeLessThan(code.indexOf('attest-build-provenance@'));
  });

  it('attests exactly the APK, the AAB, the web tarball, the wasm build and the SBOM', () => {
    const subjects = code.match(/subject-path: \|\n((?: {12}\S.*\n)+)/)?.[1].trim().split('\n').map((line) => line.trim());
    expect(subjects).toEqual([
      'dist/release/engender-android-release-${{ needs.resolve.outputs.version }}.apk',
      'dist/release/engender-android-release-${{ needs.resolve.outputs.version }}.aab',
      'dist/release/engender-web-${{ needs.resolve.outputs.version }}.tar.gz',
      'dist/release/engender-wasm-*.tar.gz',
      'dist/release/engender-sbom-${{ needs.resolve.outputs.version }}.cdx.json'
    ]);
  });

  it('writes the SBOM before SHA256SUMS does, and the attest job checks its digest', () => {
    const pkg = jobs.package;
    expect(pkg.indexOf('node scripts/make-sbom.mjs')).toBeGreaterThan(-1);
    expect(pkg.indexOf('node scripts/make-sbom.mjs')).toBeLessThan(pkg.indexOf('node scripts/package-release.mjs'));
    expect(pkg).toContain('sbom_sha256=');
    expect(jobs.attest).toContain('SBOM_SHA256: ${{ needs.package.outputs.sbom_sha256 }}');
    expect(jobs.attest.indexOf('"$SBOM_SHA256"')).toBeLessThan(jobs.attest.indexOf('attest-build-provenance@'));
  });

  it('gates publication, so no release goes out without its attestation', () => {
    expect(needsOf(jobs.publish)).toContain('attest');
  });

  it('leaves the signing and publishing jobs with the permissions they had', () => {
    expect(jobs.sign).toMatch(/permissions:\n      contents: read\n/);
    expect(jobs.sign).not.toMatch(/id-token|attestations/);
    expect(jobs.publish).toMatch(/permissions:\n      contents: write\n/);
    expect(jobs.publish).not.toMatch(/id-token|attestations/);
  });
});

describe('pinned actions', () => {
  const files = ['release.yml', 'ci.yml'];
  it.each(files)('pins every non-local action in %s to a full commit SHA', (file) => {
    const text = readFileSync(new URL(`../../../.github/workflows/${file}`, import.meta.url), 'utf8');
    const uses = [...text.matchAll(/^\s*(?:- )?uses: (\S+)(.*)$/gm)].map((m) => ({ ref: m[1], rest: m[2] }));
    expect(uses.length).toBeGreaterThan(0);
    for (const { ref, rest } of uses) {
      if (ref.startsWith('./')) continue;
      expect(ref, ref).toMatch(/^[\w.-]+\/[\w.-]+(\/[\w./-]+)?@[0-9a-f]{40}$/);
      expect(rest, ref).toMatch(/# v?\d/);
    }
  });

  it('covers every local workflow release.yml calls', () => {
    const called = [...workflow.matchAll(/uses: \.\/\.github\/workflows\/(\S+)/g)].map((m) => m[1]);
    expect(called.length).toBeGreaterThan(0);
    for (const name of called) expect(files).toContain(name);
  });
});

describe('one Node version for every build', () => {
  // F-Droid's recipe installs the Node in .nvmrc, so its rebuild of a tag
  // runs the same Node the release workflow ran for that tag.
  it('takes Node from .nvmrc in every workflow, as one exact version of Node 24', () => {
    const directory = new URL('../../../.github/workflows/', import.meta.url);
    for (const name of readdirSync(directory).filter(file => /\.ya?ml$/.test(file))) {
      const text = readFileSync(new URL(name, directory), 'utf8');
      const setups = text.match(/actions\/setup-node@/g)?.length ?? 0;
      const pinned = text.match(/^\s+node-version-file: \.nvmrc$/gm)?.length ?? 0;
      expect({ name, setups, pinned, floating: /^\s+node-version:/m.test(text) })
        .toEqual({ name, setups, pinned: setups, floating: false });
    }
    // README.md asks for Node.js 24; a new major changes both.
    expect(readFileSync(new URL('../../../.nvmrc', import.meta.url), 'utf8')).toMatch(/^24\.\d+\.\d+\n$/);
  });
});

describe('the versionCode F-Droid reads', () => {
  it('builds no release whose tagged tree records another versionCode', () => {
    const step = workflow.split('      - name: Derive Android version values from the same release version\n')[1].split('\n      - name:')[0];
    expect(step).toMatch(/^ +node scripts\/android-version\.mjs "\$ENGENDER_VERSION" --check-file android\/version-code\.txt /m);
  });
});
