/* Step one of .github/workflows/pack-issue.yml: turn an issue made with the roadmap-pack form
   into packs/<cc>/ in the checkout. It reads the issue from the event payload and never
   puts the issue's text anywhere a shell could read it. Outputs, for the workflow: `ok`
   (true or false), `cc` (two letters, checked) and, in OUT_DIR, `pr-body.md` and `pr-title.txt`
   when a pull request should open, or `comment.md` when the issue should get a comment. */
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { extractIssuePack, importPack, problemComment, pullRequest, PACKS_DIR } from './pack-import-lib.mjs';

const { GITHUB_EVENT_PATH, GITHUB_OUTPUT, OUT_DIR, PACKS_DIR_OVERRIDE } = process.env;
if (!GITHUB_EVENT_PATH || !OUT_DIR) {
  console.error('GITHUB_EVENT_PATH and OUT_DIR are required.');
  process.exit(2);
}
mkdirSync(OUT_DIR, { recursive: true });

const issue = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')).issue;
const found = extractIssuePack(issue.body ?? '');
const result = found.problem ? { ok: false, problems: [found.problem] } : importPack(found.text, { packsDir: PACKS_DIR_OVERRIDE ?? PACKS_DIR, today: new Date().toISOString().slice(0, 10) });

const outputs = [`ok=${result.ok}`];
if (result.ok) {
  const { title, body } = pullRequest({ cc: result.cc, from: `issue #${Number(issue.number)}`, closes: Number(issue.number) });
  writeFileSync(join(OUT_DIR, 'pr-title.txt'), title);
  writeFileSync(join(OUT_DIR, 'pr-body.md'), body);
  outputs.push(`cc=${result.cc}`);
} else {
  writeFileSync(join(OUT_DIR, 'comment.md'), problemComment(result.problems));
}
if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `${outputs.join('\n')}\n`);
console.log(outputs.join('\n'));
