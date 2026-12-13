# Verify a release

A release of engender can be checked from a terminal, without trusting the
download page. Each check below answers a different question, so the order
matters. Replace `1.3.5` with the version you downloaded. The examples were
run against v1.3.5.

You need `git`, `sha256sum`, `gh` (the GitHub CLI) and, for the APK checks,
`apksigner` and `aapt` from the Android SDK `build-tools` directory. The
web rebuild also needs Node.js 24 and podman or docker, as in
[Run from source](README.md#run-from-source).

## 1. The tag is signed by the maintainer

A release is cut only from a signed tag. Check it in a clone of the
repository:

```sh
git clone https://github.com/engender-app/engender.git
cd engender
git -c gpg.format=ssh -c gpg.ssh.allowedSignersFile=.github/release-signers \
  verify-tag v1.3.5
```

```text
Good "git" signature for barankiewicz@protonmail.ch with ED25519 key SHA256:Q1dLN6D3U8f2lR6vN8MTpqhj8of42YbRcD8+iGjNJNU
```

`git rev-parse v1.3.5^{commit}` gives the commit the release was built from.
The list of allowed keys is a file in the repository, so this shows that the
tag was signed by a key the project lists. Compare the key's fingerprint with
one you have seen somewhere else if that matters to you.

## 2. The files match the checksums

Every release carries a `SHA256SUMS` file. Download it beside the files you
want to check, then:

```sh
sha256sum --ignore-missing -c SHA256SUMS
```

```text
engender-android-release-1.3.5.apk: OK
engender-src-1.3.5.tar.gz: OK
engender-web-1.3.5.tar.gz: OK
```

`--ignore-missing` skips files you did not download. The checksums sit in the
same release as the files, so this catches a damaged or swapped download but
not a release that was tampered with at the source. The next three checks
cover that.

## 3. The APK is signed with the project's key

```sh
apksigner verify --print-certs engender-android-release-1.3.5.apk
```

```text
Verifies
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): true
Number of signers: 1
Signer #1 certificate DN: CN=engender, O=engender, C=PL
Signer #1 certificate SHA-256 digest: 093e1e2967ca72559e0bef57e0a99d2584f08b4ba4c662ffbca7101ac4446f86
```

(Abridged: the full output also lists the other schemes, the SHA-1 and MD5
digests and the key size.)
Compare the SHA-256 digest with the fingerprint for GitHub APKs in
[Android signing certificates](SECURITY.md#android-signing-certificates).
That section also covers the AAB, the Play app-signing certificate, and why
APKs from different channels do not update each other.

## 4. The APK asks for no internet access

```sh
aapt dump permissions engender-android-release-1.3.5.apk
```

```text
package: dev.engender.app
uses-permission: name='android.permission.POST_NOTIFICATIONS'
uses-permission: name='android.permission.SCHEDULE_EXACT_ALARM'
uses-permission: name='android.permission.RECEIVE_BOOT_COMPLETED'
uses-permission: name='android.permission.WAKE_LOCK'
uses-permission: name='android.permission.USE_FINGERPRINT' maxSdkVersion='27'
uses-permission: name='android.permission.RECORD_AUDIO'
uses-permission: name='android.permission.MODIFY_AUDIO_SETTINGS'
uses-permission: name='android.permission.CAMERA'
uses-permission: name='android.permission.USE_BIOMETRIC'
permission: dev.engender.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION
uses-permission: name='dev.engender.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'
```

There is no `android.permission.INTERNET` line. Without it Android does not
let the app open a network connection of its own. The last two lines are
added by AndroidX for the app's own broadcast receivers. If a download lists
`INTERNET`, it is not this app.

## 5. The build record names this workflow

From the first release cut after v1.3.5, the release workflow records which
workflow run built the APK, the AAB and the web bundle, as a signed GitHub
attestation. With the files in the current directory:

```sh
gh attestation verify engender-android-release-1.3.5.apk \
  --repo engender-app/engender \
  --signer-workflow engender-app/engender/.github/workflows/release.yml
```

Use the version you downloaded, and run it for the `.aab` and
`engender-web-<version>.tar.gz` too. A passing check says GitHub Actions
built that exact file from the repository's release workflow. Releases up
to and including v1.3.5 have no attestation, and the command fails for them
with `HTTP 404`.

## 6. The web bundle rebuilds to the same digest

The web app is the part that handles your passphrase, so it is the part
worth rebuilding yourself. The release workflow already builds it twice on
separate runners and refuses to publish unless the digests agree. You can be
the third build. In a clone, on the release's tag:

```sh
git checkout v1.3.5
node scripts/wasm.mjs build
npm ci
node scripts/package-release.mjs --web-only
```

```text
release.json: 1.3.5 (build 1.3.5, schema up to 125)
web_sha256=fac312d5c148ea5b48ed0b345901979283b362e75b5a5c8672b54454af37882c
```

The `web_sha256` value must equal the `engender-web-1.3.5.tar.gz` line in
`SHA256SUMS`. The WebAssembly build is the slow step, and the first run
takes several minutes. The tarball is at
`dist/release/engender-web-1.3.5.tar.gz`.

## 7. The live site equals the release

The web app at journal.engender.app is checked every hour, from GitHub's
runners and not from the server. The check finds the release the live site
names, requires it to be the latest release, checks its tag, and compares
every code file the site serves with the files in that release's web bundle.
Its
results are on the
[Live integrity workflow page](https://github.com/engender-app/engender/actions/workflows/live-integrity.yml):
a green run ends with a line like

```text
https://journal.engender.app serves release 1.3.5: all 1057 code files match.
```

A red run lists the files that differ. To run the same check yourself from a
clone:

```sh
node scripts/check-live-integrity.mjs --repo engender-app/engender
```

The script's header comment lists exactly which files count as code and how
the right release is chosen.
