# The web build's backup password lives in the journal, readable only after unlock

Status: Accepted
Decided: 2026-12-03
Last reviewed: 2026-12-04
Supersedes: none

In Chrome and Edge the web build writes encrypted backups into a folder the
person picks, as Android does (web-scheduled-backups). A backup the person does
not press for needs the password without asking for it.

## Decision

The backup password is a device-local value inside the encrypted journal
(Alicja, 2026-12-03). It is a row in the `pref` table that the preference
catalogue does not name, so it is read only through the open journal and is
never in the plaintext boot mirror, the in-memory preference projection or any
Archive. It is set and changed only in its own step, typed twice; a different
password in the export field is refused, never adopted, as on Android.

The backup destination is the picked folder's handle, kept in IndexedDB with
the time of the last verified backup. It belongs to this installation, travels
in no Archive and goes with a reset.

## Why not the other two

- **A derived key.** Every Archive carries its own salt, so a stored key opens
  only the archive it was derived for. Folder sync has to open another
  device's archives, which needs the password itself.
- **Asking every session.** It leaves almost no schedule: a backup would wait
  for the person to type the password, which is a manual export.

## How it is kept

`src/lib/data/journal/backupPassword.ts` reads and writes the row as part of the
archive area. A catalogue preference would not do: the projection in
`prefs/store.svelte.ts` keeps its values across a lock, and catalogue keys are
what the boot mirror and `PORTABLE_KEYS` choose from. `readPreferences` skips a
row it has no key for, and Replace writes portable keys only, so the row
survives both. A read made while locked waits behind the journal's session gate
until unlock. `src/lib/data/archive/backup-password.ts` holds the two rules for
both platforms; Android's password stays in the Keystore behind the bridge
(ADR-0042).

`src/lib/data/archive/web-backup-destination.ts` keeps the folder handle. A
handle is kept by structured clone, which SQLite cannot hold.

## Consequences

- The cleartext password reaches JavaScript on the web, where Android keeps it
  behind the bridge. Deriving in the page is what the manual export already
  does, and the password is only in memory while a backup is packed or opened.
- The folder rule: the app writes only when the browser already grants the
  folder, and only a click may bring up the browser's prompt. A lost grant is
  an ordinary state on the export screen with a button that asks again.
- `src/lib/data/live/writes.ts` declares no table for the four operations,
  because no live query reads the row.

## Known exposure

- **The folder's name is plaintext.** The IndexedDB record holds a handle that
  names the picked folder, and the time of the last backup, both readable
  without unlocking. Neither says anything about the journal's content.
- **The password is kept as typed** inside the encrypted journal, not as a
  hash, because every backup needs it to seal the archive. Script in the page
  can read it once the journal is unlocked, as it can read the journal itself.

History: decided 2026-12-03 in web-scheduled-backups/02; written in /03.
