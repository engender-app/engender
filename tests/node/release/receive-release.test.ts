import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const LIMITS = 'max_upload=$((100 * 1024 * 1024))\nmax_unpacked=$((256 * 1024 * 1024))\nmax_members=10000';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function receiver() {
  const root = mkdtempSync(join(tmpdir(), 'engender-receiver-'));
  roots.push(root);
  const trusted = join(root, 'trusted');
  const demo = join(root, 'demo');
  mkdirSync(trusted);
  mkdirSync(join(demo, 'releases'), { recursive: true });
  const script = readFileSync('deploy/receive-release.sh', 'utf8')
    .replaceAll('/home/journal', root).replaceAll('/srv/engender-demo', demo).replaceAll('/usr/local/lib/engender', trusted)
    // Small limits, so an oversized fixture costs kilobytes rather than the real ones.
    .replace(LIMITS, 'max_upload=4096\nmax_unpacked=16384\nmax_members=100');
  for (const name of ['journal-release.mjs', 'app-version.mjs']) {
    writeFileSync(join(trusted, name), readFileSync(`scripts/${name}`, 'utf8').replaceAll('/home/journal', root));
  }
  const run = (kind = 'valid', digestOf: 'archive' | 'other' | 'none' = 'archive', { mode = '', version = '1.2.3' } = {}) => {
    const archive = execFileSync('python3', ['-c', `
import gzip, io, json, os, sys, tarfile
kind = sys.argv[1]
files = {
    'index.html': 'release document',
    'service-worker.js': '// worker',
    '_app/version.json': '{"version":"fixture"}',
    'release.json': json.dumps({'version':sys.argv[2],'buildId':'fixture','schemaMax':3})
}
if kind == 'code':
    files['scripts/journal-release.mjs'] = 'process.exit(0)'
if kind == 'traversal':
    files['../../escaped'] = 'escaped'
if kind == 'incomplete':
    del files['index.html']
if kind == 'oversized-upload':
    # Random bytes do not compress, so the upload itself passes the limit.
    files['fonts/noise.bin'] = os.urandom(8192)
if kind == 'oversized-unpacked':
    # Zeros compress to almost nothing: a small upload that unpacks past the limit.
    files['fonts/zeros.bin'] = bytes(65536)
if kind == 'too-many-members':
    # Empty files cost no bytes but each takes an inode and a block on the host.
    for i in range(200):
        files[f'fonts/empty-{i}'] = b''
# gzip writes the time into its header unless told otherwise, and an upload
# repeated in another second would then name a different release directory.
with gzip.GzipFile(fileobj=sys.stdout.buffer, mode='wb', mtime=0) as gz, tarfile.open(fileobj=gz, mode='w|') as archive:
    for name, text in files.items():
        data = text if isinstance(text, bytes) else text.encode()
        member = tarfile.TarInfo(name if kind == 'traversal' else './' + name)
        member.size = len(data)
        member.mode = 0o644
        archive.addfile(member, io.BytesIO(data))
    if kind in ['symlink', 'hardlink']:
        member = tarfile.TarInfo('escape')
        member.type = tarfile.SYMTYPE if kind == 'symlink' else tarfile.LNKTYPE
        member.linkname = '/tmp/escape'
        archive.addfile(member)
`, kind, version]);
    const digest = createHash('sha256').update(digestOf === 'other' ? 'something else' : archive).digest('hex');
    const env = digestOf === 'none' ? { ...process.env } : { ...process.env, SSH_ORIGINAL_COMMAND: `${mode}sha256:${digest}` };
    return spawnSync('bash', ['-c', script], { input: archive, encoding: 'utf8', env });
  };
  return { root, demo, run };
}

describe('trusted deployment receiver', () => {
  it('deploys using installed code and accepts an identical retry without replacing current', () => {
    const { root, run } = receiver();
    const first = run();
    expect(first.status, first.stderr).toBe(0);
    const target = readlinkSync(join(root, 'current'));
    const retry = run();
    expect(retry.status, retry.stderr).toBe(0);
    expect(retry.stdout).toContain('Release already active');
    expect(readlinkSync(join(root, 'current'))).toBe(target);
  });

  it.each(['code', 'traversal', 'symlink', 'hardlink', 'incomplete'])('rejects %s without switching the active release', (kind) => {
    const { root, run } = receiver();
    expect(run().status).toBe(0);
    const target = readlinkSync(join(root, 'current'));
    const rejected = run(kind);
    expect(rejected.status).not.toBe(0);
    if (kind === 'code') expect(rejected.stderr).toContain('only the web bundle');
    expect(readlinkSync(join(root, 'current'))).toBe(target);
    expect(existsSync(join(root, 'escaped'))).toBe(false);
  });

  it('carries the size limits the tests shrink', () => {
    expect(readFileSync('deploy/receive-release.sh', 'utf8')).toContain(LIMITS);
  });

  it.each([
    ['oversized-upload', 'upload is larger than'],
    ['oversized-unpacked', 'unpacks to more than'],
    ['too-many-members', 'more than 100 entries'],
  ])('refuses an %s archive without switching the active release', (kind, message) => {
    const { root, run } = receiver();
    expect(run().status).toBe(0);
    const target = readlinkSync(join(root, 'current'));
    const rejected = run(kind);
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain(message);
    expect(readlinkSync(join(root, 'current'))).toBe(target);
    expect(readdirSync(root).filter((name) => name.startsWith('.incoming-'))).toEqual([]);
  });

  it.each(['other', 'none'] as const)('refuses an archive whose digest is %s than the one passed with the upload, without switching', (digestOf) => {
    const { root, run } = receiver();
    expect(run().status).toBe(0);
    const target = readlinkSync(join(root, 'current'));
    const rejected = run('valid', digestOf);
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain('digest');
    expect(readlinkSync(join(root, 'current'))).toBe(target);
  });
});

