import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coverLoops, isBehindCover, onCoverChange, ownLoop, settlingLoop, untilCovering } from './coverLoops';

class FakeElement {
  constructor(private readonly inside: FakeElement[] = []) {}
  contains(other: unknown): boolean {
    return other === this || this.inside.some((child) => child.contains(other));
  }
  getAnimations(options?: { subtree?: boolean }): FakeAnimation[] {
    return animations.filter((animation) => options?.subtree ? this.contains(animation.effect.target) : animation.effect.target === this);
  }
}

class FakeAnimation {
  playState = 'running';
  pending = false;
  currentTime = 1234;
  effect: { target: FakeElement; getComputedTiming: () => { iterations: number } };
  pause = vi.fn(() => { this.playState = 'paused'; });
  play = vi.fn(() => { this.playState = 'running'; });
  constructor(target: FakeElement, iterations = Infinity) {
    this.effect = { target, getComputedTiming: () => ({ iterations }) };
  }
}

let animations: FakeAnimation[] = [];
let listeners: Map<string, (event: unknown) => void>;
const doc = {
  /* WebKit 27.2 (Playwright's WPE build) crashed the page in document.getAnimations()
     once a view transition had run, on every sheet over Settings. */
  getAnimations: () => { throw new Error('a cover must not ask the whole document'); },
  addEventListener: vi.fn((type: string, listener: (event: unknown) => void) => listeners.set(type, listener)),
  removeEventListener: vi.fn((type: string) => listeners.delete(type))
};

beforeEach(() => {
  animations = [];
  listeners = new Map();
  doc.addEventListener.mockClear();
  doc.removeEventListener.mockClear();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', FakeElement);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A background with one element in it, and an element outside it. */
function scene() {
  const ring = new FakeElement();
  const background = new FakeElement([ring]);
  const overlay = new FakeElement();
  return { ring, background, overlay };
}

const asElements = (...elements: FakeElement[]) => elements as unknown as Element[];

describe('coverLoops', () => {
  it('pauses running endless loops behind the cover and plays them on from where they stood', () => {
    const { ring, background, overlay } = scene();
    const loop = new FakeAnimation(ring);
    const finite = new FakeAnimation(ring, 1);
    const owned = new FakeAnimation(ring);
    const outside = new FakeAnimation(overlay);
    animations = [loop, finite, owned, outside];
    ownLoop(owned as unknown as Animation);
    const loops = coverLoops(asElements(background));
    loops.cover();
    expect(loop.pause).toHaveBeenCalledOnce();
    expect(finite.pause).not.toHaveBeenCalled();
    expect(owned.pause).not.toHaveBeenCalled();
    expect(outside.pause).not.toHaveBeenCalled();
    expect(isBehindCover(ring as unknown as Element)).toBe(true);
    expect(isBehindCover(overlay as unknown as Element)).toBe(false);
    loops.uncover();
    expect(loop.play).toHaveBeenCalledOnce();
    expect(loop.currentTime).toBe(1234);
    expect(isBehindCover(ring as unknown as Element)).toBe(false);
  });

  it('pauses a loop on its way to rest even though its iteration count is finite', () => {
    const { ring, background } = scene();
    const settling = new FakeAnimation(ring, 3);
    animations = [settling];
    settlingLoop(settling as unknown as Animation);
    const loops = coverLoops(asElements(background));
    loops.cover();
    expect(settling.pause).toHaveBeenCalledOnce();
    loops.uncover();
    expect(settling.play).toHaveBeenCalledOnce();
  });

  it('hands a loop still behind a second cover to it, whichever clears first', () => {
    const { ring, background } = scene();
    const loop = new FakeAnimation(ring);
    animations = [loop];
    const first = coverLoops(asElements(background));
    first.cover();
    const second = coverLoops(asElements(background));
    second.cover();
    first.uncover();
    expect(loop.play).not.toHaveBeenCalled();
    expect(isBehindCover(ring as unknown as Element)).toBe(true);
    second.uncover();
    expect(loop.play).toHaveBeenCalledOnce();
  });

  it('pauses a loop that starts behind a cover, and stops listening once nothing is covered', () => {
    const { ring, background } = scene();
    const loops = coverLoops(asElements(background));
    loops.cover();
    const late = new FakeAnimation(ring);
    animations = [late];
    listeners.get('animationstart')?.({ target: ring });
    expect(late.pause).toHaveBeenCalledOnce();
    loops.uncover();
    expect(late.play).toHaveBeenCalledOnce();
    expect(listeners.has('animationstart')).toBe(false);
  });

  it('does nothing on a second uncover, or on a cover that resolves after its overlay closed', () => {
    const { ring, background } = scene();
    const loop = new FakeAnimation(ring);
    animations = [loop];
    const notified = vi.fn();
    const unwatch = onCoverChange(notified);
    const loops = coverLoops(asElements(background));
    loops.cover();
    loops.uncover();
    loops.uncover();
    expect(loop.play).toHaveBeenCalledOnce();
    expect(notified).toHaveBeenCalledTimes(2);
    const closed = coverLoops(asElements(background));
    closed.uncover();
    closed.cover();
    expect(loop.pause).toHaveBeenCalledOnce();
    expect(notified).toHaveBeenCalledTimes(2);
    unwatch();
  });
});

describe('untilCovering', () => {
  let frames: FrameRequestCallback[];
  let opacity: string;
  beforeEach(() => {
    frames = [];
    opacity = '0';
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
    vi.stubGlobal('getComputedStyle', () => ({ opacity }));
  });
  const frame = () => frames.shift()?.(0);

  it('waits for full opacity with no arrival running on two frames in a row', () => {
    const scrim = new FakeElement();
    const then = vi.fn();
    untilCovering(scrim as unknown as Element, then);
    // Opaque on the first frame but the arrival has not started yet: it starts a frame late.
    opacity = '1';
    frame();
    const arrival = new FakeAnimation(scrim, 1);
    animations = [arrival];
    opacity = '0.4';
    frame();
    frame();
    expect(then).not.toHaveBeenCalled();
    arrival.playState = 'finished';
    opacity = '1';
    frame();
    expect(then).not.toHaveBeenCalled();
    frame();
    expect(then).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(0);
  });

  it('never covers once cancelled by an early close', () => {
    const scrim = new FakeElement();
    const then = vi.fn();
    const cancel = untilCovering(scrim as unknown as Element, then);
    opacity = '1';
    frame();
    cancel();
    frame();
    expect(then).not.toHaveBeenCalled();
  });
});
