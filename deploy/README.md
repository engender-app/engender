# Hosting runbook

Operator commands for the hosted journal. For hosting your own copy, see
[SELF-HOSTING.md](SELF-HOSTING.md), which installs the same nginx snippets.
For how the release pipeline is built, see
[ARCHITECTURE.md](../ARCHITECTURE.md#14-ci-and-release).

## What runs where

One VPS serves two origins. The ordinary admin account needs sudo; the
`journal` account only receives uploads.

| Origin | What | Directory on the VPS |
|---|---|---|
| `journal.engender.app` | The journal | `/home/journal/releases/<version>--<buildId>/`, served through `/home/journal/current` |
| `demo.engender.app` | The public demo | `/srv/engender-demo/releases/<version>-<12 digest characters>/`, served through `current` |

Each release is a complete static directory. `current` is a symlink that nginx
resolves on every request, so switching it moves traffic with no nginx reload
and no half-copied state. Each switch also writes
`/home/journal/current.history.json`, naming the selected and the previously
active release. Android uses `https://localhost`, so nothing here touches
Android data.

Browser journals belong to their origin. Changing the journal's hostname
strands every journal kept on the old one until its owner exports an archive
and imports it on the new one.

## Setting up nginx

Install these files:

- `deploy/nginx/journal-headers.conf` -> `/etc/nginx/snippets/engender-journal-headers.conf`
- `deploy/nginx/journal-site.conf` -> `/etc/nginx/snippets/engender-journal-site.conf`
- `deploy/nginx/journal-http.conf` -> `/etc/nginx/snippets/engender-journal-http.conf`
- `deploy/nginx/journal.conf` -> `/etc/nginx/sites-available/engender-journal.conf`

Then enable the site and reload:

```bash
sudo ln -sf /etc/nginx/sites-available/engender-journal.conf /etc/nginx/sites-enabled/engender-journal.conf
sudo nginx -t
sudo systemctl reload nginx
```

Nginx configuration is not part of a release. Installing or changing it
publishes no app build.

### Optional Brotli

`deploy/nginx/journal-brotli.conf` needs a module stock nginx lacks. Install
the module first, then the snippet:

```bash
sudo apt install libnginx-mod-http-brotli-filter libnginx-mod-http-brotli-static
sudo cp deploy/nginx/journal-brotli.conf /etc/nginx/snippets/engender-journal-brotli.conf
sudo nginx -t && sudo systemctl reload nginx
```

> **Warning:** the snippet without the module is an unknown directive, and
> nginx refuses to start. If the module is not available, skip both steps:
> `journal-site.conf` includes the snippet by wildcard, so its absence is not
> an error and the origin serves gzip.

The snippet serves the Brotli sidecars that `npm run build:demo-hosting` writes
(quality 11). Android and production builds use `npm run build`, with no
sidecars.

### Issuing a certificate for a hostname

Use this for the journal, the demo and the stats host alike.

1. In the DNS panel, point an A record for the hostname at the VPS. Wait until
   both authoritative nameservers answer with it. An AAAA record, if present,
   must reach the same server.
2. Enable an HTTP-only bootstrap server for the hostname. Its
   `/.well-known/acme-challenge/` location has the root `/var/lib/letsencrypt`
   and every other path returns 404.
3. Issue the certificate:

   ```bash
   sudo install -d -m 0755 /var/lib/letsencrypt
   sudo nginx -t
   sudo systemctl reload nginx
   sudo certbot certonly --webroot -w /var/lib/letsencrypt -d <hostname>
   ```

4. Replace the bootstrap server with the real site config.

Webroot renewals do not touch nginx, which would keep serving the old
certificate. Install one deploy hook, once, for every certificate on the box:

```bash
printf '#!/bin/sh\nnginx -t -q && systemctl reload nginx\n' | sudo tee /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
sudo chmod 0755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
```

When moving the journal to a new hostname, serve the existing
`/home/journal/current` from the new site, verify TLS, headers and
`/release.json`, and only then remove the old site and certificate.

## Setting up deployment

### The receiver and the `journal` account

Releases arrive over SSH as an archive of static files. A forced command, the
receiver, is the only thing the CI key can run. Set it up on the VPS:

- Requires Node.js 18 or later, Python 3.12 or later, Bash, diff and flock.
- Install `deploy/receive-release.sh` as root-owned, mode 755, at
  `/usr/local/libexec/engender-receive-release`.
- Install `scripts/journal-release.mjs` and `scripts/app-version.mjs` as
  root-owned, mode 644, under `/usr/local/lib/engender/` (root-owned, mode
  755). Update them as an administrator whenever deployment logic changes;
  uploads carry only static build files.
- Give `journal` a Bash login shell and a locked password. It owns
  `/home/journal` and `/home/journal/releases`, and nginx needs read access to
  the release files.
- Restrict its CI key in `/home/journal/.ssh/authorized_keys`:

  ```text
  restrict,command="/usr/local/libexec/engender-receive-release" ssh-ed25519 <CI public key>
  ```

- Install `deploy/sshd-journal.conf` as root-owned, mode 644, at
  `/etc/ssh/sshd_config.d/60-engender-deploy.conf`. It adds `journal` to the
  allowed users and enforces the receiver command for the whole account. Check
  that your administrator still appears in `sshd -T`, run `sshd -t`, then
  reload `ssh`.

The receiver refuses, before switching anything:

- an archive whose SHA-256 is not the digest passed with the upload
- links, special files, paths that leave the release directory, and top-level
  directories a web build does not have (such as `scripts/`)
- an upload over 100 MiB, or one that unpacks to more than 256 MiB or 10000
  entries (raise the limits in the script if the bundle nears them)

Deployments serialize switches. A stale stable version or a lower database
schema is rejected.

### GitHub secrets

Configure these in GitHub's `release` environment: `VPS_HOST`, `VPS_PORT`,
`VPS_USER` (the `journal` account), `VPS_DEPLOY_KEY` (a dedicated CI key) and
`VPS_KNOWN_HOSTS`. The last holds the verified OpenSSH host-key entry,
including `[hostname]:port` for a non-default port. The job refuses unknown or
changed host keys and fails if any secret is missing.

The `pack-bot` environment holds `PACK_APP_ID` and `PACK_APP_PRIVATE_KEY`, the
GitHub App that opens pack pull requests
([ARCHITECTURE.md](../ARCHITECTURE.md#87-country-packs)). Only
[pack-issue.yml](../.github/workflows/pack-issue.yml) reads them. Install the
App on this repository with write access to contents and pull requests.

## Deploying a release

Stable signed tags (`v<major>.<minor>.<patch>`) deploy from the last jobs of
`.github/workflows/release.yml`, after CI and GitHub publication succeed. Start
the run by hand from `main` with the tag as input; the job uses `main`'s copy of
the deploy script. The `release` environment approval applies. Prerelease tags
publish artifacts and never change production.

The deploy job takes the web bundle and its digest from the run's own
artifacts, never from the GitHub Release, whose assets anyone with release
access can replace together with `SHA256SUMS`. It uploads the bundle with the
digest in the command (`ssh ... sha256:<digest>`), calls `journal-release.mjs`
on the VPS, and compares the public `release.json`, `index.html`,
`service-worker.js` and `_app/version.json` with the bundle. No build runs on
the VPS.

If `verify-web` refuses to publish, the two independent web builds differ:
one ran code the tag does not name, or the build stopped being reproducible.
Compare the two builds, in particular their WebAssembly output, before
rerunning.

After both deploys, `smoke-live` opens `journal.engender.app` and
`demo.engender.app` in Chromium and requires a first screen, an activated
service worker and no CSP violation or uncaught error. On failure the job
summary names the problem and the rollback command for that host. It does not
roll back: the release stays selected until you decide.

If the upload fails, the active release stays. If the public check fails after
the switch, the job fails and leaves the new release selected for inspection:
an automatic rollback could strand a migrated journal. Rerun only the failed
deployment job. Uploading identical contents to the active release is a no-op
followed by another public check.

### Switching by hand

Upload a build directory to the VPS, then run:

```bash
node scripts/journal-release.mjs deploy /path/to/uploaded/build
node scripts/journal-release.mjs deploy /path/to/build --root /home/journal/releases --current /home/journal/current
node scripts/journal-release.mjs list
```

`list` marks the selected release with `*` and its recorded previous release
with `<`. `npm run deploy:release`, `deploy:rollback` and `deploy:list` run the
same script.

`deploy` requires `index.html`, `service-worker.js`, `_app/version.json` and
`release.json` in the source, and a `release.json` naming a release version,
not `0.0.0-dev...`. For explicit non-release checks only, add
`--allow-development-version`.

It copies the whole directory before switching the symlink, keeps the previous
release, and refuses a lower `schemaMax` or an older stable version. To go back,
use the rollback command.

Two extra namespaces are managed for you. Neither changes a release's own files.

- PDF workers: the script stages them in `releases/.pdf-workers/` and
  publishes `releases/.pdf-current` before switching `current`. The nginx
  snippet uses that sibling namespace only when a worker is absent from the
  selected release, so install the current snippet before using a new version
  of the script. Identical worker names must have identical bytes, or the
  switch is refused. The namespace covers the selected release and the one
  before it. A first open of a PDF worker not already cached needs a network.
- OCR generations: they live under `/tesseract/<sha256>/`, the only place OCR
  files are served from. Release preparation keeps the previous OCR directories
  before switching `current`. Keep them when copying releases elsewhere.

## Rolling back

```bash
node scripts/journal-release.mjs rollback <version>--<buildId>
node scripts/journal-release.mjs rollback --previous
```

`--previous` selects the release that was active immediately before the last
successful deploy or rollback, as recorded in `current.history.json`.
Directory timestamps play no part: deploy 1.0.0, deploy 1.0.1, roll back to
1.0.0, then deploy 1.0.2, and `--previous` returns to 1.0.0. A rollback to the
release already selected changes nothing.

`--previous` refuses to guess when the history receipt is missing, malformed,
stale or names a removed target, or when an interruption left a receipt that
does not match `current`. Use a named rollback then. A caught switch failure
restores the prior receipt and PDF namespace.

> **Warning:** by default, rollback refuses a target with a lower `schemaMax`
> than the served release, because that code cannot safely open journals the
> newer release already migrated. `--force` overrides this. Use it only in an
> audited incident.

```bash
node scripts/journal-release.mjs rollback <version>--<buildId> --force
```

A rollback makes the hourly [live integrity check](#live-integrity-check) fail
until a new release ships. That is intended.

## Monitoring the live site

### Live integrity check

`.github/workflows/live-integrity.yml` runs every hour from GitHub, off the
VPS, and runs `scripts/check-live-integrity.mjs`. The live `release.json` must
name the latest published stable GitHub Release, or the one before it for 2
hours after the latest was published (publication runs before `deploy-web`
switches the site). The release's tag must verify against
`.github/release-signers` and be on `main`. The check then verifies the web
tarball against that release's `SHA256SUMS`, fetches every code file in it (js,
mjs, css, html, wasm, json, webmanifest, svg) from `journal.engender.app`, and
compares SHA-256. A mismatch or failed fetch fails the run and the message
lists the files.

It proves that live equals the published release assets. Anyone with release
write access could replace the tarball and `SHA256SUMS` together; the
independent second web build in the release workflow is what anchors the
content.

Run it by hand, optionally against a local copy:

```bash
node scripts/check-live-integrity.mjs
node scripts/check-live-integrity.mjs --origin http://127.0.0.1:<port> --tarball <file> --sums <file>
```

Things that make it fail or go quiet:

- A deliberate rollback, as above.
- Rotating `.github/release-signers` on `main`: it then refuses older tags the
  same way, so rotate right before a new release.
- GitHub mails a failed scheduled run only to the user who last edited the
  cron line, and only if their Actions notifications are on (Settings,
  Notifications, Actions: failed workflows). Nobody else is notified.
- Scheduled workflows run only from the default branch, and GitHub disables
  them after 60 days without repository activity. Re-enable from the Actions
  tab.

### Host monitor

`deploy/monitor/` holds the monitor that runs on the VPS every minute. It
checks the journal's `release.json`, the co-hosted app's health endpoint,
certificate expiry, disk use, failed units and a pending reboot. It mails
only what changed since the last run and pings Healthchecks, so a host that
stops running it is noticed from outside. It does not check what the live
files contain; the live integrity check does that.

Install `engender-monitor.py` as root-owned, mode 644, under
`/usr/local/lib/engender/`, and the two units under `/etc/systemd/system/`.
Then:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now engender-monitor.timer
```

Its settings live in `/etc/engender/monitor.env` (root-only, mode 600). The
script's docstring lists the variables.

## Running the public demo

The demo is a build with `ENGENDER_PUBLIC_DEMO=1` on top of the demo build: its
bar says the journal is invented, its database has its own name, it offers no
install, export and import stop before writing, and its document carries
`<meta name="robots" content="noindex">`. `tests/guards/public-demo-check.mjs`
checks all of that against the build. It deploys to its own origin, never into
the journal's release directory.

### Setting it up once

1. Add a DNS A record for `demo` pointing at the VPS. It overrides the
   `*.engender.app` wildcard.
2. Create the directory the site serves, owned by the uploading account:

   ```bash
   sudo install -d -o journal -g journal -m 0755 /srv/engender-demo /srv/engender-demo/releases
   ```

3. Issue the certificate as described in
   [Issuing a certificate for a hostname](#issuing-a-certificate-for-a-hostname).
4. Install `deploy/nginx/demo.conf` as
   `/etc/nginx/sites-available/engender-demo.conf`, link it into
   `sites-enabled`, test and reload. Until the first upload `current` does not
   exist and the site answers 500.

Everything under `/srv/engender-demo` must belong to `journal`, or the receiver
cannot delete old releases:

```bash
sudo chown -R journal:journal /srv/engender-demo
```

The installed receiver must be the current `deploy/receive-release.sh`; an old
one refuses `demo sha256:<digest>`.

### Releases and manual upload

A stable release deploys the demo itself, after `deploy-web`, with the same
`release` environment and secrets. `build-demo` builds the tag and packs
`engender-demo-<version>.tar.gz`. `deploy-demo` compares its digest with
`build-demo`'s, uploads it with the forced command `demo sha256:<digest>`, and
reads `release.json` and `index.html` back from `https://demo.engender.app`.
The receiver switches `current` and keeps that release and the one before it.
Prerelease tags do not deploy the demo.

Rerunning only `deploy-demo` is safe: an identical upload reports `Release
already active`, and one whose switch failed switches to the directory it
already left.

To upload by hand, from a checkout exactly on the tag (`git describe --tags
--exact-match` fails otherwise; stop there), from an account with sudo on the
VPS:

```bash
git describe --tags --exact-match
npm ci && npm run build:demo-hosting
node tests/guards/public-demo-check.mjs
tar -C build -czf demo.tar.gz .
digest=$(sha256sum demo.tar.gz | cut -d' ' -f1)
scp demo.tar.gz bor-czuwa-vps:/tmp/demo.tar.gz
ssh -t bor-czuwa-vps "sudo -u journal env SSH_ORIGINAL_COMMAND='demo sha256:$digest' /usr/local/libexec/engender-receive-release < /tmp/demo.tar.gz; rm /tmp/demo.tar.gz"
```

The archive goes over first so that sudo's password prompt has the terminal to
itself.

### Checking it

- `curl -sI https://demo.engender.app/` shows the journal's security headers.
- The page carries the `noindex` meta tag and opens on Nina's journal in
  English, and in Polish after the language switch in the demo bar.
- Note both counters on the dashboard, open the demo, and check they
  have not moved. The demo build sends no count, and the counting paths accept
  only the journal's and the landing's origins.

## Page-opening counts

Only the website is counted: `/website` counts its online document openings,
including reloads, not people. The journal sent `/app` before 1.5.1; nginx
still answers that path with 204 and forwards nothing. The counts are
private.

> **Warning:** never proxy GoatCounter's scripts onto the journal origin. They
> would have access to the browser's journal storage. The dashboard has no
> public hostname; it is reached over an ssh tunnel.

### The counter

The VPS is Bór czuwa's host, and engender's counter runs beside Bór czuwa's
as a second GoatCounter: account `engender-stats`, database
`/var/lib/engender-stats/db.sqlite3`, listening only on `127.0.0.1:8082`.
Bór czuwa's keeps `127.0.0.1:8081` and its own data. Both use the binary Bór
czuwa's `ops/production/install-stats.sh` installs into `/opt/goatcounter`, so
that runs first. Then, as root, with `deploy/` copied to the host:

```bash
STATS_EMAIL=<dashboard login> bash install-stats.sh
```

It installs `engender-stats.service`, creates the one site (Host
`stats.engender.local`, which the count proxy sends), and sets `collect=1`
(`CollectNothing`), `public="private"` and `data_retention=0`. A `collect` of
zero restores the defaults; it does not mean collect nothing.

### Installing the proxy

Bór czuwa writes the whole `nginx.conf` and reads engender's files only from
`/etc/nginx/other-sites/`, at the http level. Install:

- `nginx/journal-count-zone.conf` -> `other-sites/engender-count.conf`
- `nginx/journal-count-proxy.conf` -> `other-sites/engender/count-proxy.conf`
- `nginx/journal-page-count.conf` -> `other-sites/engender/page-count.conf`,
  with its include pointed at `/etc/nginx/other-sites/engender/count-proxy.conf`

The journal's server blocks on this host refuse every method but GET and
HEAD at server level, before any location is chosen, so the count POSTs need
an exception in the HTTPS block. `other-sites/engender-count.conf` also defines:

```nginx
map "$request_method $uri" $engender_method_refused {
    default 1;
    "~^(GET|HEAD) " 0;
    "POST /_stats/app" 0;
    "POST /_stats/website" 0;
}
```

and the journal's HTTPS block uses
`if ($engender_method_refused) { return 405; }` in place of the GET/HEAD
check (backup of the earlier files: `/root/engender-stats-bak-20261216/`). Reload only after
`nginx -t && python3 /usr/local/lib/bor-czuwa-release/audit-nginx.py`.

The counting locations accept only empty POSTs from their expected origins,
strip visitor headers, refuse query strings, and send a fixed label and
User-Agent to GoatCounter. The fixed User-Agent keeps GoatCounter 2.7's
separate raw bot storage from retaining these requests. A per-address rate
limit (twelve a minute, burst of twenty) caps what one script adds. Many
addresses can still inflate the totals.

### Dashboard

From your machine:

```bash
ssh -N -L 8082:127.0.0.1:8082 bor-czuwa-vps
```

then open `http://localhost:8082/`. With one site in the database,
GoatCounter serves it whatever the Host.

For logs, install `nginx/engender-logrotate` as `/etc/logrotate.d/engender`,
create `/var/log/nginx/engender` owned by `www-data:adm`, and make sure
logrotate and its daily timer are installed and enabled. The production app
server blocks disable access logs and write errors to that directory. Five
daily archives plus the active file keep errors within seven days despite the
timer's randomized delay, and rotation includes empty files so older errors
expire on quiet days. The counter locations write neither access nor error
logs.

### Checking and removing it

Check the dashboard login, private visibility, fixed counter
labels, zero individual hits and bot rows for the new site, the nginx
configuration and the rotation timer. Two commands send only synthetic data:

```bash
node tests/tools/page-count-hosting.mjs
node tests/tools/page-load-browser.mjs
```

The first checks the proxy with Podman, the second a production app build in
Chromium. The journal's counter ships through the signed release; publish the
landing's counter only after its endpoint and privacy policy are ready.

To stop counting, remove `other-sites/engender/page-count.conf`, test nginx,
run the audit and reload; `systemctl disable --now engender-stats` stops the
counter. Restore GoatCounter settings from a protected database backup
only with the service stopped, after checking that newer statistics would not
be lost.

## Testing the hosting config

```bash
npm run verify:hosting
```

Docker must be running and your user must be allowed to use its socket. The
command builds the image from `deploy/self-host/`, which installs these same
snippets, serves the build through it and checks COOP/COEP, CSP and cache
headers, immutable caching for hashed assets and update-aware caching for shell
files, SPA fallback, `release.json`, cold install followed by offline launch,
no runtime requests to other origins, and `nginx -t` over the bare-nginx
template `deploy/self-host/engender.conf`.

## Candidate evidence before publication

Publication is gated on CI alone: the release workflow reruns the full CI
workflow on the tagged commit before it builds anything. Neither the tag
command nor the workflow reads `scripts/progressive-release-record.json`. The
record and the steps below are an optional manual checklist. Its stable target
expects the candidate checks in `stage1`, `stage2` and `stable`; prerelease
tags require `stage1` and `stage2`. The checks can pass while every channel is
still `label-only`, because channel availability is recorded after publication.

Publish web and GitHub/Obtainium first. Record the web channel after its
stage1 checks and deployment, and Obtainium after its stage2 device checks and
the signed GitHub APK publication. Play's stage3 and F-Droid's stage4 follow on
their own schedules and block neither a first stable release nor a stable
hotfix. An incomplete stage3 or stage4 claim still fails the gate: leave its
timestamps empty and its checks false until the work is done. For Android
signing and channel-switch evidence, see
[Android channel verification](#android-channel-verification).

1. Commit the candidate source, including release notes, before running its
   release matrix. Record that commit's full SHA in `candidateRevision` and the
   intended version, including any `-rc.N` suffix, in `releaseVersion`.
2. Run and record every required stage's matrix against that candidate. A
   matrix timestamp before the candidate commit is rejected. Evidence booleans
   must describe completed checks; do not mark a channel live before its gate
   passes.
3. Commit the evidence record. The tested revision must be an ancestor of the
   tagged commit, and only `scripts/progressive-release-record.json` may differ
   between them. Any other source change needs a new candidate and an updated
   revision.
4. Check the gate locally, with the command for the version being released:

   ```bash
   node scripts/check-progressive-release.mjs --target stage2 --publication-version 1.0.0-rc.1
   node scripts/check-progressive-release.mjs --target stable --publication-version 1.0.0
   ```

`npm run check:progressive-release` only validates the record's current claims
and does not authorize publication. Nothing fills in evidence automatically.

## Android channel verification

Before `sign` touches the key, `rebuild-android` builds the unsigned APK a
second time on its own runner, with its own checkout and WebAssembly build,
and `sign` refuses unless both digests match. F-Droid publishes a version only
when its own rebuild matches, so a mismatch here is a missing F-Droid release
caught early. The CI Android tier's `scripts/fdroid-rebuild-report.mjs` fails
the same way when two local builds differ. A failed Google Play upload does
not block the release, but `publish` reports it as an error annotation and a
job summary line.

Play keeps its current app-signing key and update path. The release workflow
signs GitHub APKs and AAB uploads with the existing developer key. Their public
fingerprints and separate roles are in
[SECURITY.md](../SECURITY.md#android-signing-certificates). Play publication
stays in the human release workflow.

> **Warning:** do not reset Play's key to align channels. Existing internal and
> closed-test installations would lose their update path.

F-Droid uses
[reproducible builds with upstream signatures](https://f-droid.org/en/docs/Reproducible_Builds/).
Its metadata gives the published GitHub APK URL in `Binaries` and pins the
GitHub APK certificate in `AllowedAPKSigningKeys`. F-Droid rebuilds the source
itself and verifies the upstream signature. It receives no private key, and no
Play-signed APK is redistributed through these channels.

F-Droid copies the GitHub APK's signature onto its own build with apksigcopier,
which works only if signing added the signature and changed nothing else. The
sign job therefore keeps Gradle's alignment (`--alignment-preserved true`) and
skips the v1 JAR scheme, which minSdk 26 never reads.
`check-release-artifacts.mjs` runs `apksigcopier compare` between the signed
APK and the unsigned build and fails the release if the copy would not verify.
That covers signing only; whether F-Droid's rebuild matches ours is F-Droid's
comparison.

F-Droid's recipe builds every native binary the web build loads from source,
because its scanner deletes `node_modules` before the build. Since Vite 8 those
are Rolldown's `rolldown_binding` and Lightning CSS's `node` crate, each a
srclib pinned to the version in the lockfile and built with Debian forky's
cargo. Rolldown pins a newer Rust in its `rust-toolchain.toml` than forky
ships, but declares no minimum and builds with forky's; `vite` is therefore
not pinned in package.json. When a Vite update moves Rolldown or Lightning CSS,
the recipe's srclib tags move with it, and the fdroiddata merge request has to
land before the release tag, or F-Droid's bot copies the previous block and
the build fails.

GitHub/F-Droid in-place switching is a target, not a verified capability.
Before claiming it works, keep:

- The source revision, build recipe, toolchain, version name and code, APK
  digests and certificate fingerprints for the GitHub and F-Droid artifacts.
- F-Droid's successful comparison of its clean rebuild with the signed
  upstream APK. The local `fdroid-rebuild-report.mjs` only compares two
  unsigned Gradle builds using prepared web assets and cannot substitute for
  it.
- Installed updates from GitHub to F-Droid and from F-Droid to GitHub on
  disposable test installations, with synthetic journals, compatible
  equal-or-newer destination versions and the same application ID. Confirm
  unlock, journal rows and attachment bytes survive each update without
  uninstalling, clearing data or restoring an Archive. Record device and API
  level, artifact identities and results. A matching certificate alone is not
  enough.

Keep the release record's GitHub/F-Droid switching claims unset until that
evidence exists. Wait for a compatible version rather than downgrading.
Existing GitHub and Play installations keep their original signing and update
paths.

Direct switching between Play and the other channels is not supported. Anyone
who moves between incompatible channels must export an Archive and verify
restoring it on a separate disposable installation before uninstalling, since
uninstalling removes the local journal. A signing decision does not authorize
that.
