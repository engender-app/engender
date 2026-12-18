<script lang="ts">
  /* The way to report a problem from a gate, for an app that keeps failing before anyone
     can get in (GateScreen.svelte decides when). The label is the report's own, which names
     no app, so it reads the same under disguise. Loaded only when offered. */
  import { m } from '#lib/paraglide/messages.js';
  import { clearLastCrash, lastCrash } from '#lib/support/lastCrash.svelte.ts';
  import { currentReportFacts } from '#lib/support/reportFacts.ts';
  import type { ReportFacts } from '#lib/support/problemReport.ts';
  import type { CrashRecord } from '#lib/support/crashRecord.ts';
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

<!-- GateScreen places it: in the gate's row of ways out, or in a block of its own. -->
<button class="btn btn-ghost gate-report-offer" data-gate-report onclick={show}><span>{m.problem_report()}</span></button>
<ProblemReportSheet bind:open {facts} {lastError} onUsed={clearLastCrash} />
