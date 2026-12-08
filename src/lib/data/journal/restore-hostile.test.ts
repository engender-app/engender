/* red-team J2: a restore payload is attacker-shaped. Each mutation of a
   real snapshot must be refused (or sanitised) with no write outside the
   store and no prototype pollution. */
import { describe, it, expect } from 'vitest';
import { migratedDb } from '../sqlite/test-support/migrated-db.ts';
import { fakeFileStore } from '../photos/test-support/fake-file-store.ts';
import { encryptedFileStore } from '../photos/encrypted-file-store.ts';
import { openJournal } from './journal.ts';
import { seedCompleteArchiveJournal } from './test-support/complete-archive-journal.ts';
import type { ArchiveJournal } from '../archive/payload.ts';
import type { RestoreContents } from './restore.ts';

const bytes = (t: string) => new TextEncoder().encode(t);

async function device() {
  const db = await migratedDb();
  const disk = fakeFileStore();
  const journal = openJournal(db, encryptedFileStore(disk, crypto.getRandomValues(new Uint8Array(32))));
  await seedCompleteArchiveJournal(db, journal, bytes);
  const snapshot = await journal.archive.snapshot();
  return { db, disk, journal, snapshot };
}

const contents = (journal: ArchiveJournal, files: Record<string, string> = {}): RestoreContents => ({
  journal,
  files: (async function* () {
    for (const [name, text] of Object.entries(files)) yield { name, bytes: bytes(text) };
  })()
});

type Edit = (j: ArchiveJournal) => void;
const firstPhoto = (j: ArchiveJournal) => j.entries.flatMap((e) => e.photos)[0];

const REFUSED: [string, Edit][] = [
  ['photo name ../', (j) => { firstPhoto(j).fileName = '../escape.jpg'; }],
  ['photo name ..\\', (j) => { firstPhoto(j).fileName = '..\\escape.jpg'; }],
  ['photo name absolute', (j) => { firstPhoto(j).fileName = '/etc/passwd'; }],
  ['photo name NUL', (j) => { firstPhoto(j).fileName = 'a\u0000b.jpg'; }],
  ['photo name empty', (j) => { firstPhoto(j).fileName = ''; }],
  ['entry uuid NUL', (j) => { j.entries[0].uuid = 'x\u0000y'; }],
  ['unknown section name', (j) => { (j as unknown as Record<string, unknown>)['__proto__x'] = []; }],
  ['entries not an array', (j) => { (j as unknown as Record<string, unknown>).entries = { length: 1 }; }],
  ['duplicate entry uuid', (j) => { j.entries.push({ ...j.entries[0] }); }],
  ['NaN mood', (j) => { (j.entries[0] as unknown as { mood: number }).mood = NaN; }],
  ['epochDay beyond +100y', (j) => { j.entries[0].epochDay = 10_000_000; }],
  ['epochDay negative', (j) => { j.entries[0].epochDay = -5; }],
  ['epochDay fraction', (j) => { j.entries[0].epochDay = 20_000.5; }],
  ['dose 1e300', (j) => { j.doseEvents[0].dose = 1e300; }],
  ['dose Infinity', (j) => { (j.doseEvents[0] as unknown as { dose: number }).dose = Infinity; }]
];

describe('red-team J2: hostile restore payloads', () => {
  it('sanity: the unmodified snapshot restores, so the refusals below are the mutation\'s doing', async () => {
    const d = await device();
    await expect(d.journal.archive.replace(contents(structuredClone(d.snapshot.journal)))).resolves.not.toThrow();
  });

  for (const mode of ['merge', 'replace'] as const) {
    for (const [name, edit] of REFUSED) {
      it(`${mode} refuses ${name} and writes nothing`, async () => {
        const d = await device();
        const hostile = structuredClone(d.snapshot.journal);
        edit(hostile);
        const before = d.disk.names();
        await expect(d.journal.archive[mode](contents(hostile))).rejects.toThrow();
        expect(d.disk.names()).toEqual(before);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      });
    }
  }

  it('__proto__ / constructor keys at section and row level do not pollute', async () => {
    const d = await device();
    const raw = JSON.stringify(d.snapshot.journal).replace('{"', '{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"');
    const hostile = JSON.parse(raw) as ArchiveJournal;
    await d.journal.archive.merge(contents(hostile)).catch(() => undefined);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.fails('red-team gap J2: negative dose value is refused', async () => {
    const d = await device();
    const hostile = structuredClone(d.snapshot.journal);
    hostile.doseEvents[0].dose = -5;
    await expect(d.journal.archive.merge(contents(hostile))).rejects.toThrow();
  });

  it.fails('red-team gap J2: 10 MB file name is refused before any write', async () => {
    const d = await device();
    const hostile = structuredClone(d.snapshot.journal);
    firstPhoto(hostile).fileName = 'a'.repeat(10 * 1024 * 1024) + '.jpg';
    const before = d.disk.names();
    await expect(d.journal.archive.merge(contents(hostile))).rejects.toThrow();
    expect(d.disk.names()).toEqual(before);
  });

  it('10 MB note string either refused or stored without hanging', async () => {
    const d = await device();
    const hostile = structuredClone(d.snapshot.journal);
    hostile.entries[0].uuid = 'big-note';
    hostile.entries[0].note = 'x'.repeat(10 * 1024 * 1024);
    const t = Date.now();
    await d.journal.archive.merge(contents(hostile)).catch(() => undefined);
    expect(Date.now() - t).toBeLessThan(10_000);
  });

  it('deeply nested value in a row is refused, not a stack overflow', async () => {
    const d = await device();
    const hostile = structuredClone(d.snapshot.journal);
    let deep: unknown = 'leaf';
    for (let i = 0; i < 5000; i++) deep = [deep];
    (hostile.entries[0] as unknown as Record<string, unknown>).note = deep;
    await expect(d.journal.archive.merge(contents(hostile))).rejects.toThrow();
  });
});
