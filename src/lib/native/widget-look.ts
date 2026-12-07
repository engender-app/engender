/* What the home-screen mood widget draws with. The widget is native (RemoteViews) and cannot
   read the stylesheet, so the page resolves the person's palette, theme and mood preset
   into plain colours and hands them over whenever one of them changes. Both themes go
   across, because a widget on the "system" theme follows the phone's night mode while the
   app is closed. The neutral notes palette goes across too: native shows it while disguise
   is on, and the person's flag never reaches the home screen then. */

import { isNative } from '../platform';
import { parseMotifStripes, sunRings } from '../motion/flagSun';
import { flagField } from '../theme/roles';
import { MOOD_BLOCK, MOOD_EYE_RADIUS, MOOD_EYES, MOOD_FACES } from '../components/moodFace';
import { nativePluginOwners, registerNativePlugin } from './plugin-registry';

/** Colours as `#AARRGGBB`, which android.graphics.Color.parseColor reads on every API. */
export interface WidgetTokens {
  /** The flag's stripes as the palette writes them (`#RRGGBB`), which flagField and
      sunRings read; every other field is already `#AARRGGBB`. */
  bg: string;
  text: string;
  text2: string;
  outline: string;
  surface2: string;
  stripes: string[];
  mood: string[];
  moodInk: string[];
}

export interface WidgetSunRing {
  color: string;
  /** The ring's radius as a share of the outermost ring's, 1 for the outermost. */
  radius: number;
}

export interface WidgetLookSide {
  bg: string;
  text2: string;
  outline: string;
  field: string;
  fieldInk: string;
  sun: WidgetSunRing[];
  mood: string[];
  moodInk: string[];
}

/** moodFace.ts's drawing, sent rather than copied, so the widget's faces are the app's. */
export interface WidgetFaces {
  block: { x: number; y: number; size: number; radius: number };
  eyes: Array<{ cx: number; cy: number }>;
  eyeRadius: number;
  steps: Array<{ mouth: string; lids?: string }>;
}

export const WIDGET_FACES: WidgetFaces = {
  block: { ...MOOD_BLOCK },
  eyes: MOOD_EYES.map((eye) => ({ ...eye })),
  eyeRadius: MOOD_EYE_RADIUS,
  steps: [1, 2, 3, 4, 5].map((step) => ({ ...MOOD_FACES[step] }))
};

export interface WidgetLook {
  theme: 'system' | 'light' | 'dark';
  title: string;
  moods: string[];
  faces: WidgetFaces;
  flag: { light: WidgetLookSide; dark: WidgetLookSide };
  notes: { light: WidgetLookSide; dark: WidgetLookSide };
}

/** One theme of one palette, composed the way Today composes its field: the flag's field
    colour and ink, and the sun's rings. The notes palette is disguise's: its band is the
    plain second surface with no sun. The faces keep the mood preset's ramp, which names
    nobody. */
export function widgetLookSide(tokens: WidgetTokens, palette: string, dark: boolean): WidgetLookSide {
  const base = {
    bg: tokens.bg,
    text2: tokens.text2,
    outline: tokens.outline,
    mood: tokens.mood,
    moodInk: tokens.moodInk
  };
  if (palette === 'notes') return { ...base, field: tokens.surface2, fieldInk: tokens.text, sun: [] };
  const field = flagField(tokens.stripes, palette, dark);
  const rings = sunRings(tokens.stripes, dark, palette);
  const outer = Math.max(...rings.map((ring) => ring.diameter));
  return {
    ...base,
    field: argb(field?.hex ?? tokens.surface2),
    fieldInk: argb(field?.ink ?? tokens.text),
    sun: rings.map((ring) => ({ color: argb(ring.color), radius: ring.diameter / outer }))
  };
}

/** `#RRGGBB` or `#AARRGGBB` from a literal hex or from canvas channels. */
export function argb(hex: string): string;
export function argb(r: number, g: number, b: number, a: number): string;
export function argb(first: string | number, g = 0, b = 0, a = 255): string {
  const byte = (n: number) => Math.round(n).toString(16).padStart(2, '0').toUpperCase();
  if (typeof first === 'string') {
    const h = first.trim().replace('#', '').toUpperCase();
    return h.length === 8 ? `#${h}` : `#FF${h}`;
  }
  return `#${byte(a)}${byte(first)}${byte(g)}${byte(b)}`;
}

