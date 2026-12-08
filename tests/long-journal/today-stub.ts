/* Stands in for $lib/stores/today.svelte in the benchmark, so Look back can be measured on a
   fixed day. Everything else the real store exports passes through unchanged (a local export
   wins over a star export), so a new export there cannot break the benchmark's build. */
import { currentDay as realCurrentDay } from '../../src/lib/stores/today.svelte';
export * from '../../src/lib/stores/today.svelte';

let fixtureDay: number | null = null;
export function setLookBackDay(day: number | null): void {
  fixtureDay = day;
}
export function currentDay(): number {
  return fixtureDay ?? realCurrentDay();
}
