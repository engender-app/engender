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

Each group builds its own bundle. Sharing one demo build across groups would
save at most about 355 runner seconds, but the consumers would wait for the
producer's checkout, install, upload and artifact download, and no measured
transfer time shows a wall-clock gain. The production guards get a production
build, and the walkthrough's version override is not reused. Every guard job
keeps full history and tags; `scripts/app-version.mjs` stays the version source
for its own revision.

## Keeping the estimates current

Hosted attempt times drift from local ones: guards seeded from local runs
came out 1.5 to 2.4 times slower on the runners, which left one shard far
longer than the others. Seed a new guard from a hosted run, and refresh
`guard-durations.json` when a shard's wall time diverges from its projection.
