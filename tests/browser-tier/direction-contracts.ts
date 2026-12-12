import { flushSync } from 'svelte';
import { setLocale } from '$lib/paraglide/runtime';
import { mountInto } from './mount';
import { mountScreen, until } from './mount-screen';
import { fixture, today, assertions, node, style, type Result } from './screen-contracts/fixture';
import { nativeSearchCancelHidden } from '../native-search-cancel.mjs';
import { flagNamesHold } from './screen-contracts/flag-names';
import KitGallery from './kit-gallery.svelte';
import ControlsGallery from './controls-gallery.svelte';
import TileBlockGallery from './tile-block-gallery.svelte';
import DirectionSamples from './screen-contracts/DirectionSamples.svelte';

function resolved(root: HTMLElement, value: string, property = 'color') {
  const sample = document.createElement('span');
  sample.style.setProperty(property, value);
  (root instanceof HTMLInputElement ? root.parentElement! : root).append(sample);
  const answer = getComputedStyle(sample).getPropertyValue(property);
  sample.remove();
  return answer;
}

type Edge = { width: string; style: string; color: string };
const sameEdge = (a: Edge, b: Edge) => a.width === b.width && a.style === b.style && a.color === b.color;

/** The edge a node draws, top side. */
function edgeOf(n: Element): Edge {
  const s = getComputedStyle(n);
  return { width: s.borderTopWidth, style: s.borderTopStyle, color: s.borderTopColor };
}

/** The edge `border` would draw with `value`, resolved beside `n`, so a
    width the browser snaps to device pixels is snapped the same way. */
function edgeLike(n: Element, value: string) {
  const sample = document.createElement('span');
  sample.style.border = value;
  n.parentElement!.append(sample);
  const answer = edgeOf(sample);
  sample.remove();
  return answer;
}

/** Rule 4: a control that is typed into or toggled draws --edge-control,
    which is not a block's 1px --outline. */
function drawsControlEdge(n: Element) {
  const control = edgeLike(n, 'var(--edge-control)');
  return (
    control.style === 'solid' &&
    !sameEdge(control, edgeLike(n, '1px solid var(--outline)')) &&
    sameEdge(edgeOf(n), control)
  );
}

/** DIRECTION Components, "A text action is accent ink": --accent-ink, bold, no underline. */
function textAction(n: HTMLElement) {
  const s = getComputedStyle(n);
  return (
    s.color === resolved(n, 'var(--accent-ink)') &&
    s.fontWeight === resolved(n, 'var(--weight-bold)', 'font-weight') &&
    s.textDecorationLine === 'none'
  );
}

