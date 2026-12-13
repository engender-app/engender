import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { reproCommand } from '../../../scripts/check-process.mjs';
import { createFailureCapture } from '../../browser-harness.mjs';
import { guardReproCommand } from '../../run-guards.mjs';

const workflow = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const jobs = Object.fromEntries(workflow.split(/^  (?=[a-z-]+:\n)/m).slice(1).map((body) => [body.split(':')[0], body]));

describe('repro commands', () => {
  it('prints a check with its environment and working directory', () => {
    expect(reproCommand({ command: 'npm', args: ['test', '--', '--maxWorkers=2'], env: { TZ: 'UTC' } })).toBe('TZ=UTC npm test -- --maxWorkers=2');
    expect(reproCommand({ command: './gradlew', args: [':app:assembleDebug'], cwd: 'android' })).toBe('cd android && ./gradlew :app:assembleDebug');
  });

  it('prints the build a built-tier guard needs, and none for a dev guard', () => {
    expect(guardReproCommand({ name: 'a', tier: 'dev', holds: '' })).toBe('node tests/guards/a.mjs');
    expect(guardReproCommand({ name: 'b', tier: 'built', holds: '', args: ['--x'] })).toBe('VITE_DEMO=1 npm run build && node tests/guards/b.mjs --x');
    expect(guardReproCommand({ name: 'c', tier: 'built', holds: '', build: 'production' })).toBe('VITE_DEMO=0 npm run build && node tests/guards/c.mjs');
  });
});

describe('failure screenshots', () => {
  const page = () => ({ screenshot: vi.fn(async (_options: { path: string }) => {}) });
  const browserOf = (pages: unknown[]) => ({ contexts: () => [{ pages: () => pages }], close: vi.fn(async () => {}) });

  it('does nothing without a directory', () => {
    const p = page();
    const { watch, capture } = createFailureCapture({});
    watch(browserOf([p]));
    capture('x');
    expect(p.screenshot).not.toHaveBeenCalled();
  });

  it('shoots each open page of a watched browser, named by the check, up to the cap', () => {
    const p = page();
    const { watch, capture } = createFailureCapture({ dir: '/tmp/shots', max: 2, script: 'probe' });
    watch(browserOf([p]));
    capture('first check/failed');
    capture('second');
    capture('third');
    expect(p.screenshot).toHaveBeenCalledTimes(2);
    expect(p.screenshot.mock.calls[0][0].path).toBe('/tmp/shots/probe-1-first-check-failed.png');
  });

  it('holds a browser close until the shots have finished', async () => {
    let finish = () => {};
    const p = { screenshot: vi.fn(() => new Promise<void>((resolve) => { finish = resolve; })) };
    const browser = browserOf([p]);
    const close = browser.close;
    const { watch, capture } = createFailureCapture({ dir: '/tmp/shots' });
    watch(browser);
    capture('x');
    const closing = browser.close();
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
    finish();
    await closing;
    expect(close).toHaveBeenCalledOnce();
  });
});

describe('ci.yml diagnostics', () => {
  const browserJobs = ['browser', 'guards', 'benchmark'];

  it.each(browserJobs)('%s restores Chromium from a cache keyed by the playwright-core version before installing it', (name) => {
    const job = jobs[name];
    expect(job).toMatch(/path: ~\/\.cache\/ms-playwright\n\s+key: playwright-\$\{\{ runner\.os \}\}-\$\{\{ steps\.playwright\.outputs\.version \}\}/);
    expect(job.indexOf('ms-playwright')).toBeLessThan(job.indexOf('playwright-core install'));
    expect(job).toContain("require('playwright-core/package.json').version");
  });

  it.each(browserJobs)('%s turns on failure screenshots inside the folder its logs artifact uploads', (name) => {
    expect(jobs[name]).toContain('ENGENDER_FAILURE_SCREENSHOTS: ${{ github.workspace }}/ci-logs/failure-screenshots');
  });

  it('the browser job prints the local command for a failed check', () => {
    expect(jobs.browser).toMatch(/Run \$\{\{ matrix\.name \}\} locally: .*node \$\{\{ matrix\.entry \}\} \$\{\{ matrix\.args \}\}/);
    expect(jobs.browser).toMatch(/steps\.browser-check\.outcome == 'failure'/);
  });

  it('the benchmark job prints the local command for a failed run', () => {
    expect(jobs.benchmark).toMatch(/Run the benchmark locally: .*npm run benchmark:long-journal/);
  });

  it('keeps the required checks and their names', () => {
    expect(workflow).toContain('name: All required checks');
    expect(workflow).toContain('needs: [screenshots, wasm, verified, node, android, browser, guards, benchmark]');
  });
});
