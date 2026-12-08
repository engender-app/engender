import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODE_FILE, checkTarball, compareLive, parseSums } from '../../../scripts/check-live-integrity.mjs';

const run = promisify(execFile);
const script = new URL('../../../scripts/check-live-integrity.mjs', import.meta.url).pathname;
const FILES: Record<string, string> = {
  'index.html': '<!doctype html>',
  'service-worker.js': 'self.skipWaiting()',
  '_app/immutable/chunks/a.js': 'export const a = 1;',
  '_app/immutable/assets/a.css': 'body{}',
  'release.json': '{"version":"9.9.9"}',
  'logo.png': 'not code'
};

let root: string;
let server: Server;
let origin: string;
/** What the "live" origin serves; starts as the bundle and is altered per test. */
let live: Record<string, string>;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'engender-integrity-test-'));
  live = { ...FILES };
  const bundle = join(root, 'bundle');
  for (const [name, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(bundle, name)), { recursive: true });
    writeFileSync(join(bundle, name), body);
  }
  const tarball = join(root, 'engender-web-9.9.9.tar.gz');
  execFileSync('tar', ['-czf', tarball, '-C', bundle, '.']);
  const digest = createHash('sha256').update(readFileSync(tarball)).digest('hex');
  writeFileSync(join(root, 'SHA256SUMS'), `${digest}  engender-web-9.9.9.tar.gz\n`);
  server = createServer((request, response) => {
    const body = live[decodeURIComponent((request.url ?? '').slice(1))];
    response.statusCode = body === undefined ? 404 : 200;
    response.end(body ?? 'missing');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  rmSync(root, { recursive: true, force: true });
});

/** Async: the origin lives in this process, so a blocking spawn would starve it. */
const cli = async () => {
  try {
    const { stdout, stderr } = await run(process.execPath, [script, '--origin', origin, '--tarball', join(root, 'engender-web-9.9.9.tar.gz'), '--sums', join(root, 'SHA256SUMS')]);
    return { status: 0, stdout, stderr };
  } catch (error) {
    const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
    return { status: code, stdout, stderr };
  }
};

describe('live integrity check', () => {
  it('counts code, not images', () => {
    expect(['a.js', 'b.mjs', 'c.css', 'd.html', 'e.wasm', 'f.json', 'g.webmanifest', 'h.svg'].every((f) => CODE_FILE.test(f))).toBe(true);
    expect(['a.png', 'b.woff2', 'c.traineddata', 'LICENSE'].some((f) => CODE_FILE.test(f))).toBe(false);
  });

  it('passes when the origin serves the bundle', async () => {
    const run = await cli();
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('all 5 code files match');
  });

  it('fails and names a file with one byte changed', async () => {
    live['_app/immutable/chunks/a.js'] = 'export const a = 2;';
    const run = await cli();
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('_app/immutable/chunks/a.js: differs from the release');
    expect(run.stderr).not.toContain('index.html');
  });

  it('fails on a file the origin no longer serves', async () => {
    delete live['service-worker.js'];
    const run = await cli();
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('service-worker.js: HTTP 404');
  });

  it('fails when a fetch cannot complete', async () => {
    const result = await compareLive({
      dir: join(root, 'bundle'),
      origin,
      attempts: 1,
      fetchImpl: () => Promise.reject(new Error('connection reset'))
    });
    expect(result.problems).toHaveLength(result.checked);
    expect(result.problems[0]).toContain('fetch failed (connection reset)');
  });

  it('refuses a tarball that SHA256SUMS does not vouch for', () => {
    const sums = parseSums(`${'0'.repeat(64)}  engender-web-9.9.9.tar.gz\n`);
    expect(() => checkTarball('engender-web-9.9.9.tar.gz', join(root, 'engender-web-9.9.9.tar.gz'), sums)).toThrow(/SHA256SUMS says/);
    expect(() => checkTarball('engender-web-9.9.9.tar.gz', join(root, 'engender-web-9.9.9.tar.gz'), new Map())).toThrow(/does not list/);
  });
});