export async function directionContracts(): Promise<Result[]> {
  const results: Result[] = [];
  const check = assertions(results);
  const target = document.createElement('div');
  target.style.cssText = 'width:390px;container:app / inline-size';
  document.querySelector('#screens')!.replaceChildren(target);
  const kit = mountInto(KitGallery, {}, target);
  flushSync();
  await until(() => target.querySelector('.kit-tile'), 'kit gallery');
  const css = (selector: string, pseudo?: string) => style(target, selector, pseudo);
  const token = (name: string) =>
    getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  for (const [name, expected] of Object.entries({
    '--r-block': '6px',
    '--radius-pill': '999px',
    '--text-4xl': '3rem',
    '--text-3xl': '2.5rem',
    '--text-2xl': '1.75rem',
    '--text-lg': '1.0625rem',
    '--text-sm': '0.9375rem',
    '--weight-display': '800',
    '--display-track': '-0.04em',
    '--space-3': '12px',
    '--space-5': '20px',
    '--space-8': '40px'
  }))
    await check(`Rendered token ${name} retains ${expected}`, () => token(name) === expected);
  await check('Retired radius, line and elevation tokens no longer resolve', () =>
    [
      '--radius-xs',
      '--radius-sm',
      '--radius-md',
      '--radius-lg',
      '--radius-xl',
      '--r-card',
      '--r-add',
      '--border',
      '--outline-strong',
      '--shadow-1',
      '--shadow-2',
      '--shadow-3'
    ].every((name) => !token(name))
  );
  await check('Legibility boost strengthens both remaining line tokens', () => {
    const outline = resolved(target, 'var(--outline)');
    const hairline = resolved(target, 'var(--hairline)');
    document.documentElement.dataset.a11yLegibility = 'boost';
    const stronger =
      outline !== resolved(target, 'var(--outline)') &&
      hairline !== resolved(target, 'var(--hairline)');
    delete document.documentElement.dataset.a11yLegibility;
    return stronger;
  });
  await check('Kit surfaces cast no elevation shadow', () =>
    ['.kit-list', '.kit-notice', '.kit-moods', '.kit-tile', '.kit-chart', '.kit-day'].every(
      (selector) => css(selector).boxShadow === 'none'
    )
  );
  await check('Kit corners resolve to blocks, discs, chart ends or mood geometry', () => {
    const allowed = new Set([
      '0px',
      '1px',
      '2px',
      '4px',
      '6px',
      '8px',
      '50%',
      '100%',
      '26.7%',
      '53.4%'
    ]);
    return [...target.querySelectorAll('*')].every((element) => {
      if (element.closest('.gallery-controls')) return true;
      const s = getComputedStyle(element);
      return [
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomLeftRadius',
        'borderBottomRightRadius'
      ].every(
        (prop) =>
          allowed.has(s[prop as keyof CSSStyleDeclaration] as string) ||
          (s[prop as keyof CSSStyleDeclaration] === '999px' &&
            element.matches('.kit-pill,.tag-chip,.photo-year'))
      );
    });
  });
  await check('Lists, notices and mood rows stay flush between hairlines', () =>
    ['.kit-list', '.kit-notice', '.kit-moods'].every((selector) => {
      const s = css(selector);
      return (
        s.borderTopWidth === '1px' &&
        s.borderBottomWidth === '1px' &&
        s.borderTopColor === resolved(node(target, selector), 'var(--hairline)') &&
        s.borderRadius === '0px'
      );
    })
  );
  await check('Chart and day surfaces stay unboxed', () =>
    ['.kit-chart', '.kit-day'].every(
      (selector) =>
        css(selector).borderRadius === '0px' && css(selector).backgroundColor === 'rgba(0, 0, 0, 0)'
    )
  );
  await check(
    'Section heading keeps 40 above, 12 below and three-pixel ink rule',
    () =>
      css('.kit-heading:not(:first-child)').marginTop === '40px' &&
      css('.kit-heading').marginBottom === '12px' &&
      css('.kit-heading').borderTopWidth === '3px' &&
      css('.kit-heading').paddingTop === '12px'
  );
  await check('A heading action is a text action: accent ink, bold, no underline', () =>
    textAction(node(target, '.kit-heading-action'))
  );
  await check(
    'Section heading uses 28px display type with 800 weight',
    () =>
      css('.kit-heading h2').fontSize === '28px' &&
      css('.kit-heading h2').fontWeight === '800' &&
      Math.abs(parseFloat(css('.kit-heading h2').lineHeight) - 29.4) < 0.1
  );
  await check(
    'Content title uses 17px body type',
    () =>
      css('.kit-chart-head h3').fontSize === '17px' &&
      css('.kit-chart-head h3').fontFamily === resolved(target, 'var(--font-body)', 'font-family')
  );
  await check('Secondary text keeps 15px and 600 weight', () =>
    ['.kit-row-sub', '.kit-tile-note', '.kit-notice-text'].every(
      (selector) => css(selector).fontSize === '15px' && css(selector).fontWeight === '600'
    )
  );
  await check('Display type stays within door title size', () =>
    [...target.querySelectorAll('*')].every(
      (element) => parseFloat(getComputedStyle(element).fontSize) <= 48
    )
  );
  await check('Row icon is 36px stripe block with proven ink and flush row', () => {
    const icon = node(target, '.kit-row-ico');
    const s = getComputedStyle(icon);
    return (
      s.width === '36px' &&
      s.borderRadius === '6px' &&
      s.backgroundColor === resolved(icon, 'var(--role-draw)') &&
      s.color === resolved(icon, 'var(--role-fill-ink)') &&
      css('.kit-row').paddingLeft === '0px' &&
      css('.kit-row').paddingRight === '0px'
    );
  });
  /* Rule 3: chrome takes no colour. The square is the page behind a 1px --outline edge
     and its glyph is --text, where a card with no role used to paint the accent. */
  await check('Chrome row icon is a block of the page with a --text glyph', () => {
    const icon = node(target, '[data-kit-chrome] .kit-row-ico');
    const s = getComputedStyle(icon);
    return (
      s.backgroundColor === 'rgba(0, 0, 0, 0)' &&
      s.color === resolved(icon, 'var(--text)') &&
      s.borderTopWidth === '1px' &&
      s.borderTopColor === resolved(icon, 'var(--outline)')
    );
  });
  await check('A day in the gutter: no fill, its full date as the heading', () => {
    const card = node(target, '.kit-day.is-gutter');
    const bar = node(card, '.kit-day-bar');
    const entries = card.querySelectorAll('.kit-entry');
    return (
      getComputedStyle(bar).backgroundColor === 'rgba(0, 0, 0, 0)' &&
      bar.textContent!.replace(/\s+/g, ' ').trim().startsWith('Tuesday 25 August') &&
      node(bar, '.visually-hidden').textContent === 'Tuesday 25 August' &&
      entries.length === 2 &&
      !card.querySelector('[data-entry-note]:empty') &&
      entries[1].querySelectorAll('[data-entry-note]').length === 0
    );
  });
  await check('An entry tag is a block of the page: no fill, 1px outline, secondary ink', () => {
    const tags = [...target.querySelectorAll<HTMLElement>('[data-entry-tag]')];
    if (tags.length < 3) throw new Error(`entry tags in the gallery: ${tags.length}`);
    return tags.every((tag) => {
      const s = getComputedStyle(tag);
      return (
        s.backgroundColor === 'rgba(0, 0, 0, 0)' &&
        ['top', 'right', 'bottom', 'left'].every(
          (side) =>
            s.getPropertyValue(`border-${side}-width`) === '1px' &&
            s.getPropertyValue(`border-${side}-style`) === 'solid' &&
            s.getPropertyValue(`border-${side}-color`) === resolved(tag, 'var(--outline)')
        ) &&
        s.color === resolved(tag, 'var(--text-2)')
      );
    });
  });
  await check("A day row's weekday, face, hour and the words beside the hour top out on one line, at both text sizes", async () => {
    /* The three tops may differ by 0.25px, half a device pixel at 2x, so they land on
       the same pixel row. A line of text's ink starts at its baseline less the ascent of
       `sample` in the element's own font. Canvas rounds a measured ascent to whole
       pixels, so it is read at a hundred times the size and scaled back. */
    const inkTop = (element: HTMLElement, sample: string) => {
      const strut = document.createElement('span');
      strut.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      element.append(strut);
      const baseline = strut.getBoundingClientRect().bottom;
      strut.remove();
      const pen = document.createElement('canvas').getContext('2d')!;
      const s = getComputedStyle(element);
      pen.font = `${s.fontWeight} ${parseFloat(s.fontSize) * 100}px ${s.fontFamily}`;
      return baseline - pen.measureText(sample).actualBoundingBoxAscent / 100;
    };
    const root = document.documentElement;
    const before = root.dataset.a11yTextSize;
    const spreads: string[] = [];
    let rows = 0;
    let weekdays = 0;
    let labels = 0;
    try {
      for (const size of ['normal', 'larger', 'largest']) {
        root.dataset.a11yTextSize = size;
        await document.fonts.load(`${css('.kit-entry-time').fontSize} Nunito`);
        await document.fonts.load(`${css('.kit-day-weekday').fontWeight} ${css('.kit-day-weekday').fontSize} Nunito`);
        for (const entry of target.querySelectorAll<HTMLElement>('.kit-entry')) {
          const square = entry.querySelector('.mood-face-disc');
          const time = entry.querySelector<HTMLElement>('.kit-entry-time');
          if (!square || !time) continue;
          const tops: Record<string, number> = { face: square.getBoundingClientRect().top };
          /* Every word on the hour's line, the presentation's name included, read from
             its own letters, so a name with an ascender is held to the line too. */
          for (const word of entry.querySelectorAll<HTMLElement>('.kit-entry-head > *'))
            tops[word === time ? 'hour' : word.className.split(' ')[0]] = inkTop(word, word.textContent!.trim());
          if (entry.querySelector('.kit-entry-presentation')) labels += 1;
          /* The weekday stands beside its day's first entry only. Its capitals are read
             from an H, so a Polish accent (ŚR) is not taken for their top. */
          const card = entry.closest('.kit-day.is-gutter');
          if (card && card.querySelector('.kit-entry') === entry) {
            tops.weekday = inkTop(node(card as HTMLElement, '.kit-day-weekday'), 'H');
            weekdays += 1;
          }
          rows += 1;
          const values = Object.values(tops);
          if (Math.max(...values) - Math.min(...values) > 0.25)
            spreads.push(
              `${size} ${time.textContent!.trim()}: ` +
                Object.entries(tops).map(([k, v]) => `${k} ${(v - tops.hour).toFixed(2)}`).join(' ')
            );
        }
      }
    } finally {
      if (before === undefined) delete root.dataset.a11yTextSize;
      else root.dataset.a11yTextSize = before;
    }
    if (rows < 4 || weekdays < 2 || labels < 2) throw new Error(`rows measured: ${rows}, weekdays: ${weekdays}, labels: ${labels}`);
    if (spreads.length) throw new Error(`tops against the hour's, + is lower: ${spreads.join(', ')}`);
    return true;
  });
  await check('Day date bar uses page-on-ink with no edge', () => {
    const bar = node(target, '.kit-day:not(.is-gutter) .kit-day-bar');
    const s = getComputedStyle(bar);
    return (
      s.backgroundColor === resolved(bar, 'var(--text)') &&
      s.color === resolved(bar, 'var(--bg)') &&
      s.borderTopWidth === '0px'
    );
  });
  await check('Notice mark is 40px ink square with six-pixel corners', () => {
    const mark = node(target, '.kit-notice-ico');
    const s = getComputedStyle(mark);
    return (
      s.width === '40px' &&
      s.borderRadius === '6px' &&
      s.backgroundColor === resolved(mark, 'var(--text)') &&
      s.color === resolved(mark, 'var(--bg)')
    );
  });
  await check('Tiles use undiluted stripe, one outline and six-pixel corners', () =>
    [...target.querySelectorAll<HTMLElement>('.kit-tile')].every((tile) => {
      const s = getComputedStyle(tile);
      return (
        s.backgroundColor === resolved(tile, 'var(--role-draw)') &&
        s.borderTopWidth === '1px' &&
        s.borderTopColor === resolved(tile, 'var(--outline)') &&
        s.borderRadius === '6px'
      );
    })
  );
  await check('Tile title and value use proven fill ink at large sizes', () =>
    ['.kit-tile-title', '.kit-tile-value'].every((selector) => {
      const n = node(target, selector);
      const s = getComputedStyle(n);
      return s.color === resolved(n, 'var(--role-fill-ink)') && parseFloat(s.fontSize) >= 18.66;
    })
  );
  await check('Tile note sits on page ground with secondary ink', () => {
    const n = node(target, '.kit-tile-note');
    return (
      css('.kit-tile-note').backgroundColor === resolved(n, 'var(--bg)') &&
      css('.kit-tile-note').color === resolved(n, 'var(--text-2)')
    );
  });
  await check('Tile foot reaches both edges and clamps inner text at two lines', () => {
    const tile = node(target, '.kit-tile').getBoundingClientRect();
    const foot = node(target, '.kit-tile-note').getBoundingClientRect();
    return (
      Math.abs(foot.left - tile.left - 1) < 1 &&
      Math.abs(foot.right - tile.right + 1) < 1 &&
      css('.kit-tile-note-text').webkitLineClamp === '2'
    );
  });
  await check(
    'Series draws two-pixel square caps and miter joins',
    () =>
      css('.kit-area-line').strokeWidth === '2px' &&
      css('.kit-area-line').strokeLinecap === 'square' &&
      css('.kit-area-line').strokeLinejoin === 'miter'
  );
  /* A casing is not a weight of its own: it is the
     edge of a 2px series, a pixel either side, so it is 4px and is held to
     that rather than to the weights a mark may take. */
  const CASING = '.kit-area-casing, .kit-area-ring-casing';
  await check('Kit chart strokes use one, two or twelve pixels', () => {
    const strokes = [...target.querySelectorAll('svg *')].filter(
      (n) => getComputedStyle(n).stroke !== 'none' && !n.matches(CASING)
    );
    return (
      strokes.length > 5 &&
      strokes.every(
        (n) =>
          [1, 2, 12].includes(parseFloat(getComputedStyle(n).strokeWidth)) ||
          n.closest('.mood-face,.icon')
      )
    );
  });
  await check('A line casing is its 2px series plus a pixel each side', () => {
    const casings = [...target.querySelectorAll(CASING)];
    return casings.length > 0 && casings.every((n) => parseFloat(getComputedStyle(n).strokeWidth) === 4);
  });
  await check(
    'Bar is 14px with two-pixel ends',
    () =>
      css('.kit-bar-track').height === '14px' &&
      css('.kit-bar-mark').height === '14px' &&
      css('.kit-bar-mark').borderRadius === '2px'
  );
  await check(
    'Chart picker face keeps six-pixel box and draws the control edge',
    () =>
      css('.kit-chart-pick-face').height === '28px' &&
      css('.kit-chart-pick-face').borderRadius === '6px' &&
      drawsControlEdge(node(target, '.kit-chart-pick-face'))
  );
  await kit.remove();
  const tiles = mountInto(TileBlockGallery, {}, target);
  flushSync();
  await until(() => target.querySelector('[data-shape="both"]'), 'tile shape gallery');
  await check('Plain, action, dismiss, combined and row tiles keep stripe and outline', () =>
    ['plain', 'action', 'dismiss', 'both', 'row'].every((shape) => {
      const n = node(target, `[data-shape="${shape}"] .kit-tile`);
      const s = getComputedStyle(n);
      return (
        s.borderTopWidth === '1px' &&
        s.borderRadius === '6px' &&
        s.backgroundColor === resolved(n, 'var(--role-draw)')
      );
    })
  );
  await check(
    'Value-free tile gets one display title at forty pixels',
    () => css('[data-shape="dismiss"] .kit-tile-title').fontSize === '40px'
  );
  await check(
    'Row tile value uses twenty-eight pixels',
    () => css('[data-shape="row"] .kit-tile-value').fontSize === '28px'
  );
  await check(
    'Tight tile keeps note on stripe without page foot',
    () =>
      css('[data-tight] .kit-tile-note').backgroundColor === 'rgba(0, 0, 0, 0)' &&
      css('[data-tight] .kit-tile-note').fontSize === '19px' &&
      css('[data-tight] .kit-tile-note').marginLeft === '0px'
  );
  await check(
    'Tight tile draws flag band with two-pixel ends',
    () =>
      css('[data-tight] .kit-tile-value', '::after').borderRadius === '2px' &&
      css('[data-tight] .kit-tile-value', '::after').backgroundColor !== 'rgba(0, 0, 0, 0)'
  );
  await check('Tile action uses page ground and page ink; dismiss uses fill ink', () => {
    const action = node(target, '[data-shape="both"] .kit-tile-act');
    const dismiss = node(target, '[data-shape="both"] .kit-tile-dismiss');
    return (
      getComputedStyle(action).backgroundColor === resolved(action, 'var(--bg)') &&
      getComputedStyle(action).color === resolved(action, 'var(--text)') &&
      getComputedStyle(dismiss).color === resolved(dismiss, 'var(--role-fill-ink)')
    );
  });
  await tiles.remove();
  const samples = mountInto(DirectionSamples, {}, target);
  flushSync();
  await until(() => target.querySelector('.cn-trail line'), 'constellation trail');
  await check('Constellation trail draws one-pixel secondary ink', () => {
    const trail = node(target, '.cn-trail line');
    return css('.cn-trail line').strokeWidth === '1px' &&
      css('.cn-trail line').stroke === resolved(trail, 'var(--text-2)');
  });
  await check('A procedure phase pill is a milestone badge: the stripe as its fill', () => {
    const pill = node(target, '[data-phase-pill]');
    const s = getComputedStyle(pill);
    return (
      s.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
      s.backgroundColor === resolved(pill, 'var(--role-draw)', 'background-color') &&
      s.color === resolved(pill, 'var(--role-fill-ink)')
    );
  });
  await check(
    'Breathing exercise renders without old card container',
    () => !target.querySelector('.card,.breathing-card')
  );
  await check('Skeleton and wrapped surfaces retain outline edges', () =>
    ['.skeleton-card', '.wrapped-card', '.wrapped-stat'].every((selector) => {
      const n = node(target, selector);
      return (
        css(selector).borderTopWidth === '1px' &&
        css(selector).borderTopColor === resolved(n, 'var(--outline)')
      );
    })
  );
  await samples.remove();
  const controls = mountInto(ControlsGallery, {}, target);
  flushSync();
  await until(() => target.querySelector('.segmented'), 'controls gallery');
  await check(
    'Segmented track keeps eight-pixel corners and ink pill six',
    () =>
      css('.segmented').borderRadius === '8px' &&
      css('.segment-pill').borderRadius === '6px' &&
      css('.segment-pill').backgroundColor ===
        resolved(node(target, '.segment-pill'), 'var(--text)')
  );
  await check(
    'Segmented on the field keeps the track shape on an opaque field ground in a 2px field-ink edge',
    async () => {
      const track = node(target, '.segmented.is-field');
      const pill = node(track, '.segment-pill');
      const chosen = node(track, '.segment.is-active');
      /* The gallery publishes --field after it mounts, so the label is still
         crossing to it from the inherited text colour. Read where it lands. */
      await Promise.all(track.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)));
      const field = resolved(track, 'var(--field)', 'background-color');
      const ink = resolved(track, 'var(--field-ink)');
      const t = getComputedStyle(track);
      /* Opaque: rgb() rather than rgba(), so no sun ring shows through the ground. */
      return (
        /^rgb\(/.test(field) &&
        t.backgroundColor === field &&
        t.borderRadius === '8px' &&
        t.borderTopWidth === '2px' &&
        t.borderTopColor === ink &&
        getComputedStyle(pill).borderRadius === '6px' &&
        getComputedStyle(pill).backgroundColor === ink &&
        getComputedStyle(chosen).color === field &&
        [track, ...track.querySelectorAll('*')].every((n) => getComputedStyle(n).borderTopLeftRadius !== '999px')
      );
    }
  );
  await check('Button variants use ink or transparent page grounds', () =>
    ['.btn-primary', '.btn-soft', '.btn-ghost', '.btn-danger'].every((selector) => {
      const n = node(target, selector);
      const s = getComputedStyle(n);
      return ['rgba(0, 0, 0, 0)', resolved(n, 'var(--text)')].includes(s.backgroundColor);
    })
  );
  await check('Secondary and destructive buttons retain outlined page blocks', () =>
    ['.btn-soft', '.btn-danger'].every(
      (selector) =>
        css(selector).borderTopWidth === '1px' &&
        css(selector).backgroundColor === 'rgba(0, 0, 0, 0)'
    )
  );
  await check('Text fields and chips draw the control edge', () =>
    ['input.input', 'textarea.input', '.tag-chip:not(.is-selected)'].every((selector) =>
      drawsControlEdge(node(target, selector))
    )
  );
  await check('A secondary button keeps the block edge, not the control edge', () => {
    const button = node(target, '.btn-soft');
    return sameEdge(edgeOf(button), edgeLike(button, '1px solid var(--outline)'));
  });
  await check('A ghost button is a text action: accent ink, bold, no underline', () =>
    textAction(node(target, '.btn-ghost'))
  );
  await controls.remove();
  const f = await fixture('direction', 6);
  let screen = await mountScreen('/', f);
  await until(() => screen.target.querySelector('[data-home-count]'), 'Home count');
  await check('Home count and greeting remain off field with gear', () => {
    const foot = node(screen.target, '[data-home-foot]');
    return (
      foot.querySelector('[data-home-count]') &&
      foot.querySelector('[data-home-hello]') &&
      foot.querySelector('[data-home-gear]') &&
      !node(screen.target, '[data-home-field]').querySelector('[data-home-count]')
    );
  });
  await check('Home field paints shell field with proven field ink', () => {
    const field = node(screen.target, '[data-home-field]');
    return (
      getComputedStyle(field).color === resolved(field, 'var(--field-ink)') &&
      screen.target.querySelector('[data-field-blind]')
    );
  });
  await check('Sun bands touch through three-pixel black seams', () =>
    [...screen.target.querySelectorAll('[data-flag-sun] i')].every(
      (n) =>
        getComputedStyle(n).borderTopWidth === '3px' &&
        getComputedStyle(n).borderTopColor === 'rgb(0, 0, 0)' &&
        getComputedStyle(n).boxSizing === 'border-box'
    )
  );
  for (const [width, scale] of [
    [350, '0.82'],
    [230, '0.6']
  ] as const)
    await check(`Sun scales to ${scale} at ${width}px container`, async () => {
      screen.target.style.width = `${width}px`;
      await until(
        () => Math.abs(screen.target.getBoundingClientRect().width - width) < 1,
        'resized Home container'
      );
      return (
        style(screen.target, '[data-home-field]').getPropertyValue('--sun-scale').trim() === scale
      );
    });
  await screen.remove();
  screen = await mountScreen('/settings', f);
  await until(() => screen.target.querySelector('[data-screen-title]'), 'Settings screen');
  await check(
    'Settings mounts seeded journal and keeps sixteen palette choices',
    () => screen.target.querySelectorAll('[data-palette-pick]').length === 16
  );
  await check('Screen title uses 48px display size, 800 weight and 0.95 line height', () => {
    const s = style(screen.target, '[data-screen-title]');
    return (
      s.fontSize === '48px' &&
      s.fontWeight === '800' &&
      Math.abs(parseFloat(s.lineHeight) - 45.6) < 0.1
    );
  });
  await check('Screen field holds title and back and keeps subtitle outside', () => {
    const field = node(screen.target, '[data-screen-field]');
    return (
      field.querySelector('[data-screen-title]') &&
      field.querySelector('[data-screen-back]') &&
      !field.querySelector('[data-screen-subtitle]')
    );
  });
  await check('Chrome back remains on phone and disappears at desktop container', async () => {
    const back = node(screen.target, '[data-screen-back]');
    const shown = getComputedStyle(back).display !== 'none';
    screen.target.style.width = '1100px';
    await until(
      () => Math.abs(screen.target.getBoundingClientRect().width - 1100) < 1,
      'desktop Settings container'
    );
    return shown && getComputedStyle(back).display === 'none';
  });
  await check('Desktop field banner has six-pixel corners and no full inset bleed', async () => {
    await until(
      () => style(screen.target, '[data-screen-field]').borderTopLeftRadius === '6px',
      'desktop field corners'
    );
    return node(screen.target, '[data-screen-field]').getBoundingClientRect().top >= 0;
  });
  await screen.remove();
  /* The narrowest phone, where 3 English and 7 Polish names used to shrink. */
  try {
    for (const locale of ['en', 'pl'] as const) {
      await setLocale(locale, { reload: false });
      await check(`Flag names in ${locale} stay at --text-xs at 320px and break only at a space or soft hyphen`, async () => {
        for (const largest of [false, true]) {
          document.documentElement.dataset.a11yTextSize = largest ? 'largest' : 'normal';
          screen = await mountScreen('/settings', { ...f, width: 320 });
          try {
            await until(() => screen.target.querySelectorAll('[data-palette-pick]').length === 16, 'Settings flags');
            await document.fonts.ready;
            flagNamesHold(screen.target, `${locale} 320px${largest ? ' at the largest text size' : ''}`);
          } finally {
            await screen.remove();
          }
        }
        return true;
      });
    }
  } finally {
    document.documentElement.dataset.a11yTextSize = 'normal';
    await setLocale('en', { reload: false });
  }
  screen = await mountScreen('/more', f);
  await until(() => screen.target.querySelector('.search-input'), 'More search');
  await check('Transition search sits in field on page ground with page ink', () => {
    const input = node(screen.target, '.search-input');
    const box = node(screen.target, '.search-box');
    return (
      input.closest('[data-screen-field]') &&
      getComputedStyle(box).backgroundColor === resolved(box, 'var(--bg)') &&
      getComputedStyle(input).color === resolved(input, 'var(--text)') &&
      getComputedStyle(box).borderTopWidth === edgeLike(box, 'var(--edge-control)').width
    );
  });
  await check('Transition search hides the browser clear cross', () => nativeSearchCancelHidden(screen.target));
  await check('Transition search clears with its own control and keeps focus', async () => {
    const input = node(screen.target, '.search-input') as HTMLInputElement;
    input.value = 'Contract';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const clear = await until(() => screen.target.querySelector<HTMLElement>('[data-hub-search-clear]'), 'More clear');
    clear.focus();
    clear.click();
    await until(() => !screen.target.querySelector('[data-hub-search-clear]'), 'More clear gone');
    return input.value === '' && document.activeElement === input;
  });
  await screen.remove();
  await check('Every button, input, select and textarea sets Nunito or Outfit', async () => {
    /* A control does not inherit the page font unless app.css says so. The
       mood row on a new entry, "Add a margin note" on a day and a photo
       cell are the three that showed the system font, so each must have
       been read here, or the walk proves nothing. */
    const faces = ['--font-body', '--font-display'].map((name) =>
      token(name).split(',')[0].replace(/["']/g, '').trim()
    );
    const required = ['mood-btn', 'margin-note-add', 'photo-cell'];
    const offFace = new Set<string>();
    const reached = new Set<string>();
    const read = (root: ParentNode, where: string) => {
      for (const control of root.querySelectorAll<HTMLElement>('button, input, select, textarea')) {
        const family = getComputedStyle(control).fontFamily.split(',')[0].replace(/["']/g, '').trim();
        for (const name of required) if (control.classList.contains(name)) reached.add(name);
        if (!faces.includes(family))
          offFace.add(`${where} ${control.tagName.toLowerCase()}.${[...control.classList].join('.')}: ${family}`);
      }
    };
    document.querySelector('#screens')!.replaceChildren(target);
    for (const gallery of [KitGallery, ControlsGallery, TileBlockGallery, DirectionSamples]) {
      const mounted = mountInto(gallery, {}, target);
      flushSync();
      await until(() => target.querySelector('button'), 'gallery controls');
      read(target, 'gallery');
      await mounted.remove();
    }
    const [entry] = await f.journal.entries.entriesForDay(today - 1);
    if (!entry) throw new Error('the direction fixture has no entry yesterday');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((value) => resolve(value!), 'image/jpeg')
    );
    const jpeg = new Uint8Array(await blob.arrayBuffer());
    await f.journal.progressPhotos.addPhoto(today - 1, 'hair', { full: jpeg, thumb: jpeg });
    for (const [route, ready] of [
      ['/', '[data-home-count]'],
      ['/calendar', '[data-screen-title]'],
      [`/day/${today - 1}`, '.margin-note-add'],
      [`/entry/new/${today}`, '.mood-btn'],
      [`/entry/${entry.id}`, '#ed-note'],
      ['/search', '[data-screen-title]'],
      ['/settings', '[data-palette-pick]'],
      ['/more', '.search-input'],
      ['/stats', '[data-screen-title]'],
      ['/stats/cost', '[data-screen-title]'],
      ['/care', '[data-screen-title]'],
      ['/on-this-day', '[data-screen-title]'],
      ['/doubt', '[data-screen-title]'],
      ['/doubt/evidence', '[data-screen-title]'],
      ['/transition/milestones', '[data-screen-title]'],
      ['/transition/progress-photos', '[data-screen-title]'],
      ['/transition/tryouts', '[data-screen-title]'],
      ['/wrapped/week', '[data-screen-title]']
    ]) {
      const mounted = await mountScreen(route, f);
      await until(() => mounted.target.querySelector(ready), `${route} ${ready}`);
      read(mounted.target, route);
      if (route === '/transition/progress-photos') {
        (await until(() => mounted.target.querySelector<HTMLElement>('[data-segment="hair"]'), 'Hair pose')).click();
        await until(() => mounted.target.querySelector('.photo-cell'), 'progress photo cell');
        read(mounted.target, `${route} hair`);
      }
      await mounted.remove();
    }
    const missing = required.filter((name) => !reached.has(name));
    if (missing.length) throw new Error(`never mounted: ${missing.join(', ')}`);
    if (offFace.size) throw new Error(`system font on ${offFace.size}: ${[...offFace].join('; ')}`);
    return true;
  });
  return results;
}

export async function directionNarrowContracts(): Promise<Result[]> {
  const results: Result[] = [];
  const check = assertions(results);
  const target = document.createElement('div');
  document.querySelector('#screens')!.replaceChildren(target);
  const kit = mountInto(KitGallery, {}, target);
  flushSync();
  await check(
    'Below 240px viewport notice drops mark and keeps text column',
    () =>
      innerWidth <= 240 &&
      style(target, '.kit-notice-ico').display === 'none' &&
      style(target, '.kit-notice').gridTemplateColumns.split(' ').length === 2
  );
  await kit.remove();
  const controls = mountInto(DirectionSamples, {}, target);
  flushSync();
  await check('Below 240px viewport compact segments become scrollable', async () => {
    const display = style(target, '.segmented.is-compact').display;
    if (!['flex', 'inline-flex'].includes(display))
      throw new Error(`compact segment display: ${display}`);
    const shrink = style(target, '.segmented.is-compact .segment').flexShrink;
    if (shrink !== '0') throw new Error(`compact segment flex-shrink: ${shrink}`);
    return true;
  });
  await controls.remove();
  return results;
}
