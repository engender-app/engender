import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OnNavigate } from '$app/navigation';
import { animateAndroidTab, finishAndroidTab, holdAndroidTab } from './androidTabMotion';
import { ui } from '#lib/stores/ui.svelte.ts';

vi.mock('#lib/motion/blindSettle.ts', () => import('../motion/blindSettle'));
vi.mock('#lib/motion/tokens.ts', () => import('../motion/tokens'));
vi.mock('#lib/motion/screenArrival.ts', () => import('../motion/screenArrival'));
vi.mock('#lib/motion/outgoingScreen.ts', () => ({ dropOutgoingScreens: vi.fn() }));
vi.mock('./scroll-region', () => ({ restoreScroll: vi.fn() }));
vi.mock('#lib/stores/ui.svelte.ts', () => ({ ui: { tabMoving: false } }));

class Element {
  children: Element[] = [];
  isConnected = true;
  style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  translate = 'none';
  opacity = '1';
  scale = '1';
  classList = { add: vi.fn(), remove: vi.fn() };
  height = 100;
  bottom = 100;
  blind: Element | null = null;
  parts: Element[] = [];
  rings: Element[] = [];
  screen: Element | null = null;
  animations: { frames: Keyframe[]; options: KeyframeAnimationOptions; currentTime: number | null; pause: ReturnType<typeof vi.fn>; play: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn>; finished: Promise<void>; finish: () => void }[] = [];
  getBoundingClientRect() { return { top: 0, bottom: this.bottom, height: this.height }; }
  closest() { return this.screen; }
  contains(child: Element): boolean { return child === this || this.children.some((element) => element.contains(child)); }
  querySelector() { return this.blind; }
  querySelectorAll(selector: string) { return selector.includes('part') ? this.parts : this.rings; }
  animate(frames: Keyframe[], options: KeyframeAnimationOptions) {
    let finish!: () => void;
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    const animation = {
      frames, options, currentTime: null as number | null,
      pause: vi.fn(), play: vi.fn(), cancel: vi.fn(),
      finished, finish
    };
    this.animations.push(animation);
    return animation;
  }
}

let field: Element;
let screen: Element;
let frames: FrameRequestCallback[];

beforeEach(() => {
  finishAndroidTab();
  field = new Element();
  screen = new Element();
  field.screen = screen;
  field.blind = new Element();
  field.parts = [new Element()];
  field.children = [field.blind, ...field.parts];
  screen.children = [field, new Element()];
  frames = [];
  vi.stubGlobal('HTMLElement', Element);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('getComputedStyle', (element: Element) => ({
    getPropertyValue: (name: string) => name === '--stagger-ring' ? '30ms' : name === '--ease-in-out' ? 'ease-in-out' : '',
    translate: element.translate, opacity: element.opacity, scale: element.scale
  }));
  vi.stubGlobal('document', {
    documentElement: { dataset: {} },
    querySelector: () => field
  });
});
afterEach(() => vi.unstubAllGlobals());

async function arrive() {
  let complete!: () => void;
  const departing = animateAndroidTab({
    to: { url: new URL('https://localhost/calendar') },
    complete: new Promise<void>((resolve) => { complete = resolve; })
  } as OnNavigate);
  const exits = animations().filter((animation) => animation.frames.at(-1)?.opacity === 0);
  exits.forEach((animation) => animation.finish());
  await departing;
  // The route swap mounts a new page. Keep only its arrival animations below.
  for (const element of [...screen.children, ...field.parts]) {
    element.animations = element.animations.filter((animation) => !exits.includes(animation));
  }
  complete();
  await Promise.resolve();
}
function paint() {
  const pending = frames.splice(0);
  pending.forEach((callback) => callback(0));
}
function animations() {
  return [...screen.children, ...field.parts]
    .flatMap((element) => element.animations);
}

it('holds the first positions through a paint before advancing any animation', async () => {
  await arrive();
  expect(animations().length).toBeGreaterThan(0);
  for (const animation of animations()) {
    expect(animation.pause).toHaveBeenCalledOnce();
    expect(animation.currentTime).toBe(0);
  }
  paint();
  expect(animations().every((animation) => animation.play.mock.calls.length === 0)).toBe(true);
  paint();
  expect(animations().every((animation) => animation.play.mock.calls.length === 1)).toBe(true);
});

it('carries the visible edge of an interrupted motion and moves its ink on the same curve', async () => {
  field.translate = '0px 50px';
  await arrive();
  const edge = field.animations[0];
  expect(edge.frames[0]).toEqual({ translate: '0 50px' });
  expect(field.style.setProperty).toHaveBeenCalledWith('--tab-bridge-height', '150px');
  expect(field.parts[0].animations.every((animation) => animation.frames.every((frame) => !('translate' in frame)))).toBe(true);
});

it('cancels preparation when another navigation removes the incoming screen', async () => {
  await arrive();
  screen.isConnected = false;
  paint();
  paint();
  expect(animations().every((animation) => animation.cancel.mock.calls.length === 1)).toBe(true);
  expect(animations().every((animation) => animation.play.mock.calls.length === 0)).toBe(true);
});

it('tracks the field motion until its animation finishes', async () => {
  await arrive();
  paint();
  paint();
  expect(ui.tabMoving).toBe(true);
  field.animations[0].finish();
  await vi.waitFor(() => expect(ui.tabMoving).toBe(false));
});

