<script lang="ts">
  /* The problem report, shown whole before it goes anywhere. The text in the block is the
     text the mail carries and the clipboard gets: one string, built once from the facts the
     caller read (support/reportFacts.ts). A caller with a crash record passes the one it
     opened with, and hears through `onUsed` when the report was sent or copied. */
  import { m } from '#lib/paraglide/messages.js';
  import Sheet from '#lib/components/Sheet.svelte';
  import { toast } from '#lib/stores/toasts.svelte.ts';
  import { problemReportMailto, problemReportText, type ReportFacts } from '#lib/support/problemReport.ts';
  import type { CrashRecord } from '#lib/support/crashRecord.ts';

  let {
    open = $bindable(false),
    facts,
    lastError = null,
    onUsed,
    onClosed
  }: {
    open?: boolean;
    facts: ReportFacts | null;
    lastError?: CrashRecord | null;
    onUsed?: () => void;
    onClosed?: () => void;
  } = $props();

  let text = $derived(facts ? problemReportText(facts, lastError) : '');
  let mailto = $derived(facts ? problemReportMailto(text, facts.locale) : undefined);

  /* The text is on screen already, so a refused clipboard (no user activation left, a
     WebView without the permission) only has to say so. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast(m.problem_report_copied());
      onUsed?.();
    } catch (e) {
      console.warn('copying the problem report failed', e);
      toast(m.problem_report_copy_failed(), { kind: 'failed' });
    }
  }
</script>

<Sheet bind:open title={m.problem_report()} {onClosed}>
  <h3>{m.problem_report()}</h3>
  <p class="report-note" data-problem-report-note>{m.problem_report_note()}</p>
  <pre class="report-text" data-problem-report-text>{text}</pre>
  <div class="stack-3">
    <a class="btn btn-primary btn-block press" href={mailto} onclick={() => onUsed?.()} data-problem-report-send>
      <span>{m.problem_report_send()}</span>
    </a>
    <button class="btn btn-soft btn-block press" data-problem-report-copy onclick={copy}>
      <span>{m.problem_report_copy()}</span>
    </button>
  </div>
</Sheet>

<style>
  .report-note {
    margin: 0 0 var(--space-3);
    color: var(--text-2);
    font-size: var(--text-sm);
    line-height: 1.55;
  }

  .report-text {
    margin: 0 0 var(--space-4);
    padding: var(--space-3) var(--space-4);
    border-radius: var(--r-block);
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-size: var(--text-sm);
    line-height: 1.55;
    font-variant-numeric: tabular-nums;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }
</style>
