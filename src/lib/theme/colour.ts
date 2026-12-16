/* sRGB, OKLab and WCAG contrast, for the one job in the app that has to
   reason about a colour rather than name one: making a flag stripe legible
   as a label (see roles.ts).

   The palette itself is authored by hand and checked by
   tests/node/ui/palette-contrast.test.ts, which reads these same functions, so the
   arithmetic that decides a colour at runtime and the arithmetic that
   guards the stylesheet are one implementation rather than two that agree
   until they do not.

   OKLab rather than sRGB because that is the space `color-mix(in oklab,
   ...)` works in throughout palettes.css, and because lightness in OKLab is
   perceptual: nudging L moves a colour toward or away from its background
   without dragging its hue with it. */

interface Rgb {
  r: number;
  g: number;
  b: number;
}

let probe: CanvasRenderingContext2D | null | undefined;

/** A CSS colour as `#RRGGBB`, or `#RRGGBBAA` when it is not opaque. Hex forms are
    expanded here; any other colour is resolved by a canvas, the way the browser paints it.
    A value the browser cannot read as a colour, or any value without a browser, comes back
    as it was.

    The stylesheet ships minified by Lightning CSS, which writes every colour in its shortest
    form: a token authored #FFFFFF reaches script as #fff, #800080 as purple,
    rgb(15 20 26 / .45) as #0f141a73. Everything here, the mark, the widget and the native
    leave cover read colours as #RRGGBB, so script that takes a colour out of
    getComputedStyle passes it through cssHex first. */
export function cssHex(value: string): string {
  const colour = value.trim();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(colour)?.[1];
  if (hex) return `#${(hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex).toUpperCase()}`;
  if (typeof document === 'undefined') return colour;
  probe ??= document.createElement('canvas').getContext('2d');
  if (!probe) return colour;
  // A canvas keeps its previous fill for a value it cannot parse: two different
  // previous fills that both survive mean the value was not a colour.
  const resolve = (previous: string) => {
    probe!.fillStyle = previous;
    probe!.fillStyle = colour;
    return String(probe!.fillStyle);
  };
  const resolved = resolve('#000');
  if (resolved !== resolve('#fff')) return colour;
  if (resolved.startsWith('#')) return resolved.toUpperCase();
  const [r, g, b, a = 1] = (resolved.match(/[\d.]+/g) ?? []).map(Number);
  const byte = (n: number) => Math.round(n).toString(16).padStart(2, '0').toUpperCase();
  return `#${byte(r)}${byte(g)}${byte(b)}${a < 1 ? byte(a * 255) : ''}`;
}

/* toRgb stays exported only for kit-roles.test.ts, which cross-checks against it. */
export function toRgb(hex: string): Rgb {
  const raw = hex.trim().replace('#', '');
  return {
    r: Number.parseInt(raw.slice(0, 2), 16),
    g: Number.parseInt(raw.slice(2, 4), 16),
    b: Number.parseInt(raw.slice(4, 6), 16)
  };
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
}

/* Not exported: palette-contrast.test.ts read it directly put mood's band behind `contrast`
   and the polar readings below, and nothing else ever wanted a raw luminance. */
function luminance(hex: string): number {
  const { r, g, b } = toRgb(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToOklab({ r, g, b }: Rgb): number[] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}

function oklabToRgb([L, a, b]: number[]): number[] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) * 255,
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) * 255,
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s) * 255
  ];
}

function toHex(rgb: number[]): string {
  return (
    '#' +
    rgb
      .map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

/** `color-mix(in oklab, hexA pctA%, hexB)`, as the browser evaluates it. */
export function colorMixOklab(hexA: string, pctA: number, hexB: string): string {
  const a = rgbToOklab(toRgb(hexA));
  const b = rgbToOklab(toRgb(hexB));
  const t = pctA / 100;
  return toHex(oklabToRgb([0, 1, 2].map((i) => a[i] * t + b[i] * (1 - t))));
}

/** `color-mix(in oklab, hex pct%, transparent)` painted over `ground`:
    the colour at pct% alpha, composited in sRGB, which is how the browser
    lays a wash over whatever is behind it. Not the same as mixing the two
    in OKLab, and near a contrast floor the difference shows. */
export function washOver(hex: string, pct: number, ground: string): string {
  const [a, g] = [toRgb(hex), toRgb(ground)];
  const t = pct / 100;
  return toHex([a.r * t + g.r * (1 - t), a.g * t + g.g * (1 - t), a.b * t + g.b * (1 - t)]);
}

/** The same colour at a different OKLab lightness: hue and chroma survive,
    which is the whole reason this is here rather than a mix toward black or
    white. Mixing a saturated stripe toward the theme's text colour drags it
    to grey on the way; moving its lightness leaves red red. */
export function withLightness(hex: string, lightness: number): string {
  const [, a, b] = rgbToOklab(toRgb(hex));
  return toHex(oklabToRgb([Math.max(0, Math.min(1, lightness)), a, b]));
}

export function lightnessOf(hex: string): number {
  return rgbToOklab(toRgb(hex))[0];
}

/** How far a colour is from grey, in OKLab. A flag's white and near-black
    bands come out at essentially zero; every hue it carries does not. */
export function chromaOf(hex: string): number {
  const [, a, b] = rgbToOklab(toRgb(hex));
  return Math.hypot(a, b);
}

/** Which hue a colour is, 0 to 360 in OKLab. Exported for
    tests/node/ui/palette-contrast.test.ts, which holds mood's two-hue ramp to a
    minimum travel and to one direction round the wheel: "two
    colours, not one tinted" is a claim about hue, so it is measured as one
    rather than eyeballed off a render. */
export function hueOf(hex: string): number {
  const [, a, b] = rgbToOklab(toRgb(hex));
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}
