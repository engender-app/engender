/* The one API pdf.js needs that the WebView floor does not have.

   Run in a realm with `.at` taken away, which is the only way to watch the
   polyfill work: on the machine running this it is native on all three
   prototypes, so a module that did nothing would pass every assertion below.
   The realm is a vm context of its own, because the test runner calls `.at`
   itself while it imports, so taking it from the runner's realm breaks the
   import before the module runs. */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { test } from 'vitest';

const realm = vm.createContext({ exports: {} });
const run = (code: string): unknown => vm.runInContext(code, realm);
run('delete Array.prototype.at; delete String.prototype.at; delete Object.getPrototypeOf(Uint8Array.prototype).at;');
const removed = run('typeof [].at + typeof "".at + typeof new Uint8Array().at');
const source = readFileSync(new URL('./pdf-floor.ts', import.meta.url), 'utf8');
run(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText);

test('the realm starts without it', () => {
  assert.equal(removed, 'undefinedundefinedundefined');
});

test('an array reads from the end, which is what pdf.js asks for', () => {
  assert.equal(run('[1, 2, 3].at(-1)'), 3);
  assert.equal(run('[1, 2, 3].at(0)'), 1);
  assert.equal(run('[1, 2, 3].at(-4)'), undefined);
  assert.equal(run('[1, 2, 3].at(3)'), undefined);
  assert.equal(run('[].at(-1)'), undefined);
});

test('bytes and strings get it too, because they lost it in the same browser version', () => {
  assert.equal(run('new Uint8Array([7, 8, 9]).at(-2)'), 8);
  assert.equal(run('"paper".at(-1)'), 'r');
});

test('it stays out of a for...in, the way the native one does', () => {
  assert.equal(run('const keys = []; for (const key in [1, 2]) keys.push(key); keys.join()'), '0,1');
});
