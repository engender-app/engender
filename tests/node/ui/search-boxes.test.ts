/* Every search box clears with the app's own control. Chromium draws a 16px
   blue cross inside a `type="search"` input, under the touch floor and in no
   colour the app owns, and Firefox draws none, so the box hides it and puts
   a 48px `.field-search-clear` button beside the input instead. One rule
   hides the cross and one class draws the button, both in screens.css, so a
   fourth search box gets them by being a `.search-box` with a
   `.search-input` in it. The rendered half (the cross really is hidden, and
   clearing keeps focus and empties the results) is in
   tests/browser-tier/calendar-contracts.ts and direction-contracts.ts. */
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

const searchBoxes = sources
  .filter((p) => p.endsWith('.svelte'))
  .flatMap((file) => {
    const source = read(file);
    return [...source.matchAll(/<input\b[^>]*\btype="search"[^>]*>/g)].map((match) => ({
      file: relative(file),
      source,
      input: match[0],
      at: match.index
    }));
  });

describe('search boxes', () => {
  it('finds the three search boxes the app has', () => {
    expect(searchBoxes.map((box) => box.file).sort()).toEqual([
      'src/lib/components/EffectPickerSheet.svelte',
      'src/routes/more/+page.svelte',
      'src/routes/search/+page.svelte'
    ]);
  });

  it('puts every search input in a .search-box beside its own clear control', () => {
    for (const { file, source, input, at } of searchBoxes) {
      expect(input, file).toMatch(/class="search-input"/);
      const box = source.lastIndexOf('class="search-box', at);
      expect(box, file).toBeGreaterThan(-1);
      expect(source.slice(box, at), file).not.toContain('</div>');
      /* The button clears the query and puts the cursor back in the box:
         it unmounts the moment the query goes, and on a phone a focus that
         fell to the document would close the keyboard. */
      const button = /<button\s+class="field-search-clear press"[\s\S]*?<\/button>/.exec(source.slice(at))?.[0];
      expect(button, file).toBeDefined();
      expect(button, file).toMatch(/query = ''/);
      expect(button, file).toMatch(/box\?\.focus\(\)/);
      expect(button, file).toContain('aria-label={m.hub_search_clear()}');
    }
  });

  it('hides the browser cross with one rule, for every search box', () => {
    const owners = sources.filter((file) => read(file).includes('-webkit-search-cancel-button'));
    expect(owners.map(relative)).toEqual(['src/lib/styles/screens.css']);
    expect(read(root + 'src/lib/styles/screens.css')).toMatch(
      /^\.search-box \.search-input::-webkit-search-cancel-button \{ display: none; \}$/m
    );
  });

  it('draws the clear control from one definition', () => {
    const owners = sources.filter((file) => /\.field-search-clear\s*\{/.test(read(file)));
    expect(owners.map(relative)).toEqual(['src/lib/styles/screens.css']);
  });
});
