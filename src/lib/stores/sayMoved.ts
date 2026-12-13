/* The app's one entry-move toast, so the latest move anywhere keeps the only Undo. */
import { dismissToast, toast } from './toasts.svelte';
import { entryMoveToasts } from './entryMoveToast';

export const sayMoved = entryMoveToasts({ toast, dismissToast });
