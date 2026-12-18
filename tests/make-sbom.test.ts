/* scripts/make-sbom.mjs on this repository's own lockfile, wasm/build.sh and
   a real `gradlew :app:dependencies` excerpt, so a change to any of them that
   the reader no longer understands fails here and not in a release. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { androidComponents, buildSbom, wasmComponents } from '../scripts/make-sbom.mjs';

const root = resolve(__dirname, '..');
const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'));
const buildScript = readFileSync(resolve(root, 'wasm/build.sh'), 'utf8');

const GRAPH = `
releaseRuntimeClasspath - Resolved configuration for runtime for variant: release
+--- androidx.appcompat:appcompat:1.8.0
|    +--- androidx.activity:activity:1.8.0 -> 1.13.0
|    |    \\--- androidx.annotation:annotation:1.8.1 -> 1.10.0 (*)
|    \\--- org.jetbrains.kotlin:kotlin-stdlib -> 2.2.20
+--- project :capacitor-android
\\--- org.jetbrains:annotations:13.0 -> 23.0.0 (c)
`;

const sbom = buildSbom({ version: '1.5.1', lock, buildScript, androidGraph: GRAPH, now: new Date('2026-12-18T00:00:00Z'), serial: '00000000-0000-4000-8000-000000000000' });
const named = (name: string) => sbom.components.filter((c: { name: string }) => c.name === name);

describe('make-sbom', () => {
  it('is a CycloneDX 1.6 document for the app at the given version', () => {
    expect(sbom.bomFormat).toBe('CycloneDX');
    expect(sbom.specVersion).toBe('1.6');
    expect(sbom.serialNumber).toMatch(/^urn:uuid:[0-9a-f-]{36}$/);
    expect(sbom.metadata.component).toMatchObject({ type: 'application', name: 'engender', version: '1.5.1' });
  });

  it('names the WebAssembly built from source, pinned', () => {
    const names = wasmComponents(buildScript).map((c: { name: string }) => c.name).sort();
    expect(names).toEqual(['hash-wasm', 'openjpeg', 'pdf.js.openjpeg', 'sqlite', 'sqlite3mc', 'tesseract.js-core']);
    expect(named('sqlite')[0]).toMatchObject({ version: '3.50.4' });
    expect(named('sqlite3mc')[0]).toMatchObject({ version: '2.2.4' });
    expect(named('sqlite')[0].hashes[0].content).toMatch(/^[0-9a-f]{64}$/);
    expect(named('openjpeg')[0].version).toMatch(/^[0-9a-f]{40}$/);
  });

  it('lists every package the lockfile pins, with hex digests', () => {
    const pinned = Object.keys(lock.packages).filter((p) => p.startsWith('node_modules/'));
    expect(sbom.components.filter((c: { purl?: string }) => c.purl?.startsWith('pkg:npm/'))).toHaveLength(pinned.length);
    const svelte = named('svelte')[0];
    expect(svelte.hashes[0].content).toMatch(/^[0-9a-f]{128}$/);
    expect(named('@capacitor/core')[0].purl).toMatch(/^pkg:npm\/%40capacitor\/core@/);
  });

  it('lists the Android libraries at the version Gradle resolved, once each', () => {
    const maven = sbom.components.filter((c: { purl?: string }) => c.purl?.startsWith('pkg:maven/')).map((c: { purl: string }) => c.purl);
    expect(maven).toEqual([
      'pkg:maven/androidx.activity/activity@1.13.0',
      'pkg:maven/androidx.annotation/annotation@1.10.0',
      'pkg:maven/androidx.appcompat/appcompat@1.8.0',
      'pkg:maven/org.jetbrains.kotlin/kotlin-stdlib@2.2.20',
      'pkg:maven/org.jetbrains/annotations@23.0.0'
    ]);
    expect(androidComponents('+--- project :capacitor-android')).toEqual([]);
  });

  it('refuses to write a file when a source yields nothing', () => {
    expect(() => buildSbom({ version: '1.5.1', lock, buildScript: 'echo nothing', androidGraph: GRAPH })).toThrow(/came back thin/);
  });

  it('has unique bom-refs and a dependency tree that points only at listed components', () => {
    const refs = sbom.components.map((c: { 'bom-ref': string }) => c['bom-ref']);
    expect(new Set(refs).size).toBe(refs.length);
    const known = new Set([...refs, sbom.metadata.component['bom-ref']]);
    for (const dep of sbom.dependencies) {
      expect(known.has(dep.ref)).toBe(true);
      for (const to of dep.dependsOn) expect(known.has(to), to).toBe(true);
    }
  });
});
