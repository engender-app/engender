# Running tests

Run commands from the repository root.

| Test | Where to look | Command |
| --- | --- | --- |
| Node | [Cross-module suites by area](node/) and `*.test.ts` beside the source | `npm test` |
| Browser | [Browser tier](browser-tier/) and [probe index](PROBES.md) | `npm run test:browser` |
| Browser guards | [Guard scripts](guards/) and [CI roster](guards.json) | `npm run test:guards` or `npm run test:guards:built` |
| Full app walkthrough | [Walkthrough groups](PROBES.md#walkthrough-groups) | `npm run test:walkthrough` |
| Android | [Android tier](android-tier/) | `npm run test:android` |
| Hosting and offline build | [Hosting checks](hosting/) and [browser tier](browser-tier/) | `npm run verify:hosting` or `npm run verify:build` |
| Manual probes | [Galleries, measurements and sweeps](tools/README.md) | Use the command listed for the probe |

`node tests/run-guards.mjs --list` prints every guard with its tier and build. `node tests/run-guards.mjs --only <guard>` runs one guard, building what its tier needs first.

Every guard and browser job leaves a ledger artifact kept 90 days, and `node scripts/flake-report.mjs --runs 20` prints per check how often it ran, recovered and failed (`--since <date>`, `--json`). A check that recovers twice within 20 runs is quarantined with a ticket (`"quarantine": "<ticket path>"` in `guards.json`: it still runs and reports, and its failure no longer fails the job), and the ticket is fixed or the check deleted before the next release. Browser checks record one attempt, so the report shows their failures but never a recovery.

On a fresh checkout, build the WebAssembly first ([Run from source](../README.md#run-from-source)), then install dependencies, build the app, and generate the full message catalogue. The Android signing tests also need JDK 21 and `ANDROID_HOME` set to the Android SDK.

```sh
node scripts/wasm.mjs build
npm ci
npm run build
node scripts/paraglide.mjs
npm test
```

Browser scripts launch the Chromium named by `CHROMIUM_PATH`. Without it they use `/usr/bin/chromium-browser`, then the Chromium that playwright-core installs, and stop with the install command (`npx playwright-core install chromium`) if neither exists.

To run one Node suite, pass its path to Vitest with `npm test -- tests/node/security/csp.test.ts`.
