import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const sheetFile = readFileSync(root + '/src/lib/components/Sheet.svelte', 'utf8');
/* The background lock and the focus trap moved here, when the letter arrival became the
   second surface that covers the whole shell. The guarantees below are unchanged and still
   Sheet's, so they are asserted against whichever file now carries each line rather than
   loosened - a rule tested in one file holds nowhere else. */
const overlayLockFile = readFileSync(root + '/src/lib/components/overlayLock.ts', 'utf8');

describe('Sheet initial focus contract', () => {
  it('does not invoke focus synchronously upon attachment', () => {
    // Synchronous focus upon attachment flushes layout before CSS transition keyframes attach on Android WebView,
    // causing a 434-607px entrance teleport.
    expect(sheetFile).not.toMatch(/function focusInitial\(node[^{]*\{\s*sheetEl = node;\s*const field[^;]*;\s*\(field \?\? node\)\.focus\(\);/);
  });

  it('defers focus to introend', () => {
    expect(sheetFile).toContain("node.addEventListener('introend'");
  });

  it('passes preventScroll: true on initial focus and tab trap invocations', () => {
    expect(sheetFile).toContain('(target && !opensKeyboard(target) ? target : node).focus({ preventScroll: true })');
    expect(overlayLockFile).toContain('target.focus({ preventScroll: true })');
  });

  it('never sends initial focus to a field that would open the keyboard', () => {
    // Focusing a text field the instant a sheet appears pops the on-screen
    // keyboard before anyone has asked to type anything - the sheet itself
    // takes focus instead in that case. Readonly is excluded: a DatePicker's
    // altInput is a readonly text input and never raises the keyboard, so
    // the appointment sheet's date field must still be eligible.
    expect(sheetFile).toContain('function opensKeyboard(');
    expect(sheetFile).toContain('!el.readOnly');
  });

  it('intercepts tab navigation before introend settles', () => {
    expect(overlayLockFile).toContain('owningRegion === -1');
  });

  it('still reaches the lock and shared overlay owner from the sheet itself', () => {
    // The two above are only Sheet's guarantees while Sheet is still wired
    // to the module that carries them.
    expect(sheetFile).toContain("from './overlayLock'");
    expect(sheetFile).toContain('lockBackground');
    expect(sheetFile).toContain("registerOverlay(node, { dismiss: (by) => close(by === 'back'), entry: !unguarded })");
  });
});

describe('Sheet backdrop scrim contract', () => {
  it('uses dedicated scrimFade transition without unconstrained dynamic fade', () => {
    expect(sheetFile).toContain('transition:scrimFade');
    expect(sheetFile).not.toMatch(/transition:fade/);
  });

  it('disables CSS transitions on sheet-scrim-tint to prevent WAAPI conflict', () => {
    expect(sheetFile).toMatch(/\.sheet-scrim-tint\s*\{[^}]*transition:\s*none;/);
  });
});
