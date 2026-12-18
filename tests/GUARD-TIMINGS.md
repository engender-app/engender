# Guard scheduling measurements

The guard runner assigns the longest measured guard first, then puts each
remaining guard in the group with the lowest projected duration. A group's
projection includes each required build once. The runner executes the selected
guards in roster order, so the production build cannot replace the demo bundle
until that job's demo guards finish. Separate hosted jobs own their checkout,
build output, fixture files and browser storage.

`guard-durations.json` records the observed attempts, their sum in seconds, and
their source. The estimates include failed attempts and recovered retries. A new
guard needs a duration before it can enter a hosted shard; missing measurements
fail selection instead of silently omitting coverage. The roster test compares
the union of the actual workflow groups with the complete roster, including
multiplicity.

## Build reuse

The `builds` job in ci.yml makes each kind of bundle once, and a built-tier
shard unpacks the ones it needs with `scripts/bundle.mjs use`, about 3
seconds each on the runners. That is the build cost in
`guard-durations.json`. Every guard job keeps full history and tags;
`scripts/app-version.mjs` stays the version source for its own revision.

## Keeping the estimates current

Hosted attempt times drift from local ones: guards seeded from local runs
came out 1.5 to 2.4 times slower on the runners, which left one shard far
longer than the others. Seed a new guard from a hosted run, and refresh
`guard-durations.json` when a shard's wall time diverges from its projection.

On 2026-12-18 the estimates were up to three times off (yank-sweep 154
seconds estimated, 441 to 514 measured; cold-screen-moves 522 estimated,
156 to 180 measured), and the shards of one run took 9.3 to 20.1 minutes.
Every guard was re-measured from three passing hosted runs: each shard's
guards log artifact holds a `results.json` with every attempt's
`durationMs`. Projected against those same runs, the longest dev shard
went from 18.6 to 14.5 minutes and the longest built one from 20.1 to
15.0.
