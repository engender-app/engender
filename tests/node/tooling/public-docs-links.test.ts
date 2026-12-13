import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tracked = new Set(
  execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
);
const read = (file: string) => readFileSync(join(root, file), 'utf8');

/** Relative targets of inline markdown links and images, minus anchors. */
function relativeLinks(file: string) {
  const targets = [...read(file).matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
  return targets
    .filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('#'))
    .map((target) => normalize(join(dirname(file), target.split('#')[0])));
}

const PUBLIC_DOCS = ['README.md', 'SECURITY.md', 'VERIFY.md'];

it('has a verify page that the README and SECURITY.md point to', () => {
  expect(existsSync(join(root, 'VERIFY.md'))).toBe(true);
  expect(relativeLinks('README.md')).toContain('VERIFY.md');
  expect(relativeLinks('SECURITY.md')).toContain('VERIFY.md');
});

it('links from the public docs only to files a clone of the repository holds', () => {
  for (const file of PUBLIC_DOCS.filter((name) => existsSync(join(root, name)))) {
    const missing = relativeLinks(file).filter((target) => !tracked.has(target));
    expect(missing, `${file} links to files that are not tracked`).toEqual([]);
  }
});
