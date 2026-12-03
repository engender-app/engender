<script lang="ts">
  /* The problem report, shown whole before it goes anywhere. The text in the block is the
     text the mail carries and the clipboard gets: one string, built once from the facts the
     caller read (support/reportFacts.ts). The app sends nothing; the person's mail app does. */
  import { m } from '$lib/paraglide/messages';
  import Sheet from '$lib/components/Sheet.svelte';
  import { toast } from '$lib/stores/toasts.svelte';
  import { problemReportMailto, problemReportText, type ReportFacts } from '$lib/support/problemReport';

  let {
    open = $bindable(false),
    facts,
    onClosed
  }: { open?: boolean; facts: ReportFacts | null; onClosed?: () => void } = $props();

  let text = $derived(facts ? problemReportText(facts) : '');
  let mailto = $derived(facts ? problemReportMailto(text, facts.locale) : undefined);

  /* The text is on screen already, so a refused clipboard (no user activation left, a
     WebView without the permission) only has to say so. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast(m.problem_report_copied());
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
    <a class="btn btn-primary btn-block press" href={mailto} data-problem-report-send>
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
