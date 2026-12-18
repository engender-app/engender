/* The mood widget's five faces are 48 x 48 dp touch targets at its default size. No launcher
   here, so this reads the layout XML and works out the width the way a horizontal
   LinearLayout splits it: the row's padding, then equal weights.

   Widths are taken at the default portrait size Android documents for the widget's
   targetCellWidth, (73n - 16) dp: 276 for four cells. A launcher with a denser grid gives
   less, and so does resizing the widget below its default. */
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const res = new URL('../../../android/app/src/main/res/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, res), 'utf8');

function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/android:(\w+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

function style(name: string): Record<string, string> {
  const block = new RegExp(`<style name="${name}"[^>]*>([\\s\\S]*?)</style>`).exec(read('values/styles.xml'));
  if (!block) throw new Error(`style ${name} not found`);
  return Object.fromEntries([...block[1].matchAll(/<item name="android:(\w+)">([^<]*)<\/item>/g)].map((m) => [m[1], m[2]]));
}

const dp = (value: string | undefined) => Number(/^(-?[\d.]+)dp$/.exec(value ?? '0dp')?.[1] ?? NaN);

const layout = read('layout/widget_quick_log.xml');
const cells = [...layout.matchAll(/<LinearLayout\b[^>]*android:id="@\+id\/widget_mood_\d"[^>]*>/g)].map((m) => ({
  ...style('WidgetMood'),
  ...attrsOf(m[0])
}));
const row = attrsOf(/<LinearLayout\b(?:(?!>)[\s\S])*android:orientation="horizontal"(?:(?!>)[\s\S])*>/.exec(layout)![0]);
const provider = attrsOf(/<appwidget-provider\b[^>]*>/.exec(read('xml/quick_log_widget_info.xml'))![0]);

it('ships the mood widget as the only home-screen widget', () => {
  expect(readdirSync(new URL('xml/', res)).filter((name) => name.endsWith('_widget_info.xml'))).toEqual(['quick_log_widget_info.xml']);
});

it('splits the row into five equal faces', () => {
  expect(cells).toHaveLength(5);
  for (const cell of cells) {
    expect(cell.layout_width).toBe('0dp');
    expect(cell.layout_weight).toBe('1');
  }
});

it('gives every face a 48 dp wide touch target at the default width', () => {
  const width = 73 * Number(provider.targetCellWidth) - 16 - dp(row.paddingStart) - dp(row.paddingEnd);
  expect(width / cells.length).toBeGreaterThanOrEqual(48);
});

it('gives every face a 48 dp tall touch target', () => {
  for (const cell of cells) expect(dp(cell.minHeight)).toBeGreaterThanOrEqual(48);
});

it('leaves accessible names to the provider, so disguise can withhold them', () => {
  const said = [...layout.matchAll(/android:contentDescription="([^"]*)"/g)].map((m) => m[1]);
  expect(said.filter((value) => value !== '@null')).toEqual([]);
});
