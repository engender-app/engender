/* The toast an entry's day-and-time change leaves behind: it says the move worked and offers
   Undo, which writes back what was stored before that move. Only the latest move keeps its
   Undo, or an older Undo could overwrite a newer move. Rune-free, with the toast store handed
   in, so the Node tier can hold it. */
export interface MoveToasts {
  toast(message: string, opts: { kind: string; actionLabel: string; onAction: () => void }): number;
  dismissToast(id: number): void;
}

export function entryMoveToasts(api: MoveToasts) {
  let current: number | null = null;
  return (message: string, actionLabel: string, onAction: () => void): number => {
    if (current !== null) api.dismissToast(current);
    current = api.toast(message, { kind: 'entry-moved', actionLabel, onAction });
    return current;
  };
}
