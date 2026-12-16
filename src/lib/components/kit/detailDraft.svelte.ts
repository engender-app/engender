/* The reactive half of detailDraft.ts - the read, the draft and the route
   parameter, with every branch delegated to the rune-free rules there.
   Same split recordEditor.svelte.ts makes from recordEditor.ts.

   The route parameter is read here rather than taken as an argument, and
   that is the whole point of the module: a screen that captured
   `page.params.id` into a const kept the first record's draft forever when
   SvelteKit reused the component across two ids, and the two screens on
   this module cannot write that line any more.

   Leaving a changed draft asks first, by default (leaveGuard.ts). A screen
   renders the question with `<DiscardSheet guard={detail.guard} />`. The
   guard registers a `beforeNavigate`, which is one more reason this is
   called during component initialisation and nowhere else. */

import { page } from '$app/state';
import { liveQuery, type LiveQuery } from '#lib/data/live/journal.svelte.ts';
import type { Journal } from '#lib/data/journal/journal.ts';
import { answersFor, draftFor, fillDecision } from './detailDraft.ts';
import { sameDraft, snapshotDraft } from './recordEditor.ts';
import { leaveGuard, type LeaveGuard } from './leaveGuard.svelte';

type DetailDraftOptions<TRecord, TDraft> = {
  /** Find the record this id names. Not called for a new one. */
  read: (journal: Journal, id: string) => Promise<TRecord | undefined>;
  /** The draft for a record that does not exist yet. */
  blank: () => TDraft;
  /** The draft for one that does. */
  fromRecord: (record: TRecord) => TDraft;
  /** A save in flight: leaving waits for it rather than asking. */
  saving?: () => boolean;
  /** False for a screen that saves on every change, so there is never a
      draft to lose and Back never asks. */
  guardLeaving?: boolean;
};

type DetailDraft<TRecord, TDraft> = {
  /** The id on the route, right now. */
  readonly id: string;
  /** Whether the route is on this screen's own `new`. */
  readonly isNew: boolean;
  /** The stored record for the id on the route, or undefined for a new one
      and until the read answers. Never another id's record. */
  readonly record: TRecord | undefined;
  /** The editable draft. Deeply reactive, so a field binds straight to it. */
  draft: TDraft;
  readonly changed: boolean;
  /** Holds a departure while `changed`, and drops the draft on Discard. */
  readonly guard: LeaveGuard;
  /** Advance the baseline after a successful write. An independent action
      can supply its committed record while retaining unrelated draft edits. */
  commit(record?: TRecord): void;
  discard(): void;
  /** True until the read has answered for the id on the route. */
  readonly loading: boolean;
  /** True when that read rejected. */
  readonly failed: boolean;
  retry(): void;
  /** A read that needs this record to run at all - the entries inside a
      tryout's date range. It is only called once there is a record, and it
      is `loading` until the answer on hand was read for the id on the
      route, which is the rule the tryout entries race turned on
      (detailDraft.ts). */
  readingRecord: <V>(read: (journal: Journal, record: TRecord) => Promise<V>) => LiveQuery<V>;
};

const NEW = 'new';

export function detailDraft<TRecord, TDraft extends object>(
  options: DetailDraftOptions<TRecord, TDraft>
): DetailDraft<TRecord, TDraft> {
  const routeId = () => page.params.id as string;

  /* The answer carries the id it was read for. Without it a route move from
     one id to the next would fill the new draft from the old record: the
     previous answer is still the query's `value` for the round trip the new
     one takes, and `loading` deliberately stays false across a re-run so
     that a list does not flash its skeleton on every write. */
  const query = liveQuery(async (journal) => {
    const id = routeId();
    return { id, record: id === NEW ? undefined : await options.read(journal, id) };
  });
  const answer = $derived(query.value?.id === routeId() ? query.value : undefined);

  let draft = $state<TDraft>(options.blank());
  let baseline = $state<TDraft | null>(null);
  let filledFor: string | null = null;

  $effect(() => {
    const id = routeId();
    if (fillDecision(filledFor, id, answer === undefined) !== 'fill') return;
    filledFor = id;
    draft = draftFor(answer!.record, options.blank, options.fromRecord);
    baseline = snapshotDraft(draft);
  });

  const discard = () => {
    if (baseline !== null) draft = snapshotDraft(baseline);
  };
  const changed = () => baseline !== null && !sameDraft(draft, baseline);
  const guard = leaveGuard({
    holding: () => options.guardLeaving !== false && changed(),
    busy: options.saving,
    onDiscard: discard
  });

  return {
    get id() {
      return routeId();
    },
    get isNew() {
      return routeId() === NEW;
    },
    get record() {
      return answer?.record;
    },
    get draft() {
      return draft;
    },
    set draft(value: TDraft) {
      draft = value;
    },
    get changed() {
      return changed();
    },
    guard,
    commit(record?: TRecord) {
      baseline = snapshotDraft(record === undefined ? draft : options.fromRecord(record));
    },
    discard,
    get loading() {
      return answer === undefined;
    },
    get failed() {
      return query.failed;
    },
    retry: () => query.retry(),
    readingRecord<V>(read: (journal: Journal, record: TRecord) => Promise<V>): LiveQuery<V> {
      /* Tagged with the id it was read for, the same way the record's own
         read above is. `null` is a run that had no record yet and so asked
         nothing - the run whose empty answer used to reach the screen. */
      const dependent = liveQuery(async (journal) => {
        const id = routeId();
        const current = answer;
        if (current === undefined) return { for: null, value: undefined };
        return { for: id, value: current.record ? await read(journal, current.record) : undefined };
      });
      const mine = $derived(answersFor(dependent.value, routeId()) ? dependent.value : undefined);

      return {
        get value() {
          return mine?.value;
        },
        get loading() {
          return mine === undefined && !dependent.failed;
        },
        get failed() {
          return dependent.failed;
        },
        get stale() {
          return mine !== undefined && dependent.stale;
        },
        retry: () => dependent.retry()
      };
    }
  };
}
