<script lang="ts">
  import { undoable } from '#lib/stores/deleteUndo.ts';
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import Disclosure from '#lib/components/kit/Disclosure.svelte';
  import ReadReserve from '#lib/components/kit/ReadReserve.svelte';
  import { readReserve, rememberReserve } from '#lib/data/homeReserve.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { journal } from '#lib/data/live/journal.svelte.ts';
  import Icon from '#lib/components/Icon.svelte';
  import TagIconChoice from '#lib/components/TagIconChoice.svelte';
  import { tagIconOf, tagIconSvg } from '#lib/components/tagIcons.ts';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import FieldProblem from '#lib/components/kit/FieldProblem.svelte';
  import { findSameName, sameName } from '#lib/data/journal/names.ts';
  import { recordEditor } from '#lib/components/kit/recordEditor.svelte.ts';
  import RecordSheet from '#lib/components/kit/RecordSheet.svelte';
  import { collapse, discloseWidth } from '#lib/motion/reveal.ts';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import type { TagGroup } from '#lib/data/types.ts';
  import { attempt, writer } from '#lib/stores/attempt.svelte.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';

  /* A built-in keeps its bundled icon. An own tag's sheet edits its name
     and icon together. */
  let renameTarget = $state<{ id: string; label: string; builtIn: boolean; icon: string | null; was: { label: string; icon: string | null } } | null>(null);
  let newIcon = $state<string | null>(null);

  const record = recordEditor<{ id: string; label: string }>({
    remove: (id) => undoable((j) => j.tags.deleteTag(id)),
    findById: (id) => {
      const tg = vocabulary.tagGroups.flatMap((g) => g.tags).find((t) => t.id === id);
      return tg && { id: tg.id, label: tg.label };
    }
  });

  /* The journal speaks whole orders (a drag), so the up-button builds
     the order it wants and hands it over. */
  function moveUp(g: TagGroup, index: number) {
    const ids = g.tags.map((t) => t.id);
    [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
    attempt(() => journal.tags.reorder(g.key, ids), m.write_failed());
  }

  /* Each sheet closes once its write lands, and stays open with a toast when it does not. */
  const sheetWrite = writer();
  async function saveFromSheet(write: (() => unknown) | null, close: () => void) {
    if (write && !(await sheetWrite.run(write, m.write_failed()))) return;
    close();
    if (write) toast(m.saved(), { kind: 'record-saved' });
  }
  let customGroups = $derived(vocabulary.tagGroups.filter((g) => !g.builtIn));
  let builtInGroups = $derived(vocabulary.tagGroups.filter((g) => g.builtIn));

  /* A group's `open` used to read straight off `!g.builtIn`. That looks
     like a one-time default but is not: `g` is a fresh object every time
     the tag list re-queries (any hide/show write does this), so the
     expression re-runs and writes the DOM property again, closing a
     built-in group right back up the moment its own hide button is used
     inside it. Tracked here instead, seeded from the same
     default and updated only by the element's own toggle. */
  let openGroups = $state<Record<string, boolean>>({});

  let addTarget = $state<string | null>(null);
  let newLabel = $state('');
  let groupSheet = $state(false);
  let newGroupName = $state('');

  /* What a sheet's Save is held back by, said under its field. A taken name is shown as
     it is typed; a blank one only once Save has been pressed, so a fresh sheet is not
     already scolding. The shown tags are compared, built-ins included, because the
     database keeps no name for those. */
  let triedBlank = $state(false);
  /* aria-invalid is set by hand on these inputs rather than through Field's `touched`: a taken
     name is flagged while typing, before the field is ever left. */
  const nameProblem = (name: string, groupKey: string, exceptId?: string, was?: string): string | null => {
    if (!name.trim()) return triedBlank ? m.name_needed() : null;
    /* A name left as it was is not a new one: a tag a journal already holds twice can still
       change its icon. */
    if (was !== undefined && sameName(name, was)) return null;
    const tags = vocabulary.tagGroups.find((g) => g.key === groupKey)?.tags ?? [];
    const taken = findSameName(tags, name, (tag) => tag.label, (tag) => tag.id === exceptId);
    return taken ? m.tags_name_taken({ name: taken.label }) : null;
  };
  const groupOfTag = (id: string) => vocabulary.tagGroups.find((g) => g.tags.some((t) => t.id === id))?.key ?? '';
  let renameProblem = $derived(renameTarget ? nameProblem(renameTarget.label, groupOfTag(renameTarget.id), renameTarget.id, renameTarget.was.label) : null);
  let addProblem = $derived(addTarget ? nameProblem(newLabel, addTarget) : null);
  let groupProblem = $derived(!newGroupName.trim() && triedBlank ? m.name_needed() : null);

  /* Latched: the mirror re-arms `ready` on a journal re-open, and a reserve
     must not put its placeholder back over settled groups. */
  let tagsRevealed = $state(false);
  $effect.pre(() => {
    if (vocabulary.ready) tagsRevealed = true;
  });
  const tagsEstimate = readReserve('tags');
  const tagsRemember = (px: number) => rememberReserve('tags', px);
</script>

<div class="screen">
  <ScreenHeader title={m.manage_tags()} back="/settings" subtitle={m.tags_intro()} />

  {#snippet groupSection(g: TagGroup)}
    <Disclosure
      class="managed-group"
      data-tag-group={g.key}
      label={g.builtIn ? g.name : `${g.name} · ${m.custom_suffix()}`}
      id={`tag-group-${g.key}`}
      strong
      bind:open={() => openGroups[g.key] ?? !g.builtIn, (next) => (openGroups[g.key] = next)}
    >
      <div class="tag-group-action">
        <button class="btn btn-soft" data-add-tag aria-label={m.tags_add_to_group({ group: g.name })} onclick={() => { addTarget = g.key; newLabel = ''; newIcon = null; triedBlank = false; }}>
          <Icon name="plus" size={20} /><span>{m.tags_new_tag()}</span>
        </button>
      </div>
      <div class="managed-tags">
        {#each g.tags as tg, i (tg.id)}
          <div transition:collapse class="rows-divide managed-tag" class:is-hidden={tg.hidden}>
            <span class="managed-label" data-managed-tag-label={tg.id}>{@html tagIconSvg(tagIconOf(tg), 18)}{tg.label}</span>
            {#if tg.hidden}<span class="muted small" transition:discloseWidth>{m.tags_hidden()}</span>{/if}
            <span class="managed-actions">
              <button class="icon-btn" data-up aria-label={m.tags_move_up({ label: tg.label })} disabled={i === 0}
                onclick={() => moveUp(g, i)}>
                <Icon name="chevronLeft" size={16} />
              </button>
              <button class="icon-btn" aria-label={tg.builtIn ? m.tags_rename_aria({ label: tg.label }) : m.tags_edit_aria({ label: tg.label })}
                data-edit-tag={tg.id}
                onclick={() => (triedBlank = false, renameTarget = { id: tg.id, label: tg.label, builtIn: tg.builtIn, icon: tg.icon ?? null, was: { label: tg.label, icon: tg.icon ?? null } })}>
                <Icon name="pencil" size={16} />
              </button>
              {#if tg.builtIn}
                <button class="icon-btn" data-tag-hide={tg.id} aria-label={tg.hidden ? m.tags_show_aria({ label: tg.label }) : m.tags_hide_aria({ label: tg.label })}
                  onclick={() => attempt(() => journal.tags.setTagHidden(tg.id, !tg.hidden), m.write_failed())}>
                  <Icon name={tg.hidden ? 'eye' : 'eyeOff'} size={16} />
                </button>
              {:else}
                <button class="icon-btn" data-del aria-label={m.tags_delete_aria({ label: tg.label })}
                  onclick={() => record.askToDelete({ id: tg.id, label: tg.label })}>
                  <Icon name="trash" size={16} />
                </button>
              {/if}
            </span>
          </div>
        {/each}
      </div>
    </Disclosure>
  {/snippet}

  <!-- Your own groups and the way to make one come before the built-in
       catalogue: five built-in groups carry 28 tags
       between them, and both a custom group and the button that creates one
       used to sit under all of it. -->
  <button class="btn btn-soft" data-new-tag-group onclick={() => { groupSheet = true; newGroupName = ''; triedBlank = false; }}>
    <Icon name="plus" size={20} /><span>{m.tags_new_group()}</span>
  </button>

  <!-- Held at last visit's height and faded in once the vocabulary mirror answers. Every
       built-in group is reconciled on every boot (ADR-0004), so this is never legitimately
       empty, but a cold navigation straight here reads the mirror empty for a few frames.
       The outer box carries the first heading's 16px while the placeholder stands: the
       button above is inline-level, so that margin adds to the button's 20 rather than
       collapsing into it. -->
  <div style:margin-top={tagsRevealed ? null : 'var(--space-4)'}>
    <ReadReserve ready={tagsRevealed} estimate={tagsEstimate} onrest={tagsRemember}>
      {#each customGroups as g (g.key)}{@render groupSection(g)}{/each}
      <SectionHeading text={m.default_title()} />
      {#each builtInGroups as g (g.key)}{@render groupSection(g)}{/each}
    </ReadReserve>
  </div>

  <Sheet busy={sheetWrite.busy} open={renameTarget !== null} title={renameTarget?.builtIn === false ? m.tags_edit_sheet() : m.tags_rename_sheet()} onClose={() => (renameTarget = null)}>
    {#if renameTarget}
      <h3>{renameTarget.builtIn ? m.tags_rename_sheet() : m.tags_edit_sheet()}</h3>
      <Field label={m.tags_rename_sheet()} id="rename-input" hidden>
        {#snippet children(id)}
          <input autocomplete={journalTextAutocomplete()} class="input" {id} name="rename-input" aria-invalid={renameProblem !== null} aria-describedby={renameProblem ? 'rename-tag-problem' : undefined} bind:value={renameTarget!.label} />
        {/snippet}
      </Field>
      <FieldProblem id="rename-tag-problem" text={renameProblem} />
      {#if !renameTarget.builtIn}
        <TagIconChoice name="edit-tag-icon" bind:value={renameTarget.icon} />
      {/if}
      <button
        class="btn btn-primary"
        data-save-tag
        disabled={sheetWrite.busy}
        onclick={() => {
          const { id, builtIn, icon, was } = renameTarget!;
          const label = renameTarget!.label.trim();
          if (!label) triedBlank = true;
          if (!label || renameProblem) return;
          const changedLabel = label !== was.label ? label : undefined;
          const changedIcon = !builtIn && icon !== was.icon ? icon : undefined;
          let write = null;
          if (builtIn && changedLabel) {
            write = () => journal.tags.renameTag(id, changedLabel);
          } else if (changedLabel !== undefined || changedIcon !== undefined) {
            write = () => journal.tags.editOwnTag(id, { label: changedLabel, icon: changedIcon });
          }
          saveFromSheet(write, () => (renameTarget = null));
        }}><span>{m.save()}</span></button
      >
    {/if}
  </Sheet>

  <RecordSheet
    {record}
    handle="tag"
    confirm={{
      title: m.tags_delete_sheet(),
      question: (tag) => m.tags_delete_q({ label: tag.label }),
      hint: () => m.tags_delete_hint(),
      confirmLabel: m.tags_delete_confirm(),
      cancelLabel: m.keep_it()
    }}
  />

  <Sheet busy={sheetWrite.busy} open={addTarget !== null} title={m.tags_new_tag()} onClose={() => (addTarget = null)}>
    {#if addTarget}
      <h3>{m.tags_new_tag()}</h3>
      <Field label={m.tags_new_tag()} id="newtag-input" hidden>
        {#snippet children(id)}
          <input autocomplete={journalTextAutocomplete()} class="input" {id} name="newtag-input" placeholder={m.tags_tag_placeholder()} aria-invalid={addProblem !== null} aria-describedby={addProblem ? 'new-tag-problem' : undefined} bind:value={newLabel} />
        {/snippet}
      </Field>
      <FieldProblem id="new-tag-problem" text={addProblem} />
      <TagIconChoice name="new-tag-icon" bind:value={newIcon} />
      <button
        class="btn btn-primary"
        data-save-new-tag
        disabled={sheetWrite.busy}
        onclick={() => {
          const group = addTarget!;
          const label = newLabel.trim();
          const icon = newIcon;
          if (!label) triedBlank = true;
          if (!label || addProblem) return;
          saveFromSheet(() => journal.tags.addTag(group, label, icon), () => (addTarget = null));
        }}><span>{m.tags_add_tag()}</span></button
      >
    {/if}
  </Sheet>

  <Sheet busy={sheetWrite.busy} bind:open={groupSheet} title={m.tags_new_group()}>
    <h3>{m.tags_new_group()}</h3>
    <Field label={m.tags_new_group()} id="newgroup-input" hidden>
      {#snippet children(id)}
        <input autocomplete={journalTextAutocomplete()} class="input" {id} name="newgroup-input" placeholder={m.tags_group_placeholder()} aria-invalid={groupProblem !== null} aria-describedby={groupProblem ? 'new-group-problem' : undefined} bind:value={newGroupName} />
      {/snippet}
    </Field>
    <FieldProblem id="new-group-problem" text={groupProblem} />
    <button
      class="btn btn-primary"
      data-save-new-tag-group
      disabled={sheetWrite.busy}
      onclick={() => {
        const name = newGroupName.trim();
        if (!name) {
          triedBlank = true;
          return;
        }
        saveFromSheet(() => journal.tags.addGroup(name), () => (groupSheet = false));
      }}><span>{m.tags_add_group()}</span></button
    >
  </Sheet>
</div>

<style>
  .tag-group-action {
    margin: 0 0 var(--space-2);
  }
  .managed-label :global(.tag-icon) {
    flex: none;
    margin-right: var(--space-2);
    vertical-align: -3px;
    color: var(--text-2);
  }
</style>
