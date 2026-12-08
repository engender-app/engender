# Production hosting and release switch

The production Journal runs at `journal.engender.app`.

The VPS keeps immutable release directories, a serving symlink and switch
history:

- `/home/journal/releases/<version>--<buildId>/` - complete static release
- `/home/journal/current` - symlink nginx serves from
- `/home/journal/current.history.json` - selected and previously active targets

Nginx resolves the symlink per request, so replacing it is enough to switch
traffic with no reload and no half-copied release state.

Hosting your own copy on another origin is covered in
[SELF-HOSTING.md](SELF-HOSTING.md). It installs the same two snippets.

## Moving the journal to another hostname

Browser journals belong to their origin. A journal kept on the old hostname
stays there until its owner exports an archive and imports it on the new one,
so a hostname change is only free while no one keeps a journal on the old
one. The move to `journal.engender.app` happened before 1.0.0, when the
previous origin served only a development build.
Android uses `https://localhost`, so DNS and nginx changes never move Android
data.

In the DNS provider's panel, point an A record for the new hostname at the
journal VPS. Check both
authoritative nameservers before issuing a certificate. If the hostname has
an AAAA record, it must reach the same server.

First enable an HTTP-only server for the new hostname. Give its
`/.well-known/acme-challenge/` location the root `/var/lib/letsencrypt` and
return 404 for other paths. Create that directory, test nginx, then reload.
This bootstrap site lets certbot validate the hostname before its TLS
certificate exists:

```bash
sudo install -d -m 0755 /var/lib/letsencrypt
sudo nginx -t
sudo systemctl reload nginx
sudo certbot certonly --webroot -w /var/lib/letsencrypt -d journal.engender.app
```

Webroot certificates renew without touching nginx, which keeps serving the old
certificate until something reloads it. One deploy hook covers every
certificate on the box:

```bash
printf '#!/bin/sh\nnginx -t -q && systemctl reload nginx\n' | sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
sudo chmod 0755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
```

After issuance, install the snippets and replace the bootstrap site with
`deploy/nginx/journal.conf` as described below. Its HTTP challenge location
keeps renewals out of the immutable release directories. The site serves the
existing `/home/journal/current` release; changing a hostname does not
publish a new app build. Verify TLS, response headers and `/release.json`
before removing the old hostname's site and certificate.

## Nginx setup

Install these files:

- `deploy/nginx/journal-headers.conf` -> `/etc/nginx/snippets/engender-journal-headers.conf`
- `deploy/nginx/journal-site.conf` -> `/etc/nginx/snippets/engender-journal-site.conf`
- `deploy/nginx/journal-http.conf` -> `/etc/nginx/snippets/engender-journal-http.conf`
- `deploy/nginx/journal.conf` -> `/etc/nginx/sites-available/engender-journal.conf`

`deploy/nginx/journal-brotli.conf` is optional and goes in last, because it
needs a module stock nginx does not have. Install the module first, check that
nginx still starts, and only then copy the snippet in:

```bash
sudo apt install libnginx-mod-http-brotli-filter libnginx-mod-http-brotli-static
sudo cp deploy/nginx/journal-brotli.conf /etc/nginx/snippets/engender-journal-brotli.conf
sudo nginx -t && sudo systemctl reload nginx
```

If the module is not available on the box, skip both steps. `journal-site.conf`
includes the snippet by wildcard, so its absence is not an error, and the
origin serves gzip as before. Getting the order wrong is what to avoid: the
snippet without the module is an unknown directive, and nginx refuses to start
rather than ignoring it.

