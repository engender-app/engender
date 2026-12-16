import { flushSync, tick, type Component } from 'svelte';
import type { Journal } from '#lib/data/journal/journal.ts';
import type { PreferenceValues } from '#lib/data/prefs/catalogue.ts';
import { prefs } from '#lib/data/prefs/store.svelte.ts';
import { withHasEntries } from '#lib/data/acknowledgements.ts';
import { refreshActiveFlag } from '#lib/theme/activeFlag.svelte.ts';
import { mountInto } from './mount';
import { prepareScreenJournal } from './screen-journal';
import { setScreenRoute } from './screen-router.svelte';
import Home from '../../src/routes/+page.svelte';
import Calendar from '../../src/routes/calendar/+page.svelte';
import Settings from '../../src/routes/settings/+page.svelte';
import Day from '../../src/routes/day/[day]/+page.svelte';
import Search from '../../src/routes/search/+page.svelte';
import Entry from '../../src/routes/entry/[id]/+page.svelte';
import NewEntry from '../../src/routes/entry/new/[day]/+page.svelte';
import More from '../../src/routes/more/+page.svelte';
import Stats from '../../src/routes/stats/+page.svelte';
import StatsReading from '../../src/routes/stats/[reading]/+page.svelte';
import Wrapped from '../../src/routes/wrapped/[cadence]/+page.svelte';
import OnThisDay from '../../src/routes/on-this-day/+page.svelte';
import Care from '../../src/routes/care/+page.svelte';
import Milestones from '../../src/routes/transition/milestones/+page.svelte';
import ProgressPhotos from '../../src/routes/transition/progress-photos/+page.svelte';
import Tryouts from '../../src/routes/transition/tryouts/+page.svelte';
import SafeSpace from '../../src/routes/doubt/+page.svelte';
import GoodMoments from '../../src/routes/doubt/evidence/+page.svelte';
import '#lib/theme/fonts.css';
import '#lib/theme/base.css';
import '#lib/theme/palettes.css';
import '#lib/styles/app.css';
import '#lib/styles/components.css';
import '#lib/styles/screens.css';
import '#lib/styles/kit.css';
import '#lib/motion/press.css';
import '#lib/motion/materials.css';

export interface ScreenFixture {
  journal: Journal;
  preferences?: Partial<PreferenceValues>;
  width?: number;
  /** Set by a fixture that already knows whether its journal contains entries. */
  hasEntries?: boolean;
}

function componentFor(route: string): Component {
  const path = new URL(route, location.origin).pathname;
  const routes: Record<string, Component> = {
    '/': Home,
    '/calendar': Calendar,
    '/settings': Settings,
    '/search': Search,
    '/more': More,
    '/stats': Stats,
    '/care': Care,
    '/on-this-day': OnThisDay,
    '/doubt': SafeSpace,
    '/doubt/evidence': GoodMoments,
    '/transition/milestones': Milestones,
    '/transition/progress-photos': ProgressPhotos,
    '/transition/tryouts': Tryouts
  };
  if (routes[path]) return routes[path];
  if (path.startsWith('/stats/')) return StatsReading;
  if (path.startsWith('/wrapped/')) return Wrapped;
  if (path.startsWith('/entry/new/')) return NewEntry;
  if (path.startsWith('/entry/')) return Entry;
  if (path.startsWith('/day/')) return Day;
  throw new Error(`unsupported screen fixture route: ${route}`);
}

/** Renders real route markup over the caller's seeded, already-open journal. */
export async function mountScreen(route: string, fixture: ScreenFixture) {
  await prepareScreenJournal(fixture.journal);
  Object.assign(prefs, fixture.preferences);
  document.documentElement.dataset.palette = prefs.palette;
  document.documentElement.dataset.moodPreset = prefs.moodPreset;
  document.documentElement.dataset.theme = prefs.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.a11yMotion = prefs.a11yMotionReduce ? 'reduce' : 'full';
  refreshActiveFlag(document);
  prefs.acknowledgements = withHasEntries(prefs.acknowledgements, fixture.hasEntries !== false);
  setScreenRoute(route);
  const target = document.createElement('div');
  target.className = 'app-viewport';
  const app = document.createElement('div');
  app.className = 'app';
  const column = document.createElement('div');
  column.className = 'app-column';
  const main = document.createElement('main');
  main.className = 'app-main';
  /* The app's scroll region, as the layout marks it: screens look it up by this. */
  main.dataset.appScrollRegion = '';
  main.tabIndex = -1;
  column.append(main);
  app.append(column);
  target.append(app);
  target.style.cssText = `width:${fixture.width ?? 390}px;container:app / inline-size;`;
  document.querySelector('#screens')!.replaceChildren(target);
  const mounted = mountInto(componentFor(route), {}, main);
  flushSync();
  await tick();
  return { target, remove: mounted.remove };
}

export async function until<T>(
  read: () => T | null | undefined | false,
  label: string
): Promise<T> {
  for (let i = 0; i < 400; i++) {
    flushSync();
    const result = read();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}