it('does not let an older field release a newer arrival', async () => {
  await arrive();
  const oldEdge = field.animations[0];
  await arrive();
  oldEdge.finish();
  await oldEdge.finished;
  await Promise.resolve();
  expect(ui.tabMoving).toBe(true);
  field.animations[1].finish();
  await vi.waitFor(() => expect(ui.tabMoving).toBe(false));
});

it('releases a superseded navigation before its destination mounts', async () => {
  let complete!: () => void;
  const departing = animateAndroidTab({
    to: { url: new URL('https://localhost/calendar') },
    complete: new Promise<void>((resolve) => { complete = resolve; })
  } as OnNavigate);
  expect(ui.tabMoving).toBe(true);
  finishAndroidTab();
  await departing;
  complete();
  await Promise.resolve();
  expect(ui.tabMoving).toBe(false);
  expect(field.animations).toHaveLength(0);
  expect(animations().every((animation) => animation.cancel.mock.calls.length > 0)).toBe(true);
});

it('keeps the route until outgoing content fades, including content beside a nested field', async () => {
  const header = new Element();
  const greeting = new Element();
  header.children = [field, greeting];
  screen.children[0] = header;
  let released = false;
  const departing = animateAndroidTab({
    to: { url: new URL('https://localhost/calendar') },
    complete: new Promise<void>(() => {})
  } as OnNavigate).then(() => { released = true; });
  await Promise.resolve();
  expect(released).toBe(false);
  expect(field.animations).toHaveLength(0);
  expect(field.blind!.animations).toHaveLength(0);
  const exits = [...greeting.animations, ...field.parts[0].animations, ...screen.children[1].animations];
  expect(exits).toHaveLength(3);
  for (const animation of exits) {
    expect(animation.frames).toEqual([{ opacity: '1' }, { opacity: 0 }]);
    animation.finish();
  }
  await departing;
  expect(released).toBe(true);
  finishAndroidTab();
});

it('holds partially faded ink until the superseding navigation completes', async () => {
  const released: string[] = [];
  const first = animateAndroidTab({
    to: { url: new URL('https://localhost/calendar') },
    complete: new Promise<void>(() => {})
  } as OnNavigate).then(() => { released.push('first'); });
  const body = screen.children[1];
  const exit = body.animations[0];
  body.opacity = '0.25';
  exit.cancel.mockImplementation(() => { body.opacity = '1'; });
  let complete!: () => void;
  const second = animateAndroidTab({
    to: { url: new URL('https://localhost/more') },
    complete: new Promise<void>((resolve) => { complete = resolve; })
  } as OnNavigate).then(() => { released.push('second'); });
  await Promise.resolve();
  expect(released).toEqual([]);
  expect(exit.pause).toHaveBeenCalledOnce();
  expect(exit.cancel).not.toHaveBeenCalled();
  expect(body.animations[1].frames[0]).toEqual({ opacity: '0.25' });
  finishAndroidTab();
  await Promise.all([first, second]);
  expect(released).toEqual(['first', 'second']);
  complete();
  await Promise.resolve();
  expect(exit.cancel).toHaveBeenCalledOnce();
});

it('holds a faded route while a navigation that started during the fade is still loading', async () => {
  let released = false;
  const departing = animateAndroidTab({
    to: { url: new URL('https://localhost/calendar') },
    complete: new Promise<void>(() => {})
  } as OnNavigate).then(() => { released = true; });
  // A deep link tapped mid-fade: its onNavigate waits for the route to load.
  holdAndroidTab({ to: {}, complete: new Promise<void>(() => {}) });
  animations().forEach((animation) => animation.finish());
  for (let i = 0; i < 5; i++) await Promise.resolve();
  expect(released).toBe(false);
  // Its onNavigate takes the superseded route over and releases both together.
  const release = finishAndroidTab(new Promise<void>(() => {}));
  expect(released).toBe(false);
  release();
  await departing;
  expect(released).toBe(true);
});

it('releases a held route when the navigation that held it never arrives', async () => {
  let released = false;
  const departing = animateAndroidTab({
    to: { url: new URL('https://localhost/calendar') },
    complete: new Promise<void>(() => {})
  } as OnNavigate).then(() => { released = true; });
  let cancel!: () => void;
  holdAndroidTab({ to: {}, complete: new Promise<void>((_, reject) => { cancel = () => reject(new Error('cancelled')); }) });
  animations().forEach((animation) => animation.finish());
  for (let i = 0; i < 5; i++) await Promise.resolve();
  expect(released).toBe(false);
  cancel();
  await departing;
  expect(released).toBe(true);
  finishAndroidTab();
});

it('closes sun rings in order before releasing the route', async () => {
  const rings = Array.from({ length: 5 }, () => new Element());
  field.blind!.rings = rings;
  let released = false;
  const departing = animateAndroidTab({
    to: { url: new URL('https://localhost/calendar') },
    complete: new Promise<void>(() => {})
  } as OnNavigate).then(() => { released = true; });
  animations().forEach((animation) => animation.finish());
  await Promise.resolve();
  expect(released).toBe(false);
  expect(rings.map((ring) => ring.animations[0].options.delay)).toEqual([0, 30, 60, 90, 120]);
  for (const ring of rings) {
    expect(ring.animations[0].frames).toEqual([{ scale: '1' }, { scale: 0 }]);
    ring.animations[0].finish();
  }
  await departing;
  expect(released).toBe(true);
  finishAndroidTab();
});
