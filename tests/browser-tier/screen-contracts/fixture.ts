import { createEncryptedWebSqlite } from '$lib/data/sqlite/mc-driver';
import { boot } from '$lib/data/sqlite/boot';
import { openJournal } from '$lib/data/journal/journal';
import { opfsPhotoFiles } from '$lib/data/photos/opfs-file-store';
import { openPreferences } from '$lib/data/prefs/preferences';
import { attachPreferences } from '$lib/data/prefs/store.svelte';
import { PREFERENCE_DEFAULTS } from '$lib/data/prefs/catalogue';
import { todayEpochDay, startOfDayTimestamp } from '$lib/data/epochDay';
import { PROBE_DATA_KEY } from '../fresh-origin';
import type { ScreenFixture } from '../mount-screen';

export const today = todayEpochDay();
export async function fixture(name: string, count = 6): Promise<ScreenFixture> {
  const { driver, fileOps } = createEncryptedWebSqlite(`screen-${name}.sqlite3`, PROBE_DATA_KEY);
  const opened = await boot({ createDriver: () => driver, fileOps });
  if (opened.phase === 'error') throw opened.error;
  const journal = openJournal(opened.driver, opfsPhotoFiles());
  await journal.reconcileBuiltIns();
  for (let i = 0; i < count; i++) {
    await journal.entries.upsertEntry({
      epochDay: i < 2 ? today - 1 : today - i,
      timestamp: startOfDayTimestamp(i < 2 ? today - 1 : today - i) + (i + 1) * 3600000,
      mood: i === 0 ? 1 : 5,
      dims: { euphoria_dysphoria: i === 0 ? -100 : 100 },
      note: `Contract entry ${i + 1}`,
      starred: i === 0
    });
  }
  await attachPreferences(await openPreferences(opened.driver));
  return {
    journal,
    hasEntries: count > 0,
    preferences: {
      ...PREFERENCE_DEFAULTS,
      theme: 'light',
      language: 'en',
      palette: 'trans',
      activeScales: ['euphoria_dysphoria'],
      a11yMotionReduce: true,
      name: 'Reader',
      pinnedRows: ['milestones', 'letters', 'wear']
    }
  };
}

export interface Result {
  name: string;
  passed: boolean;
  error?: string;
}
export function assertions(results: Result[]) {
  return async (name: string, work: () => unknown | Promise<unknown>) => {
    try {
      if (!(await work())) throw new Error('rendered contract did not hold');
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String((error as Error)?.stack ?? error) });
    }
  };
}
export function node(root: ParentNode, selector: string): HTMLElement {
  const found = root.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`missing rendered element: ${selector}`);
  return found;
}
export function style(root: ParentNode, selector: string, pseudo?: string) {
  return getComputedStyle(node(root, selector), pseudo);
}

/** Whether every `type="search"` input under `root` has Chromium's own clear
    cross hidden. getComputedStyle cannot read the cross (asked for
    `::-webkit-search-cancel-button` it answers for the input itself), so
    this walks the rules the page loaded for one that sets `display: none`
    on that pseudo-element through a selector the input matches. */
export function nativeSearchCancelHidden(root: ParentNode): boolean {
  const pseudo = '::-webkit-search-cancel-button';
  const flatten = (list: CSSRuleList): CSSStyleRule[] =>
    [...list].flatMap((rule) =>
      rule instanceof CSSStyleRule ? [rule] : rule instanceof CSSGroupingRule ? flatten(rule.cssRules) : []
    );
  const hiding = [...document.styleSheets]
    .flatMap((sheet) => flatten(sheet.cssRules))
    .filter((rule) => rule.style.display === 'none')
    .flatMap((rule) => rule.selectorText.split(','))
    .map((selector) => selector.trim())
    .filter((selector) => selector.endsWith(pseudo))
    .map((selector) => selector.slice(0, -pseudo.length));
  const inputs = [...root.querySelectorAll<HTMLInputElement>('input[type="search"]')];
  return inputs.length > 0 && inputs.every((input) => hiding.some((selector) => input.matches(selector)));
}

/** Holds chosen entry-data areas while reference hydration remains synchronous. */
export function heldReads(
  source: ScreenFixture,
  areas: string[],
  matches: (method: string, args: unknown[]) => boolean = () => true
) {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const journal = new Proxy(source.journal, {
    get(target, key, receiver) {
      const area = Reflect.get(target, key, receiver);
      if (!areas.includes(String(key))) return area;
      return new Proxy(area, {
        get(operations, method) {
          const operation = Reflect.get(operations, method);
          return typeof operation === 'function'
            ? async (...args: unknown[]) => {
                if (matches(String(method), args)) await ready;
                return operation(...args);
              }
            : operation;
        }
      });
    }
  });
  return { fixture: { ...source, journal }, release };
}

/** Counts every call an area operation receives, by `area.method`, so a contract can say a
    screen never asked a question at all. */
export function countedReads(source: ScreenFixture) {
  const calls = new Map<string, number>();
  const journal = new Proxy(source.journal, {
    get(target, key, receiver) {
      const area = Reflect.get(target, key, receiver);
      if (area === null || typeof area !== 'object') return area;
      return new Proxy(area, {
        get(operations, method) {
          const operation = Reflect.get(operations, method);
          if (typeof operation !== 'function') return operation;
          return (...args: unknown[]) => {
            const name = `${String(key)}.${String(method)}`;
            calls.set(name, (calls.get(name) ?? 0) + 1);
            return operation.apply(operations, args);
          };
        }
      });
    }
  });
  return { fixture: { ...source, journal }, calls };
}
