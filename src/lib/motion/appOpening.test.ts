import { describe, expect, it } from 'vitest';

import { crossBootFailure, interruptOpening, openApp, takeInterruptedOpening } from './appOpening';

/** The blind's own element, as the carry treats it: a style bag. */
const el = () => {
  const props = new Map<string, string>();
  const style: any = {
    props,
    setProperty(name: string, value: string) {
      props.set(name, value);
    },
    removeProperty(name: string) {
      props.delete(name);
    }
  };
  return { style };
};

/** A document with one field, a root that records what is stamped on it, and
    a `startViewTransition` that hands back the callback so a test can drive
    the frames itself. */
function fakeDocument({
  present = true,
  readyRejects = false,
  gateSun = false,
  landing = '/',
  reduced = false,
  /** The computed colours of the gate's field paint and the landing's. */
  fields = { gate: 'rgb(245, 169, 184)', app: 'rgb(245, 169, 184)' },
  /** What the transition's pseudo elements report, by selector. */
  pseudos = {} as Record<string, Record<string, string>>
} = {}) {
  const gatePaint = { colour: fields.gate };
  const appPaint = { colour: fields.app, style: { viewTransitionName: 'blind' } };
  const blind = el();
  const ring = { ...el(), getBoundingClientRect: () => ({ bottom: 0 }) };
  const field = {
    ...el(),
    getBoundingClientRect: () => ({ height: 78, top: 0, bottom: 78 }),
    querySelector: () => blind,
    querySelectorAll: (selector: string) => (selector.includes('data-flag-sun') ? [ring] : [])
  };
  const root = {
    dataset: (reduced ? { a11yMotion: 'reduce' } : {}) as Record<string, string>,
    style: {
      props: new Map<string, string>(),
      setProperty(name: string, value: string) {
        this.props.set(name, value);
      },
      removeProperty(name: string) {
        this.props.delete(name);
      }
    }
  };
  let settle: (() => void) | null = null;
  let reject: (() => void) | null = null;
  const started: Array<() => Promise<void>> = [];
  const doc = {
    documentElement: root,
    /* The URL the unlock lands on: a lock keeps the address it was taken on. */
    defaultView: {
      location: { pathname: landing },
      getComputedStyle: (el: { colour?: string }, pseudo?: string) =>
        pseudo ? (pseudos[pseudo] ?? { height: 'auto', opacity: '1', scale: 'none' }) : { clipPath: 'none', backgroundColor: el?.colour }
    },
    querySelectorAll: (selector: string) => (selector === '[data-field-blind]' ? [appPaint] : [field]),
    querySelector: (selector: string) =>
      selector.includes('data-gate-sun')
        ? gateSun ? {} : null
        : selector.includes('data-field-blind')
          ? gatePaint
          : { scrollTop: 0, getBoundingClientRect: () => ({ top: 0 }) },
    ...(present
      ? {
          startViewTransition(update: () => Promise<void>) {
            started.push(update);
            return {
              ready: readyRejects ? Promise.reject(new Error('Viewport size changed')) : Promise.resolve(),
              finished: new Promise<void>((resolve, no) => {
                settle = resolve;
                reject = () => no(new Error('superseded'));
              })
            };
          }
        }
      : {})
  };
  return {
    blind,
    ring,
    root,
    as: doc as unknown as Document,
    /** One frame of the transition: the browser calling the update callback. */
    async update() {
      await started[0]();
    },
    started,
    finish: () => settle?.(),
    supersede: () => reject?.()
  };
}

