/* Tells a Weblate pull request that changes translations only from every other one. Weblate
   pushes to `weblate-` branches of this repository, and no one on that route can reshoot the
   screenshots or write code, so ci.yml runs only the build and the node job on it. The English
   catalogue is the source of every other one and a pack's pack.json is structure, so a change
   to either is not a translation.

   Run as a script it prints true or false for the pull request in the environment. */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TRANSLATION_FILES = [
  /^messages\/(?!en\.json$)[\w-]+\.json$/,
  /^messages\/glossary\/[\w-]+\.tbx$/,
  /^src\/lib\/data\/packs\/[\w-]+\/(?!pack\.json$)[\w-]+\.json$/
];

/** @typedef {{ event?: string, headRepo?: string, repo?: string, headRef?: string }} PullRequestContext */

/** @returns {PullRequestContext} */
export function pullRequestContext() {
  return {
    event: process.env.GITHUB_EVENT_NAME,
    headRepo: process.env.PR_HEAD_REPO,
    repo: process.env.GITHUB_REPOSITORY,
    headRef: process.env.PR_HEAD_REF
  };
}

/** What the merge commit CI checks out changes against its first parent, the base.
    Needs a checkout with that parent (fetch-depth 2). */
export function mergeCommitFiles() {
  return execFileSync('git', ['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD'], { encoding: 'utf8' }).split('\n').filter(Boolean);
}

/** @param {PullRequestContext} context
    @param {() => string[]} changedFiles */
export function isTranslationPullRequest({ event, headRepo, repo, headRef }, changedFiles) {
  if (event !== 'pull_request' || !headRepo || headRepo !== repo || !headRef?.startsWith('weblate-')) return false;
  const changed = changedFiles();
  return changed.length > 0 && changed.every((file) => TRANSLATION_FILES.some((pattern) => pattern.test(file)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(isTranslationPullRequest(pullRequestContext(), mergeCommitFiles));
}
