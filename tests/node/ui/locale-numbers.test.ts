/* A figure a person reads goes through the locale number formatter, so Polish
   shows "17,6" and never "17.6". Two halves: the formatter that fixes the
   places, and a source scan for the raw prints that used to skip it. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatAmountText, formatPlaces } from '../../../src/lib/data/numbers';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string) => readFileSync(root + path, 'utf8');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = dir + '/' + name;
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

describe('locale number helpers', () => {
  it('keeps the places toFixed kept, with the locale mark', () => {
    expect(formatPlaces(3.5, 1, 'pl-PL')).toBe('3,5');
    expect(formatPlaces(5, 1, 'pl-PL')).toBe('5,0');
    expect(formatPlaces(0.456, 2, 'pl-PL')).toBe('0,46');
    expect(formatPlaces(1234.5, 1, 'pl-PL')).toBe('1234,5');
    expect(formatPlaces(3.5, 1, 'en-GB')).toBe('3.5');
    expect(formatPlaces(5, 0, 'en-GB')).toBe('5');
    expect(formatPlaces(2.2, 1, 'en-GB')).toBe(2.2.toFixed(1));
  });

  it('writes a stored amount as the field should show it', () => {
    expect(formatAmountText(1.5, 'pl-PL')).toBe('1,5');
    expect(formatAmountText(2, 'pl-PL')).toBe('2');
    expect(formatAmountText(1.5, 'en-GB')).toBe('1.5');
    expect(formatAmountText(12000.5, 'pl-PL')).toBe('12000,5');
  });
});

/* Each surface that printed a raw number, and the raw print that must not return. */
const RAW: Array<[string, string, RegExp]> = [
  ['lab value', 'src/routes/care/labs/+page.svelte', /\{r\.value\} \{r\.unit\}|`\$\{r\.value\} \$\{r\.unit\}`/],
  ['lab chart scale', 'src/routes/care/labs/+page.svelte', /\$\{Math\.round\(v \* 100\) \/ 100\}/],
  ['dose sheet', 'src/lib/data/doseDraft.ts', /String\((expectedAmount|activeEpisode|dose|match|dose\.scheduled)\.dose\)/],
  ['dose sheet (regimen amounts)', 'src/lib/components/RegimenEditorSheet.svelte', /String\((episode|amount)\.dose\)/],
  ['amount field', 'src/lib/components/AmountInput.svelte', /String\((value|outside)\)/],
  ['dose row', 'src/routes/care/doses/+page.svelte', /\$\{dose\.dose\} \$\{dose\.doseUnit\}|dose: row\.slot\.amount\.dose,/],
  ['dose row (shared title)', 'src/lib/data/vocabulary/doseLabels.ts', /\$\{dose\.dose\} \$\{dose\.doseUnit\}/],
  ['wrapped averages', 'src/lib/components/WrappedCompact.svelte', /toFixed\(/],
  ['wrapped year', 'src/lib/components/WrappedYear.svelte', /toFixed\(/],
  ['voice metric labels', 'src/lib/components/VoiceMetricSection.svelte', /toFixed\(/],
  ['voice own series', 'src/lib/components/VoiceOwnSeries.svelte', /toFixed\(/],
  ['voice take figures', 'src/lib/components/VoiceFigures.svelte', /value\.toFixed\(places\)/],
  ['voice gauge seconds', 'src/lib/components/VoiceGauge.svelte', /toFixed\(/],
  ['voice compare delta', 'src/routes/voice/+page.svelte', /toFixed\(/]
];

describe('no raw number reaches visible text', () => {
  for (const [name, file, pattern] of RAW) {
    it(`${name} is formatted for the locale`, () => {
      expect(read(file)).not.toMatch(pattern);
    });
  }

  /* toFixed is for geometry, CSS values and stored text. A file that is not
     listed here has no business calling it. */
  const ALLOWED: Record<string, string> = {
    'src/lib/audio/track.ts': 'stored track text',
    'src/lib/components/BreathingExercise.svelte': 'CSS custom properties',
    'src/lib/components/readings/PlaneReading.svelte': 'SVG geometry',
    'src/lib/components/readings/DayByDayReading.svelte': 'SVG geometry',
    'src/lib/components/bodyRegionFigure.ts': 'SVG geometry',
    'src/lib/components/mark.ts': 'SVG geometry',
    'src/lib/components/PitchFigure.svelte': 'SVG geometry',
    'src/lib/components/VoiceFigures.svelte': 'SVG geometry and CSS',
    'src/lib/components/EntryEditor.svelte': 'transition CSS',
    'src/lib/components/VoiceBenchmarkFlow.svelte': 'CSS custom property',
    'src/lib/theme/roles.ts': 'CSS gradient stops',
    'src/routes/care/+page.svelte': 'CSS custom property',
    'src/lib/components/PickerHost.svelte': 'transition CSS',
    'src/lib/motion/drum.ts': 'animation maths',
    'src/lib/motion/reveal.ts': 'transition CSS',
    'src/lib/theme/splash.ts': 'splash SVG',
    'src/lib/data/numbers.ts': 'the formatter itself'
  };
  it('only geometry, CSS and stored-text files call toFixed', () => {
    const files = walk(root + 'src').filter((p) => /\.(svelte|ts)$/.test(p) && !/\.test\.ts$/.test(p));
    const offenders = files
      .map((p) => p.slice(root.length))
      .filter((p) => !(p in ALLOWED) && /\.toFixed\(/.test(read(p).replace(/\/\*[\s\S]*?\*\//g, '')));
    expect(offenders).toEqual([]);
  });
});
