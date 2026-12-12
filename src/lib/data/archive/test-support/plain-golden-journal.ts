/* A fixed journal for the plain export's golden files. The CSV and JSON in ../fixtures were
   written once from the code as it stood before the range and area choice existed, so a
   default export that drifts by one byte fails against them. Do not regenerate them to make
   a test pass. */

import { startOfDayTimestamp } from '../../epochDay.ts';
import { PREFERENCE_DEFAULTS } from '../../prefs/catalogue.ts';
import { emptyArchiveJournal } from '../../journal/archiveSections.ts';
import { portablePreferences } from '../payload.ts';
import type { ArchiveEntry, ArchiveJournal } from '../payload.ts';
import type { PlainNaming } from '../plain.ts';

export const JAN_15 = 20468;
const at = (epochDay: number, hour: number, minute: number) =>
  startOfDayTimestamp(epochDay) + (hour * 60 + minute) * 60_000;

export const goldenNaming: PlainNaming = {
  dimensionName: (key) => (key === 'femininity' ? 'Femininity' : key),
  tagLabel: (id) => (id === 'e-happy' ? 'happy' : id)
};

function entry(uuid: string, dayOffset: number, hour: number, fields: Partial<ArchiveEntry>): ArchiveEntry {
  const epochDay = JAN_15 + dayOffset;
  return {
    uuid,
    epochDay,
    timestamp: at(epochDay, hour, 5),
    mood: null,
    note: '',
    dims: {},
    tags: [],
    photos: [],
    recordings: [],
    videos: [],
    bodyRegions: {},
    starred: false,
    presentationId: null,
    ...fields
  };
}

export function goldenJournal(): ArchiveJournal {
  const base = emptyArchiveJournal();
  return {
    ...base,
    dimensions: [
      { key: 'femininity', name: '', low: '', high: '', min: 0, max: 100, builtIn: true, hidden: false },
      { key: 'voice', name: 'Voice', low: 'off', high: 'mine', min: 0, max: 10, builtIn: false, hidden: false }
    ],
    tagGroups: [
      {
        key: 'emotions',
        name: '',
        enabled: true,
        builtIn: true,
        tags: [
          { id: 'e-happy', label: '', builtIn: true, hidden: false },
          { id: 'tag-uuid', label: 'karaoke', builtIn: false, hidden: false }
        ]
      }
    ],
    entries: [
      entry('g1', 0, 7, { mood: 4, dims: { femininity: 60, voice: 7 }, tags: ['e-happy', 'tag-uuid'], note: 'first, "quoted"\nsecond line' }),
      entry('g2', 3, 21, { mood: 2, dims: { voice: 3 }, note: '=SUM(A1)' }),
      entry('g3', 9, 12, { note: 'zażółć gęślą jaźń' }),
      entry('g4', 20, 8, { mood: 5, dims: { femininity: 71 }, tags: ['e-happy'] })
    ],
    milestones: [
      {
        id: 'm1', name: 'First day out', epochDay: JAN_15 + 3, description: 'A good one', templateKey: null,
        roadmapGoalKey: null, procedureId: null, tryoutId: null, photo: null
      } as ArchiveJournal['milestones'][number],
      {
        id: 'm2', name: 'Name change', epochDay: JAN_15 + 30, description: '', templateKey: null,
        roadmapGoalKey: null, procedureId: null, tryoutId: null, photo: null
      } as ArchiveJournal['milestones'][number]
    ],
    sideEffects: [
      { id: 's1', name: 'Dry skin', severity: 2, epochDay: JAN_15 + 4, resolvedEpochDay: JAN_15 + 10 },
      { id: 's2', name: 'Headache', severity: null, epochDay: JAN_15 + 25 }
    ] as ArchiveJournal['sideEffects']
  };
}

export const goldenPreferences = () => portablePreferences({ ...PREFERENCE_DEFAULTS, name: 'Ola' });
