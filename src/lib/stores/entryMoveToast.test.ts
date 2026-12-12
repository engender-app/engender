import { expect, it } from 'vitest';
import { entryMoveToasts } from './entryMoveToast';

/* Undo restores the day and time stored before its own move. With two moves inside the toast
   window the first Undo would write the older values over the second move, so a new move
   retires the previous one's Undo. */
it("a second move takes the first move's Undo away", () => {
  const up = new Map<number, () => void>();
  let seq = 0;
  const sayMoved = entryMoveToasts({
    toast: (_message, { onAction }) => { up.set(++seq, onAction); return seq; },
    dismissToast: (id) => { up.delete(id); }
  });
  const undone: string[] = [];
  sayMoved('Moved to 5 July.', 'Undo', () => undone.push('first'));
  sayMoved('Moved to 6 July.', 'Undo', () => undone.push('second'));

  expect([...up.keys()]).toEqual([2]);
  up.get(2)?.();
  expect(undone).toEqual(['second']);
});