For a hosted demo, `npm run build:demo-hosting` builds the public demo and
writes Brotli quality 11 sidecars into `build/` after the PWA asset list has
been generated. Upload the whole directory, to its own origin and never into
the Journal's release directory. The public demo is a demo build with
`ENGENDER_PUBLIC_DEMO=1` on top: its bar says the journal is invented and
offers only language, theme, Phone or Web and Start over, its database has a
name of its own, it makes no install offer and links no manifest, export and
import stop before writing anything, and its document carries
`<meta name="robots" content="noindex">`. `tests/guards/public-demo-check.mjs`
checks all of that against the build. The optional snippet serves those files to clients
accepting Brotli and keeps quality 5 dynamic compression as the fallback.
Compression adds build time and release storage; the decoded bytes stay the
same. Use `npm run build` for Android: hosting sidecars do not belong in the
APK. Production builds and walkthrough builds use that default command too.

Enable the site and reload nginx:

```bash
sudo ln -sf /etc/nginx/sites-available/engender-journal.conf /etc/nginx/sites-enabled/engender-journal.conf
sudo nginx -t
sudo systemctl reload nginx
```

## The public demo

The demo runs at `demo.engender.app` on the Journal's VPS, with its own nginx
site, certificate and directory. It is rebuilt from each release tag.

Setting it up once:

1. In the DNS panel, add an A record for `demo` pointing at the VPS. It
   overrides the `*.engender.app` wildcard for that name. Wait until both
   authoritative nameservers answer with the VPS before asking for a
   certificate.
2. Create the directory the site serves, owned by the account that uploads
   (`journal` for the release workflow):

   ```bash
   sudo install -d -o journal -g journal -m 0755 /srv/engender-demo /srv/engender-demo/releases
   ```

3. Issue the certificate with the HTTP bootstrap procedure above, for
   `demo.engender.app`. The deploy hook installed there reloads nginx when it
   renews.
4. Install `deploy/nginx/demo.conf` as
   `/etc/nginx/sites-available/engender-demo.conf`, link it into
   `sites-enabled`, then `sudo nginx -t` and reload. Until the first upload
   `current` does not exist and the site answers 500.

A stable release run deploys the demo itself. `build-demo` builds the tagged
commit, runs `tests/guards/public-demo-check.mjs` and packs the build as
`engender-demo-<version>.tar.gz`. `deploy-demo` then runs after `deploy-web`,
with the same `release` environment, VPS secrets and `journal` account, and
uploads it with the forced command `demo sha256:<digest>`. The receiver
extracts it to `/srv/engender-demo/releases/<version>-<12 digest characters>`,
switches `current` and keeps that release and the one before it. The job then
reads `release.json` and `index.html` back from `https://demo.engender.app`.
Prerelease tags do not deploy the demo. Rerunning only `deploy-demo` is safe:
an identical upload reports `Release already active`, and one whose switch
failed switches to the directory it already left.

On the VPS, before the first release that deploys the demo: reinstall
`deploy/receive-release.sh` as described under "Deploy command" (root-owned,
mode 755, `/usr/local/libexec/engender-receive-release`), and make sure
everything under `/srv/engender-demo` belongs to `journal`, or the receiver
cannot delete old releases. The old receiver refuses `demo sha256:<digest>`:

```bash
sudo install -d -o journal -g journal -m 0755 /srv/engender-demo /srv/engender-demo/releases
sudo chown -R journal:journal /srv/engender-demo
```

Fallback, to upload by hand from a checkout of the tag. It goes through the
same receiver, as `journal`, from an account with sudo on the VPS:

```bash
git describe --tags --exact-match
npm ci && npm run build:demo-hosting
node tests/guards/public-demo-check.mjs
tar -C build -czf demo.tar.gz .
digest=$(sha256sum demo.tar.gz | cut -d' ' -f1)
scp demo.tar.gz zabka-vps:/tmp/demo.tar.gz
ssh -t zabka-vps "sudo -u journal env SSH_ORIGINAL_COMMAND='demo sha256:$digest' /usr/local/libexec/engender-receive-release < /tmp/demo.tar.gz; rm /tmp/demo.tar.gz"
```

The archive goes over first so that sudo's password prompt has the terminal
to itself.

