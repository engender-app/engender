# Folder sync merges another device's auto-export

Status: Accepted
Decided: 2026-10-31
Last reviewed: 2026-12-04
Supersedes: none

Archive Merge (ADR-0098) is manual: export on one device, carry the file,
merge on the other. Android's auto-export, and the web build's scheduled
backups in Chrome and Edge, already write an encrypted archive to a folder the
person chose. Folder sync is the other half: when that folder
holds an archive another device wrote, the app merges it the next time the
person opens it. Something outside the app moves the file (Syncthing, a cable,
a cloud provider's folder). The app still makes no network request (ADR-0100).

## Decisions

- **One merge path.** `src/lib/data/archive/merge-archive.ts` opens the archive
  and hands it to the same `journal.archive.merge` the import screen uses, on
  Android (`folder-sync.ts`) and on the web (`web-folder-sync.ts`).
  Everything ADR-0098 says about which copy wins, deletions and idempotence
  holds, and so does its known exposure.
- **On open, after unlock.** It runs on the backup scheduler's tick
  (`auto-export-scheduler.ts`, `web-backup-scheduler.ts`): once when the
  scheduler starts, which is only
  on a ready, unlocked journal, and again each time the app returns to the
  front, before that tick's backup check so a merge and a backup never overlap.
  A lock that arrives before Merge begins stops it and the archive is retried.
  Once Merge has begun it finishes: it has no rollback part way through.
- **Never an archive this device wrote.** Android's plugin records the URI of
  every backup it wrote and verified, the web build records the file names,
  and folder sync skips those. On the web a backup and a merge also queue
  behind each other, so a backup being written is never taken for another
  device's. The list is per
  installation, so after a reset the app's own older archives count as another
  device's. Merging them only adds what is missing, and folder sync is off
  until the person switches it on.
- **The newest one, once.** Among other devices' archives, the newest one
  modified after the last one tried is merged. An auto-export is the whole
  journal, so the newest says what the older ones did. The folder's position
  moves past an archive whether it merged or not, so a backup locked with
  another password, damaged, or written by a newer app is reported once. The
  same file written again later is newer and is tried again. The position also
  names the archives already tried at the same modification time, so a twin
  written in the same millisecond is still merged next open. Picking another
  folder forgets the position, and on Android so does switching auto-export
  off.
  `FolderArchives.java` and `web-folder-sync.ts` hold the same rule.
- **The saved backup password opens it**: on Android derived behind the
  bridge as packing an auto-export does, so it never reaches the WebView; on
  the web read from the journal after unlock (ADR draft-web-backup-password). Devices that sync need
  the same backup password; the switch's note says so.
- **It says what happened.** A merge shows a toast; an archive that would not
  open shows one saying whether the password differed or the file could not be
  merged. Nothing new says nothing. The export screen keeps one line under the
  switch with the last outcome.
- **Per device.** The switch, the folder's position and the last outcome live
  with the auto-export settings in the plugin's own storage on Android and
  beside the folder handle in IndexedDB on the web, not among the journal's
  preferences, so no archive carries them to another device.
- **On the web, only where the browser grants the folder.** Chrome and Edge
  can keep a folder permission: an installed app keeps it after the first
  grant, and a tab offers "Allow on every visit" when it asks again on a later
  visit. Sync reads the folder only while the browser already grants it and
  never prompts. Without the grant it does not run, and the line under the
  switch says the folder needs to be allowed again. Firefox and Safari have no
  folder picker and keep the import screen's Merge.

## Known exposure

- **Clocks, twice.** ADR-0098's clock exposure applies to every row. The
  folder's position is also the file's modification time, which the sync tool
  copies from the writing device. With three or more devices whose clocks
  disagree, an archive from a device running behind can be skipped until that
  device writes a newer one.
- **Three or more devices.** Only the newest archive is merged per open, so the
  third device's changes can arrive one round later.
- **A file still being copied** fails to open and is reported once; the
  finished file is newer and tried on the next open.
- **The web's grant is the browser's.** Chrome can take a folder permission
  back, after a tab sits in the background or when the person clears site
  data. Sync then waits for a click, and a copy that arrived meanwhile is
  merged one round later.

History: decided 2026-10-31. The parked LAN sync (ADR-0090) was superseded by ADR-0100 on 2026-11-02. Amended 2026-12-04 (web-scheduled-backups/05): the web build gets folder sync in Chrome and Edge, where the browser keeps the folder permission.