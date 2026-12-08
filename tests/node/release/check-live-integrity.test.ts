import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CODE_FILE, DEPLOY_WINDOW_MS, checkTarball, compareLive, fetchRelease, liveVersion, parseSums, runCheck } from '../../../scripts/check-live-integrity.mjs';

const execNode = promisify(execFile);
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
    const { stdout, stderr } = await execNode(process.execPath, [script, '--origin', origin, '--tarball', join(root, 'engender-web-9.9.9.tar.gz'), '--sums', join(root, 'SHA256SUMS')]);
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
    const result = await cli();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('all 5 code files match');
  });

  it('fails and names a file with one byte changed', async () => {
    live['_app/immutable/chunks/a.js'] = 'export const a = 2;';
    const result = await cli();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('_app/immutable/chunks/a.js: differs from the release');
    expect(result.stderr).not.toContain('index.html');
  });

  it('fails on a file the origin no longer serves', async () => {
    delete live['service-worker.js'];
    const result = await cli();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('service-worker.js: HTTP 404');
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

describe('which release the live site may run', () => {
  const NOW = Date.parse('2026-12-08T12:00:00Z');
  const ago = (ms: number) => new Date(NOW - ms).toISOString();
  const entry = (tagName: string, publishedAt: string, extra = {}) => ({ tagName, publishedAt, isDraft: false, isPrerelease: false, ...extra });
  const HOUR = 60 * 60 * 1000;
  const releases = (latestAge: number) => [entry('v1.3.2', ago(latestAge)), entry('v1.3.1', ago(latestAge + 24 * HOUR)), entry('v1.3.0', ago(latestAge + 48 * HOUR))];
  const stubs = (list: unknown[], resolve: (tag: string) => unknown = () => ({})) => {
    const calls: string[][] = [];
    const gh = (...args: string[]) => {
      calls.push(args);
      return args[1] === 'list' ? JSON.stringify(list) : '';
    };
    return { calls, options: { repo: 'x/y', work: root, now: NOW, gh, resolve } };
  };

  it('accepts the latest release and downloads its tarball and sums', () => {
    const { calls, options } = stubs(releases(10 * HOUR));
    expect(fetchRelease('1.3.2', options).tarball).toBe(join(root, 'engender-web-1.3.2.tar.gz'));
    expect(calls.at(-1)).toEqual(expect.arrayContaining(['download', 'v1.3.2', 'engender-web-1.3.2.tar.gz', 'SHA256SUMS']));
  });

  it('accepts the previous release while the latest is inside the deploy window', () => {
    expect(() => fetchRelease('1.3.1', stubs(releases(DEPLOY_WINDOW_MS - 60_000)).options)).not.toThrow();
  });

  it('refuses the previous release once the window has passed', () => {
    expect(() => fetchRelease('1.3.1', stubs(releases(DEPLOY_WINDOW_MS + 60_000)).options)).toThrow(/runs v1\.3\.1, but the latest release is v1\.3\.2/);
  });

  it('refuses a release older than the previous one, even inside the window', () => {
    expect(() => fetchRelease('1.3.0', stubs(releases(60_000)).options)).toThrow(/latest release is v1\.3\.2/);
  });

  it('refuses a draft, a prerelease as latest, and an unlisted tag', () => {
    expect(() => fetchRelease('1.3.2', stubs([entry('v1.3.2', ago(HOUR), { isDraft: true })]).options)).toThrow(/not a published release/);
    expect(() => fetchRelease('1.3.9', stubs(releases(HOUR)).options)).toThrow(/not a published release/);
    const withPre = [entry('v1.4.0-rc.1', ago(60_000), { isPrerelease: true }), ...releases(10 * HOUR)];
    expect(() => fetchRelease('1.3.2', stubs(withPre).options)).not.toThrow();
  });

  it('refuses a tag that is not signed or not on main, before asking GitHub anything', () => {
    const refusing = stubs(releases(HOUR), () => {
      throw new Error('v1.3.2 is not releasable. The tag carries no signature.');
    });
    expect(() => fetchRelease('1.3.2', refusing.options)).toThrow(/not releasable/);
    expect(refusing.calls).toEqual([]);
  });

  it('checks again against the new release when the live one changed during a failing run', async () => {
    const versions = ['1.3.1', '1.3.2', '1.3.2'];
    const seen: string[] = [];
    const compares = [{ checked: 5, problems: ['index.html: differs from the release'] }, { checked: 5, problems: [] }];
    const result = await runCheck({
      origin,
      work: root,
      version: async () => versions.shift() as string,
      release: (version) => {
        seen.push(version);
        return { tarball: join(root, 'engender-web-9.9.9.tar.gz'), sums: join(root, 'SHA256SUMS') };
      },
      compare: async () => compares.shift() as { checked: number; problems: string[] }
    });
    expect(seen).toEqual(['1.3.1', '1.3.2']);
    expect(result.ok).toBe(true);
    expect(result.lines[0]).toContain('changed from 1.3.1');
  });

  it('fails without a second look when the live release did not change', async () => {
    const result = await runCheck({
      origin,
      work: root,
      version: async () => '1.3.2',
      release: () => ({ tarball: join(root, 'engender-web-9.9.9.tar.gz'), sums: join(root, 'SHA256SUMS') }),
      compare: async () => ({ checked: 5, problems: ['index.html: differs from the release'] })
    });
    expect(result.ok).toBe(false);
    expect(result.lines.join('\n')).toContain('index.html: differs from the release');
  });

  it('does not follow a redirect for release.json', async () => {
    const asked: RequestInit[] = [];
    const redirect = async (_url: unknown, init?: RequestInit) => {
      asked.push(init ?? {});
      return new Response(null, { status: 302, headers: { location: 'https://evil.example/release.json' } });
    };
    await expect(liveVersion(origin, redirect as typeof fetch)).rejects.toThrow(/HTTP 302/);
    expect(asked[0].redirect).toBe('manual');
  });
});