`git describe --exact-match` fails when the checkout is not exactly on a tag;
stop there. To check, `curl -sI https://demo.engender.app/` shows the
Journal's security headers, the page carries `<meta name="robots"
content="noindex">`, and it opens
on Nina's journal in English and, after the language switch in the demo bar, in
Polish. Note both counters on `stats.engender.app`, open the demo, and check
they have not moved: the demo build sends no count, and the counting paths
the Journal's rules bring along accept only the Journal's and the landing's
origins.

## Private page-opening counts on the maintainer's VPS

The two counters are `/app` and `/website`. They count online document
openings, including reloads, not people or internal navigation. Android,
offline openings, demo builds and other origins do not send counts.

Keep the GoatCounter dashboard on `stats.engender.app`. Never
proxy its scripts onto the journal origin: they would have access to the
browser's journal storage. GoatCounter listens only on `127.0.0.1:8081`
with `-base-path /gc`.

Before adding a linked site, correct the existing site's hostname to the
hostname its dashboard actually uses. GoatCounter's single-site fallback
stops working when a second site exists. Preserve the existing site's data
and settings. Create the Engender site linked to that site's administrator.
Set only the Engender site's settings to `collect=1` (`CollectNothing`),
`public="private"` and `data_retention=0`. Zero for `collect` restores
defaults and is not equivalent to collecting nothing.

GoatCounter picks a site by the request's Host, so the Engender site's
`cname` must equal the dashboard hostname. Moving the dashboard to another
hostname means updating it too, with the service stopped:
`goatcounter db update site -find <id> -vhost <new host>`.

After DNS reaches this VPS on both authoritative nameservers, issue a
certificate using the HTTP bootstrap procedure above, with the stats
hostname. Install:

- `nginx/goatcounter-dashboard.conf` as `snippets/engender-goatcounter-dashboard.conf`
- `nginx/goatcounter.conf` as `sites-available/engender-goatcounter.conf`
- `nginx/journal-count-proxy.conf` as `snippets/engender-count-proxy.conf`
- `nginx/journal-count-zone.conf` as `conf.d/engender-count-zone.conf`
- `nginx/journal-page-count.conf` as `snippets/engender-page-count.conf`
- the updated `nginx/journal-site.conf` as `snippets/engender-journal-site.conf`

Paths on the right are relative to `/etc/nginx/`. Enable the stats site,
test nginx and reload. The counting locations accept only empty POSTs
from their expected origins. They strip visitor headers, refuse query
strings, and send a fixed label and User-Agent to GoatCounter. The fixed
User-Agent prevents GoatCounter 2.7's separate raw bot storage from keeping
these requests. Direct `/gc/count` requests on the stats host are blocked.
Origin and bot filters reduce accidental traffic. A per-address rate
(twelve a minute, burst of twenty) caps what one script can add, but
many addresses can still inflate these public totals.

Install `nginx/engender-logrotate` as `/etc/logrotate.d/engender`, create
`/var/log/nginx/engender` owned by `www-data:adm`, and ensure logrotate and
its daily timer are installed and enabled. The production app server blocks
disable access logs and use this separate error directory. Five daily archives
plus the active file leave room for the timer’s randomized delay within the
seven-day limit when the daily timer runs. Rotation includes empty files so older errors still expire on quiet
days. The counter locations write neither access nor error logs.

Check both existing and new dashboard logins, private visibility, fixed
counter labels, zero individual hits and bot rows for the new site, nginx
configuration and the rotation timer. `node tests/tools/page-count-hosting.mjs`
checks the proxy with Podman; `node tests/tools/page-load-browser.mjs` checks a
production app build in Chromium. These commands send only synthetic data.

Installing the endpoints does not publish an app build. The Journal counter
ships through the signed release workflow. Publish the landing counter only
after its endpoint and privacy policy are ready.

To roll back counting, remove `engender-page-count.conf`, test nginx and
reload. Remove the stats site's enabled symlink to take its dashboard
offline. Keep the separate logging policy. Restore GoatCounter settings
from a protected database backup only with the service stopped, and check
whether newer statistics would be lost before replacing the database.

## Deploy command

### GitHub Actions

The last job in `.github/workflows/release.yml` deploys stable signed tags
(`v<major>.<minor>.<patch>`) after CI and GitHub publication succeed. The run
starts by hand from main with the tag as input, and the job uses main's copy
of the deploy script. Prerelease
tags publish downloadable artifacts without changing production. The optional
Play upload remains non-blocking. The existing `release` environment approval
still applies.

The package job records the SHA-256 of the web bundle it built as a job
output, and `rebuild-web` builds the same tagged commit again on a runner that
shares nothing with it: its own WebAssembly build, a fresh `npm ci`, no cache,
no artifact, no secret. `verify-web` refuses to let `publish` run unless the
two digests are equal, so a bundle that a compromised dependency changed in
`package` never becomes a release asset or a deploy. `deploy-web` compares the
two again before it touches the VPS, and `deploy-demo` does the same for the
demo bundle against `build-demo`. A mismatch means one build ran code the tag
does not name, or the build stopped being reproducible; either way look before
rerunning. The first release after this change is the first real test of
`rebuild-web`'s reproducibility with a fresh WebAssembly build in each job
(`package` uses the checks job's wasm, `rebuild-web` builds its own). If
`verify-web` refuses, compare the two wasm builds before anything else. The
extra runner takes about 25 minutes, in parallel with the checks.

The deploy job takes the bundle from the run's own artifacts and that
digest from `needs.package.outputs`, never from the GitHub Release, whose
assets anyone with release access can replace together with `SHA256SUMS`. It
refuses a bundle that does not hash to the digest, uploads the bundle over SSH
with the digest in the command (`ssh ... sha256:<digest>`), and the receiver
refuses an archive that does not hash to it before extracting anything. The
job then calls `journal-release.mjs` on the VPS and compares the public
`release.json`, `index.html`, `service-worker.js` and `_app/version.json` with
the bundle before reporting success. No build runs on the VPS, and nginx
configuration is not part of deployment. The demo goes up the same way in a
second job after this one (see "The public demo").

### Live integrity check

`.github/workflows/live-integrity.yml` runs every hour from GitHub, off the
VPS. `scripts/check-live-integrity.mjs` reads the live `release.json` and
requires the version it names to be the latest published stable GitHub
Release, or the one before it for 2 hours after the latest was published
(publish runs before `deploy-web` switches the site). Otherwise a tampered site
could name any older signed release and serve its files. The release's tag must
verify against `.github/release-signers` and be on main. The check then
verifies the web tarball against that release's `SHA256SUMS`, fetches every code
file in the tarball (js, mjs, css, html, wasm, json, webmanifest, svg) from
journal.engender.app and compares SHA-256. Any mismatch or failed fetch fails
the run, and the failure message lists the files.

A deliberate rollback (`deploy:rollback`) makes the site name an older release,
so the check fails every hour until a new release ships. That is intended: a
rollback is rare and worth the noise. Rotating `.github/release-signers` on
main makes it refuse older tags the same way, so rotate right before a new
release.

What it proves is "live equals the published release assets". Anyone with
release write access could replace the tarball and `SHA256SUMS` together;
`verify-web` is what anchors the release content to an independent build.

GitHub mails a failed scheduled run to the user who last edited the cron line
in the workflow file, and only if that user has Actions notifications on
(Settings, Notifications, Actions: failed workflows). Check that setting;
nobody else is notified. Scheduled workflows run only from the default branch,
so nothing runs until this reaches main, and GitHub disables them after 60 days
without repository activity; re-enable from the Actions tab if that happens.
Run the check by hand with `node scripts/check-live-integrity.mjs`; add
`--origin http://127.0.0.1:<port> --tarball <file> --sums <file>` to point it at
a local copy.

