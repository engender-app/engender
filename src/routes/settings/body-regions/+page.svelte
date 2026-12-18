<script lang="ts">
  import { journalTextAutocomplete } from '#lib/platform.ts';
  import Disclosure from '#lib/components/kit/Disclosure.svelte';
  import ReadReserve from '#lib/components/kit/ReadReserve.svelte';
  import { readReserve, rememberReserve } from '#lib/data/homeReserve.ts';
  import { m } from '#lib/paraglide/messages.js';
  import { journal } from '#lib/data/live/journal.svelte.ts';
  import { vocabulary } from '#lib/data/vocabulary/vocabulary.ts';
  import Icon from '#lib/components/Icon.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import Sheet from '#lib/components/Sheet.svelte';
  import Field from '#lib/components/kit/Field.svelte';
  import FieldProblem from '#lib/components/kit/FieldProblem.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { discloseWidth } from '#lib/motion/reveal.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { attempt, writer } from '#lib/stores/attempt.svelte.ts';

  let builtIns = $derived(vocabulary.bodyRegions.filter((r) => r.builtIn));
  let customs = $derived(vocabulary.bodyRegions.filter((r) => !r.builtIn));

  let addOpen = $state(false);
  let newName = $state('');

  /* A custom region carries the same hide control the built-ins have, plus a rename, since
     a typo in one otherwise sat in every picker for good. A built-in keeps the catalogue's
     name. */
  let renameTarget = $state<{ id: string; name: string } | null>(null);
  /* Open on arrival, so the regions are there to read. */
  let builtinOpen = $state(true);

  /* Both sheets close once their write lands, and stay open with a toast when it does not. */
  const renaming = writer();
  const adding = writer();
  async function rename() {
    const target = renameTarget;
    const name = target?.name.trim();
    if (!target || !name) return;
    if (!(await renaming.run(() => journal.bodyRegions.renameCustomRegion(target.id, name), m.write_failed()))) return;
    renameTarget = null;
    toast(m.body_regions_renamed({ region: name }));
  }

  /* Save on a blank name says so under the field instead of closing the sheet on nothing. */
  /* aria-invalid is set by hand rather than through Field's `touched`: Save can be pressed in a
     field that was never left. */
  let triedBlank = $state(false);
  async function add() {
    const name = newName.trim();
    if (!name) {
      triedBlank = true;
      return;
    }
    if (!(await adding.run(() => journal.bodyRegions.addCustomRegion(name), m.write_failed()))) return;
    addOpen = false;
    toast(m.saved(), { kind: 'record-saved' });
  }

  /* Latched: the mirror re-arms `ready` on a journal re-open, and a reserve
     must not put its placeholder back over settled lists. */
  let listsRevealed = $state(false);
  $effect.pre(() => {
    if (vocabulary.ready) listsRevealed = true;
  });
  const listsEstimate = readReserve('body-regions');
  const listsRemember = (px: number) => rememberReserve('body-regions', px);
</script>

<div class="screen">
  <ScreenHeader title={m.body_regions_group()} back="/settings" subtitle={m.body_regions_intro()} />

  <!-- Custom before built-in, and the add button with it: the same order other reference-area screens take, for the same
       reason - ten built-in regions stood between arriving here and adding
       the one region a person came to name. -->
  <SectionHeading text={m.body_regions_custom_heading()} />

  <button
    class="btn btn-soft"
    data-add-region
    onclick={() => {
      addOpen = true;
      newName = '';
      triedBlank = false;
    }}
  >
    <Icon name="plus" size={20} /><span>{m.body_regions_add()}</span>
  </button>

  <!-- Gated on the vocabulary mirror: a cold open paints before it fills, so the lists cut
       in at full opacity when it did. Held at last visit's height, faded in. -->
  <ReadReserve ready={listsRevealed} estimate={listsEstimate} onrest={listsRemember}>
    <div class="managed-tags">
      {#each customs as r (r.id)}
        <div class="rows-divide managed-tag" class:is-hidden={r.hidden}>
          <span class="managed-label" data-region-label={r.id}>{r.name}</span>
          {#if r.hidden}<span class="muted small" transition:discloseWidth>{m.body_regions_hidden()}</span>{/if}
          <span class="managed-actions">
            <button
              class="icon-btn"
              data-region-rename={r.id}
              aria-label={m.body_regions_rename_aria({ region: r.name })}
              onclick={() => (renameTarget = { id: r.id, name: r.name })}
            >
              <Icon name="pencil" size={16} />
            </button>
            <button
              class="icon-btn"
              data-region-hide={r.id}
              aria-label={r.hidden ? m.body_regions_show_aria({ region: r.name }) : m.body_regions_hide_aria({ region: r.name })}
              onclick={() => attempt(() => journal.bodyRegions.setRegionHidden(r.id, !r.hidden), m.write_failed())}
            >
              <Icon name={r.hidden ? 'eye' : 'eyeOff'} size={16} />
            </button>
          </span>
        </div>
      {/each}
    </div>

    <Disclosure class="managed-group" label={m.default_title()} id="body-regions-builtin" strong bind:open={builtinOpen}>
      <div class="managed-tags">
        {#each builtIns as r (r.id)}
          <div class="rows-divide managed-tag" class:is-hidden={r.hidden}>
            <span class="managed-label">{r.name}</span>
            {#if r.hidden}<span class="muted small" transition:discloseWidth>{m.body_regions_hidden()}</span>{/if}
            <span class="managed-actions">
              <button
                class="icon-btn"
                data-region-hide={r.id}
                aria-label={r.hidden ? m.body_regions_show_aria({ region: r.name }) : m.body_regions_hide_aria({ region: r.name })}
                onclick={() => attempt(() => journal.bodyRegions.setRegionHidden(r.id, !r.hidden), m.write_failed())}
              >
                <Icon name={r.hidden ? 'eye' : 'eyeOff'} size={16} />
              </button>
            </span>
          </div>
        {/each}
      </div>
    </Disclosure>
  </ReadReserve>

  <Sheet busy={adding.busy} bind:open={addOpen} title={m.body_regions_new_sheet()}>
    <h3>{m.body_regions_new_sheet()}</h3>
    <Field label={m.body_regions_new_sheet()} id="new-region-input" hidden>
      {#snippet children(id)}
        <input autocomplete={journalTextAutocomplete()} class="input" {id} name="new-region-input" aria-invalid={triedBlank && !newName.trim()} aria-describedby={triedBlank && !newName.trim() ? 'new-region-problem' : undefined} bind:value={newName} />
      {/snippet}
    </Field>
    <FieldProblem id="new-region-problem" text={triedBlank && !newName.trim() ? m.name_needed() : null} />
    <button class="btn btn-primary" disabled={adding.busy} onclick={add}><span>{m.save()}</span></button>
  </Sheet>

  <Sheet busy={renaming.busy} open={renameTarget !== null} title={m.body_regions_rename_sheet()} onClose={() => (renameTarget = null)}>
    {#if renameTarget}
      <h3>{m.body_regions_rename_sheet()}</h3>
      <Field label={m.body_regions_rename_sheet()} id="rename-region-input" hidden>
        {#snippet children(id)}
          <input autocomplete={journalTextAutocomplete()} class="input" {id} name="rename-region-input" bind:value={renameTarget!.name} />
        {/snippet}
      </Field>
      <button class="btn btn-primary" data-save-region-name disabled={!renameTarget.name.trim() || renaming.busy} onclick={rename}>
        <span>{m.save()}</span>
      </button>
    {/if}
  </Sheet>
</div>
