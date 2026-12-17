/* The two reduced-motion paths clamp durations to 1ms, so the element
   must still end at rest. Allow explicit cancellation under the clamp,
   forwards fill into the resting state, or end values matching the
   base rule. Check the CSS declarations directly. */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../../', import.meta.url));

const SHEETS = [
  'src/lib/theme/base.css',
  'src/lib/motion/press.css',
  'src/lib/motion/materials.css',
  'src/lib/styles/app.css',
  'src/lib/styles/components.css',
  'src/lib/styles/kit.css',
  'src/lib/styles/screens.css'
];

type Rule = { prelude: string; body: string; context: string[] };

function stripComments(css: string) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Flattens a stylesheet into rules, each carrying the at-rules it sits
    inside, so a `.foo` at the top level and a `.foo` inside a
    prefers-reduced-motion block stay distinguishable. */
function rules(css: string, context: string[] = []): Rule[] {
  const out: Rule[] = [];
  let depth = 0;
  let start = 0;
  let blockStart = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') {
      if (depth === 0) blockStart = i;
      depth++;
    } else if (css[i] === '}') {
      depth--;
      if (depth === 0) {
        const prelude = css.slice(start, blockStart).trim();
        const body = css.slice(blockStart + 1, i);
        if (/^@(media|supports)/.test(prelude)) out.push(...rules(body, [...context, prelude]));
        else out.push({ prelude, body, context });
        start = i + 1;
      }
    }
  }
  return out;
}

function declarations(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, prop, value] of body.matchAll(/([a-z-]+)\s*:\s*([^;}]+)/g)) out[prop.trim()] = value.trim();
  return out;
}

/** The frames of one @keyframes block, keyed by their stop. */
function frames(body: string) {
  return rules(body).map((frame) => ({ stops: frame.prelude, decls: declarations(frame.body) }));
}

/** Values a property has when nothing declares it, for the properties an
    animation in this app actually touches. */
const INITIAL: Record<string, string> = {
  transform: 'none',
  opacity: '1',
  'background-position': '0% 0%'
};

function normalise(prop: string, value: string | undefined) {
  const resolved = (value ?? INITIAL[prop] ?? '').trim();
  /* `transform: none` and no transform at all are the same rendered state,
     and so are `0` and `0px` inside one. */
  return resolved.replace(/\s+/g, ' ').replace(/\b0px\b/g, '0');
}

const sheets = SHEETS.map((path) => ({ path, css: stripComments(readFileSync(join(root, path), 'utf8')) }));

/** Every file under src/ whose name ends in `extension`, with its path and full source. */
function filesUnder(extension: string): { path: string; source: string }[] {
  const out: { path: string; source: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(extension)) out.push({ path: full.slice(root.length), source: readFileSync(full, 'utf8') });
    }
  };
  walk(join(root, 'src'));
  return out;
}

/** Every .svelte file's path and full source, under src/. */
const svelteFiles = () => filesUnder('.svelte');

/** Every `<style>` block in the app's components and routes, comments
    stripped, for the one check that has to hold outside the shared sheets. */
function svelteStyleBlocks(): { path: string; css: string }[] {
  const out: { path: string; css: string }[] = [];
  for (const { path, source } of svelteFiles()) {
    for (const [, block] of source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
      out.push({ path, css: stripComments(block) });
    }
  }
  return out;
}
/** The comma-separated parts of one property value, ignoring the commas
    inside a function like cubic-bezier() or linear(). */
