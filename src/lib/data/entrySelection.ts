/* The writes behind the entry selection bar. Each entry is its own write (the journal has no
   batch for starring or trashing), done one at a time since only one transaction runs at a
   time, and a failure on one never stops the rest: the caller says what landed. */

export interface BatchResult {
  done: number[];
  failed: number[];
}

export async function writeEach(ids: number[], write: (id: number) => Promise<unknown>): Promise<BatchResult> {
  const result: BatchResult = { done: [], failed: [] };
  for (const id of ids) {
    try {
      await write(id);
      result.done.push(id);
    } catch (error) {
      console.error('could not write a selected entry', error);
      result.failed.push(id);
    }
  }
  return result;
}

/** Undo for a batch trash: one answer for the whole batch. 'partial' when an entry was
    already purged or could not be brought back. */
export async function restoreEntries(
  ids: number[],
  restore: (id: number) => Promise<'restored' | 'not-found'>
): Promise<'restored' | 'partial'> {
  const result = await writeEach(ids, async (id) => {
    if ((await restore(id)) === 'not-found') throw new Error('gone');
  });
  return result.failed.length === 0 ? 'restored' : 'partial';
}