Configure these secrets in GitHub's `release` environment: `VPS_HOST`,
`VPS_PORT`, `VPS_USER`, `VPS_DEPLOY_KEY`, and `VPS_KNOWN_HOSTS`. Use the
`journal` account and a dedicated CI key. `VPS_KNOWN_HOSTS` contains the verified
OpenSSH host-key entry, including `[hostname]:port` for a non-default port.
The job refuses unknown or changed host keys and fails if any secret is missing.

The VPS needs Node.js 18 or later, Python 3.12 or later, Bash, diff and flock. Install
`deploy/receive-release.sh` as root-owned, mode 755 at
`/usr/local/libexec/engender-receive-release`. Install
`scripts/journal-release.mjs` and `scripts/app-version.mjs` as root-owned,
mode 644 under `/usr/local/lib/engender/`, also root-owned and mode 755.
Update these scripts as an administrator when deployment logic changes;
uploads contain only static build files. The receiver rejects an archive whose
digest is not the one passed with the upload, then links, special files, paths
that leave the release directory and top-level directories a web build does not
have (scripts/, for one), before anything is switched. It also refuses an
upload over 100 MiB, and one that unpacks to more than 256 MiB or 10000
entries (the 1.3.2 bundle is 25 MB packed, 37 MB and 1090 entries unpacked);
raise the limits in the script if the bundle grows near them. Reinstall
the receiver after this change: the old one expects a `build/` prefix and no
digest.
Give `journal` a Bash login
shell and keep its password locked. Its CI public key in
`/home/journal/.ssh/authorized_keys` must use:

