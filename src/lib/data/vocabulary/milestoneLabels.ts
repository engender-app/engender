/* What a milestone's date line says beside its day: counting down to it, today, or how
   long ago. milestoneStatus.ts does the arithmetic; the words are here so the rail and the
   list on Milestones say it the same way. */

import { m } from '#lib/paraglide/messages.js';
import { milestoneStatus } from '#lib/data/milestoneStatus.ts';
import type { Milestone } from '#lib/data/types.ts';

export function milestoneStatusLine(milestone: Pick<Milestone, 'epochDay'>, today: number): string {
  const s = milestoneStatus(milestone, today);
  if (s.type === 'countdown') return m.ms_status_in_days({ days: m.n_days({ count: s.days ?? 0 }) });
  if (s.type === 'today') return m.today_status();
  return m.ms_status_years_ago({ years: m.n_years({ count: s.years ?? 0 }) });
}
