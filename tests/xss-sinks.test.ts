/* red-team J9: the only HTML sinks in src/ are the icon renderers, whose
   inputs are constrained (icons.ts, tagIcons.ts, mark.ts). A new sink, or a
   new expression in an old one, fails here and gets a human look. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(svelte|ts|js|mjs|html)$/.test(name) && !/\.test\.ts$/.test(name) && !path.includes('/paraglide/')) out.push(path);
  }
  return out;
}

/** file -> the exact `{@html ...}` expressions it may contain. */
export const HTML_SINK_ALLOWLIST: Record<string, string[]> = {
  'src/lib/components/Icon.svelte': ['{@html icon(name, size, cls)}'],
  'src/lib/components/Mark.svelte': ['{@html svg}'],
  'src/lib/components/TagIconChoice.svelte': ['{@html tagIconSvg(icon, 22)}'],
  'src/lib/components/TagPicker.svelte': ['{@html tagIconSvg(tagIconOf(t))}', '{@html tagIconSvg(tagIconOf(f.tag))}'],
  'src/routes/settings/tags/+page.svelte': ['{@html tagIconSvg(tagIconOf(tg), 18)}']
};

const BANNED = [/\binnerHTML\b/, /\bouterHTML\b/, /\binsertAdjacentHTML\b/, /\beval\s*\(/, /\bnew\s+Function\s*\(/,
  /\bdocument\.write\b/, /\bsrcdoc\b/, /\bsetHTMLUnsafe\b/, /\bcreateContextualFragment\b/];

const files = walk(join(root, 'src')).map((path) => ({ rel: relative(root, path), text: readFileSync(path, 'utf8') }));

describe('red-team J9: XSS sinks', () => {
  it('scans a real tree', () => expect(files.length).toBeGreaterThan(500));

  it('no banned DOM sink or dynamic-code call in src/', () => {
    const hits = files.flatMap(({ rel, text }) =>
      text.split('\n').flatMap((line, i) => BANNED.some((re) => re.test(line)) ? [`${rel}:${i + 1}: ${line.trim()}`] : []));
    expect(hits).toEqual([]);
  });

  it('{@html} appears only in allowlisted files with allowlisted expressions', () => {
    const found: Record<string, string[]> = {};
    for (const { rel, text } of files) {
      const hits = [...text.matchAll(/\{@html\s[^}]*\}/g)].map((m) => m[0]);
      if (hits.length) found[rel] = [...new Set(hits)].sort();
    }
    const expected = Object.fromEntries(Object.entries(HTML_SINK_ALLOWLIST).map(([f, e]) => [f, [...e].sort()]));
    expect(found).toEqual(expected);
  });
});