```text
restrict,command="/usr/local/libexec/engender-receive-release" ssh-ed25519 <CI public key>
```

Install `deploy/sshd-journal.conf` as root-owned, mode 644 at
`/etc/ssh/sshd_config.d/60-engender-deploy.conf`, test with `sshd -t`, and
reload `ssh`. This adds `journal` to the existing allowed users and enforces
the receiver command for the whole account. Verify the existing administrator
still appears in `sshd -T` before reloading.

The account owns `/home/journal` and `/home/journal/releases`; nginx needs read
access to the release files. The CI key can run only the receiver, with no PTY
or forwarding. Deployment jobs and the receiver serialize switches. A stale
stable version or lower database schema is rejected. Previous releases stay
available for the rollback command below.

If upload fails, the active release stays in place. If the public check fails
after switching, the job fails and leaves the selected release in place for
inspection; automatic rollback could strand a migrated journal. Rerun only
the failed deployment job in GitHub Actions. Uploading identical contents to
the active release is a no-op, followed by another public check.

### Manual operation

Build locally or in CI, upload the `build/` directory to the VPS, then run:

```bash
node scripts/journal-release.mjs deploy /path/to/uploaded/build
```

Optional paths:

```bash
node scripts/journal-release.mjs deploy /path/to/build --root /home/journal/releases --current /home/journal/current
```

What deploy enforces:

- source directory must contain `index.html`, `service-worker.js`, `_app/version.json`, and `release.json`
- source `release.json` must name a release version (not `0.0.0-dev...`) unless `--allow-development-version` is passed deliberately
- full directory copy lands before the symlink switch
- previous release directory stays in place
- PDF workers from the selected and outgoing releases remain reachable through
  a separate namespace; neither original release tree is changed
- deployment refuses a lower `schemaMax` or an older stable version; use the
  explicit rollback command for a deliberate rollback

The operator stages PDF workers in `releases/.pdf-workers/` and atomically
publishes `releases/.pdf-current` before switching `current`. The nginx snippet
uses that sibling namespace only when a PDF worker is absent from the selected
release. Install the updated snippet before using this operator version.
Original release files and `release.json` stay unchanged. Identical worker
names must have identical bytes, or the switch is refused.

The network window covers two release sets: the selected release and the one
active immediately before the switch, including explicit rollback. Superseded
namespace snapshots are removed after a successful switch. A worker from an
earlier release may remain available in a browser's retained cache, but the
server does not promise its uncached first open after another switch. PDF
workers still load on demand; an uncached first open needs a network.

For explicit non-release checks only:

