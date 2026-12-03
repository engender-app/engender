import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { publicDemoShell } from './publicDemoShell';

const appHtml = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');

test('the demo shell asks search engines not to index it and links no manifest', () => {
  const shell = publicDemoShell(appHtml);
  expect(shell).toContain('<meta name="robots" content="noindex" />');
  expect(shell).not.toMatch(/<link rel="manifest"/);
  // The rest of the document is untouched.
  expect(shell.replace('\n    <meta name="robots" content="noindex" />', '')).toBe(
    appHtml.replace(/\s*<link rel="manifest"[^>]*>/, '')
  );
});

test('a document it no longer recognises fails the build rather than shipping indexable', () => {
  expect(() => publicDemoShell(appHtml.replace(/<link rel="manifest"[^>]*>/, ''))).toThrow();
  expect(() => publicDemoShell(appHtml.replace('<meta charset="utf-8" />', '<meta charset="UTF-8">'))).toThrow();
});
