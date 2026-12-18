<script lang="ts">
  /* The bundled directory, on the surface kit.

     Reference data, not the journal's: the list is compiled in, so nothing
     loads and nothing can be empty. Only the remembered country is waited
     for. What changes here is the container - a grey letterspaced label above a `.list-group` becomes
     the kit's heading above a list card, and each region takes its own
     stripe of the flag so the two groups read as two areas rather than as
     one long column.

     The rows stay presentational and keep growing to fit four stacked
     things. They are written out rather than `<ListRow static>`
     because the row and its text each carry a class of this screen's own -
     scoped styles that a component boundary would not reach - and because
     the third thing in the text is a pair of links, not a subtitle. */
  import Segmented from '#lib/components/Segmented.svelte';
  import { m } from '#lib/paraglide/messages.js';
  import Icon from '#lib/components/Icon.svelte';
  import ScreenHeader from '#lib/components/ScreenHeader.svelte';
  import ListCard from '#lib/components/kit/ListCard.svelte';
  import ListRow from '#lib/components/kit/ListRow.svelte';
  import SectionHeading from '#lib/components/kit/SectionHeading.svelte';
  import { activeFlag } from '#lib/theme/activeFlag.svelte.ts';
  import { roleAt } from '#lib/theme/roles.ts';
  import { fmtDay } from '#lib/data/dates.ts';
  import { epochDayFromDateInputValue } from '#lib/data/epochDay.ts';
  import { RESOURCES_REVIEWED_ON, resourcesFor, type ResourceRegion } from '#lib/resources/directory.ts';
  import { crossfade, resize, unpinLeaving } from '#lib/motion/reveal.ts';
  import { crossfadeDuration, fadeOnly } from '#lib/motion/tokens.ts';
  import { telUri } from '#lib/resources/comfortAction.ts';
  import { resourceDescription, resourceHours } from '#lib/resources/labels.ts';
  import { openingRegion } from '#lib/resources/region.ts';
  import { preferencesAttached, prefs } from '#lib/data/prefs/store.svelte.ts';
  import { getLocale } from '#lib/paraglide/runtime.js';

  const GROUPS: { region: ResourceRegion; title: () => string }[] = [
    { region: 'pl', title: m.resources_group_pl },
    { region: 'int', title: m.resources_group_int }
  ];

  /* One country at a time. The switch used to jump down one long page, so each country's
     name was written twice - on the switch and again as the heading it jumped to - and the
     list ran as one column of identical cards. Within a country, the ways to talk to
     someone come first and the things to read after, each in its own shape: a helpline is a
     number to call and when it is answered, a site is a link.

     It opens on the country last picked here, and before any pick on the one that matches the
     app's language. The switch keeps both one tap away, so neither a Polish speaker abroad nor
     an English speaker in Poland is more than that from the other list. The pick is a
     preference, and on a cold navigation straight here the screen paints before SQLite opens
     (about 170ms), so the body waits for it and fades in rather than showing the language's
     list and then swapping it. */
  /* The pick made on this visit: the switch answers at once, whatever the preference write is doing. */
  let picked = $state<ResourceRegion | null>(null);
  let region = $derived<ResourceRegion>(picked ?? openingRegion(prefs.resourcesRegion, getLocale()));
  let talk = $derived(resourcesFor(region).filter((resource) => resource.kind !== 'info'));
  let read = $derived(resourcesFor(region).filter((resource) => resource.kind === 'info'));
  /* A country switched back to within its fade is the same list resumed (unpinLeaving). */
  const panelIn = (node: Element) => {
    unpinLeaving(node);
    return fadeOnly(crossfadeDuration());
  };

  /* The host alone, which is what a person recognizes and what fits a phone
     column. The full address is still where the link goes. */
  const shownUrl = (url: string) => new URL(url).host.replace(/^www\./, '');

  /* Nothing here reacts to anything: the date is a module constant and the
     locale is fixed for the life of the page, so this is a plain const. */
  const reviewedEpochDay = epochDayFromDateInputValue(RESOURCES_REVIEWED_ON);
  const reviewedOn =
    reviewedEpochDay == null
      ? RESOURCES_REVIEWED_ON
      : fmtDay(reviewedEpochDay, { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<div class="screen">
  <ScreenHeader title={m.resources_title()} back="/more" />

  {#if preferencesAttached()}
    <div in:panelIn>
      <Segmented
        name={m.resources_jump_label()}
        options={GROUPS.map((group) => ({ value: group.region, label: group.title() }))}
        value={region}
        onChange={(value) => {
          picked = value as ResourceRegion;
          prefs.resourcesRegion = picked;
        }}
        key="resource-groups"
      />

      <!-- One slot the two countries travel through: `resize` on the box,
           `crossfade` on the list leaving it (the wear screen's pairing). -->
      <div use:resize>
        {#key region}
          <div class="resource-panel" data-resource-region={region} in:panelIn out:crossfade>
            {#if talk.length}
              <SectionHeading text={m.resources_talk()} />
              <ListCard role={roleAt(activeFlag.roles, 0)}>
                {#each talk as resource (resource.key)}
                  <div class="kit-row is-static resource-row" data-resource={resource.key}>
                    <span class="kit-row-text resource-text">
                      <span class="kit-row-title">{resource.name}</span>
                      <span class="kit-row-sub">{resourceDescription(resource.key)}</span>
                      {#if resource.phone && resourceHours(resource.key)}
                        <span class="resource-hours">{resourceHours(resource.key)}</span>
                      {/if}
                      {#if resource.phone}
                        <!-- The number is the one thing to press, at full width.
                             No icon: icons.ts has no phone glyph, and a number
                             reads as a number. -->
                        <a class="btn btn-soft resource-call" href={telUri(resource.phone)} aria-label={m.resources_call({ name: resource.name, phone: resource.phone })}>
                          {resource.phone}
                        </a>
                      {/if}
                      {#if resource.url}
                        <!-- target="_blank" is load-bearing: without it the app
                             itself would navigate to the third party. -->
                        <a class="btn-ghost resource-site" href={resource.url} target="_blank" rel="noreferrer"
                          aria-label={m.resources_open({ name: resource.name, domain: shownUrl(resource.url) })}>
                          <span>{shownUrl(resource.url)}</span>
                          <Icon name="external" size={16} />
                        </a>
                      {/if}
                    </span>
                  </div>
                {/each}
              </ListCard>
            {/if}

            {#if read.length}
              <SectionHeading text={m.resources_read()} />
              <ListCard role={roleAt(activeFlag.roles, 1)}>
                {#each read as resource (resource.key)}
                  <ListRow
                    key={`resource-${resource.key}`}
                    data-resource={resource.key}
                    title={resource.name}
                    subtitle={resourceDescription(resource.key)}
                    href={resource.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={resource.url ? m.resources_open({ name: resource.name, domain: shownUrl(resource.url) }) : undefined}
                    chevron={false}
                    trailing={external}
                  />
                {/each}
              </ListCard>
            {/if}
          </div>
        {/key}
      </div>

      {#snippet external()}<Icon name="external" size={20} />{/snippet}

      <p class="muted small">{m.resources_reviewed({ date: reviewedOn })}</p>
      <p class="muted small">{m.resources_leaving()}</p>
    </div>
  {/if}
</div>

<style>
  .resource-row {
    align-items: flex-start;
    padding-top: var(--space-4);
    padding-bottom: var(--space-4);
  }

  /* Name, what it is, when it is answered, then the ways in: each its own
     band, so the name never reads as the first line of its description. */
  .resource-text {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .resource-hours {
    font-size: var(--text-sm);
    color: var(--text-2);
  }

  .resource-call {
    margin-top: var(--space-2);
    width: 100%;
    font-variant-numeric: tabular-nums;
  }

  /* The site, quieter than the number: a text action with its own target height, not a
     second button competing with the call. The look is .btn-ghost's, and the external arrow
     after the words takes the same ink. */
  .resource-site {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    align-self: flex-start;
    min-height: var(--touch-target);
    font-size: var(--text-sm);
  }
</style>
