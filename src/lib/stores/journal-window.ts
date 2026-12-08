/** Whether this browser window refuses the private file storage the journal
    lives in. Safari's private windows do: the API is there and rejects when
    asked for its root. Only that rejection counts. A missing API (an
    insecure context, a WebView from before it shipped) is a different
    failure, so it is not "private". Trying again in the same window cannot
    help, unlike the other failures a boot can report as unknown. */
export async function windowCannotKeepJournal(): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') return false;
  try {
    await navigator.storage.getDirectory();
    return false;
  } catch {
    return true;
  }
}
