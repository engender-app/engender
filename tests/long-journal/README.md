# Long-journal scaling gate

`npm run benchmark:long-journal` generates 365-day and 3,653-day journals
from the same seed and generator. Each fixture starts empty, closes after
generation, and reopens before measurement. Historical offsets shrink with
shorter spans while decade dates stay unchanged. Recent tracking stays inside
the fixture bounds; future letter unlock dates can remain in the future.
Every timing line reports the one-year time, ten-year time, their ratio,
and the absolute budget the Android tier uses.
The desktop gate judges time differently: each page first measures two fixed
workloads on the runner (`reference.ts`: CPU work, and raw OPFS file I/O),
`budgets.json` holds the same two from the desktop the baselines came from,
and a measurement's limit is its baseline times 6 (at least 40ms) times how
many times slower the runner is at the workload it spends its time on
(`"reference": "io"` marks the I/O-bound ones; the tag is set by hand and a
`--record` run does not write it). A runner faster than the desktop gets the
desktop limit. A measurement at half its limit or more prints a `::notice`.
Both sizes also retain the statement and byte budgets for screen mounts.
When `boot-ready` exceeds its budget, the runner saves original boot windows,
retained resource and long-task entries, host metadata, and one diagnostic
reopen in `ci-logs/`. The reopen uses the remaining ten-year fixture and retained
browser caches; it cannot establish the earlier one-year cause or replace its
score. `--diagnostics` saves the same report after a passing run.
Startup failures save a separate `long-journal-startup-*.json` report in
`ci-logs/` before closing the browser. It retains the last 128 worker,
navigation, network-failure and browser-error events, plus browser and host
metadata. A document snapshot has a five-second deadline and records the
unfinished stage, fixture span and retained resource entries. Stage updates
run outside scored timers; the final stage identifies unfinished work, but
does not establish its cause.
`--record` reports both sizes but only records the ten-year absolute baseline;
it skips both budget and scaling failures, as it did for budget failures.

The growth limit is twice the actual entry-count ratio, calculated for each
run. The first desktop run on 4 October 2026 had 322 and 3,300 entries, a
10.25x size ratio, and 48 measurements. Its largest timing ratio was 7.44x
for hair progress (1.98ms to 14.73ms). The 20.50x limit leaves 2.75x room
over that observation for scheduling and sub-millisecond timing noise.
Quadratic work at these sizes should grow about 105x, which remains well
above the limit. Times use full precision for the gate; output rounds to
two decimal places. Missing, duplicate, zero, or nonfinite measurements
fail instead of disappearing from the comparison. Absolute budgets do not
change when selecting or recording this limit.

That first run took 86.7s, including 11.3s and 70s to generate the fixtures.
The two-size desktop benchmark stays below the roughly two-minute target.
With historical dates inside the one-year span, a later paired run takes
70.9s. Bounds and overlap tests verify that the one-year tryout detail reads
a full page of entries, and decade dates and counts keep their old values.
A scratch copy adds 100 arithmetic rounds per entry pair to the existing
whole-journal stats read. It grows 74.64x and fails the same 20.50x scaling
gate, as well as its unchanged 200ms absolute budget, in a 73.3s run. The
scratch code does not ship with the benchmark.

Android uses the same generator, measurements, and scaling policy. Its
instrumentation consumer logs both times beside native budgets, checks
both fixtures against recorded native budgets, and checks scaling even
when native absolute baselines are unrecorded. Separate database and photo
paths keep the fixtures apart. Cleanup removes both before the next run;
the existing origin snapshot still restores the app's keystore afterwards.
Device timings require a supported WebView and are separate from desktop
measurements. The native probe bundle and Java consumer can be compiled
without running the device benchmark.

The native fixture setup requests animation frames while encoding its photos,
then cancels the loop before startup or operation measurements. WebView can
otherwise defer idle canvas encoding for minutes. The encoder, dimensions and
JPEG quality stay the same. Each fixture asserts an empty starting journal and
an actual entry count matching the generator. Its result records both counts
and verifies that setup frames did not continue during measurements.

The native launcher allows three hours for fixture setup and the complete run;
operation, count and scaling budgets remain separate. It uses the shared
WebView probe dispatcher so global UI idleness cannot delay result polling.
Before checking budgets it writes the complete result to the isolated app's
`files/long-journal-result.json`, which survives a disconnected host. The next
run removes that receipt before generation. Collect it before uninstalling the
test package.

`mount-stats` mounts the shipped Look back door. Reference hydration and
the preceding read generation finish before the measured window opens.
The window runs from mount through the rail, facts and read groups answering,
then unmounts. Desktop counts SQL at the worker boundary; Android counts
at the native driver seam. Neither result is an Android frame measurement.

Look back's clock is fixed to each fixture's last day only while that mount
runs. Other operations, including Home, keep their existing clock. Both
sizes therefore open Look back on the same final 30-day span. Until
functional audit ticket 12 cut the Words reading, the mount also checked
that Words read every note once. Node's synthetic mount remains a harness
count check, not a substitute for the browser or Android screen
measurement.

Android collects budget failures from both fixture sizes and scaling before
asserting, so a one-year failure cannot hide the decade result.