describe('trusted deployment receiver, demo mode', () => {
  const demoRun = (run: ReturnType<typeof receiver>['run'], version = '1.2.3', kind = 'valid', digestOf: 'archive' | 'other' | 'none' = 'archive') =>
    run(kind, digestOf, { mode: 'demo ', version });
  const releases = (demo: string) => readdirSync(join(demo, 'releases')).sort();

  it('installs under the version and digest, switches current, and leaves the Journal alone', () => {
    const { root, demo, run } = receiver();
    const result = demoRun(run);
    expect(result.status, result.stderr).toBe(0);
    const target = readlinkSync(join(demo, 'current'));
    expect(target).toMatch(/releases\/1\.2\.3-[0-9a-f]{12}$/);
    expect(readFileSync(join(target, 'index.html'), 'utf8')).toBe('release document');
    expect(existsSync(join(root, 'current'))).toBe(false);
    expect(existsSync(join(root, 'releases'))).toBe(false);
  });

  it('accepts an identical retry as already active, without a second release directory', () => {
    const { demo, run } = receiver();
    expect(demoRun(run).status).toBe(0);
    const target = readlinkSync(join(demo, 'current'));
    const retry = demoRun(run);
    expect(retry.status, retry.stderr).toBe(0);
    expect(retry.stdout).toContain('Release already active');
    expect(readlinkSync(join(demo, 'current'))).toBe(target);
    expect(releases(demo)).toHaveLength(1);
  });

  it('keeps the current and the previous release and deletes older ones', () => {
    const { demo, run } = receiver();
    for (const version of ['1.2.1', '1.2.2', '1.2.3']) expect(demoRun(run, version).status).toBe(0);
    expect(releases(demo).map((name) => name.replace(/-.*/, ''))).toEqual(['1.2.2', '1.2.3']);
    expect(readlinkSync(join(demo, 'current'))).toContain('1.2.3-');
  });

  it('switches to a release a failed switch left behind, on a rerun of the same upload', () => {
    const { demo, run } = receiver();
    expect(demoRun(run, '1.2.3').status).toBe(0);
    const first = readlinkSync(join(demo, 'current'));
    expect(demoRun(run, '1.2.4').status).toBe(0);
    const second = readlinkSync(join(demo, 'current'));
    // The directory landed but the switch did not: current still names 1.2.3.
    symlinkSync(first, join(demo, 'next'));
    renameSync(join(demo, 'next'), join(demo, 'current'));
    const again = demoRun(run, '1.2.4');
    expect(again.status, again.stderr).toBe(0);
    expect(readlinkSync(join(demo, 'current'))).toBe(second);
    expect(releases(demo)).toHaveLength(2);
  });

  it.each(['code', 'traversal', 'symlink', 'hardlink', 'incomplete'])('rejects %s without switching', (kind) => {
    const { root, demo, run } = receiver();
    expect(demoRun(run).status).toBe(0);
    const target = readlinkSync(join(demo, 'current'));
    expect(demoRun(run, '1.2.4', kind).status).not.toBe(0);
    expect(readlinkSync(join(demo, 'current'))).toBe(target);
    expect(releases(demo)).toHaveLength(1);
    expect(existsSync(join(root, 'escaped'))).toBe(false);
  });

  it.each(['other', 'none'] as const)('refuses a digest that is %s than the upload', (digestOf) => {
    const { demo, run } = receiver();
    const rejected = demoRun(run, '1.2.3', 'valid', digestOf);
    expect(rejected.status).not.toBe(0);
    expect(rejected.stderr).toContain('digest');
    expect(existsSync(join(demo, 'current'))).toBe(false);
  });

  it('refuses a version that is not a plain release number', () => {
    const { demo, run } = receiver();
    expect(demoRun(run, '../../x').status).not.toBe(0);
    expect(existsSync(join(demo, 'current'))).toBe(false);
  });

  it('refuses any other command word', () => {
    const { run } = receiver();
    const rejected = run('valid', 'archive', { mode: 'staging ' });
    expect(rejected.status).not.toBe(0);
  });
});
