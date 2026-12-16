import type { ReadonlyURL } from '$app/state';

/** Screens that send a person to a neighbouring record and can be returned to. */
const SOURCE_RETURN_PATHS = new Set(['/media/photos', '/transition/milestones', '/care/labs', '/transition/roadmap']);

/** Only journal surfaces that originate source links can be return targets. */
export function sourceReturnTo(url: ReadonlyURL): string | null {
  const value = url.searchParams.get('returnTo');
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  const target = new URL(value, url.origin);
  if (target.origin !== url.origin) return null;
  if (!SOURCE_RETURN_PATHS.has(target.pathname) && !/^\/media\/documents\/[^/]+$/.test(target.pathname)) return null;
  return target.pathname + target.search + target.hash;
}

/** A return target whose screen reopens what the person had open (a lab result's sheet, a
    goal's sheet) from its own address, so going back means going there, not one step back in
    history. */
export function reopeningReturnTo(url: ReadonlyURL): string | null {
  const target = sourceReturnTo(url);
  return target && /^\/(care\/labs|transition\/roadmap)(\?|$)/.test(target) ? target : null;
}

/** The list an entry was opened from (Calendar, Search, a day, On this day,
    Good moments, a tag's entries), carried in `from` so it survives a reload
    of the editor. Kept apart from `returnTo`: that one also makes the editor
    show its "back to the source record" button, which an ordinary list is
    not. Any in-app path but another entry will do. */
export function listReturnTo(url: ReadonlyURL): string | null {
  const value = url.searchParams.get('from');
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return null;
  const target = new URL(value, url.origin);
  if (target.origin !== url.origin || target.pathname.startsWith('/entry/')) return null;
  // '/..//evil.example' parses to the pathname '//evil.example', which a router
  // would read as another site.
  if (target.pathname.startsWith('//')) return null;
  return target.pathname + target.search + target.hash;
}

export function withListReturn(href: string, list: ReadonlyURL): string {
  const target = new URL(href, list.origin);
  const source = new URL(list.href);
  // Legacy addresses may contain text; never copy it into another history entry.
  for (const key of ['q', 'drug', 'lane']) source.searchParams.delete(key);
  target.searchParams.set('from', source.pathname + source.search + source.hash);
  return target.pathname + target.search + target.hash;
}

/** Mixed lists also link to records whose editors own their own return rules. */
export function withEntryListReturn(href: string, list: ReadonlyURL): string {
  return /^\/entry\//.test(href) ? withListReturn(href, list) : href;
}

export function withSourceReturn(href: string, source: ReadonlyURL): string {
  const target = new URL(href, source.origin);
  target.searchParams.set('returnTo', source.pathname + source.search + source.hash);
  return target.pathname + target.search + target.hash;
}

/** A Care link carries an episode UUID, never its free-text drug name. */
export function careEpisodeId(url: ReadonlyURL): string | null {
  const id = url.searchParams.get('episode');
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null;
}

/** Return to the same Care episode and numeric day. Legacy drug/lane text
    is not copied into another history entry. */
export function careLaneReturnHref(url: ReadonlyURL): string {
  const episodeId = careEpisodeId(url);
  const rawDate = url.searchParams.get('date');
  const date = rawDate !== null && /^-?\d+$/.test(rawDate) ? rawDate : null;
  if (!episodeId && !date) return '/more';
  const params = new URLSearchParams();
  if (episodeId) params.set('episode', episodeId);
  if (date) params.set('date', date);
  return `/care?${params.toString()}`;
}
