<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/mark/png/lockup-dark.png">
    <img src="brand/mark/png/lockup-light.png" alt="engender" height="64">
  </picture>
</h1>

engender is a private journal for exploring your gender or keeping a record of
your transition. A trans person built it for other trans people. It keeps
everything on your device, and the Android app doesn't even ask for internet
access.

You might jot down how it felt when a barista called out your new name, mark
the day on a scale you named, then come back a month later to see how the
weeks moved.

**[Open the web app](https://journal.engender.app/)** · [Look around a made-up journal first](https://demo.engender.app/) · [Read the getting-started guide](https://engender.app/en/guide/)

The journal is free, works in English and Polish, and needs no account. You
can install the web app from your browser and use it offline after the first
load. The Android app is on the
[releases page](https://github.com/engender-app/engender/releases), and
[Verify a release](VERIFY.md) shows how to check a download.

<p>
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/01-new-entry.png" width="30%" alt="A new entry with a mood picker and two scales, dysphoria to euphoria and femininity.">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/02-look-back.png" width="30%" alt="Look back over 30 days: 32 entries, average mood and the scale that moved furthest.">
  <img src="fastlane/metadata/android/en-US/images/phoneScreenshots/04-care.png" width="30%" alt="Medication timeline with each drug's last dose, next dose and the day its supply runs out.">
</p>

## What you can keep

- **Daily entries.** A mood is enough. Add a note, photo, voice recording or
  video note when you have more to say. Give each gender scale its own name
  and endpoints.
- **Things you try.** Save voice practice to compare later, put two photos
  side by side, log a presentation tryout or mark a milestone on your
  timeline.
- **Care records.** Log doses, lab results, appointments and surgeries, see
  when a supply runs out, and choose what goes into a summary for a
  clinician.
- **Looking back.** Find an entry by tag, search or the calendar. In Look back,
  drag the ends of your timeline to pick a stretch of time and see how your
  scales changed over it. You
  can also turn entries into a printable journal book.

You pick which of these areas appear, and you can bring in your history from
Daylio.

## Privacy and backups

**On Android, the operating system enforces the privacy.** Without the
`INTERNET` permission, engender can't open a network connection of its own,
even in the background. You can check that in the
[app's manifest](android/app/src/main/AndroidManifest.xml). When you share a
file, you pick the app that receives it, and that app has its own internet
access.

**On the web,** your browser contacts the host to load engender and check for
updates. The host keeps hourly totals of page openings, with no record of
individual visits. Your entries and photos stay in your browser's storage for
the site.

Both versions encrypt your journal and media on your device. You can lock the
journal and turn on disguise mode, which gives the app a neutral name and icon
everywhere outside the unlocked journal. Read the
[privacy policy](PRIVACY.md) ([po polsku](PRIVACY.pl.md)).

> [!WARNING]
> **Export an encrypted Archive before you clear app data or move devices.**
> Keep a copy somewhere other than the device, and keep its backup password.
> Nobody, including the maintainer, can recover a lost password or key. A
> recovery key can unlock a journal still on your device, but it can't bring
> back a deleted one.

Restore the Archive to open your journal on another device. On Android, and in
Chrome and Edge, you can also schedule encrypted backups to a folder. CSV
files, journal books and clinician summaries are not encrypted: anyone you
share them with can read them.

## Translate engender

Translation happens on
[Hosted Weblate](https://hosted.weblate.org/projects/engender/), in your
browser, with nothing to install. Where an English string could be read two
ways, a note says which one is meant, and the glossary next to each string
gives the word the app uses for each term. Read [Translating](TRANSLATING.md)
before you start: the people reading these strings are often in a vulnerable
place, and the guide says how to word things for them.

```mermaid
flowchart TD
  en["English strings<br>change on main"] --> wl["Weblate<br>you translate in the browser"]
  wl --> checks["Weblate checks<br>placeholders, plurals, numbers"]
  checks --> pr["Pull request<br>one commit per translator"]
  pr --> ci["CI checks<br>catalogues, banned terms"]
  ci --> merged["Maintainer merges"]
  merged --> listed{"Language listed<br>in the app?"}
  listed -- yes --> release["Next release<br>Android and web"]
  listed -- "not yet" --> read["Waits for a native<br>speaker to read it"]
  read --> listed
```

Weblate keeps strings you mark as needing work out of the pull request. A new
language shows up in the app once a native speaker other than its translator
has read the whole file.

## Run from source

You need Node.js 24 (the exact version is in `.nvmrc`), npm, and podman or
docker. From the repository root:

```sh
node scripts/wasm.mjs build
npm ci
npm run dev
```

The first command builds SQLite, the Tesseract OCR core, pdf.js's JPEG 2000
decoder and hash-wasm from source with Debian's Emscripten and clang, so the
app runs the same WebAssembly that F-Droid rebuilds. It takes about half an
hour the first time and is kept in `~/.cache/engender/wasm`; `npm ci` installs
it over npm's copies and stops if there is none. On Debian trixie with the packages in
`wasm/debian-packages`, `--native` builds without a container.

To only develop, run `node scripts/wasm.mjs fetch` in its place. It downloads
the build the latest release published, checks it against that release's
`SHA256SUMS` and build attestation (this needs the GitHub CLI, `gh`, signed in with `gh auth login`), and
needs no container. CI and releases refuse a build fetched this way.

Open the local URL Vite prints. The development server adds a demo bar with a
sample journal, theme controls and a phone-frame view, so you can try every
screen with invented data. The bar also moves the clock by whole days, switches
the journal between empty, persona, full fixture, ten years, locked (PIN 1234)
and disguised, and opens any route. `/dev/kit/` serves the component galleries
the browser tests screenshot, with palette, theme and reduced-motion switches.
None of that is in a release or the hosted demo.

Once per clone, let git merge the message catalogues by key, so two branches
that add neighbouring strings don't conflict:

```sh
git config merge.catalogue.driver "node scripts/merge-catalogue.mjs %O %A %B %P"
```

`npm run doctor` reports what is missing on your machine (Node, the merge
driver, the WebAssembly build, Chromium, the screenshot tools) and how to fix
it. Every npm script is listed in [`scripts/README.md`](scripts/README.md).

The type checker and tests read files the build generates, and stop with the
command that makes them when they are missing. To build first:

```sh
npm run build
npm run check
npm test
```

`npm run verify` runs the screenshots freshness check and the same checks as
CI's node job, with the build first. `npm run verify -- --only copy` runs one
of them by name, without the build or any other check it depends on; a wrong
name prints the list.

To build a debug APK, install JDK 21 and the Android SDK, set `ANDROID_HOME`
to the SDK directory, and copy the web build into the Android project first:

```sh
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

Where to go next:

- To find where a change belongs, read the [architecture guide](ARCHITECTURE.md).
- To run the browser, walkthrough and Android suites, see [Running tests](tests/README.md).
- To get a change merged, follow [Contributing](CONTRIBUTING.md).
- To translate engender or add a language, read [Translating](TRANSLATING.md).
- To host the web app on your own domain, follow the [self-hosting guide](deploy/SELF-HOSTING.md).
- To publish a release, see [Integrating a change](CONTRIBUTING.md#integrating-a-change).

## Help and licence

When you report a bug, use invented entries, never your real journal.
[Get support](SUPPORT.md) · [Report a security issue privately](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md)

engender is licensed under [GPL-3.0-only](LICENSE).