function splitTopLevel(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++;
    else if (value[i] === ')') depth--;
    else if (value[i] === ',' && depth === 0) {
      out.push(value.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(value.slice(start).trim());
  return out;
}

/** The whitespace-separated words of one shorthand part, ignoring the
    whitespace inside a function - so `var(--a, var(--b))` stays one word
    however many spaces it carries. */
function words(part: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i <= part.length; i++) {
    const at = part[i];
    if (at === '(') depth++;
    else if (at === ')') depth--;
    else if ((at === undefined || /\s/.test(at)) && depth === 0) {
      const word = part.slice(start, i).trim();
      if (word) out.push(word);
      start = i + 1;
    }
  }
  return out;
}

/** The shared sheets plus every component's own <style> block. A curve can
    be written in either, so the checks about which curves exist read both. */
function styleSources() {
  return [...sheets, ...svelteStyleBlocks()];
}

/* styleSources(), not sheets alone: a screen's
   @keyframes can live in its own component now that screens.css's clusters
   are moving into their owners, and "the cap that spans every material"
   below already names the risk this closes - a check that only read the six
   shared sheets would go quietly vacuous exactly when it started to matter. */
const allRules = styleSources().flatMap(({ path, css }) => rules(css).map((rule) => ({ ...rule, path })));

const isReduceContext = (rule: Rule) =>
  rule.context.some((at) => at.includes('prefers-reduced-motion')) ||
  rule.prelude.includes("data-a11y-motion='reduce'");

/** Selectors that cannot be stranded because they are turned off under
    BOTH reduced-motion paths - either the animation is cancelled, which is
    the escape the five decorative loops take (MO-001), or the element is
    not rendered at all, which is the skeleton sweep's (MO-002). */
function stoppedUnderReduce() {
  const viaMedia = new Set<string>();
  const viaToggle = new Set<string>();
  for (const rule of allRules) {
    if (!/(animation(-name)?|display):\s*none/.test(rule.body)) continue;
    for (const selector of rule.prelude.split(',').map((s) => s.trim())) {
      if (rule.context.some((at) => at.includes('prefers-reduced-motion'))) viaMedia.add(selector);
      if (selector.includes("data-a11y-motion='reduce'")) {
        /* Two spellings of the same escape. A shared stylesheet writes the toggle bare; a
           component's <style> has to wrap it in:global(), because the html element is not
           in the component and Svelte would otherwise scope the selector onto it. Both mean
           "this animation is cancelled under the toggle", so both have to strip back to the
           selector the media-query rule names, or the component form silently fails to pair
           with it (found by Progress.svelte's indeterminate sweep). */
        viaToggle.add(
          selector.replace(/^(?::global\(html\[data-a11y-motion='reduce'\]\)|html\[data-a11y-motion='reduce'\])\s*/, '')
        );
      }
    }
  }
  return new Set([...viaMedia].filter((selector) => viaToggle.has(selector)));
}

describe('the reduced-motion invariant', () => {
  /* The Settings switch has to count wherever the system setting counts. Every selector a
     prefers-reduced-motion block names is matched, in the same file, by one keyed on
     html[data-a11y-motion='reduce'] - the attribute the switch and the system both feed. A
     rule written only under the media query is a movement the switch cannot stop. */
  it('gives every prefers-reduced-motion rule a twin keyed on the switch', () => {
    const TOGGLE = /:global\(html\[data-a11y-motion='reduce'\]\)\s*|\[data-a11y-motion='reduce'\]/g;
    const key = (selector: string) => {
      const bare = selector.replace(TOGGLE, '').replace(/^html(?=$|::|\[|\s)/, '').trim();
      return bare.replace(/^:root$/, '') || ':root';
    };
    const unpaired: string[] = [];
    for (const { path, css } of styleSources()) {
      const fileRules = rules(css);
      const toggled = new Set(
        fileRules
          .filter((rule) => rule.prelude.includes("data-a11y-motion='reduce'"))
          .flatMap((rule) => splitTopLevel(rule.prelude))
          .filter((selector) => selector.includes("data-a11y-motion='reduce'"))
          .map(key)
      );
      for (const rule of fileRules.filter((r) => r.context.some((at) => at.includes('prefers-reduced-motion')))) {
        if (rule.prelude.startsWith('@')) continue;
        for (const selector of splitTopLevel(rule.prelude)) {
          if (!toggled.has(key(selector))) unpaired.push(`${path}: ${selector}`);
        }
      }
    }
    expect(unpaired, 'a movement only the system setting can stop').toEqual([]);
  });

  it('ends every animation where its element rests', () => {
    const keyframes = new Map<string, ReturnType<typeof frames>>();
    for (const rule of allRules) {
      const name = /^@keyframes\s+(\S+)/.exec(rule.prelude)?.[1];
      if (name) keyframes.set(name, frames(rule.body));
    }
    expect(keyframes.size, 'no @keyframes found - the parser has drifted from the stylesheets').toBeGreaterThan(0);

    const stopped = stoppedUnderReduce();
    const problems: string[] = [];

    for (const rule of allRules) {
      if (isReduceContext(rule) || rule.prelude.startsWith('@')) continue;
      const shorthand = declarations(rule.body).animation;
      if (!shorthand || shorthand === 'none') continue;

      const name = shorthand.split(/\s+/)[0];
      const frameList = keyframes.get(name);
      if (!frameList) continue; // an animation defined in a sheet this test does not read
      const selectors = rule.prelude.split(',').map((s) => s.trim());
      if (selectors.every((selector) => stopped.has(selector))) continue;
      /* `forwards`/`both` holds the last frame after the animation ends, so
         the end state IS the resting state and there is nothing to strand. */
      if (/\b(forwards|both)\b/.test(shorthand)) continue;

      const last = frameList.find((f) => /(^|,\s*)(to|100%)\s*$/.test(f.stops));
      if (!last) {
        problems.push(`${rule.path}: ${name} has no 'to'/100% frame, so its end state is unstated`);
        continue;
      }

      /* The resting rule: every top-level declaration written against this
         exact selector, wherever in the sheets it lives. */
      const resting: Record<string, string> = {};
      for (const other of allRules) {
        if (isReduceContext(other) || other.context.length > 0) continue;
        if (other.prelude.trim() !== rule.prelude.trim()) continue;
        Object.assign(resting, declarations(other.body));
      }

      for (const [prop, value] of Object.entries(last.decls)) {
        const ends = normalise(prop, value);
        const rests = normalise(prop, resting[prop]);
        if (ends === rests) continue;
        problems.push(
          `${rule.path}: ${rule.prelude} runs ${name}, which ends at ${prop}: ${ends}, ` +
            `but the element rests at ${prop}: ${rests}. Under the 1ms clamp that strands it there. ` +
            `Declare the resting value, fill the animation forwards, or stop it under both reduced-motion paths.`
        );
      }
    }

    expect(problems).toEqual([]);
  });
});

/** Opt-outs from the default press, each with why. A new one has to be added here as well
    as in the markup - the test cross-checks both directions, so an addition or removal on
    one side without the other fails instead of drifting quietly. */
const PRESS_OPT_OUTS: { file: string; count: number; reason: string }[] = [
  {
    file: 'src/routes/compare/+page.svelte',
    count: 1,
    reason: 'a tag bar is a row as wide as its card, so it answers with a wash rather than a scale that would move the card around it'
  },
  {
    file: 'src/lib/components/Segmented.svelte',
    count: 2,
    reason: "the pill crossing the set is already the response; scaling the label too answers the same touch twice"
  },
  {
    file: 'src/lib/components/MonthJump.svelte',
    count: 1,
    reason: 'the pill crossing the grid answers a key and a tap closes the sheet, so a scale on the month block would be a third response to one touch'
  },
  {
    file: 'src/lib/components/DatePickerPanel.svelte',
    count: 2,
    reason: 'a swipe starts on a day or the title as often as a tap does, and a cell shrinking under a finger while the grid follows it is two movements for one gesture; a tap on a day closes the picker, the title answers with its wash'
  },
  {
    file: 'src/lib/components/kit/BarRows.svelte',
    count: 1,
    reason:
      'a bar row is the width of its card and fills with a wash instead; the compact depth walked a 306px row 9.2px inward on every tap (carpet ticket 10)'
  },
  {
    file: 'src/lib/components/kit/DivergingBars.svelte',
    count: 1,
    reason:
      "a diverging row is the width of its card and fills with a wash instead, the same shape BarRows' opt-out above is for (ticket 20)"
  },
  {
    file: 'src/lib/components/kit/OrderedStrip.svelte',
    count: 1,
    reason:
      'a mood segment is part of a bar the width of its card and answers a press with a deeper wash instead; scaling it would walk its edges off the track'
  },
  {
    file: 'src/lib/components/kit/PairedDots.svelte',
    count: 1,
    reason:
      "a paired-dot row is the width of its card, the same shape BarRows' own opt-out above is for (redesign ticket 05)"
  },
  {
    file: 'src/routes/onboarding/+page.svelte',
    count: 1,
    reason:
      "the restore step's file block is the width of the step and fills with a wash instead; the compact depth walked a 358px block 10.7px inward with the question and the rule holding still (redesign ticket 36)"
  },
  {
    file: 'src/lib/components/kit/DayEntry.svelte',
    count: 1,
    reason: 'an entry row in a day card is list content being read, not a control - the row press read as text jumping'
  },
  {
    file: 'src/lib/components/kit/Disclosure.svelte',
    count: 1,
    reason: 'a fold toggle is a full-width row; the scale walked the chevron out from under the finger and the release missed the button (pre-release-human 18)'
  },
  {
    file: 'src/lib/components/SpanFacts.svelte',
    count: 1,
    reason: 'the same full-width fold toggle as Disclosure (pre-release-human 18)'
  },
  {
    file: 'src/lib/components/kit/YearDaysList.svelte',
    count: 1,
    reason: 'the same full-width fold toggle as Disclosure (pre-release-human 18)'
  },
  {
    file: 'src/lib/components/kit/ListRow.svelte',
    count: 6,
    reason: 'the row scale made a tapped list jump sideways; the row is the list, not a button on it'
  },
  {
    file: 'src/lib/components/LetterCard.svelte',
    count: 1,
    reason:
      "a letter's card is the width of the screen and is mostly the letter's own prose; the compact depth walks the text sideways on the tap that is about to unfold it, which is ListRow's and DayEntry's reason at a card's size (redesign ticket 45)"
  },
  {
    file: 'src/lib/components/ProcedureRecoveryCard.svelte',
    count: 1,
    reason:
      "a procedure's card is the width of the list and carries a display number, a rail and a photo strip; the compact depth walks all three sideways while the card around them holds still, which is LetterCard's reason at the same size (redesign ticket 52)"
  },
  {
    file: 'src/lib/components/TryoutCard.svelte',
    count: 1,
    reason:
      "a running tryout's card is the width of the list and carries a display number and the drawing its readings make; the compact depth walks both sideways while the card around them holds still, which is ProcedureRecoveryCard's reason on the same surface (redesign ticket 53)"
  },
  {
    file: 'src/lib/components/TodayEditor.svelte',
    count: 1,
    reason:
      'the drag handle is held rather than tapped - a press scale on the grip would fight the translate that follows the pointer (redesign ticket 14)'
  },
  {
    file: 'src/routes/doubt/comfort/+page.svelte',
    count: 2,
    reason:
      "the kit's split row written out (its main half takes the row's wash, as ListRow's does), and the drag handle, held rather than tapped like the Today editor's (phase 14 ticket 18)"
  },
  {
    file: 'src/routes/transition/roadmap/+page.svelte',
    count: 3,
    reason:
      "a goal row's main half and the add row are the width of the card; the compact depth walked the tick box and the title inward under the finger"
  },
  {
    file: 'src/lib/components/SpanTimeline.svelte',
    count: 4,
    reason:
      'the rail answers a touch by moving the span itself - a handle follows the finger and the clip travels - so a scale on an era, a regimen band or a handle would be a second answer to the same touch, and a notch answers by growing its own ink and naming its day (redesign ticket 11, the history control on phase 11 ticket 06)'
  }
];

describe('tier 1, response', () => {
  it('presses on the spring token rather than a hand-written curve', () => {
    const press = readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8');
    expect(press).toContain('var(--ease-press)');
    expect(press).toContain('var(--dur-press)');
  });

  /* Press inverted from opt-in to opt-out. A `.press` class 81 call sites had to remember
     and 52 controls did not is replaced by one rule keyed on being an interactive element
     inside the app root, so a control presses because it is a control - the class is no
     longer what grants it. [data-no-press] is the escape hatch, enumerated above. */
  it('presses any button, link or role="button" in the app by default, with no class to remember', () => {
    const press = stripComments(readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8'));
    const DEFAULT_SELECTOR = "[data-app-root] :is(button, a, [role='button']):not([data-no-press])";
    const wrapped = `:where(${DEFAULT_SELECTOR})`;

    const base = rules(press).find((rule) => rule.prelude === wrapped);
    expect(base, `${wrapped} should exist, unconditioned`).toBeDefined();
    expect(declarations(base?.body ?? '').transition).toBe('transform var(--dur-press) var(--ease-press)');

    const active = rules(press).find((rule) => rule.prelude === `${wrapped}:active`);
    expect(active, `${wrapped}:active should exist`).toBeDefined();
    expect(declarations(active?.body ?? '').transform).toBe('scale(var(--press-depth))');
  });

  /* :where() is what makes this opt-out safe: it holds the default at zero
     specificity, so .icon-btn and .btn's own transition-property lists
     (background, box-shadow, filter alongside transform) still win outright
     rather than being replaced by a default that only knows about
     transform. A real selector here would strand every other property those
     two classes transition. */
  it('holds the default at zero specificity, via :where(), so a class with its own transition list still wins', () => {
    const press = stripComments(readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8'));
    for (const rule of rules(press)) {
      if (!rule.prelude.includes(":is(button, a, [role='button'])")) continue;
      expect(rule.prelude, rule.prelude).toMatch(/^:where\(/);
    }
  });

  /* The depths used to be literals in four places, and .btn's 0.97 and the primitive's 0.94
     disagreed with nothing to say which was right. They are three tokens now, one per size
     class, declared in press.css and nowhere else - so a control names the class it belongs
     to and cannot invent a fifth number. */
  it('writes the three depths once, in press.css', () => {
    const press = stripComments(readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8'));
    const declared = rules(press).find((rule) => rule.prelude === ':root' && !isReduceContext(rule));
    expect(declarations(declared?.body ?? '')).toMatchObject({
      '--press-depth': '0.94',
      '--press-depth-wide': '0.97',
      '--press-depth-add': '0.9'
    });
  });

  it('leaves no press depth written as a literal anywhere else', () => {
    const literals: string[] = [];
    for (const { path, css } of [...sheets, ...svelteStyleBlocks()]) {
      if (path.endsWith('motion/press.css')) continue;
      for (const rule of rules(css)) {
        if (!rule.prelude.includes(':active')) continue;
        const scale = rule.body.match(/(?:transform:\s*scale|scale:)\s*([^;}]+)/)?.[1];
        if (scale && /[0-9]/.test(scale) && !scale.includes('--press-depth')) {
          literals.push(`${path}: ${rule.prelude} { ${scale.trim()} }`);
        }
      }
    }
    expect(literals).toEqual([]);
  });

  /* Reduced motion substitutes rather than deletes, and it does it by taking
     the depth to 1 rather than by naming every pressable selector. A control
     added later inherits the substitute instead of having to remember it,
     which is the failure the enumerated version invited. */
  it('takes every depth to 1 under both reduced-motion paths', () => {
    const press = stripComments(readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8'));
    const reduced = rules(press).filter(isReduceContext).filter((rule) => /--press-depth/.test(rule.body));
    expect(reduced.length, 'both reduced-motion paths are covered').toBe(2);
    for (const rule of reduced) {
      expect(declarations(rule.body)).toMatchObject({
        '--press-depth': '1',
        '--press-depth-wide': '1',
        '--press-depth-add': '1'
      });
    }
  });

  /* The press also collapses the one floating control's shadow, so the button reads as
     meeting the surface rather than shrinking in place. Capped to that control - it is the
     app's only element with a shadow to collapse, and a 56px repaint is the smallest area
     any of this ticket's materials touch. */
  it('collapses the floating control shadow on the same duration as the scale', () => {
    const press = readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8');
    expect(press).toMatch(/transition:[^;]*box-shadow var\(--dur-press\) var\(--ease-press\)/);
    expect(press).toMatch(/\.press-add:active\s*\{[^}]*box-shadow:\s*var\(--shadow-float-pressed\)/);
  });

  it('leaves the shadow of every other control alone, which is the cap', () => {
    const press = stripComments(readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8'));
    for (const rule of rules(press)) {
      if (!/box-shadow/.test(rule.body)) continue;
      expect(rule.prelude, 'only the floating control animates a shadow').not.toMatch(/\.press[,:]|\.press$/);
    }
  });

  it('restores the resting shadow under both reduced-motion paths', () => {
    const press = stripComments(readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8'));
    const restored = rules(press)
      .filter(isReduceContext)
      .filter((rule) => /box-shadow:\s*var\(--shadow-float\)/.test(rule.body))
      .flatMap((rule) =>
        rule.prelude.split(',').map((s) => s.trim().replace(/^html\[data-a11y-motion='reduce'\]\s*/, ''))
      );
    expect(restored.filter((selector) => selector === '.press-add:active')).toHaveLength(2);
  });

  /* --ease-press is a sampled spring, and the sample is 260ms long. --dur-fast cuts it at
     150ms, which is after the control has arrived (94% by 44ms) but well before the
     overshoot has settled, so the control snaps to its resting size instead of springing
     back to it. The curve and the duration are one decision, and a rule that takes half of
     it gets the worse half. */
  it('never cuts the spring short by pairing it with another duration', () => {
    const stray: string[] = [];
    for (const { path, css } of styleSources()) {
      for (const rule of rules(css)) {
        const declared = declarations(rule.body);
        const where = `${path}: ${rule.prelude}`;

        /* A shorthand carries the pair inside one segment. */
        for (const segment of splitTopLevel(declared.transition ?? '')) {
          if (!segment.includes('var(--ease-press)')) continue;
          if (!segment.includes('var(--dur-press)')) stray.push(`${where} { transition: ... ${segment} }`);
        }

        /* Longhands carry it by position, and a list shorter than the
           property list repeats from its start rather than running out, so
           the duration belonging to curve n is n wrapped by the list's own
           length. Indexing straight would fail a rule that names one
           duration for two curves, which is legal and correct CSS. */
        const curves = splitTopLevel(declared['transition-timing-function'] ?? '');
        const durations = splitTopLevel(declared['transition-duration'] ?? '');
        curves.forEach((curve, i) => {
          if (curve !== 'var(--ease-press)') return;
          if (durations[i % durations.length] !== 'var(--dur-press)') {
            stray.push(`${where} { --ease-press at ${i}, but --dur-press is not }`);
          }
        });
      }
    }

    expect(stray, 'the spring needs its whole 260ms or it snaps instead of settling').toEqual([]);
  });

  /* A shorthand may name --ease-press only if the press is all of it: on a
     WebView too old to parse the linear(), the whole shorthand is lost, not
     just the press. Why that happens is at --ease-press in theme/base.css. */
  it('never puts the spring in a shorthand beside a property it would strand', () => {
    const mixed: string[] = [];
    for (const { path, css } of styleSources()) {
      for (const rule of rules(css)) {
        const transition = declarations(rule.body).transition;
        if (!transition?.includes('var(--ease-press)')) continue;
        const segments = splitTopLevel(transition);
        if (segments.length > 1 && segments.some((s) => !s.includes('var(--ease-press)'))) {
          mixed.push(`${path}: ${rule.prelude} { transition: ${transition} }`);
        }
      }
    }

    expect(mixed, 'an unparseable linear() takes the whole shorthand with it, not just its own half').toEqual([]);
  });

  /* Scale is a fraction, so one fraction moves a 320px
     button's edge several times as far as a 48px key's. The three depths are three size
     classes of one law - the bigger the control, the shallower the fraction.

     Dropped.icon-btn,.switch and .pin-key from this list: they used to restate the compact
     depth themselves and now take it from the default like any other plain control, so
     there is nothing of theirs left to check here - the "no second owner" test below covers
     their absence instead. Only the two deliberate exceptions remain. */
  it('presses .btn and .press-add to the depth chosen for their size, both in press.css', () => {
    const press = stripComments(readFileSync(join(root, 'src/lib/motion/press.css'), 'utf8'));
    const depthOf = (selector: string) =>
      rules(press).find((rule) => rule.prelude === selector && !isReduceContext(rule))?.body.match(
        /transform:\s*(scale\([^;]*\))/
      )?.[1];

    expect(depthOf('.btn:active'), '.btn is the wide class, not a number of its own').toBe(
      'scale(var(--press-depth-wide))'
    );
    expect(depthOf('.press-add:active'), 'the add button is the deeper of the three').toBe(
      'scale(var(--press-depth-add))'
    );

    /* [data-no-press] opts a segment out of shrinking. The pill and label
       colour already respond to a press. Check that feedback stays visible. */
    const components = stripComments(readFileSync(join(root, 'src/lib/styles/components.css'), 'utf8'));
    const segment = rules(components).find((rule) => rule.prelude === '.segment:active' && !isReduceContext(rule));
    expect(segment, '.segment still answers a press').toBeDefined();
    expect(segment?.body, '.segment answers with colour, not with a transform').not.toMatch(/transform|scale:/);
    expect(segment?.body, '.segment answers with something').toMatch(/color:/);
  });

  it('gives the two add controls the press primitive instead of their own depth', () => {
    const nav = readFileSync(join(root, 'src/lib/components/AppNav.svelte'), 'utf8');

    for (const handle of ['data-nav-fab', 'data-rail-add']) {
      const tag = nav.match(new RegExp(`<button[^>]*${handle}[^>]*>`, 's'))?.[0];
      expect(tag, `${handle} exists`).toBeDefined();
      expect(tag, `${handle} carries .press-add`).toContain('press-add');
    }
  });

  /* The shell declaring a depth of its own is the state replaced. This used to read only
     app.css, which is why it never saw .icon-btn,.btn,.switch and .pin-key's own:active rules
     living one file over, in components.css - four owners the "shell" check was never
     pointed at. Every stylesheet, every component <style> block, everything but press.css
     itself: any:active rule elsewhere that names `transform` is a second owner come back,
     whether it is app.css's old .nav-fab number or a class never heard of. */
  it('is the only stylesheet that presses a control with its own :active rule', () => {
    const restated: string[] = [];
    for (const { path, css } of [...sheets, ...svelteStyleBlocks()]) {
      if (path.endsWith('motion/press.css')) continue;
      for (const rule of rules(css)) {
        if (isReduceContext(rule)) continue;
        /* A selector is only a press rule if:active names the element itself -:not(:active)
           is the opposite of that and has to be stripped first or every hover rule it
           guards reads as a second press owner. */
        if (!rule.prelude.replace(/:not\([^)]*\)/g, '').includes(':active')) continue;
        /* And only a `scale(...)` restates a depth - `transform: none`
           (the disabled-key guard, harmless and pre-existing) is not one. */
        if (/scale\(/.test(declarations(rule.body).transform ?? '')) restated.push(`${path}: ${rule.prelude}`);
      }
    }
    expect(restated, 'no stylesheet outside press.css presses a control with its own :active rule').toEqual([]);
  });

  /* Escape hatch: [data-no-press], a short, known list rather than the unbounded set of
     participants a class-based allowlist would have to keep pace with. Cross-checked in
     both directions against PRESS_OPT_OUTS above, so an opt-out added to markup with no
     matching entry here fails, and so does an entry here with nothing left to point at -
     the list can only drift by being wrong in this file. */
  it('enumerates every opt-out from the default press, each with a reason', () => {
    const files = svelteFiles();
    const actual = files
      .map((f) => ({
        file: f.path,
        /* Markup only - several call sites also explain data-no-press by
           name in an HTML comment right above it, which would double-count
           if comments were not stripped first. */
        count: (f.source.replace(/<!--[\s\S]*?-->/g, '').match(/data-no-press/g) ?? []).length
      }))
      .filter((f) => f.count > 0);

    expect(actual.map((a) => a.file).sort(), 'the opt-out list is exactly this enumeration, not a superset').toEqual(
      PRESS_OPT_OUTS.map((o) => o.file).sort()
    );
    for (const expected of PRESS_OPT_OUTS) {
      const found = actual.find((a) => a.file === expected.file);
      expect(found?.count, `${expected.file}: ${expected.reason}`).toBe(expected.count);
    }
  });

  it('is loaded by the app shell', () => {
    expect(readFileSync(join(root, 'src/routes/+layout.svelte'), 'utf8')).toContain("import '#lib/motion/press.css'");
  });

  /* A hover tint is feedback for a pointer that hovers, and only for one. On a touch
     screen Chromium keeps :hover on the last control tapped, so an unguarded tint stays
     on that control until the next tap lands somewhere else. Every stylesheet under src/
     (all of them, not SHEETS: clinician-print, fonts and palettes are read here too) and
     every component <style> block: a :hover rule sits inside @media (hover: hover). No
     exemption for rules that only switch pointer-events or the cursor, because a sticky
     hover that turns pointer-events on leaves an invisible control tappable. */
  it('paints a hover only where the pointer can hover', () => {
    const guarded = (rule: Rule) =>
      rule.context.some((at) => /^@media\s+(?!not\b)/.test(at) && /\(\s*hover\s*:\s*hover\s*\)/.test(at));
    /* The :hover pseudo-classes in some CSS text, leaving out the `hover:hover`
       inside a media query's own condition. */
    const hovers = (css: string) => css.replace(/@media[^{]*/g, '').split(':hover').length - 1;
    const stylesheets = filesUnder('.css').map(({ path, source }) => ({ path, css: stripComments(source) }));

    const unguarded: string[] = [];
    let seen = 0;
    for (const { path, css } of [...stylesheets, ...svelteStyleBlocks()]) {
      const found = rules(css).filter((rule) => rule.prelude.includes(':hover'));
      /* Every :hover in the text has to be a rule this parser saw. A nested `&:hover`
         would sit inside its parent's body, out of reach, and pass unread. */
      expect(found.reduce((n, rule) => n + hovers(rule.prelude), 0), `${path}: every :hover is a rule's selector`).toBe(hovers(css));
      seen += found.length;
      for (const rule of found) if (!guarded(rule)) unguarded.push(`${path}: ${rule.prelude.replace(/\s+/g, ' ')}`);
    }
    expect(seen, 'the sweep found the hover rules it is about').toBeGreaterThan(20);
    expect(unguarded, 'a :hover outside @media (hover: hover) sticks on the last control a finger tapped').toEqual([]);
  });
});

describe('tier 2, the withdrawal', () => {
  const materials = () => readFileSync(join(root, 'src/lib/motion/materials.css'), 'utf8');

  /* The material is a blur that is there or not there, never a blur that
     changes radius - the reason is written out once, at --blur-withdraw in
     theme/base.css. */
  it('holds the blur radius constant and animates opacity alone', () => {
    /* The reduced-motion rules are the substitute, not the material: they
       set the radius to none, which is the whole point of them. */
    const scrim = rules(stripComments(materials())).filter(
      (rule) => rule.prelude.includes('.scrim-withdraw') && !isReduceContext(rule)
    );
    expect(scrim.length, 'the tier-2 withdrawal has to exist to be capped').toBeGreaterThan(0);

    for (const rule of scrim) {
      const declared = declarations(rule.body);
      if (declared['backdrop-filter']) {
        expect(declared['backdrop-filter'], 'the radius is a token, not a number').toContain(
          'var(--blur-withdraw)'
        );
      }
      const transition = declared.transition ?? '';
      expect(transition, 'a transition that names a filter animates its radius').not.toMatch(/filter/);
      expect(transition, 'transition: all would animate the radius by accident').not.toMatch(/\ball\b/);
    }
  });

  it('falls back to a deliberate flat scrim where backdrop-filter is missing', () => {
    const supports = rules(stripComments(materials())).filter((rule) =>
      rule.context.some((at) => at.includes('backdrop-filter'))
    );
    expect(supports.length, 'the fallback is a @supports state, not an unstyled one').toBeGreaterThan(0);
  });

  /* Reduced motion changes motion and nothing else. The withdrawal used to give up its blur
     for the flat --scrim under both paths, which is a different colour - 0.31 over a blur
     against 0.45, 0.6 in dark - behind the very sheet the switch lives in. The blur never
     animates, so it is not motion; it stays. Nor does any other reduced-motion rule
     anywhere repaint a surface. */
  it('repaints nothing under either reduced-motion path', () => {
    const PAINT = /(^|;|\s)(background(-color|-image)?|backdrop-filter|color|border(-[a-z]+)?-color|fill|stroke)\s*:/;
    const painted = allRules
      .filter(isReduceContext)
      .filter((rule) => !rule.prelude.startsWith('@') && PAINT.test(rule.body))
      .map((rule) => `${rule.path}: ${rule.prelude}`);
    expect(painted, 'a reduced-motion rule that changes a colour').toEqual([]);
  });
});

describe('the cap that spans every material', () => {
  /* A keyframe blur ramp is the expensive shape this ticket is deliberately
     not shipping: every frame re-blurs the region at a new radius.

     This is the one check that has to reach past SHEETS. Every other rule
     here is about a primitive that lives in a shared stylesheet, but a
     keyframe can be written in any component's own <style> block, and the
     screen tickets are about to write a lot of those. A cap that only covers
     the six shared sheets would go quietly vacuous exactly when it starts to
     matter. */
  it('interpolates no blur radius anywhere, component styles included', () => {
    const offenders: string[] = [];

    for (const rule of allRules) {
      if (!rule.prelude.startsWith('@keyframes')) continue;
      if (rule.body.includes('blur(')) offenders.push(`${rule.path}: ${rule.prelude}`);
    }

    const components = svelteStyleBlocks();
    expect(components.length, 'no component <style> blocks found - the walk has drifted').toBeGreaterThan(0);
    for (const { path, css } of components) {
      for (const rule of rules(css)) {
        if (!rule.prelude.startsWith('@keyframes')) continue;
        if (rule.body.includes('blur(')) offenders.push(`${path}: ${rule.prelude}`);
      }
    }

    expect(offenders, 'a blur radius may be present or absent, never interpolated').toEqual([]);
  });
});

describe('no glass over a picture', () => {
  /* Rule 10 bans a translucent bar over a picture. The photo surfaces are
     every rule in a file named for a photo or the camera, plus every rule
     anywhere whose selector names a photo or the onion skin. Keyframes are
     motion, not a ground, and stay out. Inline style: values are not read:
     the one on a photo surface is PhotoThumb's placeholder hue, which is
     the picture itself. */
  const photoRules = allRules.filter(
    (rule) =>
      !rule.prelude.startsWith('@keyframes') &&
      (/photo|camera/i.test(rule.path) || /photo|onion/i.test(rule.prelude))
  );
  const declared = (rule: Rule) => Object.entries(declarations(rule.body));

  /* A custom property is translucent where any palette, the theme or a photo
     surface's own rule defines it so; a var() that reaches one is as much
     glass as the literal would be. */
  const definitions = [
    ...['src/lib/theme/base.css', 'src/lib/theme/palettes.css'].map((path) =>
      stripComments(readFileSync(join(root, path), 'utf8'))
    ),
    ...photoRules.map((rule) => rule.body)
  ].join('\n');
  const SEE_THROUGH = /\b(rgba|hsla)\(|\/\s*(0?\.\d+|\d{1,2}(\.\d+)?%)\s*\)|color-mix\([^;]*\btransparent\b|#([0-9a-f]{4}|[0-9a-f]{8})\b/i;
  const translucentTokens = new Set<string>();
  const isTranslucent = (value: string) =>
    SEE_THROUGH.test(value) || [...value.matchAll(/var\((--[a-z0-9-]+)/g)].some(([, token]) => translucentTokens.has(token));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [, name, value] of definitions.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;}]+)/gi)) {
      if (!translucentTokens.has(name) && isTranslucent(value)) {
        translucentTokens.add(name);
        grew = true;
      }
    }
  }

  it('walks the photo surfaces, and the theme has translucent tokens to catch', () => {
    expect(photoRules.some((rule) => rule.prelude.includes('.photo-label')), 'the walk lost .photo-label').toBe(true);
    expect(photoRules.some((rule) => rule.path.endsWith('PhotoWipe.svelte')), 'the walk lost the wipe').toBe(true);
    expect(translucentTokens.has('--scrim'), 'the token walk lost --scrim').toBe(true);
  });

  it('fills nothing on a photo surface with a translucent colour or a backdrop filter', () => {
    const offenders: string[] = [];
    for (const rule of photoRules) {
      for (const [prop, value] of declared(rule)) {
        const filtered = /(^|-)backdrop-filter$/.test(prop) && value !== 'none';
        if (filtered || (prop.startsWith('background') && isTranslucent(value))) {
          offenders.push(`${rule.path}: ${rule.prelude} { ${prop}: ${value} }`);
        }
      }
    }
    expect(offenders, 'a label or control over a photograph sits on a solid ground').toEqual([]);
  });

  it('paints the photo surfaces with tokens, never a colour literal', () => {
    const PAINT = /^(color|background(-color|-image)?|border(-[a-z]+)?(-color)?|outline(-color)?|fill|stroke)$/;
    const LITERAL = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(white|black)(?![\w-])/i;
    const offenders: string[] = [];
    for (const rule of photoRules) {
      for (const [prop, value] of declared(rule)) {
        if (PAINT.test(prop) && LITERAL.test(value.replace(/url\([^)]*\)/g, ''))) {
          offenders.push(`${rule.path}: ${rule.prelude} { ${prop}: ${value} }`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("gives a photograph's label one rule: the text colour on a solid strip of the card", () => {
    const labels = allRules.filter((rule) => /\.photo-label(?![\w-])/.test(rule.prelude));
    expect(labels.map((rule) => `${rule.path}: ${rule.prelude}`)).toEqual(['src/lib/styles/components.css: .photo-label']);
    const paint = declarations(labels[0].body);
    expect(paint.background).toBe('var(--surface)');
    expect(paint.color).toBe('var(--text)');
  });
});

describe('the token layer behind the five tiers', () => {
  /* Tokens cover authored moments, press response, navigation, changes
     within a screen and stillness. */
  it('names a duration and an easing for each tier that moves', () => {
    const base = readFileSync(join(root, 'src/lib/theme/base.css'), 'utf8');
    for (const token of [
      '--dur-authored',
      '--dur-breathe',
      '--dur-press',
      '--dur-med',
      '--dur-slow',
      '--dur-crossfade',
      '--ease-press',
      '--ease-out',
      /* Two new materials that are expressed as tokens: the withdrawal's fixed blur radius
         and the pressed step of the app's one shadow. The third, tier 3's wipe, is geometry
         rather than a value and lives in #lib/motion/reveal.ts. */
      '--blur-withdraw',
      '--scrim-withdraw',
      '--shadow-float-pressed'
    ]) {
      expect(base, `${token} is what a tier reaches for instead of a number`).toContain(`${token}:`);
    }
  });

  it('leaves --dur-breathe out of the clamp, because a 1ms infinite loop is a strobe', () => {
    const base = stripComments(readFileSync(join(root, 'src/lib/theme/base.css'), 'utf8'));
    for (const rule of rules(base).filter(isReduceContext)) {
      expect(rule.body, 'clamping an infinite loop restarts it every millisecond (MO-001)').not.toContain(
        '--dur-breathe'
      );
    }
  });

  it('takes --stagger-step to 0 under both reduced-motion paths, beside the duration clamp', () => {
    /* animation-duration: 1ms !important below covers the growth, never the
       delay - a staggered set still arrived member by member, just each one
       instantly. --stagger-step has to be zeroed at the token, next to the
       five --dur-* tokens it sits beside in :root. */
    const base = stripComments(readFileSync(join(root, 'src/lib/theme/base.css'), 'utf8'));
    const clamped = rules(base).filter(isReduceContext).filter((rule) => rule.body.includes('--dur-fast'));
    expect(clamped.length, 'both reduced-motion paths declare the duration-clamp block').toBe(2);
    for (const rule of clamped) {
      expect(rule.body, 'a stagger member still waits its own turn otherwise').toContain('--stagger-step: 0ms');
    }
  });

  /* The 1ms reduced-motion duration clamp leaves delays intact.
     Require zero or a token the clamp clears, including the fourth
     shorthand slot. A literal delay on a staged highlight edge
     would leave one half behind after the other finishes. */
  it('writes no delay the reduced-motion clamp cannot reach', () => {
    const TIME = /^-?[\d.]+m?s$/;
    const ZERO = /^-?0m?s$/;
    const stopped = stoppedUnderReduce();
    /* A delay on an animation that is cancelled outright under both paths
       has nothing to delay, which is the escape the decorative loops take
       (MO-001) - and their delays are literal because their durations are
       too. `.bloom i` is the rule that gets cancelled and
       `.bloom i:nth-child(2)` the one that carries the delay, so a stopped
       selector counts for the same element further qualified. */
    const reasserts = new Map<string, boolean>();
    for (const rule of allRules) {
      if (isReduceContext(rule) || rule.prelude.startsWith('@')) continue;
      const decls = declarations(rule.body);
      const names = decls.animation ?? decls['animation-name'] ?? '';
      if (!names || names === 'none') continue;
      for (const selector of rule.prelude.split(',').map((s) => s.trim())) reasserts.set(selector, true);
    }
    const isStopped = (selector: string) =>
      stopped.has(selector) ||
      /* A stopped selector covers the same element further qualified - but
         only while the qualified rule does not name an animation of its own.
         `.bloom i` is cancelled and `.bloom i:nth-child(2)` only adds a
         delay, so the delay is dead; a qualified rule that re-declared
         `animation` at higher specificity would be alive again and its
         delay would outlive the clamp, which prefix matching alone cannot
         see. */
      [...stopped].some(
        (base) =>
          selector.startsWith(base) &&
          /^[:[]/.test(selector.slice(base.length)) &&
          !reasserts.get(selector)
      );
    const offenders: string[] = [];

    for (const { path, css } of styleSources()) {
      for (const rule of rules(css)) {
        if (rule.prelude.startsWith('@')) continue;
        if (rule.prelude.split(',').every((selector) => isStopped(selector.trim()))) continue;
        for (const [prop, value] of Object.entries(declarations(rule.body))) {
          const delays: string[] = [];
          if (prop === 'animation-delay' || prop === 'transition-delay') {
            delays.push(...splitTopLevel(value));
          } else if (prop === 'animation' || prop === 'transition') {
            /* name/property, duration, easing, delay. Only the fourth slot
               is a delay; the second is a duration and already clamped.
               Split at paren depth zero, or a `var(--x, var(--y))` fallback
               would be read as two slots and the real fourth one missed. */
            for (const part of splitTopLevel(value)) delays.push(words(part)[3] ?? '');
          }
          for (const delay of delays) {
            if (!TIME.test(delay) || ZERO.test(delay)) continue;
            offenders.push(`${path}: ${prop}: ${value}`);
          }
        }
      }
    }

    expect(
      offenders,
      'a literal delay outlives the 1ms clamp - reach for --stagger-step or a --dur-* token'
    ).toEqual([]);
  });
});


/* These state changes animate with transform, opacity or clip-path.
   Check that each animation exists and clamps under reduced motion. */
describe('every state change moves', () => {
  const kit = stripComments(readFileSync(join(root, 'src/lib/styles/kit.css'), 'utf8'));
  const components = stripComments(readFileSync(join(root, 'src/lib/styles/components.css'), 'utf8'));
  const keyframesOf = (css: string, name: string) =>
    rules(css).find((rule) => rule.prelude === `@keyframes ${name}`);
  const ruleOf = (css: string, prelude: string) =>
    rules(css).find((rule) => rule.prelude === prelude && !isReduceContext(rule));

  /* The two keyframes this ticket writes. clip-path is the one property
     beside transform and opacity the performance contract admits, because a
     block that clips open moves like an object and a block that fades in
     arrives from nothing. */
  const NEW_KEYFRAMES = ['kit-block-in', 'kit-rule-in'];
  const ALLOWED = new Set(['clip-path', 'transform', 'opacity']);

  it('animates only clip-path, transform or opacity in every keyframe it adds', () => {
    for (const name of NEW_KEYFRAMES) {
      const block = keyframesOf(kit, name);
      expect(block, `@keyframes ${name} exists`).toBeDefined();
      for (const frame of frames(block!.body)) {
        for (const prop of Object.keys(frame.decls)) {
          expect(ALLOWED.has(prop), `${name} ${frame.stops} animates ${prop}`).toBe(true);
        }
      }
    }
  });

  it('clips a tile block open from its left edge on --dur-slow, filling both ways so the clamp cannot strand it', () => {
    const tile = declarations(ruleOf(kit, '.kit-tile')?.body ?? '');
    expect(tile.animation).toMatch(/^kit-block-in var\(--dur-slow\) var\(--ease-out\) both$/);
    const block = frames(keyframesOf(kit, 'kit-block-in')!.body);
    expect(block[0].decls['clip-path']).toMatch(/inset\(-\d+px 100% -\d+px -\d+px/);
    expect(block.at(-1)!.decls['clip-path']).toMatch(/^inset\(-\d+px/);
  });

  it('staggers the tiles of one grid by --stagger-step, in order', () => {
    expect(ruleOf(kit, '.kit-tile')?.body).toMatch(/animation-delay:\s*calc\(var\(--tile-index, 0\) \* var\(--stagger-step\)\)/);
    for (let n = 2; n <= 6; n++) {
      expect(ruleOf(kit, `.kit-tiles > :nth-child(${n})`)?.body, `tile ${n}`).toMatch(
        new RegExp(`--tile-index:\\s*${n - 1}`)
      );
    }
    /* A seventh tile takes the last slot, not the first: uncapped, it fell
       back to --tile-index 0 and arrived in lockstep with the first tile. */
    expect(ruleOf(kit, '.kit-tiles > :nth-child(n + 7)')?.body).toMatch(/--tile-index:\s*6/);
  });

  /* The chosen label whitens on an ease-in while the pill arrives on an
     ease-out, so the label is still ink-dark while most of the pill is
     still travelling and turns page-coloured only as the ink covers it. On
     one curve the two crossed mid-way: "365d" lost its "d" for two frames,
     a light letter on a light track where the pill had not yet reached
     (impeccable critique, segment-rerange frames 6 and 7). The leaving
     label keeps the ease-out, so it darkens as fast as the pill uncovers
     it. The destination rule owns a transition's curve, which is why the
     active state can carry a different one from the base. */
  it('whitens the chosen label late, on an ease-in, while the leaving label darkens early', () => {
    const active = declarations(ruleOf(components, '.segment.is-active')?.body ?? '');
    const curves = splitTopLevel(active['transition-timing-function'] ?? '');
    expect(curves[0]).toBe('var(--ease-out)');
    expect(curves[1]).toMatch(/^cubic-bezier\(0\.\d+, 0, 0\.\d+, 0\)$/);
    const base = declarations(ruleOf(components, '.segment')?.body ?? '');
    expect(base['transition-timing-function']).toBe('var(--ease-out), var(--ease-out)');
  });

  it("draws a section's rule in ahead of its words: the heading clips, its children clip later", () => {
    const heading = declarations(ruleOf(kit, '.kit-heading')?.body ?? '');
    expect(heading.animation).toMatch(/^kit-rule-in var\(--dur-slow\) var\(--ease-out\) both$/);
    const words = declarations(ruleOf(kit, '.kit-heading > *')?.body ?? '');
    expect(words.animation).toMatch(/^kit-rule-in var\(--dur-slow\) var\(--ease-out\) both$/);
    expect(words['animation-delay'], 'the words wait for the rule').toMatch(/var\(--dur-fast\)/);
  });

  /* The chosen label's colour lands on the frame the pill does. It used to
     run on --dur-fast against a pill on --dur-med, so a label turned page-
     coloured 90ms before the ink arrived under it and sat unreadable on the
     track. */
  it("lands the segment label's colour on the same frame as the pill", () => {
    const segment = declarations(ruleOf(components, '.segment')?.body ?? '');
    const pill = declarations(ruleOf(components, '.segment-pill')?.body ?? '');
    /* The pill's leading edge is what lands the choice; the label's colour lands with that
       edge. */
    const leading = splitTopLevel(pill.transition ?? '').find((part) => words(part)[0] === 'left') ?? '';
    const pillDuration = /var\(--seg-near-dur, (var\(--dur-[a-z]+\))\)/.exec(leading)?.[1];
    expect(pillDuration).toBeDefined();
    for (const duration of splitTopLevel(segment['transition-duration'] ?? '')) {
      expect(duration).toBe(pillDuration);
    }
  });

});

describe('the field is a blind over the content', () => {
  const app = stripComments(readFileSync(join(root, 'src/lib/styles/app.css'), 'utf8'));
  const tokens = stripComments(readFileSync(join(root, 'src/lib/theme/base.css'), 'utf8'));
  const keyframesOf = (css: string, name: string) =>
    rules(css).find((rule) => rule.prelude === `@keyframes ${name}`);
  const ruleOf = (css: string, prelude: string) =>
    rules(css).find((rule) => rule.prelude === prelude && !isReduceContext(rule));

  /* The field is a blind over the content. shared name is gone: the card is split into a
     flat block that carries one name across every screen and the elements painted on it,
     each named per side so nothing can pair with anything and nothing morphs.

     The names are handed over by script (#lib/motion/fieldBlind), never written as a rule:
     a rule names the outgoing and the incoming blind at once at the new capture, and the
     browser aborts the transition. So what the stylesheet is held to is that it names
     nothing, and the shell to carrying the blind on every navigation rather than on the tab
     crossing alone. */
  it('names the blind and everything painted on the field by hand-over, never by rule', () => {
    for (const { path, css } of styleSources()) {
      for (const rule of rules(css)) {
        expect(rule.body, `${path}: ${rule.prelude} names a shared element`).not.toMatch(
          /view-transition-name:\s*(blind|field|fp-|sun-)/
        );
      }
    }
    const layout = readFileSync(join(root, 'src/lib/navigation/navigationTransition.ts'), 'utf8');
    expect(layout).toContain("import { carryBlind } from '#lib/motion/fieldBlind.ts'");
    expect(layout, 'every navigation, not the tab crossing alone').toContain(
      'const blind = carryBlind(document, {'
    );
    /* The one option it takes, and the one navigation that takes it: setup's finish, where
       the sun is the same object at the same size on both sides and naming its rings would
       close and reopen the app's own mark at the moment the app opens. */
    expect(layout).toMatch(/holdSun: \(navigation\.from\?\.url\.pathname \?\? ''\)\.startsWith\('\/onboarding'\)/);
    expect(layout).toContain('blind.swap()');
    expect(layout).toContain('blind.release()');
  });

  const zIndex = (prelude: string) =>
    Number(declarations(ruleOf(app, prelude)?.body ?? '')['z-index']);

  /* The blind and the rings are nested under the field's own group, so their z-index only
     orders them inside it, and the field group is what has to sit over the screen's. At
     auto it fell under the screen, and a screen whose snapshot is opaque (the entry
     editor's .editor-bg) hid the whole field for the length of Home to a new entry. */
  it('paints the field group over the screen group, since the blind is nested inside it', () => {
    expect(zIndex('::view-transition-group(field)')).toBeGreaterThan(
      zIndex('::view-transition-group(screen)')
    );
  });

  /* The sun rings are lifted out of the field group so their z-index 5 orders them over the
     titles (*.field-part at 4) rather than being trapped inside field at 3. */
  it('orders the sun rings above the field parts and the field parts above the field group', () => {
    expect(zIndex('::view-transition-group(*.sun-ring)')).toBeGreaterThan(
      zIndex('::view-transition-group(*.field-part)')
    );
    expect(zIndex('::view-transition-group(*.field-part)')).toBeGreaterThan(
      zIndex('::view-transition-group(field)')
    );
    expect(zIndex('::view-transition-group(field)')).toBeGreaterThan(
      zIndex('::view-transition-group(screen)')
    );
  });

  /* cost-reading-open. The status strip was .app's ::before, so a navigation left it in the
     root group under every named one, and a scrolled screen's snapshot or a travelling
     field painted through the band. It is an element with a group of its own, above all the
     others. */
  it('gives the status strip its own transition group above every other group', () => {
    const layout = readFileSync(join(root, 'src/routes/+layout.svelte'), 'utf8');
    expect(layout).toMatch(/<div class="app-strip" aria-hidden="true"><\/div>/);
    expect(declarations(ruleOf(app, '.app-strip')?.body ?? '')['view-transition-name']).toBe('status-strip');
    const strip = zIndex('::view-transition-group(status-strip)');
    const others = rules(stripComments(app))
      .filter((r) => r.prelude.startsWith('::view-transition-group(') && !r.prelude.includes('status-strip'))
      .map((r) => Number(declarations(r.body)['z-index']))
      .filter(Number.isFinite);
    expect(others.length).toBeGreaterThan(4);
    for (const z of others) expect(strip).toBeGreaterThan(z);
  });

  /* The bottom corners stay exact on every frame of the slide, which is
     what the clip buys: the block itself is never resized, so there is no
     frame in which a 175px snapshot is being squashed into 102. The group
     is pinned for the same reason - a tween of the box is a scale of the
     picture inside it. */
  it('slides the blind on one clip, at one size, with its corners in the clip', () => {
    expect(declarations(ruleOf(app, '::view-transition-group(blind)')?.body ?? '').animation).toBe(
      'none'
    );
    const halves = declarations(
      ruleOf(app, '::view-transition-old(blind),\n::view-transition-new(blind)')?.body ?? ''
    );
    expect(halves.animation).toBe(
      'blind-slide var(--blind-dur, var(--dur-slow)) var(--blind-ease, var(--ease-out)) both'
    );
    const slide = frames(keyframesOf(app, 'blind-slide')!.body);
    expect(slide.length, 'one curve from one height to another, not a phase list').toBe(2);
    for (const frame of slide) {
      /* The clip, and `outline-offset`, which moves nothing and is there so
         the animation cannot be composited: a clip-path-only animation is run
         on the compositor in Chromium, which draws --blind-ease's linear() as
         a straight ramp while the text riding the edge keeps the curve.
         */
      expect(Object.keys(frame.decls), `${frame.stops} moves something else`).toEqual([
        'clip-path',
        'outline-offset'
      ]);
      expect(frame.decls['clip-path']).toMatch(/round 0 0 var\(--r-block\) var\(--r-block\)\)$/);
    }
    expect(slide[0].decls['clip-path']).toContain('var(--blind-from');
    expect(slide[1].decls['clip-path']).toContain('var(--blind-to');
  });

  /* One edge, one clock: what is painted is the smaller of the
     blind's clip and the field group's own box, which the browser animates on
     its default 0.25s ease unless told otherwise. */
  it('animates the field group on the blind\'s own duration and curve', () => {
    const group = declarations(ruleOf(app, '::view-transition-group(field)')?.body ?? '');
    expect(group['animation-duration']).toBe('var(--blind-dur, var(--dur-slow))');
    expect(group['animation-timing-function']).toBe('var(--blind-ease, var(--ease-out))');
    /* Between the blind's own two numbers, so an interrupted navigation's
       edge does not restart from the DOM's resting box. */
    expect(group['animation-name']).toBe('field-slide');
    const slide = frames(keyframesOf(app, 'field-slide')!.body);
    expect(slide[0].decls.height).toContain('var(--blind-from');
    expect(slide[1].decls.height).toContain('var(--blind-to');
  });

  /* The five main-thread keyframes use the same two pin variables.
     app.css explains why the pin keeps the edge and content in sync. */
  it('carries the main-thread pin by name in exactly the keyframes that need it', () => {
    const carrying = [...app.matchAll(/@keyframes ([\w-]+) \{/g)]
      .map((m) => m[1])
      .filter((name) => /outline-offset/.test(keyframesOf(app, name)?.body ?? ''));
    expect(carrying.sort()).toEqual(
      ['blind-lead', 'blind-scroll-in', 'blind-scroll-out', 'blind-slide', 'nav-arrive', 'part-follow']
    );
    for (const name of carrying) {
      const values = frames(keyframesOf(app, name)!.body).map((f) => f.decls['outline-offset']);
      expect(values, name).toEqual(['var(--pin-from)', 'var(--pin-to)']);
    }
    expect(app).toMatch(/--pin-from:\s*0px;/);
    expect(app).toMatch(/--pin-to:\s*0\.0\d*px;/);
  });

  it('translates the full blind when one side is scrolled', () => {
    expect(declarations(ruleOf(app, 'html[data-blind-scroll]::view-transition-group-children(field)')?.body ?? '').overflow).toBe('visible');
    const exit = declarations(ruleOf(app, "html[data-blind-scroll='exit']::view-transition-old(blind)")?.body ?? '');
    const enter = declarations(ruleOf(app, "html[data-blind-scroll='enter']::view-transition-new(blind)")?.body ?? '');
    expect(exit['animation-name']).toBe('blind-scroll-out');
    expect(enter['animation-name']).toBe('blind-scroll-in');
    expect(exit['clip-path']).toContain('var(--blind-from)');
    expect(enter['clip-path']).toContain('var(--blind-to)');
    for (const name of ['blind-scroll-out', 'blind-scroll-in']) {
      const motion = frames(keyframesOf(app, name)!.body);
      expect(motion).toHaveLength(2);
      expect(motion.map((frame) => Object.keys(frame.decls))).toEqual([['translate', 'outline-offset'], ['translate', 'outline-offset']]);
      expect(motion[name.endsWith('out') ? 1 : 0].decls.translate).toContain('var(--blind-delta)');
    }
  });

  /* Settings scrolled, then Today: the scrolled side names no rings, so Today's shared sun
     was a new image with no old one, painted at its resting place from the first frame
     while the blue it sits on was still 213px above the window. The shared sun rides the
     travelling blind on both legs instead. */
  it('carries the shared sun with a blind that travels in or out whole', () => {
    const enter = declarations(ruleOf(app, "html[data-blind-scroll='enter']::view-transition-new(*.sun-shared-ring)")?.body ?? '');
    const exit = declarations(ruleOf(app, "html[data-blind-scroll='exit']::view-transition-old(*.sun-shared-ring)")?.body ?? '');
    expect(enter.animation).toBe('blind-scroll-in var(--blind-dur, var(--dur-slow)) var(--blind-ease, var(--ease-out)) both');
    expect(exit.animation).toBe('blind-scroll-out var(--blind-dur, var(--dur-slow)) var(--blind-ease, var(--ease-out)) both');
    expect(exit.opacity).toBe('1');
  });

  /* No frame carries two of the field's contents: the outgoing element
     spends --dur-fast, the incoming one waits exactly that long before it
     starts, and both travel 12-16px rather than sliding between two
     screens' positions. */
  it('fades one of the field\'s contents out before the next fades in, each with its own travel', () => {
    const out = declarations(ruleOf(app, '::view-transition-old(*.field-part)')?.body ?? '');
    const fresh = declarations(ruleOf(app, '::view-transition-new(*.field-part)')?.body ?? '');
    expect(out.animation).toContain('field-part-out var(--dur-fast) var(--ease-in-out) both');
    expect(fresh.animation, 'the incoming one waits for the outgoing one').toContain(
      'field-part-in var(--dur-fast) var(--ease-in-out) var(--dur-fast) both'
    );
    for (const name of ['field-part-out', 'field-part-in']) {
      /* The leave also names where it starts from opacity-wise, for a
         navigation that interrupts another, so its moving frame
         is the last one and the arrival's is still the first. */
      const [first, last] = frames(keyframesOf(app, name)!.body);
      const frame = name.endsWith('-out') ? last : first;
      expect(Object.keys(frame.decls).sort()).toEqual(['opacity', 'transform']);
      /* The direction is the blind's, published per navigation, so the two
         travel the way the edge is going rather than always downwards. */
      expect(frame.decls.transform).toContain('var(--part-travel');
      expect(frame.decls.transform, `${name} goes the right way`).toMatch(
        name.endsWith('-in') ? /calc\(-1 \* var/ : /translateY\(var/
      );
    }
  });

  /* What is painted on the field is printed on it: both sides ride the blind's own curve,
     so a mark keeps its distance from the edge and cannot be left hanging outside the
     field. The ride is `translate` and the leave is `transform`, which is what lets the two
     animations sit on one element without overwriting each other. Opening sun appears
     independently without riding the blind overshoot. */
  it('rides everything painted on the field with the blind, on the blind\'s own curve', () => {
    const ride = 'var(--blind-dur, var(--dur-slow)) var(--blind-ease, var(--ease-out)) both';
    for (const [selector, keyframe] of [
      ['::view-transition-old(*.field-part)', 'blind-lead'],
      ['::view-transition-new(*.field-part)', 'part-follow'],
      ['::view-transition-old(*.sun-ring)', 'blind-lead']
    ]) {
      expect(declarations(ruleOf(app, selector)?.body ?? '').animation, selector).toContain(
        `${keyframe} ${ride}`
      );
    }
    /* `outline-offset` pins the ride to the main thread beside the edge's
       clip; the screen's follow moves only the screen. */
    for (const [name, keys] of [
      ['blind-lead', ['translate', 'outline-offset']],
      ['part-follow', ['translate', 'outline-offset']],
      ['blind-follow', ['translate']]
    ] as const) {
      for (const frame of frames(keyframesOf(app, name)!.body)) {
        expect(Object.keys(frame.decls), `${name} ${frame.stops}`).toEqual(keys);
      }
    }
    /* The ride ends where the element rests, both ways round. */
    expect(frames(keyframesOf(app, 'part-follow')!.body).at(-1)!.decls.translate).toBe('0 0');
    /* And the leave starts where the photograph was taken - at rest, or as
       far from it as the edge was when a navigation interrupted another.
       */
    expect(frames(keyframesOf(app, 'blind-lead')!.body)[0].decls.translate).toBe(
      '0 var(--blind-lead-from, 0px)'
    );
  });

  /* The content under the blind travels with its bottom edge, on the
     blind's clock and on a plain ease-out of its own - the blind is painted
     over the page and covers the difference between the two curves, and a
     page that bounced with the edge would rock the whole screen at the end
     of every navigation. Transform only, and the delta is measured at
     navigation time rather than written per screen. */
  it("follows the blind's edge with the incoming screen, on the blind's clock", () => {
    const incoming = declarations(ruleOf(app, '::view-transition-new(screen)')?.body ?? '');
    expect(incoming['animation-duration']).toBe('var(--dur-med), var(--blind-dur, var(--dur-slow))');
    expect(incoming['animation-timing-function']).toBe('var(--ease-out)');
    const follow = frames(keyframesOf(app, 'blind-follow')!.body);
    for (const frame of follow) {
      expect(Object.keys(frame.decls), `${frame.stops} moves something else`).toEqual(['translate']);
    }
    expect(follow[0].decls.translate).toBe('0 var(--blind-delta, 0px)');
    expect(follow.at(-1)!.decls.translate, 'ends where the screen rests').toBe('0 0');
    /* Every pattern in the sheet, read off the sheet rather than listed here: a pattern is
       added by writing one of these rules, so a list of its own is a list that a new
       pattern can be left out of. App opening also counts, even though it is a state change. */
    const patterns = [
      ...new Set(
        [...app.matchAll(/html\[data-nav='([a-z-]+)'\]/g)].map((match) => match[1])
      )
    ];
    expect(patterns.length).toBeGreaterThan(4);
    /* A pattern that takes every name away has no screen group, so no blind and nothing to
       follow it: the window is one picture on each side (`from-sheet`). */
    const flattens = (pattern: string) => app.includes(`html[data-nav='${pattern}'] * { view-transition-name: none !important; }`);
    expect(patterns.filter(flattens)).toEqual(['from-sheet']);
    for (const pattern of patterns.filter((one) => !flattens(one))) {
      const rule = ruleOf(app, `html[data-nav='${pattern}']::view-transition-new(screen)`);
      expect(declarations(rule?.body ?? '')['animation-name'], pattern).toMatch(
        /, blind-follow$/
      );
    }
  });

  /* The sun leaves as a movement: one group per ring, closing outermost
     first on a beat of its own, and the whole run inside the door's clock.
     A delay per ring is a rule per ring, so the arithmetic is checked
     against the longest flag rather than assumed - a ninth stripe added to
     a palette with no eighth rule here would silently close on the beat of
     the first. */
  it('closes the sun outermost first, and every ring inside --dur-slow', () => {
    const closes = declarations(ruleOf(app, '::view-transition-old(*.sun-ring)')?.body ?? '');
    const opens = declarations(ruleOf(app, '::view-transition-new(*.sun-ring)')?.body ?? '');
    expect(closes.animation).toContain('sun-ring-close var(--dur-fast) var(--ease-in-out) both');
    expect(opens.animation).toContain('sun-ring-open var(--dur-sun-open) var(--ease-out) both');
    for (const name of ['sun-ring-close', 'sun-ring-open']) {
      for (const frame of frames(keyframesOf(app, name)!.body)) {
        expect(Object.keys(frame.decls), `${name} ${frame.stops}`).toEqual(['scale']);
      }
    }

    const steps: number[] = [];
    for (const rule of rules(app)) {
      const ring = /view-transition-old\(sun-a-(\d+)\)/.exec(rule.prelude);
      if (!ring || rule.context.includes('@supports not (view-transition-class: a)')) continue;
      expect(rule.prelude, 'both sides on one beat').toContain(
        `::view-transition-new(sun-b-${ring[1]})`
      );
      const delay = declarations(rule.body)['animation-delay'];
      /* The beat is the ring's own; the ride beside it starts with the
         blind, so the list has a second value rather than one for both. */
      expect(delay, `ring ${ring[1]}`).toMatch(
        new RegExp(`^calc\\(${ring[1]} \\* var\\(--stagger-ring\\)\\), 0s$`)
      );
      steps.push(Number(ring[1]));
    }
    expect(steps, 'one rule per ring, in order').toEqual([...steps].sort((a, b) => a - b));

    const palettes = readFileSync(join(root, 'src/lib/theme/palettes.css'), 'utf8');
    const longest = Math.max(
      ...[...palettes.matchAll(/--motif-stripes:\s*([^;]+);/g)].map(
        (match) => match[1].split(',').length
      )
    );
    expect(steps.length, 'a flag with more stripes than there are beats').toBe(longest);

    /* --stagger-ring 30ms, --dur-fast 150ms, --dur-slow 380ms: the last
       ring starts at 180 and lands at 330. */
    const ms = (token: string) =>
      Number(/(\d+)ms/.exec(new RegExp(`${token}:\\s*([^;]+);`).exec(tokens)?.[1] ?? '')?.[1]);
    const lands = (longest - 1) * ms('--stagger-ring') + ms('--dur-fast');
    expect(lands, 'the innermost ring lands inside the door change').toBeLessThanOrEqual(
      ms('--dur-slow')
    );
  });

  /* Substitute, never delete. The blind cuts, because --dur-slow is clamped
     at the token and a box arriving at its new height instantly is the
     substitute for one sliding to it; the contents keep the screens' own
     out-then-in crossfade over --dur-crossfade, which the clamp deliberately
     does not reach; and the sun cuts with its stagger taken to zero. */
  it('cuts the blind and the sun and crossfades the field\'s contents under both reduced-motion paths', () => {
    const halves = declarations(
      ruleOf(app, '::view-transition-old(blind),\n::view-transition-new(blind)')?.body ?? ''
    );
    expect(halves.animation, 'the blind runs on a clamped token').toContain('var(--dur-slow)');
    for (const context of [/html\[data-a11y-motion='reduce'\]/, /prefers-reduced-motion/]) {
      expect(tokens, `--stagger-ring under ${context}`).toMatch(
        new RegExp(`${context.source}[\\s\\S]*?--stagger-ring:\\s*0ms`)
      );
    }

    const reduced = rules(app).filter(isReduceContext);
    const old = reduced.filter((rule) => rule.prelude.includes('view-transition-old(*.field-part)'));
    const fresh = reduced.filter((rule) =>
      rule.prelude.includes('view-transition-new(*.field-part)')
    );
    expect(old.length, 'the outgoing contents, both paths').toBe(2);
    expect(fresh.length, 'the incoming contents, both paths').toBe(2);
    /* The contents keep their ride with the edge: the edge is
       cut at 1ms, and a part that kept only its fade stood where it was
       printed, fading over the page below an edge that had already gone. */
    for (const rule of old) {
      const d = declarations(rule.body);
      expect(d['animation-name']).toBe('screen-fade-away, blind-lead');
      expect(d['animation-duration']).toBe('var(--dur-crossfade), var(--dur-slow) !important');
    }
    for (const rule of fresh) {
      const d = declarations(rule.body);
      expect(d['animation-name']).toBe('screen-crossfade, part-follow');
      expect(d['animation-delay'], 'the incoming half waits for the outgoing one').toBe(
        'var(--dur-crossfade), 0s'
      );
      expect(d['animation-fill-mode'], 'held at its first frame through the wait').toBe('both');
    }
  });
});

describe('the cap on animating layout', () => {
  /* materials.css normally animates transform and opacity for WebView.
     The travelling highlight needs layout properties because its two
     edges move independently. List exceptions by selector, property
     and reason. EXEMPT entries have measurements. INHERITED entries
     record existing animations that still need benchmarking. */
  /* `script` marks an entry no stylesheet carries: the movement is written
     into the element's style from a transition's `tick`, once a frame, so
     the CSS scan below never sees it. Such an entry is held against that
     file instead, which has to go on writing every property it names. */
  const LAYOUT_EXEMPT: { selector: string; props: string[]; reason: string; script?: string }[] = [
    {
      selector: "[data-nav-pill='bar']",
      props: ['left', 'right', 'top', 'bottom'],
      reason:
        'one absolutely positioned empty box per nav, so its insets invalidate its own layout and nothing else; tests/tools/nav-motion-cost.mjs holds the frame cadence at 4x CPU throttling. Top and bottom move only in the two-row bar large text brings, the same box crossing rows'
    },
    {
      selector: "[data-nav-pill='rail']",
      props: ['top', 'bottom'],
      reason: "one absolute box moves along the rail without affecting adjacent rows"
    },
    {
      selector: '.segment-pill',
      props: ['left', 'right'],
      reason:
        "the switcher's pill on the navigation's own mechanic (2026-09-08), one absolutely positioned empty box out of the track's flow, so its insets cannot move a segment; it animated `width` before, which was the same class of expense with none of the argument"
    },
    {
      selector: '.month-jump-pill',
      props: ['left', 'right', 'top', 'bottom'],
      reason:
        "the Journal month picker’s pill uses .segment-pill's shape on two axes: one absolutely positioned empty box out of the grid's flow, so its insets cannot move a month; the motion probe sampled 52 distinct frames of a two-step travel with no edge moving more than 15.2px in a frame"
    },
    {
      selector: '.wear-week-bar',
      props: ['width', 'height'],
      reason:
        'at most 53 SVG rects within one fixed 320 by 150 viewBox; changing range resizes bars without moving surrounding layout. The FA 37 Chromium motion probe sampled 56 animation frames over 900 ms with 14 bars and no missed frame'
    },
    {
      selector: '.compare-tag and its card blocks (compare `rowFold`)',
      props: ['height'],
      script: 'src/routes/compare/+page.svelte',
      reason:
        "a top-tag row joining or leaving /compare's union, the tag list giving way to its empty line, or the days-by-mood card coming or going when a period changes (pre-release-human 21): at most ten 67px rows or one card at a time, inside the result column, opening or closing over --dur-slow so the rows under it move with it instead of jumping. kit collapse's clip-and-margin arrival and a flipped re-sort both moved the rows below by 67px in one frame, measured. Three runs of three period changes sampled 560 to 571 frames each, with the longest gap between two frames 18 to 28ms and at most four over 20ms. Under reduced motion the duration is 0 and the result fades out and back within --dur-crossfade"
    },
    {
      selector: '.segment (Segmented `grows`)',
      props: ['width', 'max-width', 'padding-inline', 'margin-inline-start'],
      script: 'src/lib/components/Segmented.svelte',
      reason:
        "a segment arriving in or leaving a switcher whose options the person edits (Progress photos' poses, pre-release-human 12): one segment of a few closes or opens its width, padding and gap over --dur-med while the others move up beside it, and the pill is re-pinned in the same tick so it never runs a frame behind the track. Hiding and showing a pose at 4x CPU throttling sampled 55 frames each with no gap over 17ms. Under reduced motion the width lands at once and the label crossfades (fadeOnly over --dur-crossfade)"
    },
    {
      selector: ".kit-tiles:not([data-rows]):not([data-tight]) > .kit-tile[data-weight='card']",
      props: ['min-height', 'padding'],
      reason:
        "a live tile becoming the only card on its line when its neighbour leaves, or ceasing to be (pre-release-human 23): one card of at most three on Home steps between the pair size and the row size, so its vertical padding (16 to 12px) and its title-to-value gap (8 to 4px) move with its min-height over --dur-med instead of shrinking it 12px in one frame after the neighbour's collapse. The rows under it move with it. Ending the regimen beside a recovery card at 1280 and 4x CPU throttling sampled 13 frames over the shrink, the longest gap 18ms and no edge moving more than 14px in a frame. Under reduced motion the size lands at once"
    },
    {
      selector: ".kit-tiles:not([data-rows]):not([data-tight]) > .kit-tile[data-weight='card'] .kit-tile-main",
      props: ['gap'],
      reason: 'the same card size step as the entry above: the gap between the title and the value inside it'
    },
    {
      selector: ".kit-tiles:not([data-rows]):not([data-tight]) > .kit-tile[data-weight='card'] .kit-tile-value",
      props: ['font-size'],
      reason: 'the same card size step: the value steps from the card size to the row size (40 to 28px), one line of text in one card'
    }
  ];

  /** Already shipping when this check was written, unaudited. Each one is a
      candidate for a carpet ticket rather than a decision anyone made
      against the contract. Moving an entry up to LAYOUT_EXEMPT means
      arguing the bound and measuring it; deleting one means the rule
      stopped animating layout. */
  const LAYOUT_INHERITED: { selector: string; props: string[]; note: string }[] = [
    { selector: '.kit-bar-mark', props: ['width'], note: 'the inline bar in a tile' },
    { selector: '.kit-dist-mark', props: ['height'], note: 'a distribution column' },
    { selector: '.kit-ordered-seg', props: ['width'], note: "OrderedStrip's segments" },
    { selector: '.kit-ordered-share', props: ['width'], note: "OrderedStrip's share bar" }
    /* `.setup-reveal` was here, onboarding's one grid-template animation: the fold under
       the check-in switch that opened to show a time field. The check-in step left setup
       and took the fold with it, so the app has no grid-template animation left. */
  ];

  const LAYOUT = [
    'width',
    'height',
    'top',
    'right',
    'bottom',
    'left',
    'inset',
    'margin',
    'margin-top',
    'margin-right',
    'margin-bottom',
    'margin-left',
    'padding',
    'gap',
    'flex-basis',
    'grid-template-columns',
    'grid-template-rows'
  ];

  it('animates a layout property only where this file enumerates it', () => {
    const allowed = new Map(
      [...LAYOUT_EXEMPT, ...LAYOUT_INHERITED].map((entry) => [entry.selector, entry.props])
    );
    const offenders: string[] = [];

    for (const { path, css } of styleSources()) {
      for (const rule of rules(css)) {
        if (rule.prelude.startsWith('@')) continue;
        const decls = declarations(rule.body);
        const named = new Set<string>();
        for (const part of splitTopLevel(decls.transition ?? '')) {
          const property = words(part)[0];
          if (property) named.add(property);
        }
        for (const property of splitTopLevel(decls['transition-property'] ?? '')) {
          named.add(property.trim());
        }
        for (const property of named) {
          if (!LAYOUT.includes(property) && property !== 'all') continue;
          const selectors = rule.prelude.split(',').map((s) => s.trim());
          if (selectors.every((selector) => allowed.get(selector)?.includes(property))) continue;
          offenders.push(`${path}: ${rule.prelude} transitions ${property}`);
        }
      }
    }

    expect(
      offenders,
      'reaching past transform and opacity needs an entry in LAYOUT_EXEMPT with a bounded-layout reason and a benchmark'
    ).toEqual([]);
  });

  /* Both lists are cross-checked against the sheets, so an entry that stops
     being true fails instead of sitting here forever - which is the only
     thing that keeps the inherited list shrinking rather than growing. */
  it('lists nothing that has stopped animating its layout property', () => {
    const found = new Set<string>();
    for (const { css } of styleSources()) {
      for (const rule of rules(css)) {
        if (rule.prelude.startsWith('@')) continue;
        const decls = declarations(rule.body);
        const named = [
          ...splitTopLevel(decls.transition ?? '').map((part) => words(part)[0]),
          ...splitTopLevel(decls['transition-property'] ?? '').map((part) => part.trim())
        ];
        for (const selector of rule.prelude.split(',').map((s) => s.trim())) {
          for (const property of named) if (property) found.add(`${selector} ${property}`);
        }
      }
    }
    const stale: string[] = [];
    for (const entry of [...LAYOUT_EXEMPT, ...LAYOUT_INHERITED]) {
      const script = 'script' in entry && entry.script ? readFileSync(join(root, entry.script), 'utf8') : null;
      for (const property of entry.props) {
        const kept = script ? script.includes(`set('${property}'`) : found.has(`${entry.selector} ${property}`);
        if (!kept) stale.push(`${entry.selector} ${property}`);
      }
    }
    expect(stale, 'an entry here no longer animates what it claims - delete it').toEqual([]);
  });

  it('gives every exemption a reason, so the list cannot grow silently', () => {
    for (const entry of LAYOUT_EXEMPT) {
      expect(entry.props.length, `${entry.selector} exempts nothing`).toBeGreaterThan(0);
      expect(entry.reason.length, `${entry.selector} has no reason`).toBeGreaterThan(40);
    }
  });
});

/* Both travelling indicators - the navigation's pill and the switcher's - run one mechanic
   out of #lib/motion/indicator.ts, which owns the arithmetic and the two clocks an edge can
   be on. The component writes a clock per edge into custom properties; the stylesheet
   carries a fallback for the case where nothing has been written yet, which is a pill that
   has not travelled.

   Those two say the same thing in two places, and nothing but this makes them agree. Change
   LEAD's duration in the module and every fallback in the sheets still names the old token:
   a pill that has never moved would then be on one duration and a pill that has on another,
   and the check wrote against the switcher's leading edge - the label's colour has to land
   on the frame the pill does - would keep passing while the label drifted off it by the
   difference. */
describe("the travelling indicators' shared mechanic", () => {
  const source = readFileSync(join(root, 'src/lib/motion/indicator.ts'), 'utf8');

  /** One schedule as indicator.ts declares it, read out of the source rather
      than imported: this file reads every other contract it holds off the
      text. */
  function scheduleIn(name: string) {
    const at = source.indexOf(`export const ${name}: Schedule = {`);
    const block = at < 0 ? '' : source.slice(at, source.indexOf('}', at));
    /* indexOf and one literal regex rather than a RegExp built from a
       template: `\s` inside a template literal is not an escape, it is the
       letter s, so a pattern assembled that way silently matches nothing. */
    const field = (key: string) => {
      const from = block.indexOf(`${key}:`);
      return from < 0 ? undefined : /'([^']*)'/.exec(block.slice(from))?.[1];
    };
    return { dur: field('dur'), ease: field('ease'), delay: field('delay') };
  }

  /** The fallback inside `var(--written-by-the-component, THIS)`. */
  const fallbackOf = (word: string) => /^var\(\s*--[\w-]+\s*,\s*([\s\S]+)\)$/.exec(word)?.[1]?.trim();

  const PILLS: { sheet: string; prelude: string; props: string[] }[] = [
    { sheet: 'src/lib/styles/app.css', prelude: "[data-nav-pill='bar']", props: ['left', 'right', 'top', 'bottom'] },
    { sheet: 'src/lib/styles/app.css', prelude: "[data-nav-pill='rail']", props: ['top', 'bottom'] },
    { sheet: 'src/lib/styles/components.css', prelude: '.segment-pill', props: ['left', 'right'] }
  ];

  it('declares a LEAD whose three parts are all readable', () => {
    const lead = scheduleIn('LEAD');
    expect(lead.dur, 'LEAD.dur - has indicator.ts been reshaped?').toBeDefined();
    expect(lead.ease).toBeDefined();
    expect(lead.delay).toBeDefined();
  });

  it('falls back to exactly the schedule an untravelled pill is written with', () => {
    const lead = scheduleIn('LEAD');
    const mismatches: string[] = [];

    for (const pill of PILLS) {
      const css = stripComments(readFileSync(join(root, pill.sheet), 'utf8'));
      const rule = rules(css).find((r) => r.prelude === pill.prelude && !isReduceContext(r));
      expect(rule, `${pill.prelude} is gone from ${pill.sheet}`).toBeDefined();
      const parts = splitTopLevel(declarations(rule!.body).transition ?? '');

      for (const prop of pill.props) {
        const part = parts.find((candidate) => words(candidate)[0] === prop);
        expect(part, `${pill.prelude} no longer transitions ${prop}`).toBeDefined();
        const [, dur, ease, delay] = words(part!);
        const found = { dur: fallbackOf(dur), ease: fallbackOf(ease), delay: fallbackOf(delay) };
        for (const key of ['dur', 'ease', 'delay'] as const) {
          if (found[key] !== lead[key]) {
            mismatches.push(
              `${pill.prelude} ${prop}: falls back to ${key} ${found[key]} where indicator.ts's LEAD writes ${lead[key]}`
            );
          }
        }
      }
    }

    expect(
      mismatches,
      "a pill that has not travelled would move on a different clock from one the component has placed"
    ).toEqual([]);
  });
});

describe('the curves the tiers reach for', () => {
  /* Retired --ease-spring, a cubic-bezier whose control points bulged past 1 so a press
     would overshoot. It never could: a cubic-bezier approaches its end from one side
     however far its handles reach, so all the bulge bought was a curve that arrived fast
     and hard. --ease-press, a linear sampled off a real spring, is what actually overshoots
     and settles, and everything that was never a press wanted a plain deceleration all
     along.

     Held here because the taste rule behind it - real objects decelerate, bounce and
     elastic read as dated - is not something a curve can be argued back into one rule at a
     time. The bounds match Impeccable's mechanical detector so the two agree on what
     counts. */
  it('bounces nowhere: no cubic-bezier control point leaves its own range', () => {
    const offenders: string[] = [];
    for (const { path, css } of styleSources()) {
      for (const match of css.matchAll(
        /cubic-bezier\(\s*([\d.-]+)\s*,\s*([\d.-]+)\s*,\s*([\d.-]+)\s*,\s*([\d.-]+)\s*\)/g
      )) {
        const [y1, y2] = [parseFloat(match[2]), parseFloat(match[4])];
        if (y1 < -0.1 || y1 > 1.1 || y2 < -0.1 || y2 > 1.1) offenders.push(`${path}: ${match[0]}`);
      }
    }

    expect(offenders, 'an overshoot belongs to --ease-press, which samples a spring properly').toEqual([]);
  });

  it('names no bounce, elastic or spring easing in an animation', () => {
    const offenders: string[] = [];
    for (const { path, css } of styleSources()) {
      for (const match of css.matchAll(/animation(?:-name)?\s*:\s*([^;{}]+)/g)) {
        if (/bounce|elastic|wobble|jiggle|spring/i.test(match[1])) offenders.push(`${path}: ${match[0].trim()}`);
      }
    }

    expect(offenders, 'a keyframe that needs an overshoot writes the overshoot into its frames').toEqual([]);
  });
});

/* A control that dims when it goes disabled does so while something else is moving (a sheet
   saving, a write in flight), and with no transition on opacity it drops to its dimmed
   figure in one frame. .btn and .icon-btn fade; the switch did not. Every `X:disabled` rule
   in the kit that sets opacity needs X's own rule to transition opacity. */
describe('disabled dimming', () => {
  it('fades every control that dims when disabled', () => {
    const css = stripComments(readFileSync(join(root, 'src/lib/styles/components.css'), 'utf8'));
    const all = rules(css).filter((rule) => !rule.context.length);
    const offenders: string[] = [];
    for (const rule of all) {
      const match = /^([.\w-]+):disabled$/.exec(rule.prelude);
      if (!match || declarations(rule.body).opacity === undefined) continue;
      const base = all.find((candidate) => candidate.prelude === match[1]);
      const decls = declarations(base?.body ?? '');
      const named = [
        ...splitTopLevel(decls.transition ?? '').map((part) => words(part)[0]),
        ...splitTopLevel(decls['transition-property'] ?? '').map((part) => part.trim())
      ];
      if (!named.includes('opacity') && !named.includes('all')) offenders.push(match[1]);
    }
    expect(offenders).toEqual([]);
  });
});

/* two one-frame changes found by the yank sweep and fixed in CSS alone, guarded here so a
   later edit cannot quietly undo them. */
describe('the legal group mounts in parts', () => {
  /* Mounting the whole 3000px group in the switch's frame held the phone's
     frame loop for 50 to 107ms. The steps mount a screen's worth first and
     the rest after the opening, opening only where they land on screen. */
  it('mounts the roadmap\'s Polish steps a screen first and fills the rest after the opening', () => {
    const source = stripComments(readFileSync(join(root, 'src/routes/transition/roadmap/+page.svelte'), 'utf8'));
    expect(source).toContain('{#each shownGoals as goal (goal.key)}');
    expect(source).not.toContain('onintroend');
    expect(source).toMatch(/data-goal=\{goal\.key\}[^>]*transition:disclose=\{\{ belowFold: legalFilling \}\}/);
    expect(source).toMatch(/shown=\{polishShown && legalLimit === Infinity\}\s*belowFold=\{legalFilling\}/);
  });

  /* The disclose that opened the group was a main-thread height animation
     that Svelte starts a frame after the switch's commit, so on the phone
     the list waited for the main thread while the composited thumb ran. The
     group's two boxes skip it and open as transforms in the commit's own
     flush (openBlocks.ts), on the same duration and curve. */
  it('opens the Polish group, its provenance inside it, as composited transforms, not a height disclose', () => {
    const source = stripComments(readFileSync(join(root, 'src/routes/transition/roadmap/+page.svelte'), 'utf8'));
    expect(source).toMatch(/<div data-roadmap-pack>/);
    expect(source).toMatch(/pack: null,/);
    expect(source).toMatch(/data-roadmap-legal transition:openOrDisclose=\{\{ onScreen: true \}\}/);
    expect(source).toMatch(/openBlocks\(\{/);
    expect(source).toMatch(/disclose\(node, \{ \.\.\.params, skip: skipOpening \}\)/);
    // The app keeps other doors' screens mounted: a document-wide query found
    // one of theirs on the phone and no opening ran.
    expect(source).not.toMatch(/document\.querySelector[^;]*read-reserve-body/);
    expect(source).toMatch(/screenEl\?\.querySelector<HTMLElement>\('\[data-read-reserve-body\]'\)/);
    const opening = stripComments(readFileSync(join(root, 'src/lib/motion/openBlocks.ts'), 'utf8'));
    expect(opening).toContain("duration: motionDuration('--dur-med'), easing: EASE_OUT_CSS");
    expect(opening).not.toMatch(/\bheight\b\s*:/);
  });

  it("resize's mount does not read layout it never uses", () => {
    const source = stripComments(readFileSync(join(root, 'src/lib/motion/reveal.ts'), 'utf8'));
    const body = source.slice(source.indexOf('export const resize'));
    expect(body.slice(0, body.indexOf('let hidden'))).not.toContain('getBoundingClientRect');
  });
});

describe('colour and name arrivals', () => {
  it("fades setup's Skip words with the field when a flag is picked, keeping .btn's list", () => {
    const source = stripComments(readFileSync(join(root, 'src/routes/onboarding/+page.svelte'), 'utf8'));
    const rule = source.match(/\.setup-outs \.btn \{([^}]*)\}/)?.[1] ?? '';
    const property = rule.match(/transition-property:\s*([^;]+);/)?.[1].split(',').map((p) => p.trim()) ?? [];
    expect(property).toEqual(['transform', 'background', 'filter', 'opacity', 'color']);
  });

  it("opens an era's name from closed when it is drawn into an already open band", () => {
    const source = stripComments(readFileSync(join(root, 'src/lib/components/SpanTimeline.svelte'), 'utf8'));
    expect(source).toMatch(
      /@starting-style\s*\{\s*\.is-active \.span-tl-era-name\s*\{\s*translate:\s*0 100%;\s*\}\s*\.is-active \.span-tl-era-text\s*\{\s*translate:\s*0 -100%;/
    );
  });

  /* The rail's window was a clip-path transition, which Chromium runs on
     the main thread: it stood still through Look back's 80-110ms update
     after a span change (6x CPU) and then caught up 125px in one frame,
     a pop on the phone. The window, the era names and the grips now move
     by translate, each clipping box paired with contents moved back by the
     same values, on the same duration and curve. */
  it('moves the span rail\'s window, names and grips by translate pairs, never a clip-path transition', () => {
    const source = stripComments(readFileSync(join(root, 'src/lib/components/SpanTimeline.svelte'), 'utf8'));
    const css = source.slice(source.indexOf('<style>'));
    const rule = (selector: string) => {
      const at = css.search(new RegExp('(^|\\n)\\s*' + selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{'));
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
    };
    expect(css).not.toMatch(/transition:[^;]*clip-path/);
    const pairs: [string, string][] = [
      ['.span-tl-window-start', '.span-tl-window-in'],
      ['.span-tl-window-end', '.span-tl-full'],
      ['.span-tl-era-name', '.span-tl-era-text'],
      ['.span-tl-grip', '.span-tl-grip-ink']
    ];
    for (const [box, contents] of pairs) {
      expect(rule(box), box).toMatch(/overflow:\s*clip;/);
      for (const selector of [box, contents]) expect(rule(selector), selector).toMatch(/transition:\s*translate var\(--rail-dur\) var\(--ease-out\) var\(--rail-delay\)/);
    }
    /* One clock for the rail: its own --dur-med, or, for a span set from outside the rail,
       the preset pill's trailing schedule, so pill, rail and count land on one frame. */
    expect(rule('.span-tl')).toMatch(/--rail-dur: var\(--dur-med\);\s*--rail-delay: 0ms;/);
    expect(rule('.span-tl.is-answering')).toMatch(/--rail-dur: var\(--dur-slow\);\s*--rail-delay: var\(--stagger-step\);/);
    expect(css).toMatch(/\n\s*\.span-tl-window \{\s*overflow: clip;\s*\}/);
    expect(rule('.span-tl-window-start')).toContain('translate: var(--tl-span-start) calc(100% - var(--rest-h));');
    expect(rule('.span-tl-window-in')).toContain('translate: calc(-1 * var(--tl-span-start)) calc(var(--rest-h) - 100%);');
    expect(rule('.span-tl-window-end')).toContain('translate: calc(-1 * var(--tl-clip-right)) 0;');
    expect(rule('.span-tl-full')).toContain('translate: var(--tl-clip-right) 0;');
    // Raised, each pair stands at values that still cancel.
    expect(css).toMatch(/\.is-active \.span-tl-window-start \{\s*translate: var\(--tl-span-start\) 0;/);
    expect(css).toMatch(/\.is-active \.span-tl-window-in \{\s*translate: calc\(-1 \* var\(--tl-span-start\)\) 0;/);
    expect(css).toMatch(/\.is-active \.span-tl-era-name:not\(\.is-closed\),\s*\.is-active \.span-tl-era-name:not\(\.is-closed\) \.span-tl-era-text \{\s*translate: 0 0;/);
    /* A name's place along its band rides the clip's start edge on the clip's own clock,
       and drops it under a held finger with the window. */
    expect(rule('.span-tl-era-place')).toContain('translate: var(--name-x) 0;');
    expect(rule('.span-tl-era-place')).toMatch(/transition:\s*translate var\(--rail-dur\) var\(--ease-out\) var\(--rail-delay\)/);
    expect(css).toMatch(/\.is-active \.span-tl-grip,\s*\.is-active \.span-tl-grip-ink \{\s*translate: 0 0;/);
    expect(rule('.span-tl-era-name')).toContain('translate: 0 100%;');
    expect(rule('.span-tl-era-text')).toContain('translate: 0 -100%;');
    expect(rule('.span-tl-grip')).toContain('translate: 0 calc(100% - var(--rest-grip));');
    expect(rule('.span-tl-grip-ink')).toContain('translate: 0 calc(var(--rest-grip) - 100%);');
    // A held handle follows the finger: both halves of both window pairs drop their transition together.
    const held = css.match(/((?:\.is-dragging [^,{]+,\s*)*\.is-dragging [^,{]+)\{\s*transition: none;/)?.[1] ?? '';
    for (const selector of ['.span-tl-window-start', '.span-tl-window-in', '.span-tl-window-end', '.span-tl-full', '.span-tl-era-place']) {
      expect(held, selector).toContain(`.is-dragging ${selector}`);
    }
  });

  /* The handles' keyboard ring sat on the grip, inside the grip's own
     clip, so it was never painted. It is a box of its own over the grip's
     place, outside every clip the rise moves. */
  it("draws the span handles' focus ring outside the grip's clip", () => {
    const source = stripComments(readFileSync(join(root, 'src/lib/components/SpanTimeline.svelte'), 'utf8'));
    const css = source.slice(source.indexOf('<style>'));
    expect(css).toMatch(/\.span-tl-handle:focus-visible::after \{\s*border: 2px solid var\(--bg\);\s*outline: var\(--focus-ring-width\) solid var\(--focus-ring\);/);
    expect(css).not.toMatch(/\.span-tl-grip[\w-]*[^{]*\{[^}]*outline:/);
  });

  /* The look-back tiles' settle travel restarted on every push while the
     offer opened, so it never left --ease-out-soft's slow start: 22px in
     one frame, then four frames still. A push mid-travel retargets the
     running animation instead. */
  it('retargets the look-back tiles\' running travel instead of restarting it on a push', () => {
    const source = stripComments(readFileSync(join(root, 'src/routes/stats/+page.svelte'), 'utf8'));
    const action = source.slice(source.indexOf('const settleReadingSpace'), source.indexOf('observer.observe(node.parentElement!)'));
    const observer = action.slice(action.indexOf('new ResizeObserver'));
    expect(observer).toMatch(/playState === 'running'[\s\S]*?setKeyframes\([\s\S]*?return;[\s\S]*?stopMotion\(\)/);
  });
});

/* The Journal month opening and folding. Opening, the dates faded in from the frame of the
   tap while every one of them still stood at its 9px bar, so the first frames drew thirty
   numbers piled on one line. Folding, the weekday letters went out of flow at full width's
   opacity and shrank to their content, "MTWTFSS" squeezed to the left for the length of
   their fade. */
describe('the Journal month opens and folds without a smear or a squeeze', () => {
  const heatMap = readFileSync(join(root, 'src/lib/components/HeatMap.svelte'), 'utf8');
  const css = stripComments(heatMap.match(/<style[^>]*>([\s\S]*?)<\/style>/)![1]);
  const rule = (prelude: string) => declarations(rules(css).find((r) => r.prelude === prelude)?.body ?? '');

  it('fades the dates in only once the days have spread out', () => {
    expect(rule('.cal-grid.is-opening .cal-date').transition).toBe(
      'opacity var(--dur-med) var(--ease-out) var(--dur-fast)'
    );
  });

  it('fades the weekday letters with the faces and keeps their width while out of flow', () => {
    expect(heatMap).toMatch(/<div class="cal-dows" class:is-compact=\{compact\} aria-hidden="true" data-cal-sits-out>/);
    const folded = rule('.cal-dows.is-compact');
    expect(folded['inset-inline']).toBe('0');
    expect(folded.transition).toBe('opacity 0s');
    expect(rule('.cal-dows').transition).toBe('opacity var(--dur-med) var(--ease-out) var(--dur-fast)');
  });
});

/* Setup's flag step picked a flag by writing the preference, so the
   whole screen cut to the new colours in one frame. It goes through the same
   bloom out of the sun that Settings uses. */
describe('setup picks a flag the way Settings does', () => {
  it('routes the flag step through changePalette', () => {
    const setup = readFileSync(join(root, 'src/routes/onboarding/+page.svelte'), 'utf8');
    expect(setup).toContain("import { changePalette, isAppearancePending } from '#lib/motion/paletteChange.ts'");
    expect(setup).toMatch(/data-palette-pick=\{key\}\s+onclick=\{\(\) => pickPalette\(key\)\}/);
    expect(setup).toContain("if (prefs.palette !== key || isAppearancePending('palette')) changePalette(() => { prefs.palette = key; });");
  });
});

/* A WebView before Chromium 125 has no view-transition-class and drops a whole rule whose
   selector is `::view-transition-*(*.some-class)`. The opening then ran without the rule's
   z-index or animation: on Android WebView 124 the unlock's sun rings sat under the blind
   and vanished in one frame. Every such rule, in a shared sheet or a component's <style>,
   needs the same declarations by name, inside `@supports not (view-transition-class: a)`,
   for each name fieldBlind.ts gives the class. And the other way round: a by-name rule in
   that block must mirror a class rule that still exists. */
describe('view-transition-class rules have a by-name fallback', () => {
  const blind = readFileSync(join(root, 'src/lib/motion/fieldBlind.ts'), 'utf8');
  const count = (name: string) => Number(blind.match(new RegExp(`export const ${name} = (\\d+);`))?.[1]);
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);
  const partCount = count('CARRIED_PARTS');
  const ringCount = count('CARRIED_RINGS');
  const parts = range(partCount);
  const rings = range(ringCount);

  /** The names a class stands for, on each side of the transition. */
  const NAMES: Record<string, Record<'group' | 'old' | 'new', string[]>> = {
    'field-part': {
      group: [...parts.map((i) => `fp-a-${i}`), ...parts.map((i) => `fp-b-${i}`)],
      old: parts.map((i) => `fp-a-${i}`),
      new: parts.map((i) => `fp-b-${i}`)
    },
    'sun-ring': {
      group: [...rings.map((i) => `sun-a-${i}`), ...rings.map((i) => `sun-b-${i}`)],
      old: rings.map((i) => `sun-a-${i}`),
      new: rings.map((i) => `sun-b-${i}`)
    },
    'sun-shared-ring': {
      group: rings.map((i) => `sun-shared-${i}`),
      old: rings.map((i) => `sun-shared-${i}`),
      new: rings.map((i) => `sun-shared-${i}`)
    }
  };

  const PSEUDO = /^(.*?)::view-transition-([\w-]+)\(([^)]*)\)((?:::[\w-]+(?:\([^)]*\))?)*)$/;
  const FALLBACK = '@supports not (view-transition-class: a)';
  const squash = (body: string) => body.replace(/\s+/g, ' ').trim();
  const media = (context: string[]) => context.filter((c) => c !== FALLBACK).join(' | ');
  const classOf = (arg: string) => arg.match(/^[*\w-]*\.([\w-]+)$/)?.[1];

  const all = [...sheets, ...svelteStyleBlocks()].flatMap((sheet) =>
    rules(sheet.css).map((rule) => ({ ...rule, path: sheet.path }))
  );
  const selectors = (rule: Rule) => rule.prelude.split(',').map((s) => s.trim());
  const keyOf = (rule: Rule, m: RegExpExecArray, name: string) =>
    `${media(rule.context)}|${m[1]}|${m[2]}|${name}|${m[4]}`;

  it('reads the name counts from fieldBlind.ts', () => {
    for (const n of [partCount, ringCount]) expect(Number.isInteger(n) && n > 0, `count ${n}`).toBe(true);
  });

  it('repeats each *.class rule by name behind @supports not (view-transition-class), and nothing else', () => {
    const fallbacks = new Map<string, string[]>();
    for (const rule of all.filter((r) => r.context.includes(FALLBACK))) {
      for (const sel of selectors(rule)) {
        const m = PSEUDO.exec(sel);
        if (!m) continue;
        const key = keyOf(rule, m, m[3]);
        fallbacks.set(key, [...(fallbacks.get(key) ?? []), squash(rule.body)]);
      }
    }

    const problems: string[] = [];
    const mirrored = new Set<string>();
    let compared = 0;
    for (const rule of all.filter((r) => !r.context.includes(FALLBACK))) {
      for (const sel of selectors(rule)) {
        const m = PSEUDO.exec(sel);
        const cls = m && classOf(m[3]);
        if (!m || !cls) continue;
        const names = NAMES[cls]?.[m[2] as 'group' | 'old' | 'new'];
        if (!names) {
          problems.push(`${rule.path}: ${sel} - no names listed for .${cls} on ::view-transition-${m[2]}`);
          continue;
        }
        for (const name of names) {
          const key = keyOf(rule, m, name);
          mirrored.add(key);
          compared++;
          if (!(fallbacks.get(key) ?? []).includes(squash(rule.body))) {
            problems.push(`${rule.path}: ${sel} - missing or different by name: ${m[1]}::view-transition-${m[2]}(${name})${m[4]}`);
          }
        }
      }
    }
    for (const key of fallbacks.keys()) {
      if (!mirrored.has(key)) problems.push(`stale fallback with no class rule: ${key}`);
    }
    expect(compared, 'no class rule was compared').toBeGreaterThan(0);
    expect([...new Set(problems)].slice(0, 12), `${problems.length} problems`).toEqual([]);
  });
});
