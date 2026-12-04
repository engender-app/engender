<script lang="ts">
  /* The way to report a problem from a gate, for an app that keeps failing before anyone
     can get in (GateScreen.svelte decides when). The label is the report's own, which names
     no app, so it reads the same under disguise. Loaded only when offered. */
  import { m } from '$lib/paraglide/messages';
  import { clearLastCrash, lastCrash } from '$lib/support/lastCrash.svelte';
  import { currentReportFacts } from '$lib/support/reportFacts';
  import type { ReportFacts } from '$lib/support/problemReport';
  import type { CrashRecord } from '$lib/support/crashRecord';
  import ProblemReportSheet from './ProblemReportSheet.svelte';

  let open = $state(false);
  let facts = $state<ReportFacts | null>(null);
  let lastError = $state<CrashRecord | null>(null);

  async function show() {
    lastError = lastCrash.record;
    facts = await currentReportFacts();
    open = true;
  }
</script>

<!-- A block, so the button sits at its own width under the gate's way out, as the foot's
     buttons do, rather than stretching across the page with its label centred. -->
<div class="gate-report">
  <button class="btn btn-ghost" data-gate-report onclick={show}><span>{m.problem_report()}</span></button>
</div>
<ProblemReportSheet bind:open {facts} {lastError} onUsed={clearLastCrash} />

<style>
  .gate-report {
    margin-top: var(--space-2);
  }
</style>
