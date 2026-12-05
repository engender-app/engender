/* Rule 3: a list card is an area of its screen and takes that area's stripe,
   or it is the app talking about itself and says `role="chrome"`. A card that
   said neither reached kit.css's accent fallback (`--role-c: var(--role,
   var(--accent))`): every icon square on Settings was an accent block, a
   colour that is neither a stripe nor nothing.

   Read from the source, because a render only reaches the screens and sheets
   a gallery or a walkthrough opens. A role is a custom property, and those
   inherit, so a card with no role of its own still has one when the markup
   around it hands one in: an element in the same file, or, for a component,
   every place the component is rendered. The rendered half, that a chrome
   row's square is a block of the page, is in
   tests/browser-tier/direction-contracts.ts. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const walk = (dir: string): string[] =>
  readdirSync(root + dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(root + path).isDirectory() ? walk(path) : [path];
  });
const files = walk('src').filter((p) => p.endsWith('.svelte') && !p.startsWith('src/lib/paraglide/'));

/** Blanks a span of source with spaces, keeping its newlines, so line numbers
    still point at the file. */
const blank = (text: string) => text.replace(/[^\n]/g, ' ');

type Tag = { name: string; attrs: string; line: number; covered: boolean };

/** Every opening tag in a component's markup, each with whether a tag around
    it in the same file hands in a role. Attribute values are skipped by brace
    depth and quotes, so an arrow function's `>` does not end a tag, and text
    expressions are skipped whole, so `{a < b}` does not start one. */
function tags(source: string): Tag[] {
  const markup = source.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, blank);
  const found: Tag[] = [];
  const open: { name: string; roled: boolean }[] = [];
  let i = 0;
  const skipBraces = (from: number) => {
    let depth = 0;
    let quote = '';
    for (let j = from; j < markup.length; j++) {
      const c = markup[j];
      if (quote) {
        if (c === '\\') j++;
        else if (c === quote) quote = '';
      } else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return j + 1;
    }
    return markup.length;
  };
  while (i < markup.length) {
    const c = markup[i];
    if (c === '{') {
      i = skipBraces(i);
      continue;
    }
    if (c !== '<' || !/[A-Za-z/]/.test(markup[i + 1] ?? '')) {
      i++;
      continue;
    }
    const start = i;
    let j = i + 1;
    let quote = '';
    while (j < markup.length) {
      const d = markup[j];
      if (quote) {
        if (d === quote) quote = '';
        j++;
      } else if (d === '"' || d === "'") {
        quote = d;
        j++;
      } else if (d === '{') j = skipBraces(j);
      else if (d === '>') break;
      else j++;
    }
    const text = markup.slice(start + 1, j);
    i = j + 1;
    if (text.startsWith('/')) {
      const name = text.slice(1).trim();
      const at = open.map((t) => t.name).lastIndexOf(name);
      if (at >= 0) open.length = at;
      continue;
    }
    const name = /^[\w.:-]+/.exec(text)![0];
    const attrs = text.slice(name.length);
    const line = markup.slice(0, start).split('\n').length;
    found.push({ name, attrs, line, covered: open.some((t) => t.roled) });
    /* A component takes a role as a prop; an element takes one through
       roleAttrs(). A lowercase element's `role` is ARIA, never the flag. */
    const roled = /^[A-Z]/.test(name) ? ownRole(attrs) : /\broleAttrs\(/.test(attrs);
    const selfClosing = /\/\s*$/.test(attrs) || /^(area|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/.test(name);
    if (!selfClosing) open.push({ name, roled });
  }
  return found;
}

/** Whether a component tag hands in a role of its own. `role="chrome"` counts:
    it is the card saying it has none. */
const ownRole = (attrs: string) => /(^|\s)role=|\{role\}/.test(attrs) || /\broleAttrs\(/.test(attrs);

const sourceOf = new Map(files.map((file) => [file, readFileSync(root + file, 'utf8')]));
const tagsOf = new Map(files.map((file) => [file, tags(sourceOf.get(file)!)]));

/** Whether a tag in this file settles its role here: it hands one in, and not
    by forwarding the file's own `role` prop where that prop is optional. A
    forwarded optional role is only as good as every host that passes it. */
const settles = (file: string, attrs: string) =>
  ownRole(attrs) && !(/\{role\}|role=\{role\}/.test(attrs) && /\brole\?\s*:/.test(sourceOf.get(file)!));

/** What each name a file renders resolves to, from its own imports. */
function importsOf(file: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const [, name, from] of sourceOf.get(file)!.matchAll(/import\s+(\w+)\s+from\s+'([^']+\.svelte)'/g)) {
    const path = from.startsWith('$lib/')
      ? `src/lib/${from.slice(5)}`
      : from.startsWith('.')
        ? normalize(join(dirname(file), from))
        : null;
    if (path) names.set(name, path);
  }
  return names;
}

