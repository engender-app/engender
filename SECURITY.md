# Security policy

engender keeps your journal on your device and encrypts it at rest. To report
a vulnerability without posting details in public, see
[Report a vulnerability](#report-a-vulnerability). To check that a release is
the one the maintainer built, see [Verify a release](VERIFY.md).

## What the app protects

- Journal content: the database and every file are ciphertext, under one
  random data key that your passphrase, PIN, biometric unlock, device or
  recovery key only wrap.
- Secrets: the characters of a recovery key are never stored.
- Exported Archives: they are encrypted under their own password, and an
  import refuses a file whose key-derivation cost or sizes exceed fixed limits.
- How the journal opens: changing the passphrase, PIN, access mode or recovery
  key first asks for the current secret or a fresh biometric check.
- Whether you use the app at all: the lock screen, hidden notification text
  and the disguise setting keep that off the screen.

The app sends no error, crash or journal data to any service. How each
protection works is in
[ARCHITECTURE.md, Security model](ARCHITECTURE.md#9-security-model).

## What the app does not promise

These limits are known and left as they are.

- Memory. Encryption assumes the browser and the operating system can be
  trusted. JavaScript cannot erase key bytes, so a web lock drops the app's
  references to the key but does not promise the bytes are gone. Software that
  can read the browser's memory, or a compromised unlocked device, defeats
  the encryption.
- Android lock. The lock hides the journal and keeps the database open. The
  key stays behind Android Keystore.
- Journals with no secret. A journal in device-bound or unlocked mode has
  nothing to ask for, so it does not lock mid-session. On the web, anyone
  holding the unlocked browser can create lasting access or replace the
  journal's protection.
- Old copies. Changing the passphrase or replacing the recovery key rewraps
  the same data key. A copy of the journal's files taken before the change
  still opens with the old passphrase or recovery key.
- Recovery key replacement. A new key replaces the old one only when you
  confirm you wrote it down. Until then both open the journal.
- A copied web profile. The browser keeps the PIN's device key in the same
  profile folder as the journal, so someone who copies the whole profile
  needs only the 4-digit PIN. The wrong-PIN delay is stored there too and can
  be cleared. A web PIN stops someone looking over your shoulder, not someone
  who can copy your files. Use a passphrase if that matters to you.
- Recents. On Android, a journal in unlocked mode that allows screenshots
  shows its screen in the Recents list, and the system keeps a picture of it
  until the app is swiped away. With a lock set, or screenshots blocked, the
  card is blank.
- The app name. With the disguise on, Android still shows "engender" in App
  info, permission prompts, the notification header, the widget picker and the
  fingerprint prompt. The launcher icon and name change, nothing else.
- Fingerprints. Turning fingerprint unlock back on, after Android reports a
  changed fingerprint set, trusts every finger enrolled on the phone at that
  moment.
- Keyboards and autofill. Web text fields ask the browser not to autofill or
  restore them, and Android asks the keyboard not to learn from journal text.
  Both are requests. Copies left by older versions and words a keyboard
  already learned are not removed.
- Start over on the web. Browser storage gives no fsync and no guarantee
  that old physical log bytes are erased.
- Locked web page. While locked, the page still holds your settings, an
  encrypted copy of an unsaved entry draft, and, in memory only, an encrypted
  copy of a new recovery key that was still on screen.

## Android signing certificates

The Android app's package is `dev.engender.app`. [Verify a release](VERIFY.md)
runs these checks and the others a release supports, step by step.

The release verifier checks certificate SHA-256 fingerprints as well as
cryptographic signature validity. It requires one signer per artifact and
rejects a valid signature from any other certificate. These public fingerprints
were verified on 14 October 2026 against the
[v1.0.0-rc.1 artifacts](https://github.com/engender-app/engender/releases/tag/v1.0.0-rc.1)
and the Play Console certificate records:

| Certificate role | SHA-256 fingerprint |
| --- | --- |
| GitHub / Obtainium APK signer | `093e1e2967ca72559e0bef57e0a99d2584f08b4ba4c662ffbca7101ac4446f86` |
| AAB upload signer | `093e1e2967ca72559e0bef57e0a99d2584f08b4ba4c662ffbca7101ac4446f86` |
| Current Play app-signing certificate | `8fa369eb5555ade56c58622738f4f3f6f79b74926ac042340374dc73c86f0f05` |

For a downloaded or installed APK, run `apksigner verify --print-certs app.apk`
and compare `Signer #1 certificate SHA-256 digest` with the APK's channel above.
AppVerifier can check the certificate of an installed app on the phone.
Use the GitHub APK fingerprint in tools that verify Obtainium downloads. For
an APK delivered by Play, use the current Play app-signing fingerprint and
inspect the actual installed APK. Google signs Play-delivered APKs with a
separate app-signing key; the AAB upload certificate does not establish their
installed signer or update compatibility.

For an AAB, run `jarsigner -verify app.aab` to check integrity, then
`keytool -printcert -jarfile app.aab` to inspect the upload certificate. Compare
the certificate's SHA-256 fingerprint, not the file checksum or public-key hash.
The release gate pins the GitHub APK and AAB upload roles separately in
`scripts/check-release-artifacts.mjs`; it does not accept the Play app-signing
certificate for either release artifact.

The current GitHub and Play certificates differ. Direct channel switching is
not established, and a matching fingerprint alone would not prove that an
installed update works. Before uninstalling to change an incompatible channel,
export an Archive and verify its restore on a separate disposable installation.
The current Play key is retained to preserve updates for existing Play test
installations. GitHub releases remain independently signed with the existing
developer key; Play-signed APKs are not the source for GitHub or F-Droid.

The F-Droid route uses reproducible-build verification to preserve the
GitHub APK signature. F-Droid receives the signed APK and public
certificate fingerprint, never the private key. Its metadata must pin the GitHub APK
fingerprint above. No F-Droid-published APK has been verified here, so
GitHub/F-Droid in-place switching remains unverified. Require the actual
reproducibility result and installed-update evidence in both directions before
claiming support. Destination versions must be compatible and equal or newer;
never downgrade a journal to change channels.

## Report a vulnerability

Use GitHub private vulnerability reporting for this repository:

- https://github.com/engender-app/engender/security/advisories/new

That channel is private between the reporter and maintainers.

## What to include

- App version, from Settings, then About.
- Platform and browser or device model.
- Clear reproduction steps.
- Expected result and observed result.
- A minimal proof that uses synthetic data.

## What not to include

Do not include personal journal data in a report.

- No backup or archive files.
- No screenshots that show entries, notes, reminders, labs or photos.
- No logs that carry journal content.

Confirming a bug does not need your transition history, so nothing here will ask
for it.

## What happens next

One person maintains this project, so a report is read when that person next
sits down with it rather than inside a fixed window. What follows is a
reproduction, an assessment of severity, and a disclosure timeline agreed with
the reporter. The fix ships with release notes naming the problem.
