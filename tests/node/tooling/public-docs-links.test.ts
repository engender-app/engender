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

const PUBLIC_DOCS = [
  'README.md',
  'SECURITY.md',
  'VERIFY.md',
  'CONTRIBUTING.md',
  'SUPPORT.md',
  'TRANSLATING.md',
  'CODE_OF_CONDUCT.md'
];

// GitHub shows a pull request template and an issue form outside the file
// tree, where a relative link has nothing to resolve against. These files
// link to the repository by full address instead.
const COMMUNITY_FILES = [
  '.github/pull_request_template.md',
  '.github/ISSUE_TEMPLATE/config.yml',
  '.github/ISSUE_TEMPLATE/bug.yml',
  '.github/ISSUE_TEMPLATE/idea.yml',
  '.github/ISSUE_TEMPLATE/translation.yml'
];
const REPOSITORY = 'https://github.com/engender-app/engender/';

/** Links into this repository's main branch as { file, anchor }. */
function repositoryLinks(file: string) {
  return [...read(file).matchAll(/https:\/\/github\.com\/engender-app\/engender\/[^\s)>"']*/g)]
    .map((match) => match[0].slice(REPOSITORY.length))
    .filter((target) => target.startsWith('blob/'))
    .map((target) => {
      const [path, anchor = ''] = target.split('#');
      return { branch: path.split('/')[1], file: path.split('/').slice(2).join('/'), anchor };
    });
}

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

it('has the community files where GitHub looks for them', () => {
  for (const file of ['CODE_OF_CONDUCT.md', ...COMMUNITY_FILES]) {
    expect(tracked.has(file), `${file} is not tracked`).toBe(true);
  }
});

it('links from the pull request template and issue forms only to tracked files on main', () => {
  for (const doc of COMMUNITY_FILES) {
    expect(relativeLinks(doc), `${doc} has a relative link`).toEqual([]);
    for (const { branch, file, anchor } of repositoryLinks(doc)) {
      expect(branch, `${doc} links to ${file} on ${branch}`).toBe('main');
      expect(tracked.has(file), `${doc} links to ${file}, which is not tracked`).toBe(true);
      if (anchor) expect(anchors(file), `${doc} links to ${file}#${anchor}`).toContain(anchor);
    }
  }
});
