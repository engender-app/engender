# Support policy

Support for this project is intentionally narrow: enough detail to reproduce a
problem, without asking anyone to hand over private journal content.

## Where to ask for help

- General bugs and questions: GitHub Issues (public).
- Private support: help@engender.app.
- Security-sensitive issues: use the private process in `SECURITY.md`.

## What to send

The quickest route is Settings, then About, then Report a problem. The app
shows the whole report first: app and schema version, web or Android, the phone
model, browser or WebView version, system version and build, access mode,
whether disguise is on, and the app language. It holds nothing from the journal. Send by email opens a draft in
your own mail app, so the mail comes from your address and names the app. Copy
puts the same text on the clipboard for a GitHub issue. The app sends nothing
itself.

After an error the app did not expect, the next time you get in Today offers
the same report with a Last error block: the error's type, where in the app's
code it happened, and the version and day. If the app keeps failing before it
can be unlocked, the lock screen offers Report a problem after two tries.

Written by hand, a report needs:

- App version, from Settings, then About.
- Platform (web or Android build), browser and OS version.
- Reproduction steps using synthetic entries if possible.
- The exact error message text, redacted if it contains personal content.

## What support will never ask for

- Passwords or recovery keys.
- Backup or archive files.
- Screenshots that show entries, notes, reminders, labs or photos.
- Raw logs that carry journal content.

Any one of those can hold a complete transition history, and almost every bug
can be reproduced from a version, a platform and a list of steps instead.

## If that is not enough to reproduce it

Then the next step is to work out a synthetic reproduction together: the same
sequence, on entries invented for the purpose. Real entries stay where they are.

## Correspondence

Private support email and downloaded copies controlled by the maintainer are
deleted within 30 days after resolution. Personal journal material sent by
mistake is deleted when noticed and is not used for debugging. Issue records
may retain technical findings without personal journal content.

GitHub issues are public. Private vulnerability reports follow GitHub's
separate process. Deletion from the maintainer's mailbox does not promise
deletion from GitHub, provider backups or copies held by other people.
