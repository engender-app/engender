<script lang="ts">
  /* The person's own tryout kinds, managed in one sheet the way ProgressPoseSheet manages
     poses: rename and hide each, delete one no tryout is filed under, and add a new one
     from the field under the list. The built-in kinds are not listed: they are words, not
     rows, and nothing here changes them. */
  import { tick } from 'svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import { journal } from '#lib/data/live/journal.svelte.ts';
  import type { TryoutType } from '#lib/data/types.ts';
  import { writer, rowWriter } from '#lib/stores/attempt.svelte.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { offerUndo, undoable } from '#lib/stores/deleteUndo.ts';
  import { collapse, crossfade, discloseWidth } from '#lib/motion/reveal.ts';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import Field from './kit/Field.svelte';

  let {
    open,
    types,
    onClose,
    onAdded,
    onDeleted
  }: {
    open: boolean;
    types: TryoutType[];
    onClose: () => void;
    /** Told about a kind the field just added, so the tryout form can pick it. */
    onAdded?: (type: TryoutType) => void;
    /** Told about a kind just deleted, so the tryout form can let go of it if picked. */
    onDeleted?: (type: TryoutType) => void;
  } = $props();

  /** The kind the field is renaming, or null while it names a new one. */
  let renaming = $state<TryoutType | null>(null);
  let name = $state('');
  let input = $state<HTMLInputElement>();

  /* The field's label and the button's word crossfade in place, ProgressPoseSheet's
     reason: switching between adding and renaming swapped both in one frame. */
  const fieldLabel = $derived(renaming ? m.tryout_kind_rename({ kind: renaming.name }) : m.tryout_kind_new());
  const textIn = (node: Element) => crossfade(node, undefined, { direction: 'in' });

  async function startRename(type: TryoutType) {
    renaming = type;
    name = type.name;
    await tick();
    input?.focus();
    input?.select();
  }

  function stopRename() {
    renaming = null;
    name = '';
  }

  const saving = writer();
  async function save() {
    const typed = name.trim();
    if (!typed) return;
    const target = renaming;
    if (target) {
      if (!(await saving.run(() => journal.tryouts.renameType(target.id, typed), m.write_failed()))) return;
      stopRename();
      toast(m.saved(), { kind: 'record-saved' });
      return;
    }
    let added: TryoutType | undefined;
    if (!(await saving.run(async () => { added = await journal.tryouts.addType(typed); }, m.write_failed()))) return;
    name = '';
    toast(m.saved(), { kind: 'record-saved' });
    onAdded?.(added!);
  }

  const hiding = rowWriter();
  function toggleHidden(type: TryoutType) {
    void hiding(type.id, () => journal.tryouts.setTypeHidden(type.id, !type.hidden), m.write_failed());
  }

  /* Only a kind no tryout is filed under offers this, so there is nothing to ask about
     first: it goes with the usual undo. */
  const removing = writer();
  async function remove(type: TryoutType) {
    if (renaming?.id === type.id) stopRename();
    let deletion: Awaited<ReturnType<typeof undoable>> | undefined;
    if (!(await removing.run(async () => { deletion = await undoable((j) => j.tryouts.deleteType(type.id)); }, m.write_failed()))) return;
    onDeleted?.(type);
    offerUndo(deletion!, m.record_deleted());
  }

  function close() {
    stopRename();
    onClose();
  }
</script>

<Sheet busy={saving.busy || removing.busy} {open} title={m.tryout_kinds_sheet()} onClose={close}>
  <h3>{m.tryout_kinds_sheet()}</h3>
  {#if types.length}
    <div class="managed-tags" data-tryout-kinds>
      {#each types as type (type.id)}
        <div class="rows-divide managed-tag" class:is-hidden={type.hidden} data-tryout-kind-row={type.id} transition:collapse>
          <span class="managed-label">{type.name}</span>
          {#if type.hidden}<span class="muted small" transition:discloseWidth>{m.tryout_kind_hidden()}</span>{/if}
          <span class="managed-actions">
            <button
              class="icon-btn"
              data-tryout-kind-rename={type.id}
              aria-label={m.tryout_kind_rename({ kind: type.name })}
              onclick={() => startRename(type)}
            >
              <Icon name="pencil" size={16} />
            </button>
            <button
              class="icon-btn"
              data-tryout-kind-hide={type.id}
              aria-label={type.hidden ? m.tryout_kind_show_aria({ kind: type.name }) : m.tryout_kind_hide_aria({ kind: type.name })}
              onclick={() => toggleHidden(type)}
            >
              <Icon name={type.hidden ? 'eye' : 'eyeOff'} size={16} />
            </button>
            {#if type.tryoutCount === 0}
              <button
                class="icon-btn"
                data-tryout-kind-delete={type.id}
                aria-label={m.tryout_kind_delete_aria({ kind: type.name })}
                transition:discloseWidth
                onclick={() => remove(type)}
              >
                <Icon name="trash" size={16} />
              </button>
            {/if}
          </span>
        </div>
      {/each}
    </div>
  {/if}

  <div class="kind-name">
    <!-- Drawn here and kept on the field for assistive tech, ProgressPoseSheet's reason:
         a Field label is plain text and cannot hold two crossfading lines. -->
    <p class="field-label kind-name-label" aria-hidden="true">
      {#key fieldLabel}<span in:textIn out:crossfade>{fieldLabel}</span>{/key}
    </p>
    <Field label={fieldLabel} id="tryout-kind-name" hidden>
      {#snippet children(id)}
        <input
          bind:this={input}
          autocomplete={journalTextAutocomplete()}
          class="input"
          {id}
          name="tryout-kind-name"
          bind:value={name}
          onkeydown={(event) => {
            if (event.key === 'Enter') void save();
          }}
        />
      {/snippet}
    </Field>
    <div class="kind-name-actions">
      <button class="btn btn-primary press" data-tryout-kind-save disabled={saving.busy || !name.trim()} onclick={save}>
        <span class="kind-name-swap">
          <span class:is-shown={!renaming} aria-hidden={renaming !== null}>{m.tryout_kind_add()}</span>
          <span class:is-shown={renaming !== null} aria-hidden={renaming === null}>{m.save_name()}</span>
        </span>
      </button>
      <!-- Always in the row and faded, ProgressPoseSheet's reason: arriving through its
           own width it took room from Save in one frame. -->
      <button
        class="btn btn-ghost press kind-name-cancel"
        class:is-shown={renaming !== null}
        inert={renaming === null}
        aria-hidden={renaming === null}
        onclick={stopRename}
      >
        <span>{m.cancel()}</span>
      </button>
    </div>
  </div>
</Sheet>

<style>
  .kind-name { margin-top: var(--space-4); display: grid; gap: var(--space-3); }
  .kind-name-actions { display: flex; gap: var(--space-3); }
  .kind-name-actions .btn-primary { flex: 1; }
  .kind-name-label { position: relative; margin: 0 0 calc(var(--space-2) - var(--space-3)); }
  .kind-name-swap { display: inline-grid; justify-items: center; }
  .kind-name-swap > span {
    grid-area: 1 / 1;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .kind-name-swap > span.is-shown { opacity: 1; }
  .kind-name-cancel { opacity: 0; transition: opacity var(--dur-fast) var(--ease-out); }
  .kind-name-cancel.is-shown { opacity: 1; }
</style>
