# npm scripts

Every script in `package.json`, by what it is for. `tests/node/tooling/scripts-index.test.ts`
fails when one is missing here.

## Set up

- `npm run doctor`: checks Node, the catalogue merge driver, the WebAssembly build, Chromium and the screenshot tools, and prints the fix for each one that is missing. It changes nothing.
- `node scripts/flake-report.mjs`: reads the flake ledgers CI uploads and prints per check runs, recoveries, failures and rate over the last `--runs N` runs of `ci.yml` (`--since <date>`, `--json`). Needs `gh` signed in. `ledger-run.mjs` is the wrapper that gives a browser check its ledger entry.
- `node scripts/wasm.mjs fetch`: installs the latest release's WebAssembly build in place of the half-hour source build, for development only; CI and releases refuse it. `pack` is the release workflow's.
- `npm run docs:link`: links the private docs into a new worktree.

## Run and build

- `npm run dev`: the development server, with the demo bar and the component galleries at `/dev/kit/`.
- `npm run build`: builds the app and its locales.
- `npm run preview`: serves the last build.
- `npm run build:demo-hosting`: builds the public demo and precompresses it.

## Check

- `npm run verify`: the screenshots freshness check and CI's node job, build first. `-- --only <name>` runs one check.
- `npm run check`: the type check. Stops first, naming the fix, when generated files are missing.
- `npm test`: the unit tests. Also stops first when generated files are missing.
- `npm run check:ai-directories`: no AI tool directories in the tree.
- `npm run check:copy`: the user-facing copy rules.
- `npm run check:packs`: no country pack holds a slur or outdated clinical word.
- `npm run check:pack-keys`: no country pack drops a key the last release shipped without renaming or retiring it.
- `npm run pack:import`: `<file>` is an emailed pack file; it becomes a branch and a pull request, with the checks the issue form runs. `-- --no-pr` stops after the commit.
- `npm run check:comments`: the comment rules.
- `npm run check:licences`: dependency licences and notices.
- `npm run check:workflows`: actionlint and zizmor on `.github/`. Needs `actionlint` on PATH; zizmor falls back to `uvx`.
- `npm run check:screens-classes`: the screen class rules.
- `npm run check:first-load-budget`: the first-load size budget.
- `npm run check:progressive-release`: the progressive release gate.

## Browser and device tests

- `npm run test:browser`: builds, then runs the browser tier and its standalone checks.
- `npm run test:guards`: the dev-tier guards.
- `npm run test:guards:built`: the guards that need a build.
- `npm run test:return-floor`: builds the demo and checks the return floor.
- `npm run test:walkthrough`: builds the demo and runs the walkthrough's four groups in turn, as CI does.
- `npm run test:android`: the Android tier.
- `npm run test:android:upgrade`: the installed-upgrade run on a device.
- `npm run test:android:upgrade:kit`: the kit the upgrade run installs from.
- `npm run test:android:upgrade:prepare`: prepares the upgrade run.
- `npm run test:android:disguise-setup`: the disguise setup probe.
- `npm run test:android:backup-power-cut`: the backup power-cut probe.
- `npm run test:android:lock-gate-back`: the lock gate back-button probe.
- `npm run test:android:update-row-absent`: the update row absence probe.
- `npm run test:android:renderer-recovery`: the renderer recovery probe.
- `npm run verify:build`: builds, then checks the build and the offline OCR.
- `npm run verify:capabilities`: the browser capability run.
- `npm run verify:capabilities:lifecycle`: the same, lifecycle part only.
- `npm run verify:hosting`: the hosting checks.

## Screenshots and artwork

- `npm run screenshots`: reshoots the store and landing screenshots and records what they were taken from.
- `npm run render:mark`: redraws the logo mark.
- `npm run render:splash`: redraws the splash.
- `npm run render:demo-thumbs`: redraws the demo thumbnails.

## Docs and generated tables

- `npm run docs:blocks`: rewrites the generated blocks in the docs.
- `npm run features:tables`: rewrites the feature tables.

## Release

- `npm run release:tag`: cuts the release tag.
- `npm run deploy:release`: publishes a release.
- `npm run deploy:rollback`: rolls a release back.
- `npm run deploy:list`: lists releases.

## Benchmarks

- `npm run benchmark:argon2`: times the key derivation.
- `npm run benchmark:long-journal`: times the app on a long journal.
