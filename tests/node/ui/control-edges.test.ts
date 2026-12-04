/* Rule 4's control edge (DIRECTION.md). Anything a person types into or
   toggles draws one edge, `--edge-control`: 1.5px of `--input-edge`, the
   line palettes.css measures at 3:1 against the page. Everything else that
   is outlined is a block at 1px `--outline`. Before this rule there were
   three weights: 1px blocks, 1.5px `--outline` on the search box and the
   chips, and 2px `--text` on the chart picker, so the same kind of thing
   looked different from screen to screen.

   The rendered half (each control's computed edge is the token's) is in
   tests/browser-tier/direction-contracts.ts. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string) =>
  readFileSync(root + path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
const walk = (dir: string): string[] =>
  readdirSync(root + dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(root + path).isDirectory() ? walk(path) : [path];
  });
const sources = walk('src').filter((p) => /\.(css|svelte)$/.test(p));

/** Every rule in a file as [selector, body], `:global(...)` unwrapped. A
    component's rules are the ones in its `<style>` blocks. */
function rules(path: string): [string, string][] {
  const css = path.endsWith('.svelte')
    ? [...read(path).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(([, c]) => c).join('\n')
    : read(path);
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [
    sel.replace(/:global\(([^)]*)\)/g, '$1').replace(/\s+/g, ' ').trim(),
    body
  ]);
}

/** Each control that is typed into or toggled, by the rule that draws it. */
const CONTROLS: [file: string, selector: string][] = [
  ['src/lib/styles/components.css', '.input, textarea.input, select.input'],
  ['src/lib/styles/screens.css', '.search-box'],
  ['src/lib/styles/components.css', '.tag-chip'],
  ['src/lib/components/EntryEditor.svelte', '.contextual-chip'],
  ['src/routes/care/doses/+page.svelte', '.dose-amount'],
  ['src/lib/styles/kit.css', '.kit-check'],
  ['src/lib/styles/kit.css', '.kit-chart-pick-face']
];
const CONTROL_CLASS = /\.(input|search-box|tag-chip|contextual-chip|dose-amount|kit-check|kit-chart-pick-face)(?![\w-])/;

/* A dot or swatch is a mark that says something about data, and its ring
   holds against a fill ramp rather than marking where a control is. B3 was
   about control edges; these keep their own weight. */
const MARKS = /site-dot|site-recency-swatch|site-legend-swatch|swatch-nothing|kit-entry-nomood|icon-choice/;
/* Rule 13's "rule": a gate's or setup step's typed answer is display type on
   a 3px `--input-edge` rule, a shape of its own rather than a box. */
const RULE = /\.rule-input\b/;

describe('the control edge', () => {
  it('is one token, 1.5px of --input-edge', () => {
    expect(read('src/lib/theme/palettes.css')).toMatch(
      /--edge-control:\s*1\.5px solid var\(--input-edge\);/
    );
  });

  it.each(CONTROLS)('%s draws %s with it', (file, selector) => {
    const found = rules(file).filter(([sel]) => sel === selector);
    expect(found, `${selector} in ${file}`).toHaveLength(1);
    expect(found[0][1]).toMatch(/(^|;)\s*border:\s*var\(--edge-control\)\s*(;|$)/);
  });

  it('is never spelled by hand, and the 1.5px --outline and 2px ink edges are gone', () => {
    const offenders = sources.flatMap((file) =>
      rules(file)
        .filter(([sel]) => !MARKS.test(sel) && !RULE.test(sel))
        .flatMap(([sel, body]) =>
          [...body.matchAll(/(?<![\w-])border(-(?:top|right|bottom|left))?\s*:\s*([^;]+)/g)]
            .filter(([, , value]) =>
              /1\.5px\s+solid|var\(--input-edge\)/.test(value) ||
              (CONTROL_CLASS.test(sel) && /\b2px\s+solid\s+var\(--text\)/.test(value))
            )
            .map(([decl]) => `${file}: ${sel} { ${decl.trim()} }`)
        )
    );
    expect(offenders).toEqual([]);
  });

  it('comes back to --input-edge, not --outline, when a pointer focuses a control', () => {
    const offenders = sources.flatMap((file) =>
      rules(file)
        .filter(([sel, body]) => CONTROL_CLASS.test(sel) && /border-color:\s*var\(--outline\)/.test(body))
        .map(([sel]) => `${file}: ${sel}`)
    );
    expect(offenders).toEqual([]);
  });
});
