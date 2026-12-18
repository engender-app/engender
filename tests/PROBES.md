# Probes and guards

An index of the repo's browser probes, guards, Android probes, manual tools and walkthrough groups. Probes fall into three kinds: CI guards, which exit non-zero when an invariant breaks; galleries and measurements, which produce screenshots, frames or numbers for a person to read; and specialist probes run by hand against a device, a release pair or a container. Node suites live beside the source (`*.test.ts`) or under `tests/node/` and are not listed here. [Running tests](README.md) says how to run each tier.

Most probes start their own Vite server or serve a build. A probe that says "demo build" serves `build/` made with `VITE_DEMO=1`. Keep `TMPDIR` short for every Chromium probe: Chromium puts its socket under it and a Unix socket path stops at 108 bytes. A probe that takes `--root <built tree>` serves that tree through `previewBuild` in `browser-harness.mjs`, under the production headers (`serve-build.mjs`).

A `.mjs` file in `tests/` is a guard, a gallery or a helper the other two import, except `walkthrough.test.mjs`, which has its own npm script and [test conventions](../CONTRIBUTING.md#test-conventions). Keep a probe if it guards behaviour or supplies evidence people will reuse. CI's Node and Android jobs run through `scripts/run-ci-checks.mjs`: independent checks continue after a failure, and failed prerequisites leave named blocked results. CI builds the demo, walkthrough, hosted-demo and production bundles once (`scripts/bundle.mjs`) and every job unpacks the one it needs; locally `node scripts/bundle.mjs use <bundle>` builds it. The short `*-check.mjs` browser probes and the installed-app and hosting checks are listed in `browser-checks.json` and run two to a job by `scripts/run-browser-checks.mjs --shard N/2`. The Europe/Warsaw pass of the Node tier runs only the test files that reach code reading the clock (`scripts/run-zone-tests.mjs`).

## Walkthrough groups

`walkthrough.test.mjs` drives every flow of the demo build. Hosted CI splits it into four contiguous groups (`walkthrough-groups`), each with its own checkout, build, browser context and origin, so OPFS, IndexedDB and localStorage start empty. A failed group does not cancel its siblings.

```sh
VITE_DEMO=1 ENGENDER_VERSION=9.9.9-walkthrough npm run build
node tests/walkthrough.test.mjs --group journal
```

The groups are `journal`, `setup`, `features` and `actions`. `--list` prints the flows a run would take. `npm run test:walkthrough` builds once and runs the four groups in turn (`node tests/walkthrough-groups.mjs`). With no `--group` the whole walkthrough runs in one journal; CI runs only the groups, so the continuous run is not merge proof. `--only <substring>` filters flows in either mode for diagnosis and does not prove the whole group. Concurrent local runs may share one finished build; do not rebuild under them. Results go to a unique `ci-logs/walkthrough-<group>-*` directory, or under `WALKTHROUGH_OUT`.

| Group | Starting state and ordering constraints |
| --- | --- |
| journal | Nina persona. Entry writes stay before search; the stale-backup notice stays before archive and CSV exports. |
| setup | Nina persona. Onboarding variants stay together; the forgotten-PIN reset restores the persona before wrapped and comparison. Journal-book reset stays before regimen and route checks. |
| features | Nina persona. The demo-jump overlap check stays before fill-every-feature and its consumers. Coming-back restores the full fixture before letters, comparison, import, injection map and eras. |
| actions | Nina persona plus the full fixture, which quick-add dose needs. The full-fixture reset stays before appointments; the effects reset stays before media. Recovery-key creation, mode changes and recovery at the gate stay together at the end. |

`walkthrough-groups.test.ts` checks that the groups cover every flow in order.

## Guards

Guards live in `tests/guards/` and are listed in `tests/guards.json`, which fixes their tier, build and order. CI runs both tiers through `run-guards.mjs`, which retries a failed guard once and prints every result. Three dev shards and six built shards are balanced by the durations in `guard-durations.json` ([timing sources](GUARD-TIMINGS.md)). Roster order is kept inside a shard so demo guards finish before the production build replaces their bundle. The roster's `diagnostics` paths name files kept per attempt.

`node tests/run-guards.mjs --list` prints every guard with its tier and build, and `--only <guard>` runs one, building what its tier needs first. Run a guard directly with `node tests/guards/<name>.mjs` once the right build is on disk. The `holds` column below is the roster's own text, and `guards-roster.test.ts` keeps the two equal.

### `npm run test:guards` (dev server, no build)

| Probe | Holds |
| --- | --- |
| `entry-source-return-check` | entry Save and Delete return to Voice recordings, Search and margin-note hits, Today tiles, chart annotations and day lists with private query context |
| `pending-unlock-lock-check` | a newer lock cancels pending authentication and its opening transition |
| `feedback-concealment-check` | lock clears private live regions, pending announcements and toast actions; disguise leaves unlocked feedback alone; fresh feedback and keyboard actions still work |
| `lock-leaves-nothing-check` | after a lock, Web Storage names no tile, category, letter, screen height or search; legacy plaintext keys move into the journal and go; a disguised gate and boot mirror wear only the neutral palette; a quick-add tap in the lock's first frame reaches no session; a failed unlock or a reset shows no journal text |
| `blind-edge-padding-check` | a padding-only change to a field still moves `--blind-edge` |
| `gate-flag-check` | an undisguised unlock draws Today's sun, still, on a field whose edge cuts no ring where the window allows it (390x844, desktop) and that arrives at its height; a disguised one draws none of the flag at the base's height, by DOM and pixels on every palette and theme; gates that are not unlocks keep their titles; the accessible name, focus order and no scroll at 360x640, 360x568 and 320x568 hold |
| `unlock-opening-check` | an unlock landing on Today or Settings holds the gate's sun still; one landing on Journal or Look back closes the gate's rings over frames on the opening's clock rather than dropping them on its first frame; a disguised unlock changes the field's colour over frames; under reduced motion the unlock is one crossfade of the whole window with nothing named; a lock inside the opening brings the gate back from how far it had faded |
| `dilation-schedule-action` | the dilation schedule's edit action, keyboard editor and its empty and deleted states |
| `dilation-session-tick` | a dilation session row ticks in one tap with an undo, announces its state as a checkbox, takes a ticked row back with an undo that restores its note, and keeps a separate note control, on a cold load and on a return visit |
| `letters-ready-jump` | the ready-letters count and the jump above the waiting list |
| `deep-link-consumption-check` | ready-letter and lab links apply once; folding, another analyte, URL replacement and return context survive |
| `body-map-selected-context` | the figure and the cluster select one region, and each case gets an honest sentence |
| `body-map-figure-yank` | nothing on the body map's figure is painted at its destination first or in neither place |
| `chart-tick-readout` | what a chart's tick says under a mouse and a finger, across grains, languages and widths |
| `year-days-list` | the yearly grid's days as a list: the painted cells out of the accessibility tree, every day's value (or "Not logged") read off it a month at a time, three tab stops, a tap or Enter to open and step, and the fold and a month change never moving anything in one frame |
| `year-month-labels` | Year wrapped's twelve month names stay apart, uncut and on their own month's days at 390px, 200% zoom and desktop in both languages |
| `voice-task-names` | the voice task chooser's labels fit their segments in both languages |
| `segmented-chosen-clear` | Wrapped's chosen cadence stays clear of the track's chevrons in both languages at 390px and 200% zoom, and the chevrons fade in and out with the scroll |
| `android-door-motion` | outgoing Android door content fades; warm interruptions keep the intended screen, Back and reduced motion work, and gates remove journal content |
| `margin-note-dismissal-check` | changed margin notes ask before closing; keeping preserves the composer, untouched notes close silently, and failed or pending writes retain their admission |
| `record-dismissal-check` | a cancelled dismissal keeps unsaved record edits and the sheet's position |
| `letter-composition-check` | letter dismissal, Back and navigation preserve text/date; validation, rejected and delayed storage, retry, single write, reading, lock uses real routes |
| `save-and-failure-check` | a save confirms within 1.2s, a rejected save or delete says so and keeps its sheet, a double tap writes once, surgery notes ask before a switch, Today rings the mood saved today; effect types, appointment prep add/tick/flag, Add to appointment prep, dilation schedule and felt sense write once per double tap and say a failure |
| `today-logged-link-check` | Today's logged-at line is a link named for what it opens to the latest entry of the day, absent when nothing is logged, still a link on a return visit; the ringed face still starts a new entry |
| `day-step-check` | the day screen's previous and next controls step to the adjacent calendar day, one Back leaves the day for the screen it was opened from on a first and a return visit, and next stays focusable but inert on today |
| `recovery-key-departure-check` | every way off the recovery key screen asks before the key is lost; a lock hides the key from the gate and storage and the same key comes back after unlocking, until it is acknowledged |
| `recovery-key-replacement-check` | a recovery key replacement interrupted at each cut leaves the old key working until the new one is confirmed, says so after the restart, and finishes, redoes or discards from the screen; the gate promotes a waiting key and no key characters are stored |
| `missing-access-recovery-check` | retained encrypted storage with missing or unreadable access refuses setup, reaches recovery or confirmed Archive/reset, and keeps entry/photo counts and decrypted media through a new access mode and another cold boot |
| `photo-browse-compare` | browsing, selecting and wiping photos on a small library; the change-day button stays clear of every date caption at 320, 390 and 1280px |
| `entry-select-check` | holding an entry in Journal or Search, or Select and Space, picks it; the bar stars, unstars or trashes every pick, one Undo restores a trashed batch, and picks end with the screen including the mounted Journal door |
| `photo-grid-batching` | the grid stays whole batches deep at 3000 photos |
| `in-place-scroll-check` | opening and closing a photo and picking a chip keep the library's scroll within 1px; forward visits still open at the top and back still restores |
| `photo-export` | the export format and count are stated before anything is selected |
| `chosen-appointment` | history restores the room's question and answers; fresh visits start at question one, appointment answers stay separate, and web lock/unlock clears both |
| `appointment-entry-check` | appointment field order, saved values, suggestions, surgery links, draft dismissal, calendar handoff, deletion and the next visit card's body face; English and Polish at 390px and 200% zoom |
| `content-before-dates-check` | milestone, side-effect, cycle and hair-stage field order, saved edits, photo and anchor retention, preparation handoff, cycle visibility and shared editor safety; English and Polish at 390px and 200% zoom |
| `document-reader` | document identity, the enlarged reader, owner links and export, at 195/390/1280px |
| `empty-reflection` | Safe space's empty and sparse states, and a comfort link above the fold at 320x568 |
| `hair-removal-entry-check` | session field order, failed save and retry, duplicate taps, saved-owner photo continuation, library day, editing, deletion and privacy; English and Polish at 390px and 200% zoom |
| `hair-removal-recency-handoff-check` | the recency rows open their own area prefilled, and nothing saves before Save |
| `hair-removal-interaction-check` | saved sessions and expanded regions survive Back and interrupted navigation; recovery hides journal and editor content in both themes and motion modes, with painted captures |
| `roadmap-tick-motion-check` | ticking a roadmap step animates the box's fill, the tick and the strike rather than cutting them in |
| `search-filter-scope` | search says what its filter covers, and mode, body region and a scale range narrow it alone, with text and across a trip into an entry |
| `mark-edge-fringe` | no pixel of the mark's corners is brighter than the ground, at every size |
| `getting-started-cross-check` | Home's Getting started rows cross when done, frame by frame, and are static on a cold arrival |
| `noticed-effects-picker-check` | the entry editor's effects sheet follows the regimen, searches and takes several, and no row appears or leaves in one frame |
| `breathing-frames` | Safe space's breathing tide: nothing jumps, pops in or goes backwards across a cycle, pause, resume, a mid-breath reduced-motion switch and a trip to the background, and the Polish hold word fits the vessel |
| `tryout-save-check` | tryout label guidance, retained drafts, pending writes, discard, saved outcomes, navigation retry and photo ownership against real routes |
| `tryout-milestone-felt-check` | tryout felt-sense rows name their mood, and adoption sets the app name to the stored tryout name |
| `milestone-celebration-check` | the milestone add sheet lists every template with no shuffle, a new milestone asks for no felt sense, the celebrate switch saves, and Today throws no confetti for a milestone set not to be celebrated or an anniversary in a muted era |
| `dose-amount-check` | taken and changed doses refuse non-positive or non-finite amounts; fractions, skipped zero and animated EN/PL feedback survive |
| `range-editors-check` | regimen, dose-pause and tryout end-picker limits, inverted-save guards, equal/open bounds and feedback motion in English and Polish, light and dark; `RANGE_SIGNOFF` saves crops |
| `regimen-editor-check` | independent episode and schedule edits, retained drafts, failed writes, pending saves, pause and end actions, route discard and lock concealment |
| `regimen-change-dose-check` | changing the dose of a running episode writes nothing until saved, then ends it the day before and opens the next on the chosen day with the schedule and reminders carried; Undo restores the single episode; Care and the regimen list read both |
| `lab-pdf-check` | a PDF picked in the lab import reaches the review sheet page by page and only confirmed rows are saved, nothing is filed in Documents; a password-protected, 11-page, over-25-MB or unreadable PDF ends in a message and the picker; pages with no readable values end in the nothing-to-import sheet |
| `unplayable-media-pickers` | a picked voice or video file is kept only when a media element reads a finite duration above zero from it: a text file named .mp4, a 0-byte .mp3 and a PNG named .mp3 are refused with the existing toast, a real MP4 signature that will not decode says the format is the problem, a WAV and a MediaRecorder WebM are kept |
| `document-import-check` | document import field order, saved values, owner links, draft dismissal, failures and privacy in English and Polish |
| `accessible-names-check` | English and Polish accessible names retain lab analytes, values, units and dates, resource numbers and domains, and benchmark pitches and dates |
| `lab-entry-check` | lab result field order, saved values typed key by key, draft dismissal, failures and privacy in English and Polish |
| `amount-comma-check` | with the browser in English and the app in Polish, 1,5 typed into a lab value and a regimen dose saves 1.5, and a trailing comma stays while typing |
| `lab-same-draw-check` | three lab results from one draw take one entry of day, time and provider through the Add another offer, and the draw's cost is counted once |
| `lab-chart-marks-check` | every mark on the lab chart is reached by Tab and opened by Enter, Space or a tap, naming itself with its day and, for a regimen start, its dose and a link to that episode; two episodes of one drug read as two doses; the list for a screen reader says the same; the marks work again on a return visit |
| `wear-entry-check` | a wear session duration typed key by key keeps decimals and a minus, saves the hours typed and reopens as typed; empty and negative durations stay refused |
| `leave-lock-check` | leaving locks and unmounts the journal under Immediately; two-finger swipes do not lock under any timing; Restart keeps the running journal open |
| `milestone-era-handoff-check` | Milestones exposes era creation, shares the Settings editor with era bands and retains disclosure and scroll on return |
| `plane-date-labels-clear` | Two scales at once writes each date clear of every dot, the head's ring, the trail's joins, the readout and the other dates, inside the plot and at 4.5:1 on the card, with the head at the end and scrubbed back, at 390px and 1280px, light and dark, English and Polish, text at 100% and 200%; with motion on, no date arrives or leaves at full opacity in one frame across a play sweep and a keyboard scrub |
| `toast-stack-check` | two toasts up at once never overlap: deleting two entries inside one toast's four seconds leaves both Restore actions reachable at their centre and across a 48px target, each restoring its own entry; the earlier toast never moves while the newer arrives above it, and the later one travels into the gap over several frames when the earlier leaves; the stack centres on the content column at 1280px, failures over an open sheet stack at the top undimmed, reduced motion keeps the stack, and a lock clears it |
| `update-notice-check` | the waiting-update notice sits 12px under the field at the inset phone width at 390px and at the full 680px header width at 1024px and 1280px, with the rail and column keeping their places and widths; it opens and closes over several frames with the line under it travelling instead of jumping; a navigation carries it as one object from under one field to under the next, and on one side of a transition it fades; it is announced once, not by every screen that draws it; a dismissal survives lock and unlock without a second announcement, a fresh page offers the release again, unlock remounts Home and preserves an unsaved editor note on its route, Update now still hands over, and reduced motion cuts it in at the same place |
| `device-bound-writes` | device-bound mode reuses its wrapping key and keeps its private key out of reach, and a failed metadata write or close leaves the journal openable, on real OPFS and IndexedDB |
| `device-bound-cleanup-check` | a failed PIN removal says it is incomplete and keeps retry available, a retry removes the old key material, and a cold PIN boot removes a surveyed leftover after a successful unlock |
| `pin-credential-contention` | on the cold, session and Settings PIN gates in English and Polish, a correct PIN waits for held credentials without touching the throttle, a competing credential change is refused, and only a genuine wrong guess counts |
| `restore-preferences-check` | an Archive Replace killed before, between or after its preference writes, or after COMMIT, boots into a complete row and preference pair |
| `neighbour-links-check` | a lab result opens the regimen of its day and back lands on its analyte, a roadmap goal's milestone row opens that milestone and back reopens the goal, a surgery that calls for dilation and its schedule link both ways, and a pose with two shots opens the export on that pose alone; each absent link stays absent |
| `third-language-check` | a made-up third language added to `project.inlang/settings.json` with an empty catalogue passes the type check, the catalogue check and the production build with no other edit; the build holds a startup graph and a locale selector entry for it, and its messages read as English |

### `npm run test:guards:built` (demo build, then a production build)

| Probe | Holds |
| --- | --- |
| `bfcache-journal-check` | real BFCache Back and Forward restore journal reads and writes, including a held admitted save through navigation and reload, another navigation during a held private reopen and its late reply, without bypassing lock policy or retaining obsolete workers; every return (unlocked, timed-lock and reduced motion) is sampled each frame for 1.5 s: the app root fades back in with no opacity step above 0.6 and at least 3 half-faded frames (locked included, gate fades), reduced motion fades over --dur-crossfade the same way, and no CSS entrance of a screen plays over the restored app |
| `name-refusals-check` | a blank comfort item, tag, tag group, body region or custom scale name is refused with a line under the field and the sheet stays open; a tag or scale named like another (ignoring case, surrounding spaces, and a built-in's shown name) or a rename onto a sibling is refused the same way |
| `long-names-check` | a 10,000-character name with no spaces stays inside its row or card at 1280, 390 and 320 in a tag (manager row and entry picker chip), a custom scale, a body region, a milestone and an appointment's place and note: the screen's scroll region does not grow past its width and no button leaves the viewport |
| `date-picker-check` | the date picker's day targets are 48px and own their edges; arrows, PageUp/PageDown, Shift and Enter work; typed entry refuses a day the calendar lacks; the arrows and the month drum turn months; Escape closes the drum before the picker and the picker before its sheet, at 320-430px, 200% text and 200% pinch |
| `date-picker-motion` (`--themes light --gate`) | the date picker opens, closes, turns a month by arrow, finger and trackpad, springs back, stretches at a bound, jumps to Today and through the month drum without a yank in any sampled frame, and a swipe past the threshold turns the month while a short one and one past a bound do not; `--out <dir>` keeps the frames for a flipbook |
| `time-picker-check` (`--themes light --gate`) | the time picker opens on the stored time, steps by arrow, brings a tapped row to the band, rests a flick on a whole row, turns both drums to a typed time, refuses a time that is not one, commits on Use time, leaves the value on Escape and gives focus back, offers Clear only on an optional field, and a downward swipe on a drum at 00 does not move the sheet; no drum moves its whole five-row window in one frame and the surface never arrives or leaves in one; `--out <dir>` keeps the frames for a flipbook |
| `sheet-back-check` | browser Back closes a clean sheet and asks Discard / Keep editing over typed text, the page and its history stay put, Forward reopens no sheet, Escape, the scrim and Back leave no inert region or scroll lock, Escape and the scrim over typed text ask too, a scrim tap with the date picker open raises no error, and a delete question opens over the dose sheet so Back and Cancel leave the sheet and its change in place |
| `sheet-focus-check` | a sheet takes focus and gives it back, on appointment, lab and dose screens |
| `no-auto-keyboard` | no screen, the new-entry editor and search included, arrives with a text field focused, so a phone never opens with the keyboard up |
| `dose-editor-copy-check` | dose editor labels and field order in English and Polish, without duplicate prompts |
| `dose-save-check` | Dose saves close and confirm through Care, Quick add and Today, preserving navigation and single-row confirmation |
| `sheet-navigation-leftover-check` | a sheet clears within 200ms of navigating away by tab bar or link, none left in the DOM, and Escape right after doesn't act on the departed one |
| `settings-scroll-check` | Settings scroll survives detail returns and manager sheets; fresh visits start at the top and gates hide manager content |
| `sheet-touch-drag-check` | a finger dragging a sheet down from its handle or body moves it with the finger and a long swipe dismisses it (real CDP touch, where `touch-action` applies) |
| `yank-sweep` (`--scenes doses-sheet,care-log-a-dose,care-next-dose,surgery-sheet,regimen-add,settings-about,settings-about-close,letters-compose,eras-add,hair-removal-save,letters-reading-close,letters-save,letters-return,doubt-evidence-see-all,care-stock-add,sheet-quick-add,span-offer-appear,roadmap-open-goal,roadmap-add-sheet,calendar-month-open,calendar-month-close,home-tile-close --gate`) | an ordinary sheet's rise and scrim fade actually play rather than teleporting open/shut in one frame, a save that closes its sheet and returns to the list moves nothing the person can see, a letter closes under its mask (button and long text fold away, list stays put) and the first letter fades in over the empty notice, leaving scrolled Letters for Transition is measured, settling a Stats span opens the naming offer without the readings below it jumping, a goal sheet opening takes no focus ring a tap would not draw, the wear tile stopped on Home hands its room back with nothing under it landing in the frame its tier is removed, Log a dose and Next dose on Care arrive at the dose log without the sheet opening under the leaving screen, and opening the calendar month fades its faces, dots, key and chips in after the days have unfolded (and folding fades them out first) rather than landing them in a frame or two - `--gate` exits non-zero on any style yank; render findings don't gate (tickets 149/231/152's scrim-blur-fade-in false positive) |
| `tryout-form-check` | what a screen reader is handed for the tryout form's fields |
| `media-transport-check` | both players' transports work by keyboard, speak their position, go full screen and run offline |
| `care-dose-days-labels` | Care's dose days header and each block's last and next dose do not collide at 390px, in English and Polish |
| `span-handle-drag-yank` (`--runs 3 --viewport 390x844,1280x900 --motion normal,reduce`) | dragging a Look back span handle with a real pointer, then a release, a band tap and a key press, change the dates under the rail in place on one reading node at full opacity, never two painted over each other, under reduced motion too |
| `care-cold-load-yank` | Care's cold load at 1x and 4x CPU, at 390x844 and on the 1280x900 desktop: no dose days cell steps sideways, the grid keeps its top and height, nothing below the care read paints before the grid, what it answers with fades in, the nav pill never paints wider than its tab, and once the grid's last animation has ended its pixels do not change again (today's ring re-rasterized a pixel off) |
| `care-dose-arrival-yank` | Log a dose and Next dose on Care, at 390x844 and 1280x900: the dose log's editor sheet attaches only after the arrival transition has ended, so no frame draws the log's list over the sheet's body map and fields |
| `wear-tile-close-yank` | stopping the Home wear-timer tile collapses its own tier's row rather than snapping the agenda up under a still-visible ghost, even when an unrelated fold promotion lands the same tick, and the block under the tier and the dose card beside a snoozed ready letter move 2px or less in the frame the tile's node is removed - held at 390x844 and at 1280x900 (`--viewport 390x844,1280x900`) |
| `day-cold-load-yank` | The day view's cold load at 4x CPU: margin notes and dose drug names land with the day's records, never after |
| `entry-editor-return` | The entry editor's Save keeps an accessible name, its date line clears the header, save and delete return to Calendar, Search (query kept), a day, and delete says Moved to trash with Restore or says it failed; the header field spans the same box as Care's and Day's, an opened Photos, Voice or Video section lands above the foot, and an untouched scale draws no thumb or fill and saves no value |
| `calendar-month-a11y-check` | the open calendar month is a list named by its month with one item per day, every day says its date, axe finds nothing in it, Tab walks the date links in order, and every link is 48px or more without overlapping at 360, 390 and 411px phones and the 390px desktop page (320 is printed only) |
| `quick-add-focus-check` | Enter on the add button puts focus in the quick-add fan, a labelled modal dialog over an inert screen; Tab stays in it and Escape gives focus back to the button, also after a slide onto a target; arrows on Today's mood faces move focus and open nothing; a keyboard screen change and quick add's mood land focus on the new screen's h1 with the tab title unchanged; each onboarding step's question takes focus and names the name field |
| `chart-a11y-check` | every screen that places a chart card has an unbroken heading order and no axe target-size, nested-interactive or heading-order finding; the changes line's marks meet 24px and each has a 48px row, the Look back rail's reachable controls are its two 48px handles and its list holds every fact it draws at 320 and 390px |
| `axe-screens-check` | axe-core's WCAG 2.0 to 2.2 A and AA rules find no serious or critical violation on any top-level demo screen or on the sheets its buttons open (up to 3 a screen), in the trans palette, light and dark, at 390px; the only skips are the scoped entries in the script, each with its reason |
| `changes-methodology-check` | the changes screen's methodology disclosure and record action |
| `entry-pending-save` | delayed encrypted attachment writes freeze every entry field, block duplicate saves and departure, retain drafts on failure, and allow correction and retry in English and Polish |
| `entry-move-check` | a saved entry's day and time change from its date line without touching unsaved edits, Undo puts them back, a later Save keeps the moved day and Back asks nothing, in English and Polish |
| `tag-picker-find-check` | with forty tags the entry editor's tag picker narrows on three letters, leads its recent row with the latest entry's tags, and adds a tag in place that is picked, saved with the entry and offered again |
| `entry-step-stops-recording` | moving to an earlier step of a new entry while recording ends the microphone track and keeps the take, and a take still waiting on the permission prompt is cancelled |
| `radio-groups-gallery` | radio groups select by keyboard and the mood faces have full targets (a guard despite its name) |
| `prep-context-check` | an empty prep list still shows the next visit and keeps every section |
| `debrief-offer-check` | the appointment debrief loop, end to end |
| `home-fold-reserve` | nothing under Home's reserves moves in one frame on a cold open, with a right, wrong or missing guess, or when a notice inside one is dismissed |
| `setup-tablet-fit` | setup fills the window at phone and tablet widths, the finish leaves the field where Home draws it, no line of reading text runs past 80 characters at tablet widths, and the welcome's language switch sits 10px under the field's top edge |
| `cold-screen-moves` | no top-level block steps in one frame after a cold open's first paint, on the sixteen screens where one did (a heading-led ReadGate's margin, a late block cut in); `--routes` sweeps any others |
| `screen-part-last-row` | a row arriving or leaving last in a screen part, on `disclose`'s first frame, moves nothing and leaves the row before it its own margin |
| `more-search-nothing-found` | typed past its last area or record match, More's search collapses the last card and the "nothing found" notice arrives clipped, with nothing painted vanishing or jumping (a box clipped whole or transparent in both frames of a step is not counted, ticket 224) |
| `documents-rows-settle` | the documents list's first group never changes height after it paints on a cold load (row link lines and the size line land with the list), at 4x CPU |
| `tile-arrival-timing` | Today's and Look back's tiles land within 250ms of a warm tab switch and 300ms of a cold shell, and a revisit paints them in its first frame with no placeholder and nothing moving, on the web tier (the Android bridge is ADR-0089's device record, not this) |
| `home-ambient-check` | Today settles 7 seconds after the last touch: each sun ring finishes its breath at scale 1 and each face holds a still pose with open eyes, nothing then animates, restyles, lays out or paints, and a touch wakes the rings from rest and the faces from their held phase; reduced motion, light and dark |
| `route-swap-nav-reads` | no door change reads the bar's or the rail's layout while the route swap's View Transition update callback is pending, at 390x844 and 1280x800 |
| `home-idle-raster` | In the seconds after a touch on Home, sun breath runs on the compositor and faces wake only while moving; raster work stays within the timer-tick budget |
| `cover-loops-check` | once a sheet's or Quick add's scrim has arrived over Today or Settings, no endless animation behind it runs, and as it clears each carries on from the time it was paused at, light and dark |
| `demo-worker-startup` | a fresh demo seed draws its photos, while returning startup opens the existing journal without unused photo preparation |
| `boot-error-alone` | a boot that fails on an unreadable journal shows its notice and nothing a booted app draws, and Today leaves by crossfade rather than a cut; a refused SQLite wasm and a worker served without COEP reach the same notice; the notice names the failure in words rather than the driver's, and a development build's journal (below the baseline) gets the start-over way out and no retry; a normal boot, and one at 6x CPU, still reach Today |
| `restore-previous-journal` | after a migration fails past its copy, the failure screen offers the journal from before the update and restoring it boots, on the web (a control retry of the stamped live file must fail); an interrupted restore finishes by itself on the next boot; "Try opening again" pressed the frame it appears boots like a slow retry, 5 of 5 |
| `day-addresses` | malformed day addresses keep the unavailable notice, navigation and Back; ISO dates select the right day, future entries are refused, and same-route navigation reads the second letter |
| `search-return-privacy` | a search restored after opening an entry never writes its query to Web Storage, and a closed profile holds no trace of it |
| `public-demo-check` | the hosted demo build (ENGENDER_PUBLIC_DEMO=1): a no-index document with no manifest, no development controls in the bundle, the invented-journal line on Home, a barless editor and a sheet in English and Polish, a bar with language, theme, Phone or Web and Start over only, the journal under its own database name, no install offer, export and import stopping with the demo line, a language switch that rebuilds Nina's journal, and no page-opening count |
| `setup-offers-check` | against a production build, a passphrase setup ends on a recovery key offer and a no-lock setup does not, finishing untouched lands on Today, and the recovery key row finishes setup and opens the key screen over Today |
| `device-recovery-check` | recovery after real key loss, against a production build, where the first run is real |
| `gate-retry-other-tab` | against a production build, a passphrase journal locked immediately and unlocked in a second tab leaves the first tab's unlock failing with nothing written; Try opening again returns to the passphrase gate and never opens the journal by itself, and once the second tab is closed the passphrase there opens it without a reload |
| `settings-erase-check` | Settings' Delete everything in passphrase, PIN, biometric (virtual authenticator with PRF) and device-bound (the web's Unlocked) mode, against a production build: Support my work link (engender.app/support) immediately above About; a saved photo makes the OPFS fixture independent of deferred housekeeping; cancelling preserves every root entry and photo byte; confirming lands at first run saying so once (a reload does not repeat it) with no device key left; a new journal finds nothing from before (a control search finds the entry first) |
| `reset-restart-check` | Delete everything killed within 160 ms of the reset, at seeds 6501 to 6530, against a production build: an erased cut returns to first run with no app-owned mirrors or preferences left, and a partial cut keeps an openable journal |

### Written as a guard, not in CI yet

| Probe | Why not |
| --- | --- |
| `locale-25` | Polish weekdays, decimal values and translated joins at 390px, and a 30 MiB PNG import against the 25 MiB document ceiling. Run after a build. |
| `return-floor-check` (`npm run test:return-floor`) | Fails today: at 195px the English milestone subtitle is wider than its row and `.kit-row-sub` cannot break the word. Promote it once that is fixed. |
| `a11y-targets-large-text` | Measures targets, overlap and title fit at 320 and 390px with text at 100% and 200%, plus selected screens at 195px and the bottom-nav names. Targets must reach 48px; the threshold is proved with planted 47px and 48px controls. Calendar date links at 320px are reported only. |

## Browser probes

`npm run test:browser` runs `browser-tier/run.mjs`, which mounts components and screens (`browser-tier/*.html` with a `*-probe.ts`) over encrypted SQLite in Chromium, then the scripts named in the npm script, each of which is also its own required CI browser job. Run any of them directly with `node`. Set `BROWSER_ENGINE=firefox` where a probe supports Firefox.

Imported by `browser-tier/run.mjs`; `care-read`, `read-failures` and `source-record-links` also take `--gallery`, and `care-read` covers every palette, theme, 200% zoom and disguise:

| Probe | Checks |
| --- | --- |
| `care-read` | Care's reads, empty timeline, regimen-only schedules, nonprojectable stock and record motion. |
| `care-dose-links` | Care's dose days rows for concurrent regimens, and the last dose, next dose and nothing-logged links that open the dose log on that drug. |
| `read-failures` | A refused read says so instead of rendering a partial screen. |
| `source-record-links` | Opening a record from its source (a document page, a photo, a timeline milestone) and the return link back to the same place, including after an edit or a failed read. |
| `timeline-fact-selection` | Tap targets on a crowded journal at 390 and 195px: Care's dose links, and Look back's rail bands, notches and range handles, without overlap. |
| `pin-progress-status` | The PIN gate's progress and status sentences. |
| `gates-say-what-happened` | Each pre-unlock gate names what happened and offers the right retry. |
| `lookback-presets-check` | The four stretch presets on Look back and on a reading: each sets its stretch, the rail's ends travel there, and the door keeps it on return. |
| `lookback-opens-days-check` | A point on Look back's day chart opens that day and a mood-strip segment lists its entries, with and without a pointer; Back returns to the same reading. Builds a demo build or takes `--url=<base>`. |
| `compare-swap-check` | Compare's swap exchanges the periods with every figure rolling, and the next-stretch preset is not offered when it would pass today. |
| `warm-schema-check` | A newer schema written by another driver is refused before private reads or key publication, on unlock and on retained return. |

Run after the app is built, as part of `test:browser`:

| Probe | Checks |
| --- | --- |
| `update-handover-check` | Worker takeover, delayed readiness, held journal writes and draft recovery across an app update ([fixture limits](update-handover/README.md)). |
| `credential-change-check` | Credential publication held across a real Settings lock and unlock; overlapping changes and resets rejected. |
| `protection-change-check` | Current-protection prompts for PIN, passphrase and a fake WebAuthn PRF authenticator; recovery key replacement. |
| `stalled-reopen-check` | Withheld schema, preference and reference replies during unlock give bounded disposal and a retry without reload. |
| `restore-commit-check` | A held or failed COMMIT during restore, then reopening and the orphan sweep. |
| `language-confirm-check` | The Settings language sheet: arrow keys do not apply, Enter, Space and touch do, and each choice survives the reload. |
| `settings-search-check` | Settings search finds pages and sheets in English and Polish, and shows the no-result notice. |
| `onboarding-language-check` | The welcome's language switch on a real first run of the production build: the choice survives the reload and the access-mode step. |
| `journal-history-check` | Journal month and expanded-row restoration across Back. Set `JOURNAL_HISTORY_ANDROID=emulator-NNNN` and `JOURNAL_HISTORY_CDP` to run it against an owned emulator's isolated APK. |
| `secret-reveal-check` | Show and hide on passphrase and backup password fields, by pointer and keyboard, and re-hiding on leave. |
| `photo-selection-check` | Three photos picked in the library: starred and unstarred together, and shared as three files behind the plain-file warning. |
| `late-dose-check` | Tapping an unlogged past day on the Schedule tab opens the dose editor on that day; saving and Undo behave. |

Run on their own:

| Probe | Checks |
| --- | --- |
| [`browser-tier/capability-run.mjs`](browser-tier/capability-run.mjs) | `npm run build && npm run verify:capabilities` runs the production and lifecycle matrix in Chromium, Firefox and WebKit. WebKit runs in the Playwright container pinned in the script, so Podman (or `CONTAINER_RUNTIME`) is needed. `CAPABILITY_OUTPUT` names a new evidence directory. Pre-release, not in routine CI. `npm run verify:capabilities:lifecycle` runs the lifecycle half. |
| [`browser-tier/verify-build.mjs`](browser-tier/verify-build.mjs) | Offline behaviour of the production build; part of `npm run verify:build`. |
| [`browser-tier/ocr-offline.mjs`](browser-tier/ocr-offline.mjs) | The real OCR engine after an offline reload, English and Polish lab extraction. Part of `npm run verify:build`. |
| [`browser-tier/lab-pdf-offline.mjs`](browser-tier/lab-pdf-offline.mjs) | A PDF picked in lab import is drawn and read offline. Demo build. |
| [`browser-tier/provider-suggestions.mjs`](browser-tier/provider-suggestions.mjs) | Saved provider chips on lab result and hair removal editors. Takes an optional `root` to test another checkout. |
| [`browser-tier/splash-check.mjs`](browser-tier/splash-check.mjs) | Splash cap, first tap and concealed input, with each check refusing its own injected defect. `SPLASH_RUNS` sets the repeat count. |
| `search-return-privacy` | After `VITE_DEMO=1 npm run build`, the Search query is restored on return but written to no Web Storage owner or profile file (Firefox session files decoded). |
| `manager-lifecycle-check` | Entry managers stay closed after navigation and Back. Takes an emulator serial and isolated package to repeat on Android. Also runs in the browser tier. |
| `old-addresses-check` | Every retired route address renders the unknown-address screen with a link to Today. Also runs in the browser tier. |
| `safe-space-row-check` | Held reads, pool visibility and row motion on safe-space screens. |
| `late-reads-check` | Good moments and Tryouts show nothing before their read answers; a refused read says so. |
| `journal-field-profile` | Synthetic canaries typed into entry note, tag and PDF title fields are absent from closed Chromium and Firefox profiles. `--expect-leak` requires detection on an unprotected baseline. Scanners: `profile-canaries.py`, `unmozlz4.py`. |
| `care-history` | Drug names typed in Care stay out of browser history and session files in both engines. |
| `journal-text-links` | Old Log, lane and search addresses leave no `drug`, `lane` or `q` in the URL. |
| `retained-client-check` | Two built releases switched under retained pages, online and offline. `node tests/retained-client/prepare.mjs <dir>` builds A and B; then `--a <dir>/A --b <dir>/B`. `--baseline-ref <ref>` substitutes that ref's worker for B. |
| `pdf-retained-client-check` | First PDF in an old controlled page across a release switch, with the real nginx snippets in Podman. `tests/pdf-retained-client/prepare.mjs` builds the pair; `CONTAINER_RUNTIME` and `NGINX_IMAGE` override the runtime. |
| `page-load-browser` | A production build sends no page-opening count on opening or reload. |
| `page-count-hosting` | The page-count privacy boundary through real nginx and a capture server. Needs Podman. |
| `android-r8-artifact` | After a release build, `node tests/tools/android-r8-artifact.mjs [mapping.txt]` checks the R8 mapping against the native plugin registry and annotations. |
| `yank-sweep-strip-check` | Reads a yank sweep's saved casts and checks the status strip against `--bg` in every frame. |
| `android-tab-status-strip` | Samples tab and system-icon backgrounds in an Android WebView; demo build and an attached device. |
| `palette-name-wrap` | Palette picker flag names stay at `--text-xs`, wrap only between words and fit two lines across widths and text sizes. Dev server. |
| `guard-recovery-proof` | Runs disposable synthetic guards through the production runner and checks retry, revision identity and retained evidence. |

## Android probes

[`android-tier/README.md`](android-tier/README.md) covers the emulator runner (`npm run test:android`) and its environment variables. These probes take an owned disposable emulator and an isolated `dev.engender.app.test.*` package, never a physical phone or the real package. Build the probe bundle with `ANDROID_TIER_PROBE=<name> npx vite build --config tests/android-tier/android-tier.vite.config.ts` after `npm run build && npx cap sync android`. The header of each script lists its arguments and environment variables.

| Probe | Checks |
| --- | --- |
| [`android-tier/credential-power-cut.mjs`](android-tier/credential-power-cut.mjs) | QEMU power cuts at seeded offsets during PIN and passphrase changes; the surviving credential must open the same SQLCipher record. |
| [`android-tier/backup-power-cut.mjs`](android-tier/backup-power-cut.mjs) | Power cuts during foreground and `BackupWork` backup delivery; the newest retained backups must restore every row and attachment byte. |
| [`android-tier/pin-count/run.mjs`](android-tier/pin-count/run.mjs) | PIN attempt accounting across SIGKILL, force-stop, activity dismissal and reboot. |
| [`android-tier/key-gate/run.mjs`](android-tier/key-gate/run.mjs) | The Android key gate after the prompt's fragment state is saved: retry after cancel, fingerprint reopen, busy released after lockout. |
| [`android-tier/ocr-offline.mjs`](android-tier/ocr-offline.mjs) | Production OCR on synthetic English and Polish images in airplane mode. |
| [`android-tier/renderer-recovery.mjs`](android-tier/renderer-recovery.mjs) | Killing the WebView renderer leaves the PIN gate, no private DOM and the draft restored after unlock. |
| [`android-tier/lock-gate-back.mjs`](android-tier/lock-gate-back.mjs) | Hardware Back at the PIN and key gates. |
| [`android-tier/update-row-absent.mjs`](android-tier/update-row-absent.mjs) | The web "Check for updates" row is absent from Settings, About and Settings search on Android. |
| [`android-tier/wear-reminder-hours.mjs`](android-tier/wear-reminder-hours.mjs) | The wear reminder hours field, which renders only on Android. |
| [`android-tier/focus-arrival.mjs`](android-tier/focus-arrival.mjs) | Cold unlock focus, and that only the active retained door takes focus. |
| [`android-tier/kdf-budget/probe.ts`](android-tier/kdf-budget/probe.ts) | Archive key derivation fits its time budget in the installed WebView; the instrumentation test refuses other packages. |
| [`android-insets/run.mjs`](android-insets/run.mjs) | Window insets, cutouts, rotation and the keyboard on Home, the entry editor and a template sheet across API 33, 35 and 36 ([matrix](android-insets/README.md)). |
| [`manual-export/run.py`](manual-export/run.py) | Opt-in physical-phone probe of the system file picker; takes the shared phone lease. Build steps are in the script. |
| `test:android:upgrade` | Installed-upgrade stage on a named emulator ([stage](android-tier/installed-upgrade.md)). |

## Galleries, measurements and sweeps

[Manual test tools](tools/README.md) lists the commands and build requirements for every gallery, measurement, frame sweep and field-text probe. Other retained tools:

| Probe | Purpose |
| --- | --- |
| `journal-book-height` | Journal book height on a demo build. |
| `journal-book-print-diff` | Printed journal output compared between demo builds. |
| `journal-book-summary-gallery` | Journal book summary crops. |
| `regimen-editor-gallery` | Regimen editors on a demo build. |
| `letter-composition-gallery` | Letter composition and discard across palettes, themes, languages and 200% zoom. Demo build. |

## Helpers

Imported by the probes above and not run on their own: `browser-harness` (Chromium launch, reporting, `settlePage`), `chromium-path`, `serve-build`, `build-requests`, `cold-screen-sampler`, `probe-handshake`, `palettes`, `png-decode`, `pdf-fixture`, `photo-fixture`, `prep-fixture`, `media-fixtures`, `fake-microphone`, `motion-sampling`, `setup-flow`, `frame-band-distances`, `contrast-walk`, `yank-sweep-core`, `field-text-core`, `field-text-edge-series`, `device-evidence`, `picker-motion-yanks`, `native-search-cancel`, `search-return-flow`, `run-guards`.

## Node suites with switches

| Suite | Switch |
| --- | --- |
| [`tests/fuzz/fuzz.test.ts`](fuzz/fuzz.test.ts) | Seeded importer and Archive fuzzing inside `npm test`. `FUZZ_LONG=1 FUZZ_SEED=7 npm test` runs the long mode; the header lists the other variables. |
| [`src/lib/data/archive/daylioBackup-performance.test.ts`](../src/lib/data/archive/daylioBackup-performance.test.ts) | `DAYLIO_PREVIEW_BENCHMARK=1` on a quiet host reports Daylio preview durations. Skipped otherwise. |
| [`tests/node/release/check-first-load-budget.test.ts`](node/release/check-first-load-budget.test.ts) | Gates the startup graph against the committed budget. `npm run check:first-load-budget` measures a production build; `node scripts/check-first-load-budget.mjs --record` records an intended change, to be named in the budget file's note. |
| [`tests/node/release/check-release-artifacts.test.ts`](node/release/check-release-artifacts.test.ts) | Signs disposable APK and AAB fixtures and runs the release verifier against them. Needs a JDK (`jar`, `keytool`, `jarsigner`) and an Android SDK (`ANDROID_HOME` or `ANDROID_SDK_ROOT`) with build-tools and a platform `android.jar`. Production pins come from [SECURITY.md](../SECURITY.md#android-signing-certificates). |
| [`tests/node/tooling/ci-checks.test.ts`](node/tooling/ci-checks.test.ts) | Covers the local F-Droid report. Identical unsigned APKs do not establish F-Droid reproducibility; that takes the [channel verification](../deploy/README.md#android-channel-verification). |
| Calendar zones | CI runs the Node suite under `TZ=UTC` and `TZ=Europe/Warsaw`. For a local portability check run `npm test -- --maxWorkers=2` under other `TZ` values such as `America/Los_Angeles`, `Australia/Lord_Howe` and `Pacific/Chatham`. |
