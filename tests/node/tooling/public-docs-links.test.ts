import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tracked = new Set(
  execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
);
const read = (file: string) => readFileSync(join(root, file), 'utf8');

/** Relative inline markdown links as { file, anchor }. */
function relativeLinks(file: string) {
  return [...read(file).matchAll(/\]\(([^)\s]+)\)/g)]
    .map((match) => match[1])
    .filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target))
    .map((target) => {
      const [path, anchor = ''] = target.split('#');
      return { file: path ? normalize(join(dirname(file), path)) : file, anchor };
    });
}

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens. */
const slug = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-');
const anchors = (file: string) =>
  new Set([...read(file).matchAll(/^#+ (.+)$/gm)].map((match) => slug(match[1].trim())));

const PUBLIC_DOCS = ['README.md', 'SECURITY.md', 'VERIFY.md'];

it('has a verify page that the README and SECURITY.md point to', () => {
  for (const file of ['README.md', 'SECURITY.md']) {
    expect(relativeLinks(file).map((link) => link.file), file).toContain('VERIFY.md');
  }
});

it('links from the public docs only to tracked files and headings that exist', () => {
  for (const doc of PUBLIC_DOCS) {
    for (const { file, anchor } of relativeLinks(doc)) {
      expect(tracked.has(file), `${doc} links to ${file}, which is not tracked`).toBe(true);
      if (anchor) expect(anchors(file), `${doc} links to ${file}#${anchor}`).toContain(anchor);
    }
  }
});
