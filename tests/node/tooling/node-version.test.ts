/* A wrong Node is refused at install: package.json names the supported major
   (the one .nvmrc pins) and .npmrc makes npm enforce it. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');
const read = (file: string) => readFileSync(resolve(root, file), 'utf8');

test('engines.node allows the major .nvmrc pins and nothing newer', () => {
  const major = Number(read('.nvmrc').trim().replace(/^v/, '').split('.')[0]);
  const { engines } = JSON.parse(read('package.json'));
  expect(engines?.node).toBe(`>=${major} <${major + 1}`);
});

test('npm enforces engines instead of warning', () => {
  expect(read('.npmrc')).toMatch(/^engine-strict=true$/m);
});