```bash
node scripts/journal-release.mjs deploy /path/to/uploaded/build --allow-development-version
```

## Host monitor

`deploy/monitor/` holds the operator monitor that runs on the VPS every
minute. It checks the journal's `release.json`, the stats dashboard and the
co-hosted app's health endpoint, certificate expiry, disk use, failed units
and a pending reboot, mails only what changed since the last run, and pings
Healthchecks so a host that stops running it is noticed from outside. It does
not check what the live files contain; that check runs off the host.

Install `engender-monitor.py` as root-owned, mode 644 under
`/usr/local/lib/engender/`, and the two units under `/etc/systemd/system/`,
then `systemctl daemon-reload` and `systemctl enable --now
engender-monitor.timer`. Its settings live in `/etc/engender/monitor.env`
(root-only, mode 600); the script's docstring lists the variables.

## Rollback command

Named rollback:

```bash
node scripts/journal-release.mjs rollback <version>--<buildId>
```

Previous release rollback:

```bash
node scripts/journal-release.mjs rollback --previous
```

`--previous` selects the release that was active immediately before the last
successful deploy or rollback. Directory timestamps do not determine that
choice. For example, deploy 1.0.0, deploy 1.0.1, roll back to 1.0.0, then
deploy 1.0.2: `--previous` returns to 1.0.0.

Each switch writes `<current-link>.history.json` beside the configured current
link. The receipt names both the selected and outgoing targets. `list` marks
the selected release with `*` and its recorded previous release with `<`.
The deploy message names that same previous target. A rollback to the already
selected release leaves the history and PDF namespace unchanged.

The operator publishes complete history before changing `current`. On a
caught switch failure it restores the prior receipt and PDF namespace. If
an interruption leaves a receipt that does not match `current`, `--previous`
refuses to guess. A missing, malformed or stale receipt, or a removed target,
requires a named rollback. Existing installations without switch history
start recording it on the next deploy or named rollback.

By default rollback refuses a target with lower `schemaMax` than the currently
served release. That guard stops selecting code that cannot safely open journals
already migrated by a newer release.

Override only for an explicitly audited incident:

```bash
node scripts/journal-release.mjs rollback <version>--<buildId> --force
```

## Test harness

Run this from the repository root:

```bash
npm run verify:hosting
```

Prerequisite: Docker must be running and the current user must be allowed to
talk to the Docker socket.

It builds the self-hosting image from `deploy/self-host/`, which installs these
exact config snippets, serves the build through it and checks:

- COOP/COEP, CSP, and cache headers
- immutable caching for hashed assets, update-aware caching for shell files
- SPA fallback
- `release.json` metadata
- cold install followed by offline launch
- no runtime requests to other origins
- `nginx -t` over the bare-nginx template in `deploy/self-host/engender.conf`

## Candidate evidence before publication

Publication is gated on CI alone: the release workflow reruns the full CI
workflow on the tagged commit before it builds anything. Since 1.1.1 neither
the tag command nor the workflow reads `scripts/progressive-release-record.json`.
The record and the steps below are an optional manual checklist; run
`node scripts/check-progressive-release.mjs` against it when you choose to keep
one. Its stable target expects the candidate checks in `stage1`, `stage2` and `stable`.
Prerelease tags require `stage1` and `stage2`. These checks can pass while every
channel is still `label-only`; channel availability is recorded after publication.
Prereleases never deploy the production web app.

Publish web and GitHub/Obtainium first. Record the web channel after its stage1
checks and deployment, and Obtainium after its stage2 device checks and signed
GitHub APK publication. Play's stage3 and F-Droid's stage4 outcomes follow on
their own schedules. Neither is a prerequisite for the first stable release or
a later stable hotfix. An incomplete stage3 or stage4 claim still fails the gate;
leave its timestamps empty and checks false until that work is complete.

