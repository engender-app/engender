import { afterEach, describe, expect, it, vi } from 'vitest';
import { coverLoops } from './coverLoops';
import { homeAmbient } from './homeAmbient';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

class Breath {
  animationName = 'breathe';
  playState = 'running';
  currentTime: number | null = 0;
  timing: { iterations: number; delay: number };
  constructor(delay: number, private iteration: number | null) {
    this.timing = { iterations: Infinity, delay };
  }
  effect = {
    getComputedTiming: () => ({ currentIteration: this.iteration }),
    getTiming: () => this.timing,
    updateTiming: (change: { iterations: number }) => { this.timing = { ...this.timing, ...change }; }
  };
}

function attachHome(rings: Breath[] = []) {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { hidden: false, getAnimations: () => [] });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('CSSAnimation', Breath);
  let active = true;
  let doorChanged = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { doorChanged = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const door = { hasAttribute: () => active };
  const home = {
    dataset: { homeAmbient: 'running' },
    closest: () => door,
    querySelectorAll: () => rings.map((ring) => ({ getAnimations: () => (ring.playState === 'finished' ? [] : [ring]) }))
  } as unknown as HTMLElement;
  const detach = homeAmbient(home) as () => void;
  return { home, doc, detach, disconnect, setActive(value: boolean) { active = value; doorChanged(); } };
}

describe('Today at rest', () => {
  it('settles one breath (--dur-breathe, 7s) after the last input and starts a fresh deadline on input', () => {
    const { home, doc, detach } = attachHome();
    vi.advanceTimersByTime(6_999);
    expect(home.dataset.homeAmbient).toBe('running');
    doc.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(6_999);
    expect(home.dataset.homeAmbient).toBe('running');
    vi.advanceTimersByTime(1);
    expect(home.dataset.homeAmbient).toBe('still');
    doc.dispatchEvent(new Event('pointerdown'));
    expect(home.dataset.homeAmbient).toBe('running');
    vi.advanceTimersByTime(7_000);
    expect(home.dataset.homeAmbient).toBe('still');
    detach();
  });

  it('takes input while awake without touching a timer', () => {
    const { doc, detach } = attachHome();
    const set = vi.spyOn(globalThis, 'setTimeout');
    const cleared = vi.spyOn(globalThis, 'clearTimeout');
    for (let i = 0; i < 50; i++) doc.dispatchEvent(new Event('pointermove'));
    expect(set).not.toHaveBeenCalled();
    expect(cleared).not.toHaveBeenCalled();
    detach();
  });

  it('lets each ring finish the breath it is in, and starts none still in its delay', () => {
    const mid = new Breath(850, 2);
    const waiting = new Breath(960, null);
    const { detach } = attachHome([mid, waiting]);
    vi.advanceTimersByTime(7_000);
    expect(mid.timing.iterations).toBe(3);
    expect(waiting.timing.iterations).toBe(0);
    expect(mid.playState).toBe('running');
    detach();
  });

  it('wakes a rested ring from rest, a breath-delay behind the first, and leaves one mid-breath where it is', () => {
    const first = new Breath(850, 1);
    const second = new Breath(960, 1);
    const midway = new Breath(1070, 1);
    const { home, doc, detach } = attachHome([first, second, midway]);
    vi.advanceTimersByTime(7_000);
    first.playState = 'finished';
    second.playState = 'finished';
    midway.currentTime = 9_000;
    doc.dispatchEvent(new Event('pointerdown'));
    expect(home.dataset.homeAmbient).toBe('running');
    for (const ring of [first, second, midway]) expect(ring.timing.iterations).toBe(Infinity);
    expect(first.currentTime).toBe(850);
    expect(second.currentTime).toBe(850);
    expect(midway.currentTime).toBe(9_000);
    detach();
  });

  it.each(['keydown', 'click', 'focusin', 'wheel', 'pointermove', 'scroll'])('wakes on %s, including accessible activation', (event) => {
    const { home, doc, detach } = attachHome();
    vi.advanceTimersByTime(7_000);
    doc.dispatchEvent(new Event(event));
    expect(home.dataset.homeAmbient).toBe('running');
    expect(vi.getTimerCount()).toBe(1);
    detach();
  });

  it('keeps a hidden retained Today at rest despite input, then wakes on its visit', () => {
    const { home, doc, detach, setActive } = attachHome();
    setActive(false);
    expect(home.dataset.homeAmbient).toBe('still');
    expect(vi.getTimerCount()).toBe(0);
    doc.dispatchEvent(new Event('pointerdown'));
    expect(home.dataset.homeAmbient).toBe('still');
    setActive(true);
    expect(home.dataset.homeAmbient).toBe('running');
    expect(vi.getTimerCount()).toBe(1);
    detach();
  });

  it('rests while the document is hidden and removes listeners on teardown', () => {
    const { home, doc, detach, disconnect } = attachHome();
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(home.dataset.homeAmbient).toBe('still');
    expect(vi.getTimerCount()).toBe(0);
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(home.dataset.homeAmbient).toBe('running');
    detach();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    doc.dispatchEvent(new Event('pointerdown'));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('takes no input behind an overlay as a touch on Today, and wakes as the overlay clears', () => {
    const { home, doc, detach } = attachHome();
    const loops = coverLoops([{ contains: (element: unknown) => element === home, getAnimations: () => [] } as unknown as Element]);
    loops.cover();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(20_000);
    doc.dispatchEvent(new Event('pointerdown'));
    expect(home.dataset.homeAmbient).toBe('running');
    expect(vi.getTimerCount()).toBe(0);
    loops.uncover();
    expect(home.dataset.homeAmbient).toBe('running');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(7_000);
    expect(home.dataset.homeAmbient).toBe('still');
    detach();
  });
});
