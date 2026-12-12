<script lang="ts">
  import { tick } from 'svelte';
  import type { TransitionConfig } from 'svelte/transition';
  import { m } from '$lib/paraglide/messages';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import { tagIconOf, tagIconSvg } from './tagIcons';
  import { familyPicked, finerOf, tapFamily, toggleTag } from '$lib/data/vocabulary/emotionFamilies';
  import { addTargets, findInGroups, nameShown, recentTags, showsFind } from '$lib/data/tagFind';
  import { findSameName } from '$lib/data/journal/names';
  import { journal, liveQuery } from '$lib/data/live/journal.svelte';
  import { vocabulary } from '$lib/data/vocabulary/vocabulary';
  import { attempt } from '$lib/stores/attempt.svelte';
  import { toast } from '$lib/stores/toasts.svelte';
  import { discloseOrFade, resize } from '$lib/motion/reveal';
  import { measureCells, pinnedOut, travelCells } from '$lib/motion/narrow';
  import { crossfadeDuration, EASE_OUT, fadeOnly, isReducedMotion, motionDistance, motionDuration, NIL_OPACITY } from '$lib/motion/tokens';
  import type { Tag, TagGroup } from '$lib/data/types';

  let {
    groups,
    selected,
    emotionFamilies = false,
    find = false,
    onChange
  }: {
    groups: TagGroup[];
    selected: string[];
    emotionFamilies?: boolean;
    /** The entry editor's picker: a Find or add action on the first heading line, and with
        more than twelve chips a row of recently used tags. */
    find?: boolean;
    onChange: (next: string[]) => void;
  } = $props();

  // Only dysphoria type tags have a description and an info button.
  let infoTag = $state<Tag | null>(null);

  /* The family whose finer words are open. A closed family shows a
     count when any of its finer words are picked. */
  let open = $state<string | null>(null);
  let switching = $state(false);

  /* Find or add (ticket 07). The field takes the first heading line's place; typing narrows
     every group, and a name no shown tag carries can be added in place. */
  let finding = $state(false);
  let query = $state('');
  let choosing = $state(false);
  let problem = $state<string | null>(null);
  let box = $state<HTMLInputElement>();
  let openButton = $state<HTMLButtonElement>();
  let picker = $state<HTMLElement>();

  const typed = $derived(query.trim());
  const long = $derived(find && showsFind(groups, emotionFamilies));
  const recentRead = liveQuery((j) => (find ? j.tags.recentTagIds(12) : Promise.resolve([])));
  const recent = $derived(long ? recentTags(recentRead.value ?? [], groups) : []);
  const shownGroups = $derived(typed ? findInGroups(groups, typed) : groups);
  const targets = $derived(find ? addTargets(vocabulary.tagGroups) : []);
  const offersAdd = $derived(finding && typed !== '' && targets.length > 0 && !nameShown(groups, typed));
  /* The first heading line names Recent when that row leads, otherwise the first group. */
  const lineNames = $derived(recent.length > 0 ? 'recent' : groups[0]?.key);
  const lineName = $derived(recent.length > 0 ? m.tags_recent() : (groups[0]?.name ?? ''));

  type Item = { tag: Tag; family: boolean; finer: Tag[]; inFamily: boolean };

  /** A group's chips. Unfiltered, an emotion family stands for its finer words, which open
      in its tray; filtered, every matching tag is a chip of its own, finer words included,
      so "lon" finds lonely under sad. */
  function itemsOf(g: TagGroup): Item[] {
    if (typed || !emotionFamilies || g.key !== 'emotions') {
      return g.tags.map((tag) => ({ tag, family: false, finer: [], inFamily: !!typed }));
    }
    const filed = new Set<string>();
    const families: Item[] = [];
    for (const t of g.tags) {
      const finer = finerOf(t.id);
      if (finer.length === 0) continue;
      const words = g.tags.filter((tag) => finer.includes(tag.id));
      families.push({ tag: t, family: true, finer: words, inFamily: false });
      for (const w of words) filed.add(w.id);
      filed.add(t.id);
    }
    return [...families, ...g.tags.filter((t) => !filed.has(t.id)).map((tag) => ({ tag, family: false, finer: [], inFamily: false }))];
  }

  function toggle(id: string, finer: boolean) {
    const next = toggleTag(selected, id, finer);
    if (open && !familyPicked(next, open)) open = null;
    onChange(next);
  }

  /** A chip outside the families row - in Recent or among the found tags. A picked family
      goes with its finer words, as the families row's own third tap does. */
  function toggleFlat(id: string) {
    if (finerOf(id).length > 0 && familyPicked(selected, id)) {
      const gone = new Set([id, ...finerOf(id)]);
      if (open === id) open = null;
      onChange(selected.filter((x) => !gone.has(x)));
      return;
    }
    toggle(id, true);
  }

  function tapOn(family: string) {
    const next = tapFamily({ selected, open }, family);
    switching = open !== null && next.open !== null;
    open = next.open;
    if (next.selected !== selected) onChange(next.selected);
  }

  async function openFind() {
    finding = true;
    await tick();
    box?.focus();
  }

  async function closeFind() {
    finding = false;
    query = '';
    choosing = false;
    problem = null;
    await tick();
    openButton?.focus();
  }

  function clearOrClose() {
    if (query) {
      query = '';
      box?.focus();
    } else void closeFind();
  }

  function startAdd() {
    if (targets.length === 1) void addTo(targets[0]);
    else choosing = true;
  }

  /** Settings' rules for a new tag: trimmed, named, and one name per group, hidden
      built-ins counted. The tag is picked on the draft and the field clears for the next. */
  async function addTo(target: TagGroup) {
    const label = typed;
    const taken = findSameName(target.tags, label, (t) => t.label);
    if (taken) {
      problem = m.tags_name_taken({ name: taken.label });
      return;
    }
    let made: Tag | undefined;
    const done = await attempt(async () => {
      made = await journal.tags.addTag(target.key, label, null);
    }, m.write_failed());
    if (!done || !made) return;
    onChange([...selected, made.id]);
    query = '';
    choosing = false;
    problem = null;
    toast(m.tags_added_to({ label, group: target.name }), { kind: 'record-saved' });
    box?.focus();
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      clearOrClose();
    } else if (event.key === 'Enter' && offersAdd && !choosing) {
      event.preventDefault();
      startAdd();
    }
  }

  /* Every chip, name and row the picker draws carries a key, and when what it draws
     changes, whatever stays travels from where it stood (narrow.ts, the photo grid's
     narrowing). Measured before Svelte touches the DOM and walked after, in the same flush,
     so no frame paints a chip at its new place first. The tray's own opening is not in the
     key: it moves what is under it frame by frame already. */
  const layout = $derived(
    find
      ? JSON.stringify([finding, typed, choosing, offersAdd, recent.map((t) => t.id), shownGroups.map((g) => [g.key, g.tags.map((t) => t.id)])])
      : ''
  );
  let before: ReturnType<typeof measureCells> = [];
  $effect.pre(() => {
    void layout;
    before = measureCells(picker, 'data-find-key');
  });
  $effect(() => {
    void layout;
    travelCells(before, picker, 'data-find-key');
  });

  /** One line of recent tags: the ones that would wrap onto a second line are left out
      whole, so the row is never taller than a chip. Measured again when the width or the
      tags change. */
  function oneLine(node: HTMLElement, _tags: string) {
    const fit = () => {
      const cells = [...node.children] as HTMLElement[];
      for (const cell of cells) cell.hidden = false;
      const top = cells[0]?.offsetTop ?? 0;
      for (const cell of cells) cell.hidden = cell.offsetTop > top;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return { update: fit, destroy: () => observer.disconnect() };
  }

  /* A chip arriving lifts in from a little smaller; under reduced motion it fades. */
  function chipIn(_node: Element): TransitionConfig {
    if (isReducedMotion()) return fadeOnly(crossfadeDuration(), NIL_OPACITY);
    return {
      duration: motionDuration('--dur-fast'),
      easing: EASE_OUT,
      css: (t) => `opacity: ${NIL_OPACITY + (1 - NIL_OPACITY) * t}; transform: scale(${0.94 + 0.06 * t});`
    };
  }

  /* A chip leaving drops out of the flow where it stood and fades there. */
  function chipOut(node: Element): TransitionConfig {
    return pinnedOut(node, { opacityOnly: isReducedMotion() });
  }

  /* The field opens from the right, where Find or add stood, and closes back into it. */
  function fieldIn(_node: Element): TransitionConfig {
    if (isReducedMotion()) return fadeOnly(crossfadeDuration(), NIL_OPACITY);
    return {
      duration: motionDuration('--dur-med'),
      easing: EASE_OUT,
      css: (t) => `clip-path: inset(0 0 0 ${((1 - t) * 100).toFixed(2)}%);`
    };
  }

  function fieldOut(node: Element): TransitionConfig {
    const pinned = pinnedOut(node, { opacityOnly: true });
    const pin = (t: number) => pinned.css!(t, 1 - t).replace(/opacity:[^;]*;/, '');
    if (isReducedMotion()) return { ...pinned, duration: crossfadeDuration() };
    return {
      duration: motionDuration('--dur-med'),
      easing: EASE_OUT,
      css: (t, u) => pin(t) + `clip-path: inset(0 0 0 ${(u * 100).toFixed(2)}%);`
    };
  }

  function trayMotion(node: Element): TransitionConfig {
    return discloseOrFade(node);
  }

  function wordsIn(_node: Element, { switching }: { switching: boolean }): TransitionConfig {
    const reduced = isReducedMotion();
    if (reduced && !switching) return { duration: 0 };
    const duration = reduced ? crossfadeDuration() : motionDuration('--dur-fast');
    const distance = reduced ? 0 : motionDistance('--motion-distance-sm');
    const outgoing = switching ? crossfadeDuration() : 0;
    const total = outgoing + duration;
    return {
      duration: total,
      css: (t) => {
        // Wait for the outgoing fade within the same frame clock.
        const progress = EASE_OUT(Math.max(0, (t * total - outgoing) / duration));
        return `opacity: ${progress};` + (reduced ? '' : `transform: translateY(${(1 - progress) * distance}px);`);
      }
    };
  }
</script>

{#snippet chip(t: Tag, finer = false, flat = false)}
  <button
    class="tag-chip"
    class:is-selected={flat && finerOf(t.id).length > 0 ? familyPicked(selected, t.id) : selected.includes(t.id)}
    aria-pressed={flat && finerOf(t.id).length > 0 ? familyPicked(selected, t.id) : selected.includes(t.id)}
    data-tag={t.id}
    onclick={() => (flat ? toggleFlat(t.id) : toggle(t.id, finer))}
  >
    {@html tagIconSvg(tagIconOf(t))}{t.label}
  </button>
{/snippet}

{#snippet pill(t: Tag, flat = false)}
  {#if t.description}
    <span class="tag-chip-wrap">
      {@render chip(t, false, flat)}
      <button class="icon-btn tag-info-btn" data-tag-info={t.id} aria-label={m.tag_info_aria({ label: t.label })} onclick={() => (infoTag = t)}>
        <Icon name="info" size={14} />
      </button>
    </span>
  {:else}
    {@render chip(t, false, flat)}
  {/if}
{/snippet}

{#snippet familyChip(g: TagGroup, f: Item)}
  {@const inside = f.finer.filter((w) => selected.includes(w.id)).length}
  {@const picked = f.finer.length > 0 ? familyPicked(selected, f.tag.id) : selected.includes(f.tag.id)}
  <button
    class="tag-chip"
    class:is-selected={picked}
    class:is-open={open === f.tag.id}
    aria-pressed={picked}
    aria-expanded={f.finer.length > 0 ? open === f.tag.id : undefined}
    aria-controls={open === f.tag.id ? `family-${g.key}` : undefined}
    data-tag={f.tag.id}
    data-family={f.tag.id}
    onclick={() => (f.finer.length > 0 ? tapOn(f.tag.id) : toggle(f.tag.id, false))}
  >
    {@html tagIconSvg(tagIconOf(f.tag))}{f.tag.label}{#if inside > 0}<span class="tag-count" aria-hidden="true">{inside}</span><span class="visually-hidden">{m.tag_family_picked_inside({ count: String(inside) })}</span>{/if}
    {#if f.finer.length > 0}
      <span class="family-chevron"><Icon name="chevronDown" size={14} /></span>
    {/if}
  </button>
{/snippet}

{#snippet row(g: TagGroup)}
  {@const items = itemsOf(g)}
  <!-- Wrap chips so each group fits on a narrow screen. -->
  <div class="tag-row" role="group" aria-label={m.tags_group_aria({ group: g.name })}>
    {#each items as item (item.tag.id)}
      <span class="tag-cell" data-find-key={`g:${g.key}:${item.tag.id}`} in:chipIn out:chipOut>
        {#if item.family}
          {@render familyChip(g, item)}
        {:else}
          {@render pill(item.tag, item.inFamily)}
        {/if}
      </span>
    {/each}
  </div>
  {@const families = items.filter((i) => i.family)}
  {#if families.length > 0}
    {@const openFamily = families.find((f) => f.tag.id === open && f.finer.length > 0)}
    {#if openFamily}
      <div class="family-tray" id={`family-${g.key}`} transition:trayMotion>
        <div class="family-words-frame" use:resize>
          {#key openFamily.tag.id}
            <div
              class="tag-row family-words"
              role="group"
              aria-label={openFamily.tag.label}
              in:wordsIn|global={{ switching }}
              out:pinnedOut={{ opacityOnly: true }}
            >
              {#each openFamily.finer as t (t.id)}
                {@render chip(t, true)}
              {/each}
            </div>
          {/key}
        </div>
      </div>
    {/if}
  {/if}
{/snippet}

<div class="tag-picker" class:is-finding={finding} bind:this={picker} use:resize>
  {#if find}
    <div class="tag-find-line">
      {#if finding}
        <div class="search-box tag-find" data-tag-find in:fieldIn out:fieldOut>
          <Icon name="search" size={20} />
          <input
            class="search-input"
            bind:this={box}
            bind:value={query}
            type="search"
            enterkeyhint="done"
            placeholder={m.tags_find()}
            aria-label={m.tags_find()}
            autocomplete="off"
            oninput={() => (problem = null)}
            onkeydown={onKey}
          />
          <button class="field-search-clear press" data-tag-find-clear aria-label={query ? m.hub_search_clear() : m.close()} onclick={clearOrClose}>
            <Icon name="x" size={20} />
          </button>
        </div>
      {:else}
        <span class="tag-group-name" data-find-key={`n:${lineNames}`}>{lineName}</span>
        <button
          class="btn-ghost kit-heading-action tag-find-action"
          data-tag-find-open
          bind:this={openButton}
          out:pinnedOut={{ opacityOnly: true }}
          in:chipIn
          onclick={openFind}
        >
          <Icon name="search" size={18} />{m.tags_find_open()}
        </button>
      {/if}
    </div>
  {/if}

  {#if recent.length > 0 && !typed}
    <div class="tag-group" data-tag-group="recent" data-tag-recent in:chipIn out:chipOut>
      {#if finding}<span class="tag-group-name" data-find-key="n:recent">{m.tags_recent()}</span>{/if}
      <div class="tag-row" role="group" aria-label={m.tags_recent()} use:oneLine={recent.map((t) => t.id).join()}>
        {#each recent as t (t.id)}
          <span class="tag-cell" data-find-key={`r:${t.id}`} in:chipIn out:chipOut>{@render pill(t, true)}</span>
        {/each}
      </div>
    </div>
  {/if}

  {#each shownGroups as g, i (g.key)}
    <div class="tag-group" data-tag-group={g.key} in:chipIn out:chipOut>
      {#if !find || finding || i > 0 || lineNames !== g.key || typed}
        <span class="tag-group-name" data-find-key={`n:${g.key}`}>{g.name}</span>
      {/if}
      {@render row(g)}
    </div>
  {/each}

  {#if offersAdd}
    <div class="tag-group tag-add" data-tag-add in:chipIn out:chipOut>
      {#if !choosing}
        <div class="tag-row" in:chipIn out:chipOut>
          <span class="tag-cell" data-find-key="add">
            <button class="tag-chip tag-add-chip" data-tag-add-start onclick={startAdd}><Icon name="plus" size={16} />{m.tags_add_named({ label: typed })}</button>
          </span>
        </div>
      {:else}
        <div in:chipIn out:chipOut>
          <span class="tag-group-name" data-find-key="n:add">{m.tags_add_named_to({ label: typed })}</span>
          <div class="tag-row" role="group" aria-label={m.tags_add_named_to({ label: typed })}>
            {#each targets as target (target.key)}
              <button class="tag-chip tag-add-chip" data-add-to={target.key} onclick={() => addTo(target)}><Icon name="plus" size={16} />{target.name}</button>
            {/each}
          </div>
        </div>
      {/if}
      {#if problem}<p class="field-problem tag-add-problem" role="alert">{problem}</p>{/if}
    </div>
  {/if}
</div>

<Sheet open={infoTag !== null} title={infoTag?.label ?? ''} onClose={() => (infoTag = null)}>
  {#if infoTag}
    <h3>{infoTag.label}</h3>
    <p class="muted small">{infoTag.description}</p>
  {/if}
</Sheet>

<style>
  /* The pinned chips and rows leaving (narrow.ts pinnedOut) are placed against this box. */
  .tag-picker {
    position: relative;
  }
  /* A chip's cell is a box of its own so it can travel and leave; it is as wide as its chip. */
  .tag-cell {
    display: inline-flex;
    max-width: 100%;
  }
  /* Set by oneLine on a recent chip that would wrap: inline-flex would otherwise show it. */
  .tag-picker :global(.tag-cell[hidden]) {
    display: none;
  }
  /* The first heading line: a group's name, or Recent, with Find or add at its end. The
     action keeps its 48px target but takes no more of the line than the name does, so the
     picker is exactly as tall as it was without it. */
  .tag-find-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: var(--space-2);
  }
  .tag-find-line .tag-group-name {
    margin-bottom: 0;
  }
  .tag-find-action {
    gap: var(--space-1);
    margin-block: calc((1lh - var(--touch-target)) / 2);
    margin-right: calc(-1 * var(--space-3));
    border: 0;
    cursor: pointer;
  }
  .tag-find {
    position: relative;
    z-index: 1;
    flex: 1;
    margin-bottom: var(--space-2);
  }
  .tag-add-chip {
    color: var(--accent-ink);
    font-weight: var(--weight-bold);
  }
  .tag-add-chip :global(.icon) {
    flex: none;
    margin-left: -3px;
  }
  .tag-add-problem {
    margin: var(--space-2) 0 0;
  }
  /* The icon sits left of the label in the chip's own 5px gap, nudged a
     little into the padding so a chip with an icon is not wider at its
     left than one without by the whole icon. Muted until picked. */
  .tag-picker :global(.tag-chip .tag-icon) {
    flex: none;
    margin-left: -3px;
    color: var(--text-2);
    transition: color var(--dur-fast) var(--ease-out);
  }
  .tag-picker :global(.tag-chip.is-selected .tag-icon) {
    color: currentColor;
  }
  .family-chevron {
    display: inline-flex;
    flex: none;
    transition: transform var(--dur-fast) var(--ease-out);
  }
  .tag-chip.is-open .family-chevron {
    transform: rotate(180deg);
  }
  .tag-count {
    margin-left: 1px;
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    font-variant-numeric: tabular-nums;
    color: var(--text-2);
  }
  .tag-chip.is-selected .tag-count {
    color: currentColor;
  }

  /* One tray opens to its own height and resizes when its words change. */
  .family-tray {
    position: relative;
    margin-top: var(--space-3);
    border-radius: var(--r-block);
    border: 1px solid var(--outline);
    background: var(--surface-2);
  }
  .family-words-frame {
    position: relative;
  }
  .family-words {
    padding: var(--space-3);
  }
</style>
