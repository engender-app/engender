/* What this runner can do, measured in the same page and the same minute as
   the benchmark, so a budget can be a multiple of the machine it runs on
   rather than of the desktop it was recorded on.

   Neither workload touches app code. A regression in the driver or the file
   store would otherwise slow the yardstick along with the thing it measures
   and widen the budget by exactly the amount the gate exists to catch. The
   numbers budgets.json keeps under "reference" are these two, recorded on
   the desktop its baselines came from. */

export interface RunnerReference {
  /** Sorting, JSON and string work: what the read-only measurements spend. */
  cpuMs: number;
  /** Raw OPFS files written, read back and removed: what restore, pack and
      save spend that the CPU number cannot see. */
  ioMs: number;
}

const REPEATS = 3;
const IO_FILES = 200;
const IO_FILE_BYTES = 64 * 1024;

function cpuWorkload(): number {
  const startedAt = performance.now();
  // A linear congruential generator: deterministic filler, so every run sorts the same rows.
  let state = 12345;
  const rows: { id: number; text: string }[] = [];
  for (let i = 0; i < 250_000; i++) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    rows.push({ id: state, text: `row ${state.toString(36)}` });
  }
  rows.sort((a, b) => a.id - b.id);
  const parsed = JSON.parse(JSON.stringify(rows)) as typeof rows;
  if (parsed.length !== rows.length) throw new Error('reference workload lost rows');
  return performance.now() - startedAt;
}

async function ioWorkload(): Promise<number> {
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle('long-journal-reference', { create: true });
  const bytes = new Uint8Array(IO_FILE_BYTES);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 0xff;
  const startedAt = performance.now();
  for (let i = 0; i < IO_FILES; i++) {
    const handle = await directory.getFileHandle(`f${i}`, { create: true });
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
  }
  let total = 0;
  for (let i = 0; i < IO_FILES; i++) {
    const handle = await directory.getFileHandle(`f${i}`);
    total += (await (await handle.getFile()).arrayBuffer()).byteLength;
  }
  if (total !== IO_FILES * IO_FILE_BYTES) throw new Error('reference workload read back the wrong size');
  for (let i = 0; i < IO_FILES; i++) await directory.removeEntry(`f${i}`);
  const ms = performance.now() - startedAt;
  await root.removeEntry('long-journal-reference');
  return ms;
}

/** The best of a few runs: a slow outlier is the runner being busy for a
    moment, and the budget should follow what it can do, not its worst second. */
export async function measureRunnerReference(): Promise<RunnerReference> {
  let cpuMs = Infinity;
  let ioMs = Infinity;
  for (let i = 0; i < REPEATS; i++) {
    cpuMs = Math.min(cpuMs, cpuWorkload());
    ioMs = Math.min(ioMs, await ioWorkload());
  }
  return { cpuMs, ioMs };
}
