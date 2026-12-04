/* A text action, an action drawn as words with no block around it, has one
   look: --accent-ink, bold, no underline (DIRECTION.md, Components, "A text
   action is accent ink"). The look is `.btn-ghost` and nothing else. A word
   in the flow that is not a button-sized `.btn` still carries `.btn-ghost`,
   and its own class sets only its size and place, so a fourth text action
   cannot drift into a fourth look by restating the colour. The rendered half
   (the heading action and the ghost button paint the same ink) is in
   tests/browser-tier/direction-contracts.ts. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = dir + '/' + name;
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
const read = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const sources = walk(root + 'src').filter((p) => /\.(css|svelte)$/.test(p));
const relative = (path: string) => path.slice(root.length);
/** A stylesheet's rules, or a component's <style> block. */
const css = (path: string) =>
  path.endsWith('.svelte') ? (read(path).match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? '') : read(path);

/* The classes that draw a text action in the flow, by size and place. */
const WORDS = ['select-start', 'reading-compare-add', 'kit-heading-action', 'resource-site'];
const LOOK = /^\s*(color|font-weight|text-decoration[\w-]*)\s*:/m;

/** Every rule whose selector names `cls` as a whole class, with its body. */
const rulesFor = (css: string, cls: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => new RegExp(`\\.${cls}(?![\\w-])`).test(selector))
    .map(([, selector, body]) => ({ selector: selector.trim(), body }));

describe('text actions', () => {
  it('draws the look once, in .btn-ghost: accent ink, bold, no underline', () => {
    const owners = sources.filter((file) => rulesFor(css(file), 'btn-ghost').length);
    expect(owners.map(relative)).toEqual(['src/lib/styles/components.css']);
    const [rule] = rulesFor(css(root + 'src/lib/styles/components.css'), 'btn-ghost').filter(
      ({ selector }) => selector === '.btn-ghost'
    );
    expect(rule.body).toMatch(/color: var\(--accent-ink\);/);
    expect(rule.body).toMatch(/font-weight: var\(--weight-bold\);/);
    expect(rule.body).toMatch(/text-decoration: none;/);
  });

  it('gives every text action in the flow the .btn-ghost class', () => {
    for (const cls of WORDS) {
      const uses = sources
        .filter((p) => p.endsWith('.svelte'))
        .flatMap((file) =>
          [...read(file).matchAll(/class="([^"]*)"/g)]
            .filter(([, list]) => list.split(/\s+/).includes(cls))
            .map(([, list]) => ({ file: relative(file), list }))
        );
      expect(uses.length, cls).toBeGreaterThan(0);
      for (const { file, list } of uses) expect(list.split(/\s+/), `${file}: ${cls}`).toContain('btn-ghost');
    }
  });

  it('leaves colour, weight and underline out of their own classes', () => {
    for (const cls of WORDS)
      for (const file of sources)
        for (const { selector, body } of rulesFor(css(file), cls))
          expect(body, `${relative(file)}: ${selector}`).not.toMatch(LOOK);
  });
});
