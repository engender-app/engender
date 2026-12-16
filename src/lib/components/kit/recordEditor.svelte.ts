/* Owns the open draft, its in-memory baseline and the pending save.
   Comparison and record lookup stay framework-free in recordEditor.ts. */
import { m } from '#lib/paraglide/messages.js';
import { toast } from '#lib/stores/toasts.svelte.ts';
import { oneAtATime } from '#lib/stores/writeOutcome.ts';
import { isUndoable, offerUndo } from '#lib/stores/deleteUndo.ts';
import { findDeleteTarget, nextEditor, sameDraft, snapshotDraft, trySave, type RecordEditorOptions } from './recordEditor.ts';

export function recordEditor<TRecord extends { id: string }, TDraft extends { id?: string } = TRecord>(
  options: RecordEditorOptions<TRecord, TDraft>
) {
  let editor = $state<TDraft | null>(null);
  let deleteTarget = $state<TRecord | null>(null);
  let baseline: TDraft | null = null;
  let saving = $state(false);
  let saveFailed = $state(false);
  let deleting = $state(false);
  let deleteFailed = $state(false);

  function setEditor(value: TDraft | null) {
    baseline = snapshotDraft(value);
    editor = value;
    saveFailed = false;
  }

  function openEditor(record: TRecord | null) {
    setEditor(nextEditor(options, record));
  }

  async function save() {
    if (!editor || saving) return;
    const draft = editor;
    saving = true;
    saveFailed = false;
    try {
      if (await trySave(draft, options.upsert)) {
        if (editor === draft) setEditor(null);
        const message = options.saved ? options.saved(draft) : m.saved();
        if (message) toast(message, { kind: 'record-saved' });
      }
    } catch (error) {
      console.error(error);
      if (editor === draft) saveFailed = true;
    } finally {
      saving = false;
    }
  }

  /** `overEditor` keeps the open editor under the question: Back or Keep it
      then comes back to it with its unsaved change, and only a delete that
      lands closes it. Without it the editor closes as the question opens. */
  function askToDelete(target?: TRecord | string, overEditor = false): TRecord | null {
    if (!options.remove) return null;
    const found = findDeleteTarget(options.findById, editor, target);
    if (found) {
      deleteTarget = found;
      deleteFailed = false;
      if (!overEditor) setEditor(null);
    }
    return found;
  }

  /* The sheet stays up until the record is gone:
     a delete that fails says so inside it and leaves the record where it
     was, and a second tap while one is running deletes nothing. */
  const removeOnce = oneAtATime(() => {}, (value) => { deleting = value; });
  async function confirmDelete() {
    const target = deleteTarget;
    const remove = options.remove;
    if (!target || deleting || !remove) return;
    deleteFailed = false;
    let removed: unknown;
    if (!(await removeOnce(async () => { removed = await remove(target.id); }, ''))) {
      if (deleteTarget === target) deleteFailed = true;
      return;
    }
    if (deleteTarget === target) deleteTarget = null;
    if (editor?.id === target.id) setEditor(null);
    const message = options.deleted ? options.deleted(target) : m.record_deleted();
    if (isUndoable(removed)) offerUndo(removed, message ?? m.record_deleted());
    else if (message) toast(message, { kind: 'record-deleted' });
  }

  function cancelDelete() {
    if (deleting) return;
    deleteTarget = null;
    deleteFailed = false;
  }

  return {
    get editor() {
      return editor;
    },
    /** Opening a seeded draft also establishes its clean baseline. */
    set editor(value: TDraft | null) {
      setEditor(value);
    },
    get changed() {
      return editor !== null && !sameDraft(editor, baseline);
    },
    get saving() {
      return saving;
    },
    get saveFailed() {
      return saveFailed;
    },
    get deleteTarget() {
      return deleteTarget;
    },
    get deleting() {
      return deleting;
    },
    get deleteFailed() {
      return deleteFailed;
    },
    openEditor,
    save,
    askToDelete,
    confirmDelete,
    cancelDelete
  };
}