const TOKENS = ['--bg', '--text', '--text-2', '--outline', '--surface-2'] as const;

/** Reads one palette, theme and mood preset off the live stylesheet without touching the
    document's own stamps: a detached probe carries the three attributes, and every colour
    is resolved through a one-pixel canvas, so `color-mix()` and `var()` values arrive as
    the channels the page actually paints. */
export function readWidgetTokens(doc: Document, palette: string, theme: 'light' | 'dark', moodPreset: string): WidgetTokens {
  const probe = doc.createElement('div');
  probe.dataset.palette = palette;
  probe.dataset.theme = theme;
  probe.dataset.moodPreset = moodPreset;
  probe.style.cssText = 'position:fixed;width:0;height:0;overflow:hidden;visibility:hidden';
  doc.body.appendChild(probe);
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const swatch = doc.createElement('i');
  probe.appendChild(swatch);
  const resolve = (value: string) => {
    swatch.style.color = value;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(swatch).color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
    return argb(r, g, b, a);
  };
  try {
    const [bg, text, text2, rootOutline, surface2] = TOKENS.map((token) => resolve(`var(${token})`));
    /* --outline is declared on :root, so it resolves once, against the document's own
       --text, and the probe only inherits that. It is always --text at some alpha (19%, or
       53% with more contrast on), so keep the document's alpha and put it on this palette's
       ink. */
    const outline = `#${rootOutline.slice(1, 3)}${text.slice(3)}`;
    const steps = [1, 2, 3, 4, 5];
    return {
      bg,
      text,
      text2,
      outline,
      surface2,
      stripes: parseMotifStripes(getComputedStyle(probe).getPropertyValue('--motif-stripes')),
      mood: steps.map((step) => resolve(`var(--mood-${step})`)),
      moodInk: steps.map((step) => resolve(`var(--mood-${step}-ink)`))
    };
  } finally {
    probe.remove();
  }
}

interface NativeWidgetLookBridge {
  setLook(options: { look: WidgetLook }): Promise<void>;
}

const bridge = registerNativePlugin<NativeWidgetLookBridge>(nativePluginOwners.widgetLook);

export interface WidgetLookPrefs {
  palette: string;
  moodPreset: string;
  theme: 'system' | 'light' | 'dark';
  /** From outsideDisguise(): the widget is one of the app's outside surfaces. */
  disguised: boolean;
}

/** The whole look. While disguise is on the flag sides are the notes ones too: native
    stores the look in plain app preferences, and the person's palette should not sit there
    while the launcher, the widget and the rest of the outside show none of it. */
export function composeWidgetLook(
  prefs: WidgetLookPrefs,
  words: { title: string; moods: string[] },
  side: (palette: string, dark: boolean) => WidgetLookSide
): WidgetLook {
  const notes = { light: side('notes', false), dark: side('notes', true) };
  return {
    theme: prefs.theme,
    title: words.title,
    moods: words.moods,
    faces: WIDGET_FACES,
    flag: prefs.disguised ? notes : { light: side(prefs.palette, false), dark: side(prefs.palette, true) },
    notes
  };
}

let lastSent = '';

/** Hands the widget its look, once per actual change: the effect that calls this runs on
    every preference write, and each native call rewrites the stored look and redraws every
    placed widget. */
export function syncWidgetLook(
  doc: Document,
  prefs: WidgetLookPrefs,
  words: { title: string; moods: string[] },
  native = isNative()
): void {
  if (!native) return;
  const look = composeWidgetLook(prefs, words, (palette, dark) =>
    widgetLookSide(readWidgetTokens(doc, palette, dark ? 'dark' : 'light', prefs.moodPreset), palette, dark)
  );
  const serialized = JSON.stringify(look);
  if (serialized === lastSent) return;
  lastSent = serialized;
  void bridge.setLook({ look }).catch(() => {
    lastSent = '';
  });
}
