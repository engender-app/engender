/* red-team J5: a PDF is attacker-shaped input to a large parser. CVE-2024-4367
   (font eval, fixed in 4.2.67) is why pdf.js runs with isEvalSupported:false.
   Checked 2026-12-08 against the GitHub advisory database: pdfjs-dist 4.10.38
   is outside every published range (<=4.1.392, 5.6.83 to 6.2.107, <2.0.550). */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(ts|svelte|js|mjs)$/.test(name) && !name.endsWith('.test.ts')) out.push(path);
  }
  return out;
}

describe('red-team J5: pdf.js hardening', () => {
  it('pdfjs-dist is pinned to an exact version at or above 4.2.67', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    const version = pkg.dependencies['pdfjs-dist'];
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    const [major, minor, patch] = version.split('.').map(Number);
    expect(major > 4 || (major === 4 && (minor > 2 || (minor === 2 && patch >= 67)))).toBe(true);
  });

  it('the only getDocument call passes isEvalSupported: false, with font faces off', () => {
    const calls = sources(join(root, 'src')).flatMap((path) => {
      const text = readFileSync(path, 'utf8');
      return [...text.matchAll(/\.getDocument\(\{([\s\S]*?)\}\)\.promise/g)].map((m) => ({ path, body: m[1] }));
    });
    expect(calls.length).toBe(1);
    expect(calls[0].body).toMatch(/isEvalSupported:\s*false/);
    expect(calls[0].body).toMatch(/disableFontFace:\s*true/);
    expect(calls[0].body).toMatch(/useSystemFonts:\s*false/);
  });
});