For Android signing and channel-switch evidence, follow
[Android channel verification](#android-channel-verification).

Commit the candidate source, including release notes, before running its release
matrix. Record that commit's full SHA in `candidateRevision` and the intended
version, including any `-rc.N` suffix, in `releaseVersion`. Run and record every
required stage's matrix against that candidate. A matrix timestamp before the
candidate commit is rejected. Evidence booleans must describe completed checks;
do not mark a channel live before its gate passes.

Commit the evidence record afterwards. The tested revision must be an ancestor
of the tagged commit, and only `scripts/progressive-release-record.json` may
differ between them. Any other source change requires testing the new candidate
and updating its revision. This lets the record name a real commit without
requiring it to contain its own hash.

Check the publication gate locally after committing the evidence:

```bash
node scripts/check-progressive-release.mjs --target stage2 --publication-version 1.0.0-rc.1
node scripts/check-progressive-release.mjs --target stable --publication-version 1.0.0
```

Use the command for the version being released. Ordinary
`npm run check:progressive-release` only validates the record's current claims;
it does not authorize publication. The existing tag workflow still checks the
signature's presence and main ancestry. No evidence is filled in automatically.

## Android channel verification

Play retains its current app-signing key and update path. The release workflow
continues to sign GitHub APKs and AAB uploads with the existing developer key.
Their public fingerprints and separate roles are recorded in
[SECURITY.md](../SECURITY.md#android-signing-certificates). Do not reset Play's
key to align channels: existing internal and closed-test installations would
lose their update path. Play publication remains in the human release workflow.

The selected F-Droid route is
[reproducible builds with upstream signatures](https://f-droid.org/en/docs/Reproducible_Builds/).
Its metadata uses the published GitHub APK URL in `Binaries` and pins the
GitHub APK certificate in `AllowedAPKSigningKeys`. F-Droid independently rebuilds
the source and verifies the upstream signature. No private key is given to
F-Droid, and no Play-signed APK is redistributed through these channels.

F-Droid verifies by copying the GitHub APK's signature onto its own build with
apksigcopier. That works only if signing added the signature and changed
nothing else, so the sign job keeps Gradle's alignment
(`--alignment-preserved true`) and skips the v1 JAR scheme, which minSdk 26
never reads. `check-release-artifacts.mjs` runs `apksigcopier compare` between
the signed APK and the unsigned build and fails the release if the copy would
not verify. That covers signing only. Whether F-Droid's rebuild matches ours is
still F-Droid's comparison, below.

GitHub/F-Droid in-place switching is a target, not a verified capability.
Before claiming it works, retain:

- The exact source revision, build recipe, toolchain, version name/code, APK
  digests and certificate fingerprints for the GitHub and F-Droid artifacts.
- F-Droid's successful comparison of its clean source rebuild with the signed
  upstream APK. The local `fdroid-rebuild-report.mjs` only compares two unsigned
  Gradle builds using already prepared web assets; its result cannot substitute
  for this comparison or F-Droid's acceptance.
- Installed updates from GitHub to F-Droid and from F-Droid to GitHub on
  disposable test installations. Use synthetic journals, compatible
  equal-or-newer destination versions and the same application ID. Confirm
  unlock, journal rows and attachment bytes survive each update without
  uninstalling, clearing data or restoring an Archive. Record device/API,
  artifact identities and results. A matching certificate alone is insufficient.

Keep the F-Droid submission disabled and its release-record claims unset until
their required evidence exists. Channel availability follows each store's
schedule; wait for a compatible version rather than downgrading. Existing
GitHub and Play installations retain their original signing/update paths.
The publication workflow and F-Droid acceptance remain separate from this
signing decision.

Direct switching between Play and the other channels is not supported. If a
person chooses to move between incompatible channels, they must export an
Archive and verify restoration on a separate disposable installation before
uninstalling. Uninstalling removes the local journal; a signing decision does
not authorize that operation.

OCR generations live under `/tesseract/<sha256>/`, the only place OCR files
are served from. Release preparation retains previous OCR directories before
switching `current`. Keep these directories when copying releases outside this
helper.
