import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { argb, WIDGET_FACES, widgetLookSide, type WidgetTokens } from './widget-look';

/* What the widget draws before the app has sent it anything: a widget placed straight after
   install, or after the app's data was cleared. It is the default palette and mood preset
   (trans, teal) and the notes palette, composed by the same widgetLookSide the app uses,
   from palettes.css. The words come from the Android string resources instead, so they
   follow the phone's language. WRITE_WIDGET_LOOK=1 rewrites the file. */

const root = resolve(__dirname, '../../..');
const fallbackPath = resolve(root, 'android/app/src/main/res/raw/widget_look_default.json');
const palettes = readFileSync(resolve(root, 'src/lib/theme/palettes.css'), 'utf8');

function cssBlock(selector: string): Record<string, string> {
  const start = palettes.indexOf(`${selector} {`);
  expect(start, `palettes.css has no ${selector}`).toBeGreaterThanOrEqual(0);
  const body = palettes.slice(start, palettes.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, k, v]) => [k, v.trim()]));
}

function tokens(palette: string, theme: 'light' | 'dark'): WidgetTokens {
  const base = cssBlock(`[data-palette="${palette}"][data-theme="${theme}"]`);
  const ramp = cssBlock(`[data-mood-preset="teal"][data-theme="${theme}"]`);
  const value = (v: string) => argb(v === 'var(--text)' ? base['--text'] : v);
  const steps = [1, 2, 3, 4, 5];
  return {
    bg: value(base['--bg']),
    text: value(base['--text']),
    text2: value(base['--text-2']),
    // --outline is the text colour at 19%: 0x30 of 0xFF.
    outline: `#30${base['--text'].slice(1).toUpperCase()}`,
    surface2: value(base['--surface-2']),
    stripes: cssBlock(`[data-palette="${palette}"]`)['--motif-stripes'].split(',').map((s) => s.trim()),
    mood: steps.map((step) => value(ramp[`--mood-${step}`])),
    moodInk: steps.map((step) => value(ramp[`--mood-${step}-ink`]))
  };
}

function side(palette: string, dark: boolean) {
  return widgetLookSide(tokens(palette, dark ? 'dark' : 'light'), palette, dark);
}

const expected = {
  theme: 'system',
  faces: WIDGET_FACES,
  flag: { light: side('trans', false), dark: side('trans', true) },
  notes: { light: side('notes', false), dark: side('notes', true) }
};

describe('the widget look before the app has sent one', () => {
  it('is the default palette and mood preset, composed as the app composes them', () => {
    if (process.env.WRITE_WIDGET_LOOK) writeFileSync(fallbackPath, `${JSON.stringify(expected, null, 2)}\n`);
    expect(JSON.parse(readFileSync(fallbackPath, 'utf8'))).toEqual(expected);
  });
});
