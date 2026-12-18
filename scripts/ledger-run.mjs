/* Runs one browser check and records its outcome in the flake ledger, so a
   matrix entry needs no change of its own:
     node scripts/ledger-run.mjs <name> <command> [args...]
   The command's output and exit code pass through untouched. */
import { spawnSync } from 'node:child_process';
import { writeLedger } from './check-process.mjs';

const [name, command, ...args] = process.argv.slice(2);
if (!name || !command) {
  console.error('Usage: node scripts/ledger-run.mjs <name> <command> [args...]');
  process.exit(2);
}
const run = spawnSync(command, args, { stdio: 'inherit' });
const code = run.status ?? 1;
if (run.error) console.error(run.error.message);
if (run.signal) console.error(`${command} stopped by ${run.signal}`);
const revision = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() || 'unavailable';
writeLedger(name, [{ kind: 'browser', name, outcome: code === 0 ? 'passed' : 'failed', attempts: [code] }], revision);
process.exit(code);
