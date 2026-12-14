import { afterEach, expect, it, vi } from 'vitest';
import { dateInputValueFromEpochDay } from '../data/epochDay';
import { handOverFilters, handOverQuery, holdSearch, takeHandedFilters, takeHandedQuery, takeHeldSearch, type SearchSnapshot } from './searchReturn';

const snapshot: SearchSnapshot = {
  query: 'cold', selectedTagIds: ['a'], selectedMoods: [2], startDate: '', endDate: '',
  hasNote: true, hasPhoto: false, hasRecording: true, hasVideo: true, oldestFirst: true, starredOnly: false,
  selectedPresentationIds: ['p1'], selectedRegions: ['chest'], scale: { key: 'femininity', min: 20, max: 80 }
};

function stubStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k)
  });
}

afterEach(() => {
  takeHeldSearch();
  takeHandedQuery();
  takeHandedFilters();
  vi.unstubAllGlobals();
});

it('hands back what search held, once', () => {
  stubStorage();
  expect(takeHeldSearch()).toBeNull();
  holdSearch(snapshot);
  expect(takeHeldSearch()).toEqual(snapshot);
  expect(takeHeldSearch()).toBeNull();
});

it('restores the held search even when storage is blocked', () => {
  vi.stubGlobal('sessionStorage', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() {} });
  expect(() => holdSearch(snapshot)).not.toThrow();
  expect(takeHeldSearch()).toEqual(snapshot);
});

it('never writes held journal text to either Web Storage owner', () => {
  const localWrite = vi.fn();
  const sessionWrite = vi.fn();
  vi.stubGlobal('localStorage', { setItem: localWrite });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: sessionWrite, removeItem() {} });
  holdSearch(snapshot);
  handOverQuery('private search');
  expect(localWrite).not.toHaveBeenCalled();
  expect(sessionWrite).not.toHaveBeenCalled();
});

it('keeps the snapshot independent of subsequent edits to its filters', () => {
  stubStorage();
  const changing = {
    ...snapshot, selectedTagIds: [...snapshot.selectedTagIds], selectedMoods: [...snapshot.selectedMoods],
    selectedPresentationIds: [...snapshot.selectedPresentationIds], selectedRegions: [...snapshot.selectedRegions],
    scale: { ...snapshot.scale! }
  };
  holdSearch(changing);
  changing.query = 'changed';
  changing.selectedTagIds.push('b');
  changing.selectedMoods.push(4);
  changing.selectedPresentationIds.push('p2');
  changing.selectedRegions.push('hips_waist');
  changing.scale.max = 90;
  expect(takeHeldSearch()).toEqual(snapshot);
});

it('hands a tag and a stretch over once, as the dates the date fields hold', () => {
  stubStorage();
  expect(takeHandedFilters()).toBeNull();
  handOverFilters({ tagId: 'e-happy', startEpochDay: 20_000, endEpochDay: 20_029 });
  const handed = takeHandedFilters();
  expect(handed).toEqual({
    selectedTagIds: ['e-happy'],
    startDate: dateInputValueFromEpochDay(20_000),
    endDate: dateInputValueFromEpochDay(20_029)
  });
  expect(takeHandedFilters()).toBeNull();
});
