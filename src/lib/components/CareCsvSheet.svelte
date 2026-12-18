<script lang="ts">
  /* Saving one Care area as a plain CSV: the doses, or the lab results. It is the Settings
     plain sheet narrowed to a single area: the same unencrypted-file warning in front, a
     range that is off until asked for, the sentence that says what will be written, and the
     file leaving the way the other exports leave (runExport). Nothing here is a backup, so
     nothing stamps one. */
  import { m } from '#lib/paraglide/messages.js';
  import { runExport } from '#lib/data/archive/backup.ts';
  import type { ArchiveSnapshot } from '#lib/data/journal/archive.ts';
  import { plainAreaSpan, plainScopeCounts, type DoseTermKind, type PlainNaming, type PlainScope } from '#lib/data/archive/plain.ts';
  import { customInclusiveRange, dateInputValueFromEpochDay, epochDayFromDateInputValue, todayEpochDay } from '#lib/data/epochDay.ts';
  import { journal } from '#lib/data/live/journal.svelte.ts';
  import { prefs } from '#lib/data/prefs/store.svelte.ts';
  import { exportFailureMessage } from '#lib/data/vocabulary/archiveErrorLabels.ts';
  import { applicationSiteLabel, injectionSiteLabel, routeLabel, statusLabel, vehicleLabel } from '#lib/data/vocabulary/doseLabels.ts';
  import type { DoseRoute, DoseStatus, InjectionVehicle } from '#lib/data/types.ts';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import Icon from './Icon.svelte';
  import PlainScopePicker from './PlainScopePicker.svelte';
  import Sheet from './Sheet.svelte';

  let { open = $bindable(false), area }: { open?: boolean; area: 'doses' | 'labs' } = $props();

  const DOSE_TERMS: Record<DoseTermKind, (key: string) => string> = {
    route: (key) => routeLabel(key as DoseRoute),
    status: (key) => statusLabel(key as DoseStatus),
    injectionSite: injectionSiteLabel,
    applicationSite: applicationSiteLabel,
    vehicle: (key) => vehicleLabel(key as InjectionVehicle)
  };
  /* A dose file is read by a person, so its route, status and site arrive worded like the
     screen words them. Neither area writes a dimension or a tag. */
  const naming: PlainNaming = { dimensionName: (key) => key, tagLabel: (id) => id, doseTerm: (kind, key) => DOSE_TERMS[kind](key) };

  let on = $state(false);
  let start = $state('');
  let end = $state('');
  let running = $state(false);
  /* Read each time the sheet is asked for, and the sheet opens once it has landed: opened
     before it, the sentence saying what the file holds would arrive a beat late and push the
     confirm button down a line in one frame. A dose logged since the last time is in the count. */
  let snap = $state.raw<ArchiveSnapshot | null>(null);
  const snapshotJournal = $derived(snap?.journal ?? null);
  const span = $derived(snapshotJournal ? plainAreaSpan(snapshotJournal, area) : null);
  const range = $derived(customInclusiveRange(epochDayFromDateInputValue(start), epochDayFromDateInputValue(end)));
  /* The range the file covers: the days picked, or every day the area has a row on. The file
     is named for it. */
  const scope = $derived<PlainScope | null>(on ? (range ? { range, areas: [area] } : null) : span ? { range: span, areas: [area] } : null);
  const counts = $derived(snapshotJournal ? plainScopeCounts(snapshotJournal, scope ?? { range: { start: 0, end: -1 }, areas: [area] }) : null);
  const nothing = $derived(!scope || counts === null || counts[area] === 0);

  let readFor = 0;
  $effect(() => {
    if (!open) return;
    const day = todayEpochDay();
    on = false;
    end = dateInputValueFromEpochDay(day);
    start = end;
    snap = null;
    const mine = ++readFor;
    journal.archive.snapshot().then(
      (s) => {
        if (mine !== readFor || !open) return;
        const first = plainAreaSpan(s.journal, area);
        if (first) start = dateInputValueFromEpochDay(first.start);
        snap = s;
      },
      (error) => {
        if (mine !== readFor) return;
        open = false;
        console.error(`reading the ${area} failed`, error);
        toast(exportFailureMessage(error));
      }
    );
  });

  async function save() {
    if (running || !scope || nothing || !snap) return;
    running = true;
    const snapshot = snap;
    open = false;
    try {
      const delivery = await runExport('csv', { snapshot, preferences: prefs, password: '', naming, scope }, { recordBackup: () => {} });
      if (delivery === 'cancelled') return;
      const what = m.exp_done_csv();
      toast(delivery === 'shared' ? m.exp_done_shared({ what }) : m.exp_done_downloaded({ what }));
    } catch (error) {
      console.error(`the ${area} export failed`, error);
      toast(exportFailureMessage(error));
    } finally {
      running = false;
    }
  }
</script>

<Sheet open={open && snap !== null} title={m.plain_section()} onClose={() => (open = false)}>
  <h3>{m.plain_sheet_title({ format: 'CSV' })}</h3>
  <div class="notice notice-danger" style="margin-bottom:var(--space-4)">
    <Icon name="alert" size={20} />
    <div class="notice-body">
      <span class="notice-title">{m.plain_notice_title()}</span>
      {m.plain_notice_body()}
    </div>
  </div>
  <div style="margin-bottom:var(--space-4)">
    <PlainScopePicker bind:on bind:start bind:end available={[area]} only={area} today={todayEpochDay()} {counts} {range} format="csv" />
  </div>
  <div class="stack-3">
    {#if __PUBLIC_DEMO__}
      <p class="muted small" data-demo-no-export>{m.demo_no_export()}</p>
    {:else}
      <button class="btn btn-danger" data-confirm-plain disabled={nothing || running} onclick={save}>
        <span>{m.plain_confirm({ format: 'CSV' })}</span>
      </button>
    {/if}
    <button class="btn btn-ghost" onclick={() => (open = false)}><span>{m.cancel()}</span></button>
  </div>
</Sheet>
