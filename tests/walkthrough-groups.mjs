/* Contiguous groups keep intentional write/read sequences in one journal.
   Starting states are documented in PROBES.md. Run directly, it runs every group in
   turn against the build on disk, the way CI does, and fails if any group failed. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const WALKTHROUGH_GROUPS = [
  { id: 'journal', first: 'quick log', last: 'plain export', state: 'alice' },
  { id: 'setup', first: 'onboarding', last: 'permissions in Settings', state: 'alice' },
  { id: 'features', first: 'demo bar state jump overlap', last: 'span offer', state: 'alice' },
  { id: 'actions', first: 'quick add mood', last: 'the recovery key at the gate', state: 'full' }
];

/** @param {string[]} names @param {string} id */
export function groupFlows(names, id) {
  const group = WALKTHROUGH_GROUPS.find((group) => group.id === id);
  if (!group) throw new Error(`Unknown walkthrough group: ${id}`);
  const first = names.indexOf(group.first);
  const last = names.indexOf(group.last);
  if (first < 0 || last < first) throw new Error(`Missing walkthrough boundaries: ${id}`);
  return names.slice(first, last + 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const failed = WALKTHROUGH_GROUPS.filter(({ id }) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('walkthrough.test.mjs', import.meta.url)), '--group', id], { stdio: 'inherit' }).status !== 0
  ).map(({ id }) => id);
  console.log(failed.length ? `Walkthrough groups failed: ${failed.join(', ')}` : `All ${WALKTHROUGH_GROUPS.length} walkthrough groups passed`);
  process.exit(failed.length ? 1 : 0);
}
