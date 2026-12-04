/* A build's source maps, kept out of everything that ships and attached to the GitHub
   release instead. Vite writes them as `hidden` (no sourceMappingURL comment), and
   build-locales.mjs moves them out of build/ before the precache list, the web bundle or
   the APK can include them. package-release.mjs packs them as
   engender-web-sourcemaps-<version>.tar.gz.

   Reading a location from a problem report back to source, from the unpacked asset:

     node scripts/source-maps.mjs <sourcemaps dir> chunks/Bx1.js:1:2345 ...

   prints source:line:column (line from 1, column from 0, as maps count) and the original
   name where the map has one. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Moves every `.map` under `buildDir` to the same path under `outDir`, which is emptied
    first. Returns how many moved.
    @param {string} buildDir @param {string} outDir */
export function moveSourceMaps(buildDir, outDir) {
  rmSync(outDir, { recursive: true, force: true });
  let moved = 0;
  for (const entry of readdirSync(buildDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.map')) continue;
    const from = join(entry.parentPath, entry.name);
    const to = join(outDir, relative(buildDir, from));
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
    moved++;
  }
  return moved;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** One mapping segment's fields, from base64 VLQ. @param {string} segment */
function decodeSegment(segment) {
  /** @type {number[]} */
  const values = [];
  let value = 0;
  let shift = 0;
  for (const char of segment) {
    const digit = BASE64.indexOf(char);
    if (digit < 0) throw new Error(`not a source map segment: ${segment}`);
    value += (digit & 31) << shift;
    if (digit & 32) {
      shift += 5;
      continue;
    }
    values.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0;
    shift = 0;
  }
  return values;
}

/** The original position of `location` (`/path:line:column`, both from 1, as a browser's
    stack gives them), read from the map beside it under `mapsDir`.
    @param {string} mapsDir @param {string} location
    @returns {{ source: string, line: number, column: number, name: string | null }} */
export function mapLocation(mapsDir, location) {
  const match = /^(.*):(\d+):(\d+)$/.exec(location);
  if (!match) throw new Error(`not a location: ${location}`);
  const [, path, lineText, columnText] = match;
  // A report drops the /_app/immutable/ every built chunk sits under.
  const relativePath = path.startsWith('/') ? path.slice(1) : `_app/immutable/${path}`;
  const mapPath = join(mapsDir, `${relativePath}.map`);
  if (!existsSync(mapPath)) throw new Error(`no map for ${path} in ${mapsDir}`);
  const map = JSON.parse(readFileSync(mapPath, 'utf8'));
  const targetLine = Number(lineText) - 1;
  const targetColumn = Number(columnText) - 1;

  // Every field but the generated column runs on across lines; walk up to the line asked.
  let source = 0;
  let line = 0;
  let column = 0;
  let name = 0;
  /** @type {{ source: number, line: number, column: number, name: number | null } | null} */
  let found = null;
  const lines = map.mappings.split(';');
  for (let index = 0; index <= targetLine && index < lines.length; index++) {
    let generated = 0;
    for (const segment of lines[index].split(',')) {
      if (!segment) continue;
      const fields = decodeSegment(segment);
      generated += fields[0];
      if (fields.length < 4) continue;
      source += fields[1];
      line += fields[2];
      column += fields[3];
      if (fields.length > 4) name += fields[4];
      if (index === targetLine && generated <= targetColumn) {
        found = { source, line, column, name: fields.length > 4 ? name : null };
      }
    }
  }
  if (!found) throw new Error(`${location} is not in its map`);
  const original = map.sources[found.source].replace(/^(\.\.\/)+/, '');
  return {
    source: original,
    line: found.line + 1,
    column: found.column,
    name: found.name === null ? null : (map.names[found.name] ?? null)
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mapsDir, ...locations] = process.argv.slice(2);
  if (!mapsDir || !locations.length) {
    console.error('Usage: node scripts/source-maps.mjs <sourcemaps dir> <path:line:column> ...');
    process.exit(1);
  }
  for (const location of locations) {
    const { source, line, column, name } = mapLocation(mapsDir, location);
    console.log(`${location}  ->  ${source}:${line}:${column}${name ? ` (${name})` : ''}`);
  }
}
