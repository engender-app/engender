/* A figure a person reads goes through the locale number formatter, so Polish
   shows "17,6" and never "17.6". Two halves: the formatter that fixes the
   places, and a source scan for the raw prints that used to skip it. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string) => readFileSync(root + path, 'utf8');
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = dir + '/' + name;
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

/* Each surface that printed a raw number, and the raw print that must not return. */
const RAW: Array<[string, string, RegExp]> = [
  ['lab value', 'src/routes/care/labs/+page.svelte', /\{r\.value\} \{r\.unit\}|`\$\{r\.value\} \$\{r\.unit\}`/],
  ['clinician summary lab', 'src/lib/components/ClinicianSummaryDossier.svelte', /<strong>\{lab\.value\}<\/strong>/],
  ['adherence row', 'src/routes/care/doses/+page.svelte', /\{row\.dose\.dose\} \{row\.dose\.doseUnit\}/],
  ['day page lab row', 'src/lib/components/dayRows.ts', /\$\{result\.value\}/],
  ['stock editor seeds', 'src/routes/care/+page.svelte', /String\((row\.entry\.quantity|row\.entry\.dosesPerUnit)\)/],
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

  /* toFixed is for geometry, CSS values and stored text. A line that calls it is
     fine only when it is one of those uses; anything else is visible text and
     goes through fmtPlaces or fmtAmountText. */
  const NOT_TEXT =
    /setProperty|css:|style=|opacity|clip-path|inset\(|translate|top: |left: |points|\.push\(|STORED_PLACES|const (px|py|pct|round|num)\b|x\.toFixed\(1\)\},|toFixed\(\d\)\)\}%|\bcx=|\br="|\brx="|--[a-z-]+: \{|formatPlaces|String\(\+|\.map\(|Number\(\(|SPINE_X|const r = |step \* i/;
  it('only geometry, CSS and stored-text lines call toFixed', () => {
    const files = walk(root + 'src').filter((p) => /\.(svelte|ts)$/.test(p) && !/\.test\.ts$/.test(p));
    const offenders = files.flatMap((p) =>
      read(p.slice(root.length))
        .split('\n')
        .map((line, i) => [i + 1, line] as const)
        .filter(([, line]) => /\.toFixed\(/.test(line) && !/^\s*(\/?\*|\/\/)/.test(line) && !NOT_TEXT.test(line))
        .map(([n, line]) => `${p.slice(root.length)}:${n}: ${line.trim()}`)
    );
    expect(offenders).toEqual([]);
  });
});
