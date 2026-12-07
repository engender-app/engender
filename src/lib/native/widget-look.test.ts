import { describe, expect, it } from 'vitest';
import { argb, composeWidgetLook, widgetLookSide, type WidgetTokens } from './widget-look';

/* Trans light and teal light, as palettes.css writes them. */
const trans: WidgetTokens = {
  bg: '#FFF4F8FB',
  text: '#FF1B2B36',
  text2: '#FF55707F',
  outline: '#301B2B36',
  surface2: '#FFE9F1F7',
  stripes: ['#5BCEFA', '#F5A9B8', '#FFFFFF', '#F5A9B8', '#5BCEFA'],
  mood: ['#FFDBD3F9', '#FFAABCF3', '#FF60A5DF', '#FF1C8EAB', '#FF157475'],
  moodInk: ['#FF1B2B36', '#FF1B2B36', '#FF1B2B36', '#FF000000', '#FFFFFFFF']
};

describe('widgetLookSide', () => {
  it("paints the band in the flag's field colour with its ink, as Today's field does", () => {
    const side = widgetLookSide(trans, 'trans', false);
    expect(side.field).toBe('#FFF5A9B8');
    expect(side.fieldInk).toBe('#FF101820');
  });

  it('gives the sun one ring per stripe, outermost first, as shares of the outer radius', () => {
    const { sun } = widgetLookSide(trans, 'trans', false);
    expect(sun.map((ring) => ring.color)).toEqual(['#FF5BCEFA', '#FFF5A9B8', '#FFFFFFFF', '#FFF5A9B8', '#FF5BCEFA']);
    expect(sun[0].radius).toBe(1);
    for (let i = 1; i < sun.length; i++) expect(sun[i].radius).toBeLessThan(sun[i - 1].radius);
  });

  it('draws no flag on the notes palette, the one disguise shows', () => {
    const side = widgetLookSide({ ...trans, stripes: [] }, 'notes', false);
    expect(side.sun).toEqual([]);
    expect(side.field).toBe(trans.surface2);
    expect(side.fieldInk).toBe(trans.text);
  });

  it('passes the page, ink and mood colours through untouched', () => {
    const side = widgetLookSide(trans, 'trans', false);
    expect([side.bg, side.text2, side.outline]).toEqual([trans.bg, trans.text2, trans.outline]);
    expect(side.mood).toEqual(trans.mood);
    expect(side.moodInk).toEqual(trans.moodInk);
  });
});

describe('composeWidgetLook', () => {
  const words = { title: 'How is today?', moods: ['awful', 'bad', 'meh', 'good', 'great'] };
  const prefs = { palette: 'trans', moodPreset: 'teal', theme: 'system' as const };

  it("sends the person's flag while disguise is off", () => {
    const asked: string[] = [];
    const look = composeWidgetLook({ ...prefs, disguised: false }, words, (palette, dark) => {
      asked.push(palette);
      return widgetLookSide(trans, palette, dark);
    });
    expect(asked).toContain('trans');
    expect(look.flag.light.sun).not.toEqual([]);
  });

  it('never reads or sends the flag while disguise is on', () => {
    const asked: string[] = [];
    const look = composeWidgetLook({ ...prefs, disguised: true }, words, (palette, dark) => {
      asked.push(palette);
      return widgetLookSide(trans, palette, dark);
    });
    expect(asked).not.toContain('trans');
    expect(look.flag).toEqual(look.notes);
    expect(JSON.stringify(look)).not.toContain('#FF5BCEFA');
  });
});

describe('argb', () => {
  it('writes canvas channels alpha first, the order Color.parseColor reads', () => {
    expect(argb(27, 43, 54, 48)).toBe('#301B2B36');
  });

  it('gives a six-digit hex a full alpha and keeps an eight-digit one', () => {
    expect(argb('#f5a9b8')).toBe('#FFF5A9B8');
    expect(argb('#301B2B36')).toBe('#301B2B36');
  });
});
