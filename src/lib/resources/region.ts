import type { ResourceRegion } from './directory';

/** The list Resources opens on: the country the person last picked on the switch, and until
    they pick, the one that matches the app's language. Anything stored that is not a country
    this build lists counts as no pick. */
export function openingRegion(chosen: ResourceRegion | null, locale: string): ResourceRegion {
  return chosen === 'pl' || chosen === 'int' ? chosen : locale === 'pl' ? 'pl' : 'int';
}
