/* Import reading shared by the tests that follow the module graph: real
   executable imports (comments and import-shaped strings do not count),
   with `$lib/` resolved to src/lib. */
import { statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import { parse } from 'svelte/compiler';

export const ROOT = resolve(__dirname, '../../..');
const EXTS = ['.ts', '.svelte', '.js', '.svelte.ts', '.svelte.js'];

export function resolveSpecifier(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('$lib/')) base = join(ROOT, 'src/lib', spec.slice(5));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  base = base.replace(/\?.*$/, '');
  const candidates = [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => join(base, 'index' + e))];
  return candidates.find((c) => /\.\w+$/.test(c) && safeIsFile(c)) ?? null;
}

function safeIsFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Read executable imports, including Svelte template expressions.
    `runtimeOnly` leaves out `import type` and `export type` in .ts files. */
export function importSpecifiers(text: string, file: string, { runtimeOnly = false } = {}): string[] {
  const specifiers: string[] = [];
  if (file.endsWith('.svelte')) {
    const literal = (value: unknown): string | null => {
      if (!value || typeof value !== 'object') return null;
      const node = value as Record<string, unknown>;
      return typeof node.value === 'string' ? node.value : null;
    };
    const visit = (value: unknown) => {
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (!value || typeof value !== 'object') return;
      const node = value as Record<string, unknown>;
      let source: unknown;
      if (['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(String(node.type))) {
        source = node.source;
      } else if (node.type === 'NewExpression') {
        const callee = node.callee as { type?: string; name?: string };
        if (callee.type === 'Identifier' && callee.name === 'URL') source = (node.arguments as unknown[])[0];
      }
      const specifier = literal(source);
      if (specifier !== null) specifiers.push(specifier);
      Object.values(node).forEach(visit);
    };
    visit(parse(text, { modern: true }));
  } else {
    const visit = (node: ts.Node) => {
      let source: ts.Node | undefined;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const clause = ts.isImportDeclaration(node) ? node.importClause : node;
        if (!(runtimeOnly && clause && 'isTypeOnly' in clause && clause.isTypeOnly)) source = node.moduleSpecifier;
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        source = node.arguments[0];
      } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'URL') {
        source = node.arguments?.[0];
      }
      if (source && ts.isStringLiteralLike(source)) specifiers.push(source.text);
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  }
  return specifiers;
}
