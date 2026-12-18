<script lang="ts">
  import { offerUndo, undoable } from '#lib/stores/deleteUndo.ts';
  import type { UndoableDelete } from '#lib/data/journal/undoableDelete.ts';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  /* The comfort list, lifted out of Safe space.

     Who to text, which walk, which playlist, entirely the person's own words. Nothing seeds
     it, nothing offers it, and nothing anywhere else in the app triggers it - the only
     route in is Safe space's own row, which is the same single tap it always was, now from
     a screen that opens on the breath instead of scrolling past it.

     This is the one surface Safe space holds that writes. ADR-0037 makes the
     counterevidence check a read; the comfort list is the person's own list and always
     could be edited, and moving it to its own screen changes nothing about that. */
  import { tick } from 'svelte';
  import { m } from '#lib/paraglide/messages.js';
  import { attempt } from '#lib/stores/attempt.svelte.ts';
  import { journal, liveList } from '#lib/data/live/journal.svelte.ts';
  import type { ComfortItem } from '#lib/data/types.ts';
  import Icon from '#lib/components/Icon.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Notice from '#lib/components/kit/Notice.svelte';
  import ReadGate from '#lib/components/kit/ReadGate.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import FieldProblem from '#lib/components/kit/FieldProblem.svelte';
  import RecordSheet from '#lib/components/kit/RecordSheet.svelte';
  import { recordEditor } from '#lib/components/kit/recordEditor.svelte.ts';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import { collapse, discloseOrFade, discloseWidth } from '#lib/motion/reveal.ts';
  import type { Attachment } from 'svelte/attachments';
  import { startHold, type HoldPress } from '#lib/components/kit/holdSelect.ts';
  import { swallowNextClick } from '#lib/components/kit/holdSelect.svelte.ts';
  import { registerOverlay } from '#lib/components/overlayLock.ts';
  import { announce } from '#lib/stores/announcer.svelte.ts';
  import { crossfadeDuration, fadeOnly, isReducedMotion } from '#lib/motion/tokens.ts';
  import { comfortAction } from '#lib/resources/comfortAction.ts';
  import { ListDrag, measureTops, travelFrom } from '#lib/motion/reorder.svelte.ts';

  /* A control arriving or leaving beside a row's title (an action after an edit, Remove and the
     handle while editing) opens its own width instead of cutting in and reflowing the title in
     one frame; reduced motion keeps a crossfade of it. */
  const actionMotion = (node: Element) => (isReducedMotion() ? fadeOnly(crossfadeDuration()) : discloseWidth(node));
  /* Done arrives from nothing and leaves to nothing: the disclose of its room, with its opacity
     on the same clock, in normal and reduced motion alike. */
  const doneMotion = (node: Element) => {
    const room = discloseOrFade(node);
    return { ...room, css: (t: number, u: number) => `${(room.css?.(t, u) ?? '').replace(/;?\s*$/, ';')} opacity: ${t};` };
  };
  const actionLabel = { call: m.comfort_list_call, text: m.comfort_list_text, email: m.comfort_list_email, open: m.comfort_list_open };
  const actionIcon = { call: 'call', text: 'message', email: 'mail', open: 'external' } as const;

  /* Reordering and removing are a state of the whole list, not of a row: a long press on any
     entry (or the context-menu key, Shift+F10, or the hidden button for a screen reader)
     brings the handle and Remove onto every row, and Done, Escape or Back puts them away.
     The press is holdSelect's (HOLD_MS, a finger that travels is a scroll) and the overlay
     stack owns Escape and Back, as it does for picking photos. */
  let editing = $state(false);
  let screenEl: HTMLElement | undefined = $state();

  function enterEditing() {
    if (editing) return;
    editing = true;
    announce(m.comfort_list_editing());
  }
  function leaveEditing() {
    if (!editing) return;
    editing = false;
    announce(m.comfort_list_edit_left());
  }
  $effect(() => {
    if (!editing || !screenEl) return;
    return registerOverlay(screenEl, { dismiss: leaveEditing });
  });

  /** On a row's text: a held press, a right click or the context-menu key starts editing. A
      press that travels is a scroll and does nothing; the click a hold ends with is swallowed
      so it does not open the editor as well. */
  const holdToEdit: Attachment<HTMLElement> = (node) => {
    let press: HoldPress | null = null;
    const down = (event: PointerEvent) => {
      if (editing || !event.isPrimary || event.button !== 0) return;
      press?.end();
      press = startHold(event.clientX, event.clientY, () => {
        swallowNextClick();
        /* The finger's own press has focused the row; the ring would stay behind it. */
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        enterEditing();
      });
    };
    const move = (event: PointerEvent) => {
      if (press && !press.move(event.clientX, event.clientY)) press = null;
    };
    const up = () => {
      press?.end();
      press = null;
    };
    const menu = (event: MouseEvent) => {
      event.preventDefault();
      if (press?.held) return;
      press?.end();
      press = null;
      enterEditing();
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('pointerleave', up);
    node.addEventListener('contextmenu', menu);
    return () => {
      press?.end();
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
      node.removeEventListener('pointerleave', up);
      node.removeEventListener('contextmenu', menu);
    };
  };

  /** Under reduced motion a row's title reflows when its trailing controls come or go, and a
      reflow cannot travel: the title crossfades instead of cutting. The first run is the
      row's arrival and does nothing. */
  function reflowFade(shape: () => string): Attachment<HTMLElement> {
    let first = true;
    return (node) => {
      shape();
      if (first) {
        first = false;
        return;
      }
      if (isReducedMotion()) node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: crossfadeDuration(), easing: 'ease-out' });
    };
  }

  let comfortItemsQuery = liveList((j) => j.comfortItems.getItems());

  /* The order a drop or an arrow key just wrote, held until the read says
     the same: the write is a worker round trip, and drawing the read's old
     order in between would put every moved row back for a frame or two and
     then move it again. */
  let pendingOrder = $state<string[] | null>(null);
  let comfortItems = $derived.by(() => {
    const rows = comfortItemsQuery.rows;
    if (!pendingOrder) return rows;
    const byId = new Map(rows.map((item) => [item.id, item]));
    const ordered = pendingOrder.map((id) => byId.get(id)).filter((item) => item !== undefined);
    return ordered.length === rows.length ? ordered : rows;
  });
  /* Dropped once the read says the same, or once the read holds a
     different set of rows: a row removed or put back by Undo leaves an
     order that can no longer be the one on screen. */
  $effect(() => {
    const read = comfortItemsQuery.rows.map((item) => item.id);
    if (pendingOrder && (pendingOrder.length !== read.length || pendingOrder.join(' ') === read.join(' '))) pendingOrder = null;
  });

  /* Set by a Save on a blank text, cleared by opening the sheet again; the line under the
     field shows while it is set and the text is still blank. */
  let triedBlank = $state(false);
  /* `blank` and `fromRecord` run exactly when a sheet opens, so they are where the flag resets. */
  const comfortRecord = recordEditor<ComfortItem, { id?: string; text: string }>({
    blank: () => {
      triedBlank = false;
      return { text: '' };
    },
    fromRecord: (item) => {
      triedBlank = false;
      return { id: item.id, text: item.text };
    },
    async upsert(draft) {
      const text = draft.text.trim();
      if (!text) {
        triedBlank = true;
        return false;
      }
      if (draft.id) await journal.comfortItems.editItem(draft.id, text);
      else await journal.comfortItems.addItem(text);
    },
    remove: (id) => undoable((j) => j.comfortItems.deleteItem(id)),
    findById: (id) => comfortItems.find((item) => item.id === id)
  });

  /* Every row carries its own Remove and its own handle (1.3.2, from a
     tester: the chevrons said nothing, and ordering was a mode behind a
     button). Tapping the text still opens the editor. The handle is the
     Today editor's shape: pointer events on the handle rather than the
     whole row, so the list still scrolls under a thumb, and the arrow keys
     on it move the row one place per press. */

  let listEl: HTMLElement | undefined = $state();
  const rowElements = () => [...(listEl?.querySelectorAll<HTMLElement>('[data-comfort-item]') ?? [])];
  const rowId = (el: HTMLElement) => el.dataset.comfortItem ?? '';
  /* The handle's drag and the travel after it are the Today editor's,
     shared (#lib/motion/reorder.svelte.ts); what is this list's own is
     where an order goes - the journal, behind `pendingOrder`. */
  const reorder = new ListDrag(rowElements, rowId);

  /** Write an order and let every row travel from where it was painted to
      where the order puts it. Measured before the drag is cleared, so a
      row a drag left standing aside or under the pointer starts there. */
  async function writeOrder(ids: string[]) {
    const before = measureTops(rowElements(), rowId);
    reorder.release();
    pendingOrder = ids;
    const stored = attempt(() => journal.comfortItems.reorder(ids), m.write_failed());
    await tick();
    travelFrom(rowElements(), rowId, before);
    /* A refused order goes back to the stored one, travelling there rather
       than standing on screen as an order that was never kept. */
    if (await stored) return;
    const shown = measureTops(rowElements(), rowId);
    pendingOrder = null;
    await tick();
    travelFrom(rowElements(), rowId, shown);
  }

  function moved(id: string, targetId: string): string[] {
    const ids = comfortItems.map((item) => item.id);
    const from = ids.indexOf(id);
    const to = ids.indexOf(targetId);
    ids.splice(from, 1);
    ids.splice(to, 0, id);
    return ids;
  }

  function drop() {
    const drag = reorder.drag;
    if (!drag) return;
    if (drag.overKey === drag.key) {
      reorder.release();
      return;
    }
    void writeOrder(moved(drag.key, drag.overKey));
  }

  /** Removed at once, with Undo in the toast, as deleting a record from
      its sheet already is. The focus goes to the next row's Remove, so a
      keyboard is not dropped to the top of the page. */
  async function removeItem(id: string) {
    const at = comfortItems.findIndex((item) => item.id === id);
    const next = comfortItems[at + 1] ?? comfortItems[at - 1];
    let deletion: UndoableDelete | undefined;
    if (!(await attempt(async () => { deletion = await undoable((j) => j.comfortItems.deleteItem(id)); }, m.write_failed()))) return;
    offerUndo(deletion!, m.record_deleted());
    await tick();
    const target = next ? listEl?.querySelector<HTMLElement>(`[data-comfort-remove="${next.id}"]`) : null;
    (target ?? document.querySelector<HTMLElement>('[data-add-comfort-item]'))?.focus();
  }

  async function moveWithKeys(event: KeyboardEvent, id: string) {
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (!by) return;
    event.preventDefault();
    const at = comfortItems.findIndex((item) => item.id === id);
    const neighbour = comfortItems[at + by];
    if (at === -1 || !neighbour) return;
    await writeOrder(moved(id, neighbour.id));
    /* The handle keeps the focus across the write, so a second press moves
       the same row again. */
    listEl?.querySelector<HTMLElement>(`[data-comfort-grip="${id}"]`)?.focus();
  }
