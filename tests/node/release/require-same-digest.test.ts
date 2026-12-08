import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const script = new URL('../../../scripts/require-same-digest.sh', import.meta.url).pathname;
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const run = (...args: string[]) => spawnSync('bash', [script, ...args], { encoding: 'utf8' });

describe('require-same-digest.sh', () => {
  const bundle = Buffer.from('a web bundle '.repeat(100));
  const tampered = Buffer.from(bundle);
  tampered[500] ^= 1;

  it('accepts two builds that agree', () => {
    const run1 = run('web bundle', digest(bundle), digest(bundle));
    expect(run1.status).toBe(0);
    expect(run1.stdout).toContain(digest(bundle));
  });

  it('refuses when one byte of one bundle differs, and says so', () => {
    const refused = run('web bundle', digest(bundle), digest(tampered));
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('The two independent builds of the web bundle differ');
    expect(refused.stderr).toContain(digest(bundle));
    expect(refused.stderr).toContain(digest(tampered));
  });

  it.each([['', digest(bundle)], [digest(bundle), 'not-a-digest'], ['', '']])('refuses a missing or malformed digest (%j, %j)', (a, b) => {
    expect(run('web bundle', a, b).status).toBe(1);
  });
});