/** Each place a component is rendered, as the host file and the tag. */
const hostsOf = new Map<string, { file: string; tag: Tag }[]>();
for (const file of files) {
  const imports = importsOf(file);
  for (const tag of tagsOf.get(file)!) {
    const target = imports.get(tag.name);
    if (!target) continue;
    if (!hostsOf.has(target)) hostsOf.set(target, []);
    hostsOf.get(target)!.push({ file, tag });
  }
}

/** Whether every place a component is rendered hands it a role, from its own
    file or from further up. A route is rendered by nothing, so it is never
    covered this way; a component rendered nowhere is not covered either. */
function inherits(file: string, seen = new Set<string>()): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  const hosts = hostsOf.get(file) ?? [];
  return (
    hosts.length > 0 &&
    hosts.every(({ file: host, tag }) => tag.covered || settles(host, tag.attrs) || inherits(host, new Set(seen)))
  );
}

const cards = files.flatMap((file) =>
  tagsOf
    .get(file)!
    .filter((tag) => tag.name === 'ListCard')
    .map((tag) => ({ file, tag }))
);

describe('a list card', () => {
  it('is found wherever the app renders one', () => {
    /* The guard against an analysis that silently reads nothing: there are
       well over a hundred cards in the app. */
    expect(cards.length).toBeGreaterThan(100);
  });

  it('takes its area\'s stripe or says role="chrome", and never reaches the accent fallback', () => {
    const silent = cards
      .filter(({ file, tag }) => !settles(file, tag.attrs) && !tag.covered && !inherits(file))
      .map(({ file, tag }) => `${file}:${tag.line}`);
    expect(silent).toEqual([]);
  });
});

const kit = readFileSync(root + 'src/lib/styles/kit.css', 'utf8');

describe('a chrome card', () => {
  /* Chrome takes no colour anywhere on it, the press wash included, and a
     stripe handed in from around it stops at the card. */
  it('derives its tokens from the text and drops an inherited role', () => {
    const rule = /\n\[data-kit-role\]\[data-kit-chrome\]\s*\{([^}]*)\}/.exec(kit)?.[1] ?? '';
    for (const input of ['--role', '--role-ink-in', '--role-mark-in', '--role-fill-ink-in', '--role-edge-in'])
      expect(rule).toMatch(new RegExp(`${input}:\\s*initial`));
    expect(rule).toMatch(/--role-c:\s*var\(--text\)/);
    expect(sourceOf.get('src/lib/components/kit/ListCard.svelte')).toMatch(/data-kit-chrome=\{role === 'chrome'/);
  });
});

describe("a row's icon square", () => {
  const rule = /\n\.kit-row-ico\s*\{([^}]*)\}/.exec(kit)![1].replace(/\/\*[\s\S]*?\*\//g, '');

  /* The accent square is gone from the stylesheet, not just unused:
     the square reads the role a surface handed in, never --role-draw or
     --role-fill-ink, which fall back to the accent and its on-colour where
     none was. Without one it is a block of the page. */
  it('is the stripe where a role is handed in and a block of the page where none is', () => {
    expect(rule).toMatch(/background:\s*var\(--role,\s*none\)/);
    expect(rule).toMatch(/color:\s*var\(--role-fill-ink-in,\s*var\(--text\)\)/);
    expect(rule).toMatch(/border:\s*1px solid var\(--outline\)/);
    expect(rule).not.toMatch(/--role-(draw|fill-ink|c)\b(?!-in)/);
  });
});
