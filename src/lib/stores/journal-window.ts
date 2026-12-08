/** Whether this browser window refuses the private file storage the journal
    lives in. Safari's private windows do: the storage API exists and throws
    when asked for its root. Trying again in the same window cannot help,
    unlike the other failures a boot can report as unknown. */
export async function windowCannotKeepJournal(): Promise<boolean> {
  try {
    await navigator.storage.getDirectory();
    return false;
  } catch {
    return true;
  }
}