describe('the app opening', () => {
  it('commits inside the transition, never before it', async () => {
    const doc = fakeDocument();
    let committed = false;
    openApp(() => (committed = true), doc.as);
    /* The point of the whole module: the gate is still on screen when the
       browser takes its photograph, so the commit cannot have run yet. */
    expect(committed).toBe(false);
    expect(doc.started).toHaveLength(1);
    await doc.update();
    expect(committed).toBe(true);
  });

  /* Android answers the key and then opens the journal, two events that each end the gate as
     far as the screen knows, because the first is published only inside the transition. A
     second transition skipped the first: the app cut in, then the opening replayed over it. */
  it('folds a second opening into the one whose commit has not run yet', async () => {
    const doc = fakeDocument();
    const order: string[] = [];
    void openApp(() => order.push('first'), doc.as);
    void openApp(() => order.push('second'), doc.as);
    expect(doc.started).toHaveLength(1);
    await doc.update();
    expect(order).toEqual(['second']);
    /* Once the commit has run, the next opening is a transition of its own. */
    void openApp(() => order.push('third'), doc.as);
    expect(doc.started).toHaveLength(2);
  });

  it('names the gate\'s blind before the old side is captured', () => {
    const doc = fakeDocument();
    openApp(() => {}, doc.as);
    expect(doc.blind.style.viewTransitionName).toBe('blind');
  });

  it('publishes --blind-from before capture and the settle delta once the app has mounted', async () => {
    const doc = fakeDocument();
    openApp(() => {}, doc.as);
    /* Published before the outgoing capture so the blind-slide keyframe does not fallback
       to 0px. The delta between the two heights is published in swap() once the incoming
       screen has mounted. */
    expect(doc.root.style.props.get('--blind-from')).toBe('78px');
    expect(doc.root.style.props.get('--blind-delta')).toBeUndefined();
    await doc.update();
    expect(doc.root.style.props.get('--blind-delta')).toBeDefined();
  });

  it('stamps the pattern for app.css and takes it off at the end', async () => {
    const doc = fakeDocument();
    openApp(() => {}, doc.as);
    expect(doc.root.dataset.nav).toBe('open');
    await doc.update();
    doc.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(doc.root.dataset.nav).toBeUndefined();
    expect(doc.blind.style.viewTransitionName).toBe('');
  });

  /* An unlock without disguise draws Today's own sun, and the opening holds it - its rings
     stay unnamed on both sides, so each rides its side's blind capture as one picture in
     one place. */
  it("holds the sun when the gate drew Today's sun", () => {
    const doc = fakeDocument({ gateSun: true });
    openApp(() => {}, doc.as);
    expect(doc.ring.style.viewTransitionName ?? '').toBe('');
  });

  it('holds the sun on Settings, which draws the same sun in the same corner', () => {
    const doc = fakeDocument({ gateSun: true, landing: '/settings' });
    openApp(() => {}, doc.as);
    expect(doc.ring.style.viewTransitionName ?? '').toBe('');
  });

  /* Every other screen has no sun to carry the held one, so a held sun was gone from the
     first frame of the opening: the incoming blind paints over the gate's and has no rings
     on it. Named, the gate's rings close outermost first on the opening's own clock. */
  it.each(['/calendar', '/stats', '/settings/security', '/entry/new/today', '/care', '/more'])(
    'closes the gate\'s sun when the unlock lands on %s',
    (landing) => {
      const doc = fakeDocument({ gateSun: true, landing });
      openApp(() => {}, doc.as);
      expect(doc.ring.style.viewTransitionName).toBe('sun-a-0');
    }
  );

  it('names the rings per side when the gate drew no sun', () => {
    const doc = fakeDocument();
    openApp(() => {}, doc.as);
    expect(doc.ring.style.viewTransitionName).toBe('sun-a-0');
  });

  /* Reduced motion keeps one crossfade of the whole window: nothing carried or named, so
     no part of the app is drawn in place over the gate. */
  it('crossfades the whole window once under reduced motion, carrying nothing', async () => {
    const doc = fakeDocument({ reduced: true, gateSun: true, landing: '/calendar',
      fields: { gate: 'rgb(232, 234, 238)', app: 'rgb(245, 169, 184)' } });
    let committed = false;
    void openApp(() => (committed = true), doc.as);
    expect(doc.started).toHaveLength(1);
    expect(doc.root.dataset.openReduce).toBe('');
    expect(doc.blind.style.viewTransitionName ?? '').toBe('');
    expect(doc.ring.style.viewTransitionName ?? '').toBe('');
    expect(doc.root.style.props.has('--blind-from')).toBe(false);
    await doc.update();
    expect(committed).toBe(true);
    expect(doc.root.dataset.openTint).toBeUndefined();
    doc.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(doc.root.dataset.openReduce).toBeUndefined();
  });

  /* A disguised gate is grey and the app wears the flag: the field crossfades its colour
     rather than turning in one frame. */
  it('marks an opening whose field changes colour, with the colour it leaves', async () => {
    const doc = fakeDocument({ fields: { gate: 'rgb(232, 234, 238)', app: 'rgb(245, 169, 184)' } });
    void openApp(() => {}, doc.as);
    await doc.update();
    expect(doc.root.dataset.openTint).toBe('');
    expect(doc.root.style.props.get('--open-field-from')).toBe('rgb(232, 234, 238)');
    doc.finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(doc.root.dataset.openTint).toBeUndefined();
    expect(doc.root.style.props.get('--open-field-from')).toBeUndefined();
  });

  it('leaves an opening onto a field of the gate\'s own colour exactly as it was', async () => {
    const doc = fakeDocument({ gateSun: true });
    void openApp(() => {}, doc.as);
    await doc.update();
    expect(doc.root.dataset.openTint).toBeUndefined();
    expect(doc.root.style.props.has('--open-field-from')).toBe(false);
  });

  /* A lock ends an opening that is running; the gate it draws comes back from what the
     opening was showing rather than from rest. */
  it('hands a lock what the running opening was showing, once', async () => {
    const doc = fakeDocument({ landing: '/calendar', gateSun: true, pseudos: {
      '::view-transition-group(field)': { height: '204px' },
      '::view-transition-old(screen)': { opacity: '0.22' },
      '::view-transition-group(sun-a-0)': { height: '350px' },
      '::view-transition-old(sun-a-0)': { scale: '0.4' },
      '::view-transition-group(sun-a-1)': { height: '300px' },
      '::view-transition-old(sun-a-1)': { scale: '1' }
    } });
    void openApp(() => {}, doc.as);
    await doc.update();
    interruptOpening(doc.as);
    /* Per document: another document's gate takes nothing of this one's. */
    expect(takeInterruptedOpening(fakeDocument().as)).toBeNull();
    expect(takeInterruptedOpening(doc.as)).toEqual({ edge: 204, page: 0.22, rings: { 0: 0.4 } });
    expect(takeInterruptedOpening(doc.as)).toBeNull();
  });

  /* A page going hidden ends the transition itself: its pseudo elements answer nothing, and
     the gate then arrives as a gate does, not from a half state read as zero. */
  it.each([
    ['empty', { height: '', opacity: '', scale: '' }],
    ['unreadable', { height: 'auto', opacity: 'NaN', scale: 'none' }]
  ])('hands a lock nothing when the pseudo elements read %s', async (_, read) => {
    const pseudos = Object.fromEntries([
      '::view-transition-group(field)', '::view-transition-old(screen)',
      ...Array.from({ length: 8 }, (_, i) => [`::view-transition-group(sun-a-${i})`, `::view-transition-old(sun-a-${i})`]).flat()
    ].map((selector) => [selector, read]));
    const doc = fakeDocument({ landing: '/calendar', gateSun: true, pseudos });
    void openApp(() => {}, doc.as);
    await doc.update();
    interruptOpening(doc.as);
    expect(takeInterruptedOpening(doc.as)).toBeNull();
  });

  it('forgets an earlier lock\'s reading when a later lock finds no opening', async () => {
    const doc = fakeDocument({ pseudos: { '::view-transition-old(screen)': { opacity: '0.3' } } });
    void openApp(() => {}, doc.as);
    await doc.update();
    interruptOpening(doc.as);
    doc.finish();
    await Promise.resolve();
    await Promise.resolve();
    interruptOpening(doc.as);
    expect(takeInterruptedOpening(doc.as)).toBeNull();
  });

  it('holds the sun on a landing written with a trailing slash', () => {
    const doc = fakeDocument({ gateSun: true, landing: '/settings/' });
    openApp(() => {}, doc.as);
    expect(doc.ring.style.viewTransitionName ?? '').toBe('');
  });

  it('hands a lock nothing once the opening is over', async () => {
    const doc = fakeDocument({ pseudos: { '::view-transition-old(screen)': { opacity: '0.5' } } });
    void openApp(() => {}, doc.as);
    await doc.update();
    doc.finish();
    await Promise.resolve();
    await Promise.resolve();
    interruptOpening(doc.as);
    expect(takeInterruptedOpening(doc.as)).toBeNull();
  });

  it('gives the blind back when the transition is superseded, not only when it settles', async () => {
    /* Lock-on-leave landing on the frame the app opened is a real way to
       reach this, and a name left on an element makes it a stacking context
       for the rest of the session. */
    const doc = fakeDocument();
    openApp(() => {}, doc.as);
    await doc.update();
    doc.supersede();
    await Promise.resolve();
    await Promise.resolve();
    expect(doc.root.dataset.nav).toBeUndefined();
    expect(doc.blind.style.viewTransitionName).toBe('');
  });

  it('swallows ready rejecting when the browser skips the transition', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', record);
    try {
      const doc = fakeDocument({ readyRejects: true });
      void openApp(() => {}, doc.as);
      await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      process.off('unhandledRejection', record);
    }
    expect(unhandled).toEqual([]);
  });

  it('commits straight through where the browser has no view transitions', () => {
    const doc = fakeDocument({ present: false });
    let committed = false;
    openApp(() => (committed = true), doc.as);
    expect(committed).toBe(true);
    expect(doc.root.dataset.nav).toBeUndefined();
  });

  it('commits with no document at all, which is what the server has', () => {
    let committed = false;
    openApp(() => (committed = true), undefined);
    expect(committed).toBe(true);
  });
});

describe('a boot failing over the drawn route', () => {
  it('commits inside a fade-through and takes the pattern off after', async () => {
    const doc = fakeDocument();
    let committed = false;
    const done = crossBootFailure(() => (committed = true), doc.as);
    expect(committed).toBe(false);
    expect(doc.root.dataset.nav).toBe('fade-through');
    await doc.update();
    expect(committed).toBe(true);
    doc.finish();
    await done;
    expect(doc.root.dataset.nav).toBeUndefined();
  });

  it('commits at once where there are no view transitions', () => {
    const doc = fakeDocument({ present: false });
    let committed = false;
    crossBootFailure(() => (committed = true), doc.as);
    expect(committed).toBe(true);
  });
});
