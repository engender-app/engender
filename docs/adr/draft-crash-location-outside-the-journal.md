# A crash's code location may wait outside the journal until the next start

Status: Accepted
Decided: 2026-12-03
Last reviewed: 2026-12-04
Amends: the rule that everything the app keeps about a person is inside the encrypted journal

The app collects no crashes and sends nothing on its own. A person who meets a
defect can send a problem report from About, but by then the moment is gone:
nothing says where in the code it broke. The journal can be locked when an
error happens, or it can be the thing that failed to open, so a record of the
error cannot be written into it.

## Decision

The web build, Android's WebView included, keeps one record of the newest
uncaught error or unhandled rejection in localStorage, outside the journal
(Alicja, 2026-12-03). It holds the error's type name, the app's own code
locations, the app version and the local day. Never the message or a
rejection's reason, since either can quote journal text. An error with no
frame from the app's own origin, such as an extension's, leaves no record.

The record lasts until the next start that gets past every gate into the app.
That start offers it on Today once; sending, copying or dismissing ends it.

A second value beside it counts the starts in a row that never got in. After
two, any gate offers the problem report under a label that names no app.

On Android, a crash of the app's own process leaves the same kind of record,
class names and frames, in the app's private files.

Both values are device-local, in no Archive or export, and go with "Delete
everything" and a reset.

## How it is kept

`src/lib/support/crashRecord.ts` reads the stack and owns both keys, under the
`engender-` prefix that `clearBrowserMirrors` in `reset.ts` already sweeps.
Before reading frames it skips everything ahead of the first `at` line, which
is where V8 repeats the message, and it keeps a type name only if it is a
plain identifier. `lastCrash.svelte.ts` holds the current start for the gate
and Today, and `hooks.client.ts` begins it before anything else runs: two
listeners hold what is thrown until `crashRecord.ts` loads as its own chunk,
so the parser stays out of the first load. When a
start gets in, it forgets only the record it found. One written during the
session is left for the next start.

A location means nothing in a minified chunk without that release's source
maps, so each release builds them and attaches them to the GitHub release as
`engender-web-sourcemaps-<version>.tar.gz` (Alicja, 2026-12-03). They are not
served, not precached and not in the APK: `scripts/source-maps.mjs` moves them
out of `build/` before anything packs it, and `check-release-artifacts.mjs`
fails a release whose APK or web bundle holds one. The Android build differs
from the web build only in static OCR files, so the same maps read a location
from the APK's WebView.

On Android, `crash/NativeCrash.java` installs a default uncaught-exception
handler first thing in `JournalApplication.onCreate`. It writes the class
name of the exception and up to three causes, and up to 12 frames each,
leaving out what a cause shares with the trace around it, never
`getMessage()`, then hands the exception on to the handler that was there
before, so the app ends as it always did. A WebView renderer that goes away
is recorded as its own kind with no frames. `NativeCrashPlugin` lets
`lastCrash.svelte.ts` read the record, show it in place of a web one and
forget it on the same events; `DeviceStores` deletes it on a reset. Android
does not back up the app's files. Release frames are minified, so R8 keeps
line numbers and each release attaches its mapping file as
`engender-android-mapping-<version>.txt`.

## Consequences

- Someone with the unlocked phone can read in localStorage that the app
  failed, on which day and in which file of the bundle. They learn nothing
  about the journal, and the key name already says the app is installed, as
  the other mirrors do.
- An error the platform gives the app no chance to see leaves nothing:
  Android ending the app for memory, a force stop, an app that stops
  responding, a hung page. A failure in
  the code that runs before `hooks.client.ts` is missed too.
- A person who closes the lock screen twice without unlocking is offered a
  report they did not need. The label is quiet and changes nothing until it
  is pressed.

## Considered

- **Keeping the record in the journal.** It cannot be written while the
  journal is locked or failing to open, which is when it matters.
- **Keeping the message.** It is the most useful line for a developer and the
  likeliest to hold someone's words. The type and frames are enough to find
  the code.
- **Sending reports automatically.** Ruled out by the product: the app sends
  nothing, and Android keeps no `INTERNET` permission (ADR-0100).

History: written 2026-12-04 for the problem report feature, ticket 02; the
Android record added by ticket 03.