</script>

<div class="screen" bind:this={screenEl}>
  <ScreenHeader title={m.comfort_list_title()} back="/doubt" screen="safe-space-comfort" />

  <ReadGate read={comfortItemsQuery} variant="line" count={3}>
    {#snippet rows()}
      {#if !editing}
        <!-- Long press has no keyboard or screen reader equivalent, so this is it: hidden at
             rest, shown when it takes keyboard focus. -->
        <button type="button" class="visually-hidden comfort-edit-start" data-comfort-edit-start onclick={enterEditing}>
          {m.comfort_list_edit_start()}
        </button>
      {/if}
      <div class="comfort-list" class:is-dragging={reorder.drag !== null} bind:this={listEl}>
        <ListCard role={roleAt(activeFlag.roles, 0)}>
          {#each comfortItems as item (item.id)}
            {@const action = comfortAction(item.text)}
            <!-- The kit's split row written out: the text opens the
                 editor, and Remove and the handle sit at the trailing end. -->
            <div transition:collapse
              class="kit-row is-split"
              data-list-row={item.id}
              data-comfort-item={item.id}
              data-lifted={reorder.drag?.key === item.id ? 'true' : undefined}
              style:translate={reorder.drag ? `0 ${reorder.offset(item.id)}px` : undefined}
            >
              <button
                type="button"
                class="kit-row-main"
                data-row-main={item.id}
                data-no-press
                aria-keyshortcuts="Shift+F10 ContextMenu"
                {@attach holdToEdit}
                onclick={() => {
                  if (!editing) comfortRecord.openEditor(item);
                }}
              >
                <span class="kit-row-text"><span class="kit-row-title" data-row-title {@attach reflowFade(() => `${action?.kind ?? ''}|${editing}`)}>{item.text}</span></span>
              </button>
              {#if action}
                <!-- Hands over to the phone's own dialler, messages or browser;
                     the app sends nothing. target="_blank" for the same reason
                     as on Resources: the app itself must not navigate away. -->
                <a
                  class="kit-row-act comfort-act"
                  data-comfort-act={item.id}
                  href={action.href}
                  target={action.kind === 'open' ? '_blank' : undefined}
                  rel={action.kind === 'open' ? 'noreferrer' : undefined}
                  aria-label={actionLabel[action.kind]({ text: item.text })}
                  transition:actionMotion
                >
                  <Icon name={actionIcon[action.kind]} size={20} />
                </a>
              {/if}
              {#if editing}
                <span class="comfort-edit-controls" transition:actionMotion>
                <button
                  type="button"
                  class="kit-row-act comfort-remove"
                  data-comfort-remove={item.id}
                  aria-label={m.comfort_list_remove({ text: item.text })}
                  onclick={() => removeItem(item.id)}
                >
                  <Icon name="trash" size={18} />
                </button>
                <button
                  type="button"
                  class="kit-row-act comfort-grip"
                  data-comfort-grip={item.id}
                  data-no-press
                  aria-label={m.comfort_list_move({ text: item.text })}
                  aria-keyshortcuts="ArrowUp ArrowDown"
                  onpointerdown={(event) => reorder.grab(event, item.id)}
                  onpointermove={reorder.travel}
                  onpointerup={drop}
                  onpointercancel={drop}
                  onkeydown={(event) => moveWithKeys(event, item.id)}
                >
                  <Icon name="grip" size={22} />
                </button>
                </span>
              {/if}
            </div>
          {/each}
        </ListCard>
      </div>
      {#if editing}
        <button type="button" class="btn btn-soft btn-block press" data-comfort-done transition:doneMotion onclick={leaveEditing}>
          {m.done()}
        </button>
      {/if}
      <button
        type="button"
        class="btn btn-soft btn-block press"
        data-add-comfort-item
        onclick={() => comfortRecord.openEditor(null)}
      >
        <Icon name="plus" size={18} /> <span>{m.comfort_list_add()}</span>
      </button>
    {/snippet}
    {#snippet empty()}
      <Notice
        icon="heart"
        key="comfort-list-empty"
        role={roleAt(activeFlag.roles, 0)}
        title={m.comfort_list_empty_title()}
        text={m.comfort_list_empty_body()}
        action={{ label: m.comfort_list_add(), primary: true, onclick: () => comfortRecord.openEditor(null) }}
      />
    {/snippet}
  </ReadGate>

  <RecordSheet
    record={comfortRecord}
    handle="comfort-item"
    newTitle={m.comfort_list_new_sheet()}
    editTitle={m.comfort_list_edit_sheet()}
    saveLabel={m.save()}
    deleteLabel={m.remove()}
    confirm={{
      title: m.comfort_list_delete_sheet(),
      question: (item) => m.comfort_list_delete_q({ text: item.text }),
      hint: () => m.delete_undo_hint(),
      confirmLabel: m.remove(),
      cancelLabel: m.keep_it()
    }}
  >
    {#snippet fields(editor)}
      <Field label={m.comfort_list_item_label()} id="comfort-item-text" hidden>
        {#snippet children(id)}
          <textarea autocomplete={journalTextAutocomplete()}
            class="input"
            {id}
            name="comfort-item-text"
            rows="2"
            placeholder={m.comfort_list_item_placeholder()}
            bind:value={editor.text}
            aria-invalid={triedBlank && !editor.text.trim()}
            aria-describedby={triedBlank && !editor.text.trim() ? 'comfort-item-problem' : undefined}
          ></textarea>
        {/snippet}
      </Field>
      <FieldProblem id="comfort-item-problem" text={triedBlank && !editor.text.trim() ? m.text_needed() : null} />
    {/snippet}
  </RecordSheet>
</div>

<style>
  /* A row stands aside, or travels to a new place, on its translate; the
     row under the pointer has none, so it sits exactly where the finger
     is. */
  .comfort-list :global(.kit-row) {
    background: var(--bg);
    transition: translate var(--dur-med) var(--ease-out);
  }

  .comfort-list.is-dragging :global(.kit-row[data-lifted]) {
    transition: none;
    z-index: 2;
    /* Picked up, said by an edge rather than the shadow the kit refuses. */
    outline: 1px solid var(--outline);
  }

  /* The one destructive control on the row, in the ink the kit keeps for
     destruction (.btn-danger). */
  .comfort-remove {
    color: var(--danger);
  }

  /* The one thing to press in a bad moment: the kit's full-height touch target, in the
     accent ink (DIRECTION: a link that leaves the app) rather than the quiet ink of Remove and the handle. */
  .comfort-act {
    color: var(--accent-ink);
    text-decoration: none;
  }

  .comfort-edit-controls {
    display: flex;
    flex: 0 0 auto;
    align-self: stretch;
  }

  .comfort-edit-start:focus-visible {
    position: static;
    width: auto;
    height: auto;
    clip-path: none;
  }

  .comfort-grip {
    padding: 0;
    /* The gesture is vertical, so the browser keeps the horizontal axis. */
    touch-action: none;
    cursor: grab;
  }

  .comfort-grip:active {
    cursor: grabbing;
  }
</style>
