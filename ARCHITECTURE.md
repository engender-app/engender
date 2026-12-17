# How engender is built

This guide is the entry point to the engender codebase. It stays at the level of design, so it only changes when the design does. For the detail behind any part, follow the links into the code, the [architecture decision records](docs/adr/README.md) (cited here as `ADR-NNNN`) and the tests, which are the sources of truth.

## Contents

1. [What engender is](#1-what-engender-is)
2. [Terms](#2-terms)
3. [Tech stack](#3-tech-stack)
4. [Repository layout](#4-repository-layout)
5. [Code structure](#5-code-structure)
6. [Runtime](#6-runtime)
7. [Data model](#7-data-model)
8. [Data flows](#8-data-flows)
9. [Security model](#9-security-model)
10. [Frontend](#10-frontend)
11. [Android layer](#11-android-layer)
12. [Testing](#12-testing)
13. [Performance](#13-performance)
14. [CI and release](#14-ci-and-release)
15. [Patterns used in the code](#15-patterns-used-in-the-code)
16. [Where to start for common changes](#16-where-to-start-for-common-changes)

| To | Read |
|---|---|
| Set up, build and run the app | [README](README.md) |
| Get a change reviewed and merged | [Contributing](CONTRIBUTING.md) |
| Run the tests | [Running tests](tests/README.md) |
| Translate the app | [Translating](TRANSLATING.md) |
| Host the web app, release it or roll it back | [Self-hosting](deploy/SELF-HOSTING.md), [deployment](deploy/README.md) |
| Check that a download is genuine | [Verify a release](VERIFY.md) |
| Report a vulnerability | [Security policy](SECURITY.md) |

## 1. What engender is

engender is a private journal for a gender transition. One SvelteKit codebase builds a static single-page app, and that app ships in two forms:

- **The web app**, a progressive web app (PWA). nginx serves it as static files, a service worker caches it for offline use, and the journal lives in the browser's origin-private file system (OPFS).
- **The Android app**. The same bundle runs inside a Capacitor shell (`dev.engender.app`). The journal lives in app-private storage, and Android Keystore protects the keys.

There are no accounts and no server that holds journal data. The journal is encrypted on the device and leaves it only as a file the person makes (ADR-0100). Only the `.gnd` backup archive is encrypted; readable exports, structure files, shared photos and prints are plaintext by design, and the person chooses where they go. The web origin serves static files (see [Errors and telemetry](#93-errors-and-telemetry)). The page's Content Security Policy (`connect-src 'self'`) stops the app from contacting anything else. The Android app declares no `INTERNET` permission at all.

```mermaid
flowchart LR
  P([Person]) --> App
  subgraph Device
    App[engender UI<br/>SvelteKit SPA]
    OS[OS services<br/>Keystore, alarms,<br/>share sheet, camera]
    Store[(Encrypted journal<br/>database + files)]
    App <--> Store
    App <--> OS
  end
  App -. web only:<br/>load and update .-> Origin[Web origin<br/>static files, nginx]
  OS -. files the person<br/>chooses to share .-> Other[Other apps]
```

The two platforms differ only below the UI:

| Concern | Web | Android |
|---|---|---|
| Shell | Static files from nginx ([deploy/nginx/](deploy/nginx)) | Same files inside the APK, served from `https://localhost` |
| Database | SQLite3MultipleCiphers compiled to WebAssembly, in a worker, over OPFS | SQLCipher, through a local Capacitor plugin |
| Media files | OPFS, each file encrypted | App-private files, each file encrypted |
| Key storage | Wrapped keys in OPFS; a non-extractable device key in IndexedDB | Wrapped keys in app-private files; a device key in Android Keystore |
| Unlock options | Passphrase, PIN, biometric (WebAuthn PRF), device-bound | Passphrase, PIN, device lock or biometric prompt, unlocked |
| Offline and updates | Service worker, one cache per release (ADR-0021); a new release waits until the journal is idle | Everything is in the APK; updates come through the app store |
| Background work | None; scheduled backups run only while the app is open | Reminders, scheduled backups, home-screen widget |
| Minimum runtime | A secure context with OPFS | A minimum WebView version, not an API level (ADR-0023) |

## 2. Terms

| Term | Meaning |
|---|---|
| Journal | Everything one person has recorded: one encrypted SQLite database plus encrypted media files. |
| Area | One kind of journal content, such as entries, doses or lab results. An area has its own tables, its own module behind the journal facade and its own archive section. |
| Journal facade | The single object (`Journal`) that screens use to read and write the journal. It hides which database driver is underneath. |
| Data key | The random 32-byte key that encrypts the database and every file. |
| Wrap | The data key encrypted under a key derived from a secret (passphrase, PIN, biometric, device key or recovery key). Changing a secret rewrites the wrap, never the data. |
| Access mode | How this installation opens its journal: `passphrase`, `pin`, `biometric`, `device-bound` or `unlocked`. |
| Gate | A full-screen step drawn instead of the journal, such as setup, unlock, the Android key prompt, key recovery, or "this journal is newer than the app". |
| Door | One of the four top-level tabs: Today, Journal, Look back and Transition. |
| Archive | An encrypted `.gnd` backup file. It has its own password and does not depend on the data key. |
| Travelling identity | The `uuid` (rows the person made) or `key` (built-in rows) that identifies a row across devices and archives. The SQLite rowid stays local. |
| Epoch day | A date stored as the number of local calendar days since 1970-01-01. |
| Demo persona | "Nina", a generated, fictional journal used by the demo build and the tests. |
| Yank | A motion defect: something painted at its destination before it travelled there, or a frame in which it is in neither place. |

## 3. Tech stack

Exact versions are in [package-lock.json](package-lock.json), [android/variables.gradle](android/variables.gradle) and [android/build.gradle](android/build.gradle).

| Layer | Technology | Role |
|---|---|---|
| UI | Svelte | Components and reactive state, written with runes (`$state`, `$derived`, `$effect`) |
| App framework | SvelteKit, `adapter-static` | Routing and build. Server rendering and prerendering are off, so the output is a static SPA with an `index.html` fallback |
| Language and build | TypeScript (strict), Vite | `svelte-check --fail-on-warnings` treats Svelte warnings as errors |
| Native shell | Capacitor | Android shell and JS-to-Java bridge. `@capacitor/app` is the only official plugin; the rest are local Java plugins |
| Web database | SQLite3MultipleCiphers (`@evolu/sqlite-wasm`) | Encrypted SQLite in WebAssembly. The WASM is rebuilt from source by [wasm/build.sh](wasm/build.sh) |
| Android database | SQLCipher for Android | Encrypted SQLite with FTS5 (ADR-0020) |
| Encryption | WebCrypto AES-256-GCM; Argon2id (`hash-wasm` on the web, Bouncy Castle on Android) | File and archive encryption; key derivation from secrets |
| Translation | Paraglide JS, i18next JSON catalogues, Hosted Weblate | Compiled message catalogues per language |
| Charts | `d3-scale`, `d3-shape` | Scales and path maths only; Svelte draws the SVG |
| Documents and OCR | `pdfjs-dist`, `tesseract.js` | PDF rendering and on-device lab-result text recognition, each in a worker |
| Import | `fflate` | Zip reading for Daylio backups |
| Tests | Vitest, `playwright-core` with Chromium, Android instrumentation | See [Testing](#12-testing) |
| Hosting | nginx, pinned by image digest | Production config in [deploy/nginx/](deploy/nginx) |
| Toolchain | Node.js, JDK, Android SDK | Versions and setup in the [README](README.md) |

Two policies apply to every dependency. The app is GPL-3.0-only and F-Droid rebuilds it, so [scripts/check-licences.mjs](scripts/check-licences.mjs) keeps the npm graph to a licence allowlist. [scripts/check-android-dependencies.mjs](scripts/check-android-dependencies.mjs) keeps Firebase, Play Services, analytics and other proprietary SDKs out of the Android build.

## 4. Repository layout

```text
.
├── src/
│   ├── routes/            one folder per screen, plus the root +layout.svelte
│   ├── lib/               everything else (see section 5)
│   ├── app.html           document template and the pre-paint boot script
│   └── service-worker.ts
├── messages/              translation catalogues (en.json, pl.json, ...) and the glossary
├── static/                fonts, icons, manifests
├── android/               Capacitor project; Java sources under app/src/main/java/dev/engender/app/
├── wasm/                  build script and patches for the SQLite WebAssembly build
├── tests/                 every test tier except the unit tests beside their modules
├── scripts/               build, check and release scripts (.mjs)
├── deploy/                nginx config, self-host Dockerfile, hosting docs
├── fixtures/released/     archives and databases from every released version
├── docs/adr/              architecture decision records
└── .github/workflows/     CI, release, live-integrity and pack-issue workflows
```

Never edit generated files by hand. The main ones are `src/lib/paraglide/` (compiled from `messages/` by [scripts/paraglide.mjs](scripts/paraglide.mjs)), `static/tesseract/` and `static/pdf-fonts/` (copied from `node_modules` by [scripts/prepare-vendor-assets.mjs](scripts/prepare-vendor-assets.mjs)), and `android/app/src/main/assets/public` (written by `npx cap sync android`).

File-name conventions:

- `*.svelte.ts` modules use runes. Plain `*.ts` modules do not, so the Node test tier can import them.
- `*.test.ts` sits beside the module it tests.
- `*-bridge.ts` is usually the JavaScript side of one native plugin; [plugin-registry.ts](src/lib/native/plugin-registry.ts) names each plugin's owner.

## 5. Code structure

| `src/lib/` | Holds |
|---|---|
| [data/](src/lib/data) | The model: database drivers and schema ([sqlite/](src/lib/data/sqlite)), the journal facade and its areas ([journal/](src/lib/data/journal)), the reactive layer ([live/](src/lib/data/live)), preferences ([prefs/](src/lib/data/prefs)), built-in vocabulary ([vocabulary/](src/lib/data/vocabulary)), archives and importers ([archive/](src/lib/data/archive)), media, the demo persona, and many small domain modules (stock projection, agenda, statistics) |
| [crypto/](src/lib/crypto) | AES-GCM, Argon2id and its worker, key-derivation profiles, the wrap format |
| [lock/](src/lib/lock) | Lock timing, PIN throttling, Keystore and screen-capture bridges |
| [stores/](src/lib/stores) | App-wide reactive state: boot, lock, toasts, announcements, media capture |
| [components/](src/lib/components) | Shared components and the control kit ([kit/](src/lib/components/kit)) |
| [navigation/](src/lib/navigation) | Route policy, screen transitions, Back behaviour, tab mapping |
| [motion/](src/lib/motion), [theme/](src/lib/theme), [styles/](src/lib/styles) | Motion primitives and tokens; palettes and flag roles; global stylesheets |
| [native/](src/lib/native), [pwa/](src/lib/pwa) | Android plugin registry and sync; service-worker registration and updates |
| Other folders | One concern each, named by the folder: `a11y`, `audio`, `charts`, `disguise`, `document`, `i18n`, `media`, `onboarding`, `permissions`, `print`, `reminders`, `unprompted`, `whatChanged` and a few more |

Dependencies mostly point one way, from screens down to storage:

```mermaid
flowchart TD
  R[routes] --> C[components and kit]
  R --> S[stores]
  R --> N[navigation, motion, theme]
  C --> S
  C --> L[data/live]
  S --> L
  L --> J[data/journal and domain modules]
  J --> Q[data/sqlite]
  J --> X[crypto]
  Q --> X
  C --> V[data/vocabulary]
  V --> P[paraglide messages]
```

- **`src/lib` does not import from `routes`**, with one exception: [navigation/RetainedDoor.svelte](src/lib/navigation/RetainedDoor.svelte) mounts the four door pages so they stay alive between visits.
- **The model does not reach up into the UI**, apart from a few draft and scheduler modules in `data/` that use `stores/`.
- **The core of the model is plain TypeScript.** [data/journal](src/lib/data/journal), [data/sqlite](src/lib/data/sqlite), [data/live/writes.ts](src/lib/data/live/writes.ts) and [crypto/](src/lib/crypto) use no runes and no translated strings (ADR-0017). That is what lets the Node tier run them against real SQLite. Wording enters only through [data/vocabulary/](src/lib/data/vocabulary): the database stores keys, and the vocabulary turns them into words.
- **Platform code sits behind interfaces.** Database drivers implement `SqliteDriver` ([data/sqlite/driver.ts](src/lib/data/sqlite/driver.ts)), and policy modules take their dependencies as arguments from [+layout.svelte](src/routes/+layout.svelte) or [stores/boot.svelte.ts](src/lib/stores/boot.svelte.ts), so tests can pass fakes.

No single test enforces the direction as a whole. The Node tier enforces part of it, because a core module that picks up runes or messages stops loading there.

## 6. Runtime

```mermaid
flowchart LR
  subgraph Page[UI thread]
    UI[Svelte screens]
    Live[data/live]
    Drv[database driver]
  end
  UI --> Live --> Drv
  Drv <-- "web: postMessage" --> W[Database worker<br/>SQLite3MultipleCiphers]
  W --> OPFS[(OPFS)]
  Drv <-- "Android: Capacitor bridge" --> Nat[SqlitePlugin<br/>SQLCipher]
  UI <--> A2[Argon2id worker]
  UI <--> Ph[Photo worker]
  UI <--> PDF[pdf.js worker]
  UI <--> OCR[tesseract worker]
  UI <--> SW[Service worker]
```

**The database runs off the UI thread.** On the web, [mc-driver.ts](src/lib/data/sqlite/mc-driver.ts) sends `{ id, op, args }` messages to [mc-worker.ts](src/lib/data/sqlite/mc-worker.ts), which runs them strictly in arrival order. The data key enters the worker once, when the database opens. On Android, [native-driver.ts](src/lib/data/sqlite/native-driver.ts) sends calls over the Capacitor bridge without waiting for each answer, each with a sequence number, and the Java side runs them in order on one thread (ADR-0089). Large photo bytes skip the bridge's JSON encoding and travel through dedicated WebMessage channels limited to the app's own origin.

**One transaction at a time.** Both drivers queue transactions through [transactor.ts](src/lib/data/sqlite/transactor.ts). A transaction gets its own scoped driver, transactions never nest, and `readSnapshot()` gives a consistent read across several statements.

**Other work has its own workers.** Argon2id, photo normalization, PDF rendering and OCR each run in a worker, so a slow derivation or a large image never blocks the screen.

**The service worker** answers same-origin requests from one cache per release and takes over only when the page asks it to (ADR-0021). [pwa/](src/lib/pwa) owns registration and the update notice.

**Which platform.** [platform.ts](src/lib/platform.ts) is the only module that asks Capacitor which platform it is on, and [platform-guard.test.ts](tests/node/security/platform-guard.test.ts) fails on any other call.

## 7. Data model

The journal has two stores, both encrypted under the same data key:

- **One SQLite database** for every record. The whole database file is encrypted by the database engine (ADR-0020).
- **One file store** for photos, thumbnails, voice recordings, video notes and documents. Files have opaque uuid names, and each is encrypted with AES-256-GCM, with its name bound into the ciphertext ([data/photos/encrypted-file-store.ts](src/lib/data/photos/encrypted-file-store.ts)). Photos are normalized and stripped of metadata on import (ADR-0008).

### 7.1 Schema and migrations

The schema starts from one baseline statement, `BASELINE_SCHEMA` in [schema.ts](src/lib/data/sqlite/schema.ts), which folds the early development migrations into one. Every later change is a forward-only migration in [migrations.ts](src/lib/data/sqlite/migrations.ts), and `LATEST_SCHEMA_VERSION` in [schema-version.ts](src/lib/data/sqlite/schema-version.ts) names the newest. SQLite's `user_version` records where a journal is. On open, the runner applies every migration between the two.

The rules:

- **Append only.** Never edit a shipped migration or the baseline. A released journal can sit at any version a release shipped, so every step from there must stay.
- **Copy before migrating.** The runner makes an encrypted copy first, and a failed step rolls back and keeps the copy (ADR-0006).
- **Refuse what it cannot read.** The app does not open a journal newer than itself and shows a gate instead. It also refuses journals from pre-release development builds.
- **Two identities per row.** A local rowid for joins, and a travelling identity (`uuid` or `key`) for archives and merging (ADR-0002, ADR-0103).
- **No derived state.** Store rules and facts, never numbers that can be computed. Medication stock is a projection from a counted amount and dose events, not a stored count (ADR-0010, ADR-0046). The few exceptions carry a comment in capitals at the table.
- **Dates are epoch days.** A date is an integer count of local calendar days, never derived from UTC (ADR-0001). Timestamps are milliseconds. The arithmetic lives in [data/epochDay.ts](src/lib/data/epochDay.ts).
- **Numbers keep the unit the person entered** (ADR-0012).
- **Foreign keys are on.** Many links are deliberately not foreign keys, and the comment at each table says why.
- **Search folds text in the app.** Entry text goes into a contentless FTS5 table, `entry_fts`, already folded by application code (ADR-0005).

### 7.2 Tables by area

[schema.ts](src/lib/data/sqlite/schema.ts) groups the baseline's tables under headed sections, and every table carries a comment explaining its columns and the links it does not enforce. Later tables (`progress_photo`, `provider`, `deletion` and others) come from migrations. The full list is generated into [tableNames.ts](src/lib/data/sqlite/tableNames.ts) by `npm run features:tables`. The table below shows the main ones.

| Area | Main tables |
|---|---|
| Entries | `entry`, `margin_note`, `photo`, `voice_recording`, `video_note`, `entry_tag`, `entry_dimension_value`, `entry_body_region`, `entry_fts` |
| Scales, tags and reference data | `gender_dimension`, `gender_preset`, `tag`, `tag_group`, `presentation` (ADR-0048), `body_region`, `entry_template` |
| Care | `regimen_episode`, `dose_schedule`, `dose_event`, `dose_pause`, `medication_stock`, `lab_result` |
| Body and voice | `personal_effect`, `side_effect`, `progress_photo`, `hair_removal_session`, `voice_benchmark`, `voice_practice_take` |
| Transition | `procedure`, `appointment`, `provider`, `taper`, `milestone`, `tryout`, `checklist`, `document` (ADR-0065), `roadmap_goal` (ADR-0068) |
| Logs and keepsakes | `cycle_event`, `wear_session`, `tally_event`, `letter`, `era` (ADR-0049), `comfort_item` |
| Housekeeping | `pref`, `reminder`, `import_log`, `area_state` (ADR-0052), `deletion` |

```mermaid
erDiagram
  entry ||--o{ photo : has
  entry ||--o{ voice_recording : has
  entry ||--o{ entry_tag : has
  tag ||--o{ entry_tag : tagged
  entry ||--o{ entry_dimension_value : has
  gender_dimension ||--o{ entry_dimension_value : scale
  regimen_episode ||--o{ dose_schedule : has
  dose_event }o..|| regimen_episode : "by date, no FK"
  procedure ||--o{ appointment : has
  procedure ||--o{ milestone : has
```

An entry is never deleted on the spot: `trashed_at` marks it, and a boot task purges trash older than 30 days.

### 7.3 The journal facade

`openJournal(driver, files)` in [journal.ts](src/lib/data/journal/journal.ts) binds one driver and one file store into the `Journal` facade (ADR-0017). Each area is a module under [data/journal/](src/lib/data/journal) that reads and writes through the driver. Pure rules about the same area live one level up, in [data/](src/lib/data): for example, [data/eras.ts](src/lib/data/eras.ts) decides what an era means and [data/journal/eras.ts](src/lib/data/journal/eras.ts) stores it. Some facade members are computed views over several areas (`day`, `textSearch`) and own no table. Heavy members are deferred with [deferredArea.ts](src/lib/data/journal/deferredArea.ts): their code loads on first call while their type stays static.

Rules every area follows:

- An update of an unknown id throws; a delete of an unknown id succeeds and changes nothing (ADR-0053).
- An automatic trigger never creates a milestone without the person confirming it (ADR-0045).
- Preferences live in the `pref` table. [prefs/catalogue.ts](src/lib/data/prefs/catalogue.ts) declares each one portable (it travels in archives) or device-local (ADR-0003). A small boot cache in `localStorage` holds the few that must apply before the database opens, such as theme, language and disguise.

## 8. Data flows

### 8.1 Boot and unlock

Boot is a pure state machine with a thin layer that does the work. [boot-machine.ts](src/lib/stores/boot-machine.ts) takes an event (`started`, `web-surveyed`, `key-obtained` and so on) and returns the next state and the effects to perform. [boot.svelte.ts](src/lib/stores/boot.svelte.ts) and [boot-platform.ts](src/lib/stores/boot-platform.ts) perform those effects and decide nothing. The data key travels inside events and never lands in reactive state.

```mermaid
stateDiagram-v2
  [*] --> booting
  booting --> needs_setup: no journal yet
  booting --> needs_unlock: secret wrap found
  booting --> needs_authentication: Android key<br/>needs a prompt
  booting --> needs_device_recovery: device key unusable<br/>or wrap missing
  needs_setup --> booting: key obtained
  needs_unlock --> booting: key obtained
  needs_authentication --> booting: key obtained
  booting --> ready: journal opened
  booting --> schema_too_new: journal newer than the app
  booting --> legacy_refused: journal from before encryption
  booting --> error
```

The code spells the states with hyphens (`needs-setup`). Boot first surveys storage without opening SQLite or creating a key, so it never mints a new journal over one that already exists. Once a gate yields the key, [data/sqlite/boot.ts](src/lib/data/sqlite/boot.ts) runs a fixed order: apply boot preferences, open and migrate the database, load the reference data, report `ready`. Housekeeping (purging old trash, sweeping orphaned media files, logging scheduled doses) runs afterwards on idle, off the critical path.

[+layout.svelte](src/routes/+layout.svelte) is the composition root. It starts boot and draws exactly one thing: one of the gates or the current route.

### 8.2 Reads, writes and live queries

Screens never talk to a driver. They read through `liveQuery` and write through `journal`, a proxy in [live/journal.svelte.ts](src/lib/data/live/journal.svelte.ts) that tracks which tables each call touches.

```mermaid
flowchart LR
  Q[liveQuery] -->|calls journal.area.op| Px[journal proxy]
  Px -->|tables it reads| T[(table versions)]
  W[screen write] --> Px
  Px -->|tables it writes:<br/>bump versions| T
  T -->|a version moved| Q
```

- **Every operation is declared.** [live/writes.ts](src/lib/data/live/writes.ts) marks every journal operation as a read or a write and names the table groups it touches (logical names such as `lab` or `dimension`, each covering one or more SQL tables). The compiler checks the list against the `Journal` interface, and [writes.sql.test.ts](src/lib/data/live/writes.sql.test.ts) checks the declarations against the SQL each operation actually runs in its fixtures.
- **Writes bump versions.** A successful write bumps a version for each table group it declares ([tableVersions.svelte.ts](src/lib/data/live/tableVersions.svelte.ts)). A write that changed nothing can say so and skip the bump.
- **Reads re-run only on their own tables.** `liveQuery` records which operations it called and re-runs only when one of their table groups moves. Saving a lab result does not re-run the entry list.
- **A failed refresh keeps the last result** on screen and marks the read as failed ([live/readState.ts](src/lib/data/live/readState.ts)).
- **Reference data is mirrored.** Scales, tags and the rest of the bounded vocabulary are kept in memory and re-read after any write that touches them (ADR-0004).

Saving an entry, end to end:

```mermaid
sequenceDiagram
  participant Ed as Entry editor
  participant J as journal proxy
  participant E as entries area
  participant Dr as driver
  participant V as table versions
  participant H as Home liveQuery
  Ed->>J: entries.upsertEntry(input)
  J->>E: upsertEntry
  E->>Dr: one transaction: entry, tags,<br/>scales, search index
  Dr-->>E: rowid
  E-->>J: id
  J->>V: bump entry, tag, dimension...
  V-->>H: version changed
  H->>J: re-run read
  J-->>H: rows
  Ed->>Ed: clear draft, navigate, toast
```

The editor's draft is kept in an encrypted `localStorage` mirror while it is open, so it survives a lock or Android killing the process ([data/entryDraftStore.ts](src/lib/data/entryDraftStore.ts)).

### 8.3 Locking

The app locks when the person leaves it for longer than their chosen time (`lockAfter`: immediately, one minute, five minutes or on restart). A backgrounded page may never run a timer, so [lock/leave-lock.ts](src/lib/lock/leave-lock.ts) measures the absence when the person comes back, with both the wall clock and a clock they cannot set; either one reaching the limit locks.

What a lock does depends on the platform:

- **Web.** In a mode with a secret, the lock waits for writes already running, closes the database worker that holds the key, drops the app's references to the key and clears in-memory caches. Unlocking derives the key again and reopens the database.
- **Android.** The lock hides the journal behind a gate; the key and the database stay open in the native process.

### 8.4 Backups, restore and import

An archive (`.gnd`) is a password-encrypted copy of the whole journal: every portable record, preference and file.

```mermaid
flowchart TB
  subgraph File[".gnd file"]
    H["plaintext header: format version,<br/>Argon2id salt and parameters"]
    C1[chunk 0, AES-256-GCM]
    C2[chunk 1 ...]
    Cn[final chunk]
  end
  H --> C1 --> C2 --> Cn
  subgraph Body[decrypted body]
    PJ[payload JSON,<br/>one section per area]
    F1[file bytes]
  end
  Cn -.-> PJ
```

The format has four layers, each owned by one module:

| Layer | Owner | What it does |
|---|---|---|
| Container | [archive/container.ts](src/lib/data/archive/container.ts) | Splits the body into authenticated chunks, so a truncated, reordered or edited file fails to open (ADR-0007) |
| Codec | [archive/codec.ts](src/lib/data/archive/codec.ts) | Versions the body encoding |
| Payload | [archive/payload.ts](src/lib/data/archive/payload.ts) | The wire shape, kept separate from the app's types so a rename in the code cannot change the format; payload migrations bring old archives forward |
| Sections | [journal/archiveSections.ts](src/lib/data/journal/archiveSections.ts) | The registry that makes an area travel (ADR-0027). An area that registers no section is not backed up |

Restoring stages every file first, then applies all rows in one database transaction, so a failure leaves the journal as it was:

```mermaid
flowchart TD
  O[open archive with password] --> V[validate sections, rows<br/>and file ownership]
  V --> F[stage files under fresh names]
  F --> R
  subgraph T[one database transaction]
    R[reconcile built-ins] --> M{mode}
    M -->|Replace| D[discard journal rows]
    D --> A[apply sections in dependency order]
    M -->|Merge| A
  end
  A --> C[commit]
```

**Replace** swaps the journal's content for the archive's and keeps device-local settings. **Merge** matches rows by travelling identity and keeps whichever copy, or deletion, was written last (ADR-0098). That works because every row carries `updated_at`, and deleting a row leaves a marker in the `deletion` table, written by an `AFTER DELETE` trigger, which travels in the archive. Device clocks decide, so a device with a fast clock can win an edit it should have lost.

Backups can also happen without the person doing anything. Android writes scheduled backups to a folder the person picked, deriving the archive key in native code (ADR-0042). The web app does the same while it is open, in browsers that allow writing to a folder, and can merge the newest backup another device left in that folder (ADR-0099).

External importers ([archive/sources.ts](src/lib/data/archive/sources.ts)), today Daylio's CSV export and its backup file, each detect, parse and preview their input, then hand it to the same Merge. Every importer enforces size limits before it allocates.

### 8.5 From Android into the app

Notifications, the home-screen widget and the launcher shortcut open the app on a given screen through a launch route. Because launcher activities are exported, any app could send one, so each route carries a nonce from [AppLaunch.java](android/app/src/main/java/dev/engender/app/launch/AppLaunch.java) that proves engender made it. [native/platform-sync.ts](src/lib/native/platform-sync.ts) takes the route only after the lock has cleared and checks it against the allowed shapes in [launch-routes.json](src/lib/native/fixtures/launch-routes.json). Photos shared from another app wait in memory the same way until the journal is open.

### 8.6 Data lifecycle

```mermaid
stateDiagram-v2
  [*] --> Draft: editor opens
  Draft --> Saved: save
  Saved --> Saved: edit
  Saved --> Trashed: delete
  Trashed --> Saved: restore
  Trashed --> Purged: boot, after 30 days
  Saved --> Archived: export
  Archived --> Saved: restore
  Saved --> Erased: reset
  Purged --> [*]
  Erased --> [*]
```

Media files no row refers to are reclaimed by the boot sweep. Reset ([data/reset.ts](src/lib/data/reset.ts)) erases everything the installation holds, including keys and preferences, and never touches archives made earlier.

### 8.7 Country packs

A country's legal steps are data, not code: a folder under [data/packs/](src/lib/data/packs) with `pack.json` for the structure and one text file per language. [packs.ts](src/lib/data/packs.ts) bundles every folder at build time, so the app never fetches a pack, and the journal stores only what the person recorded against a pack's keys (ticks, filed documents). So a key a release shipped must not disappear: `npm run check:pack-keys` fails CI when one is dropped without being renamed or retired, and `npm run check:packs` fails on a slur or an outdated clinical word.

A pack reaches the repository as a pull request. A `roadmap-pack` issue, opened from the website's packs page, is untrusted input: [pack-issue.yml](.github/workflows/pack-issue.yml) runs the default branch's [pack-from-issue.mjs](scripts/pack-from-issue.mjs), which reads the body from the event payload, checks it against [packSchema.ts](src/lib/data/packSchema.ts), and either comments the problems on the issue or writes the files. A GitHub App whose key lives only in the `pack-bot` environment opens the pull request, because one opened with `GITHUB_TOKEN` starts no CI. A pack sent by email goes through `npm run pack:import`, which applies the same checks.

## 9. Security model

The app protects journal content, the fact that a person uses it at all, the data key and every secret, and exported archives.

| Who | Design answer |
|---|---|
| Someone looking at the screen | Gates show no journal data; notifications hide their text by default; disguise renames the app |
| Someone holding the unlocked phone | Lock timing, PIN throttling; on Android, the clipboard is cleared after copying the recovery key |
| Someone holding the locked phone | Data is encrypted at rest; the key sits behind Keystore or an Argon2id wrap; launch routes need a nonce |
| A copy of the app's stored data | Database and files are ciphertext; Android Keystore keys are not in app files |
| A malicious archive or import file | Bounded header and key-derivation parameters, authenticated chunks, size limits in every reader |
| Malicious web content | Hash-based CSP that blocks JavaScript `eval` (only WebAssembly compilation is allowed), origin-locked message channels |
| The supply chain | Lockfile installs, licence and Android dependency policies, checksum-pinned Gradle wrapper, digest-pinned nginx |
| Cloud backup and device transfer | `allowBackup="false"`, and the extraction rules exclude every domain |

These controls assume the app code, the browser and the operating system can be trusted. Memory inspection and a compromised unlocked device are outside the encryption guarantee (ADR-0018). JavaScript cannot erase key bytes from memory, so a web lock drops references to the key but cannot promise the bytes are gone.

### 9.1 Keys

```mermaid
flowchart TD
  PP[passphrase] -->|Argon2id| WK1[wrap key]
  PIN[PIN + device binding] -->|Argon2id| WK2[wrap key]
  BIO[biometric<br/>WebAuthn PRF] --> WK3[wrap key]
  WK1 --> KS[keystore.json]
  WK2 --> KS
  WK3 --> KS
  RK[recovery key] --> RW[recovery wrap]
  DBK[device key:<br/>IndexedDB or Android Keystore] --> DW[device wrap]
  KS --> DK((data key<br/>32 random bytes))
  RW --> DK
  DW --> DK
  DK --> SQL[(encrypted database)]
  DK --> FS[(encrypted files)]
```

- **One random data key** encrypts the database and every file (ADR-0018). Secrets only wrap it, so changing a passphrase rewrites the wrap and nothing else.
- **Key-derivation parameters are stored with each wrap**, and each use (journal, PIN, archive) has its own Argon2id profile (ADR-0013, [crypto/params.ts](src/lib/crypto/params.ts)). Older wraps keep opening after a re-tune. Each derivation runs in a worker that is ended afterwards.
- **A PIN is bound to a device key** (ADR-0041), because four digits alone are too weak to wrap anything. A copy of `keystore.json` alone cannot be searched.
- **The recovery key** is an optional second wrap (ADR-0054). It opens the journal on the device that holds the wrap. It cannot open an archive or move a journal to another device.
- **Reminder text** on Android is wrapped under its own Keystore key, so an alarm can fire without the journal being open (ADR-0047).

Access modes, wraps and their recovery are in [data/journal-access-mode.ts](src/lib/data/journal-access-mode.ts), [crypto/keystore.ts](src/lib/crypto/keystore.ts) and [data/recovery-key.ts](src/lib/data/recovery-key.ts).

### 9.2 Platform hardening

- **Web.** [kit.config.js](kit.config.js) writes a hash-based CSP into the document itself, which is the only CSP inside the Android shell. nginx adds HSTS, cross-origin isolation, frame denial and a permissions policy ([deploy/nginx/](deploy/nginx)), and [csp.test.ts](tests/node/security/csp.test.ts) checks the built document against them. The landing site and the journal use separate origins (ADR-0019).
- **Android.** The release artifact check reads the built APK's permissions, so a dependency cannot add `INTERNET` unnoticed. No cloud backup. `MainActivity` is not exported. Notifications are private and their intents immutable. Screenshots follow the Block screenshots setting. While a lock is set, a plain cover hides the journal whenever the app is left and the Recents preview stays blank; without a lock, Recents shows the journal unless screenshots are blocked.
- **Disguise** (ADR-0101) changes how the app looks from outside: the launcher name and icon, the browser tab and the notification icon. [disguise/identity.ts](src/lib/disguise/identity.ts) is the one place that answers what the app is called right now. Inside the unlocked app nothing changes.

### 9.3 Errors and telemetry

No error, crash or journal action is reported to any service. Failures reach the person as toasts or notices in the app's own words, and developer detail goes to the console. The app sends no usage signal at all. Only the website counts its own openings, through the journal host's nginx (`deploy/README.md`).

## 10. Frontend

### 10.1 Shell, gates and doors

[+layout.svelte](src/routes/+layout.svelte) loads the global CSS, starts boot and renders one gate or the route. Before the route it asks [navigation/routeGates.ts](src/lib/navigation/routeGates.ts) whether the person is owed something first, such as onboarding or a "while you were away" view.

```mermaid
flowchart LR
  Nav[App bar or rail] --> T["Today /"]
  Nav --> J["Journal /calendar"]
  Nav --> L["Look back /stats"]
  Nav --> X["Transition /more"]
  J --- J2[/day, /search, /entry/]
  L --- L2[/wrapped, /compare,<br/>/on-this-day/]
  X --- X2[/care, /health, /body,<br/>/voice, /transition .../]
  T --> S[/settings/]
```

[navigation/active-tab.ts](src/lib/navigation/active-tab.ts) maps route prefixes to doors. In code the doors are keyed `home`, `calendar`, `stats` and `settings`; the last is the Transition door, not the Settings screen. Feature screens are reached from the Transition hub, whose rows are declared in [data/hubRows.ts](src/lib/data/hubRows.ts); Settings holds only preferences. The person pins what Today shows, and the app ranks nothing centrally (ADR-0073). An area can be hidden and can be finished, and those are separate states (ADR-0052).

### 10.2 Svelte conventions

- Module-level reactive state lives in `*.svelte.ts` files, held in an object, because reassigning a bare exported `let` does not reach other modules.
- Logic with a rule in it lives in a rune-free `.ts` file beside the reactive one, so the Node tier can test it: [boot-machine.ts](src/lib/stores/boot-machine.ts) beside [boot.svelte.ts](src/lib/stores/boot.svelte.ts).
- Screens read through `liveQuery` and write through `journal`, never a driver.
- Every write a person starts says how it ended. Editors use the kit's record editor; other writes go through [stores/attempt.svelte.ts](src/lib/stores/attempt.svelte.ts), which shows a toast on failure and keeps a double tap from writing twice.
- A changed draft is guarded against leaving ([kit/leaveGuard.svelte.ts](src/lib/components/kit/leaveGuard.svelte.ts)).

### 10.3 Look and motion

- **Tokens and palettes.** [theme/base.css](src/lib/theme/base.css) defines the tokens; [palettes.css](src/lib/theme/palettes.css) holds each pride flag in light and dark; [theme/roles.ts](src/lib/theme/roles.ts) gives each area of a screen one stripe of the active flag, with an ink that meets contrast. The palette and theme are stamped on `<html>` before the first paint.
- **The kit.** Screens are built from [components/kit/](src/lib/components/kit) and its stylesheets, and the same action always uses the same control. Class baselines stop screen-only styles from spreading (`npm run check:screens-classes`).
- **Motion.** Every state change animates, and nothing may yank. Animations use transform, opacity and clip, with the few exceptions listed in [motion-system.test.ts](tests/node/ui/motion-system.test.ts); height changes go through the primitives in [motion/reveal.ts](src/lib/motion/reveal.ts). [motion/tokens.ts](src/lib/motion/tokens.ts) mirrors the CSS easing and durations for JavaScript animations. Reduced motion clamps durations to 1ms (crossfades keep a short fade, and endless loops stop), and a test checks that every animation ends in its element's resting state.

### 10.4 Languages

Paraglide compiles one catalogue per language listed in [project.inlang/settings.json](project.inlang/settings.json), from i18next JSON files in [messages/](messages). Translation happens on Hosted Weblate ([TRANSLATING.md](TRANSLATING.md)). A production build is one SvelteKit build per language joined into one release ([scripts/build-locales.mjs](scripts/build-locales.mjs)), so startup loads one language's code. Dates and numbers format in the selected language through [data/dates.ts](src/lib/data/dates.ts). `npm run check:copy` checks that the complete languages have every message.

### 10.5 Accessibility

- Touch targets are at least 48px. A control drawn smaller keeps its look and gains a transparent hit area (`.hit-floor`).
- Contrast floors for every palette and theme are tested, including chart lines (3:1).
- Announcements go through two permanent live regions and `announce()` in [stores/announcer.svelte.ts](src/lib/stores/announcer.svelte.ts).
- After navigation, focus moves to the new screen's heading ([navigation/arrivalFocus.ts](src/lib/navigation/arrivalFocus.ts)).
- Screens expose `data-*` handles, and tests grip those, never structure or wording.

## 11. Android layer

Each native capability is one local Capacitor plugin in Java under [android/app/src/main/java/dev/engender/app/](android/app/src/main/java/dev/engender/app), with one JavaScript owner. [native/plugin-registry.ts](src/lib/native/plugin-registry.ts) lists every plugin and its owner, and the app checks at startup that each one is present. [native/platform-sync.ts](src/lib/native/platform-sync.ts) runs everything that only happens on Android while the journal is open.

| Capability | How it works |
|---|---|
| Keys and unlock | Android Keystore wraps the data key; the device lock or a biometric prompt can guard it |
| Reminders | Exact alarms where allowed, otherwise inexact, rebuilt after reboot, app update and time-zone changes |
| Scheduled backups | WorkManager jobs write verified archives to a folder the person picked and keep the five newest |
| Widget and shortcuts | A mood widget drawn from colours the page sends; a New entry launcher shortcut; both open the app through launch routes |
| Share target | Images shared from other apps, held in memory until the journal is open |
| Disguise | Launcher aliases, one per flag in each of two icon shapes, plus a neutral "Notes" one (ADR-0088, ADR-0101) |
| Window privacy | Screenshot blocking, the Recents preview and the leave cover |
| Everything else | Camera capture, printing, saving files, permissions, status bar, device reset |

## 12. Testing

Tests run in tiers, from fast and narrow to slow and whole-app. [tests/README.md](tests/README.md) has the commands and where each suite lives.

| Tier | Command | What it proves |
|---|---|---|
| Node | `npm test` | The data layer against real SQLite, schema and migrations, archive round trips, declarations against SQL, domain logic, state machines, stylesheet rules |
| Browser | `npm run test:browser` | Encrypted SQLite on real OPFS, WebCrypto, media processing, the service worker, rendered screens |
| Guards | `npm run test:guards`, `npm run test:guards:built` | One Playwright script per past regression, listed in [tests/guards.json](tests/guards.json) |
| Walkthrough | `npm run test:walkthrough` | The whole demo build driven through real flows |
| Built app | `npm run verify:build`, `npm run verify:hosting` | The installed PWA offline and after an update; nginx headers and routing |
| Benchmarks | `npm run benchmark:long-journal` | A ten-year journal against the budgets in [tests/long-journal/budgets.json](tests/long-journal/budgets.json) |
| Android | `npm run test:android` | Native database, Keystore, the encryption claim and the shared contract suite on emulators. Run by hand: CI builds the APK and runs the JVM unit tests, not this tier |

Three things tie the tiers together:

- **One contract, every driver.** [contract-suite.ts](src/lib/data/journal/contract-suite.ts) runs the same journal assertions in Node, in the browser and on Android.
- **Released formats stay readable.** [fixtures/released/](fixtures/released) keeps archives and databases from every release, and [released-formats.test.ts](tests/node/release/released-formats.test.ts) opens and migrates each one.
- **The demo persona.** [data/demo/persona.ts](src/lib/data/demo/persona.ts) generates "Nina", a fictional journal relative to today. It exists only behind `__DEMO__`, which is true under `npm run dev` and in `VITE_DEMO=1` builds and `false` in production builds; [verify-build.mjs](tests/browser-tier/verify-build.mjs) checks that the production bundle holds no persona. The guards and the walkthrough run against the demo builds.

## 13. Performance

- **First load has a budget.** [check-first-load-budget.mjs](scripts/check-first-load-budget.mjs) measures every script the first page asks for against [first-load-budget.json](scripts/first-load-budget.json). A budget moves only with the change that caused it named in the same file.
- **What is not needed at start loads later.** Deferred journal areas, the migration list, Argon2id, pdf.js, OCR and most of the built-in vocabulary load on demand.
- **The database is a queue**, so a screen's cost is mostly its number of round trips. The long-journal budgets count statements per screen as well as time.
- **Reads re-run narrowly.** Table versions limit re-runs to the tables a read used, bursts of writes cause one round of re-runs, and a warm revisit paints the last answer in its first frame ([live/lastResults.ts](src/lib/data/live/lastResults.ts)) while it refreshes.
- **Nothing jumps on arrival.** Blocks that wait for reads hold the room they had last time (`kit/ReadReserve.svelte`) and crossfade in.
- **Long lists and media render lazily**, in batches and behind an IntersectionObserver.

## 14. CI and release

[ci.yml](.github/workflows/ci.yml) runs on pull requests, on pushes to `main` and when the release workflow calls it. A screenshot freshness check and the WebAssembly build run first, then the test jobs run in parallel, and the final "All required checks" job fails unless all of them pass. The test jobs are skipped when the same code already passed: on a push to `main`, the same tree; on a release, the same commit on `main`. The `main` branch requires the final job ([CONTRIBUTING.md](CONTRIBUTING.md)).

```mermaid
flowchart LR
  PR[pull request,<br/>push to main,<br/>release] --> Pre["screenshots,<br/>WebAssembly build"]
  Pre --> Node["node: build, types,<br/>unit tests, copy, licences,<br/>first-load budget"]
  Pre --> And["android: build, JVM tests,<br/>dependency policy, APK"]
  Pre --> Br["browser: browser tier,<br/>walkthrough, installed PWA,<br/>hosting"]
  Pre --> G["guards:<br/>dev and built"]
  Pre --> Bm["benchmark:<br/>ten-year journal"]
  Pre --> Wk["webkit: capability matrix,<br/>engine-aware scripts"]
  Node --> All{All required checks}
  And --> All
  Br --> All
  G --> All
  Bm --> All
  Wk --> All
```

The `webkit` job runs the capability matrix and the engine-aware scripts in Playwright's WebKit, the engine an iOS build of this web layer would run in. The browser tier, walkthroughs and guards stay Chromium-only.

A release starts from a signed `v<semver>` tag, which is the only source of the public version (ADR-0022). [release.yml](.github/workflows/release.yml), started by hand on `main`, runs CI on the tagged commit, builds the APK and app bundle without secrets, signs them in a separate job, builds the web bundle twice on separate runners and requires the two to match, then publishes the GitHub release. For a stable tag it also deploys the web app and the public demo and starts the landing site's deploy. If Play upload is enabled, the bundle goes to Play's closed testing track. F-Droid builds the tag itself. An ordinary checkout builds as `0.0.0-dev`.

Web releases are immutable directories on the server, switched and rolled back by `npm run deploy:release` and `npm run deploy:rollback` ([deploy/README.md](deploy/README.md)). [live-integrity.yml](.github/workflows/live-integrity.yml) checks every hour that the live site serves exactly the latest release.

## 15. Patterns used in the code

| Pattern | What it means here | Example |
|---|---|---|
| Registries checked by types or tests | When something must be listed, it is one array, and a compile-time or test check catches anything left out | [archiveSections.ts](src/lib/data/journal/archiveSections.ts), [plugin-registry.ts](src/lib/native/plugin-registry.ts), [tests/guards.json](tests/guards.json) |
| Declarations checked against SQL | Live queries rest on declared tables, and a test checks the declarations against the SQL that runs | [writes.ts](src/lib/data/live/writes.ts), [writes.sql.test.ts](src/lib/data/live/writes.sql.test.ts) |
| Reducer returns effects, adapter performs them | Flows where order matters are reducers that return effects; a thin adapter performs them | [boot-machine.ts](src/lib/stores/boot-machine.ts) |
| Dependencies passed in | Policy modules take their dependencies as arguments, so the Node tier can test them with fakes | [routeGates.ts](src/lib/navigation/routeGates.ts), [platform-sync.ts](src/lib/native/platform-sync.ts) |
| One owner per rule | A rule lives in one module and everything else asks it | [disguise/identity.ts](src/lib/disguise/identity.ts), [platform.ts](src/lib/platform.ts) |
| Rune-free core | Rules are plain TypeScript; runes sit only at the edge | [readState.ts](src/lib/data/live/readState.ts) beside [journal.svelte.ts](src/lib/data/live/journal.svelte.ts) |
| Failure keeps the last good state | A failed read keeps its last answer, a failed migration leaves a copy, a failed import rolls back | ADR-0006, ADR-0011 |
| Budgets move with a named reason | A measured limit changes only with the change behind it written beside the number | [first-load-budget.json](scripts/first-load-budget.json) |

## 16. Where to start for common changes

**Add a table or column**

1. Add a migration to [migrations.ts](src/lib/data/sqlite/migrations.ts) and bump `LATEST_SCHEMA_VERSION`. Never edit `BASELINE_SCHEMA`.
2. Add the area's methods in `src/lib/data/journal/<area>.ts` and compose them in [journal.ts](src/lib/data/journal/journal.ts).
3. Declare every method in [live/writes.ts](src/lib/data/live/writes.ts) and extend [writes.sql.test.ts](src/lib/data/live/writes.sql.test.ts) to run its SQL.
4. If rows are merged by `updated_at`, give the table the deletion trigger ([deletion-migration.ts](src/lib/data/sqlite/deletion-migration.ts), ADR-0098).
5. If the data should be backed up, register a section in [archiveSections.ts](src/lib/data/journal/archiveSections.ts) and extend [payload.ts](src/lib/data/archive/payload.ts). A format change needs a payload migration.

**Add a screen**

1. Create `src/routes/<path>/+page.svelte`, read through `liveQuery` and build from the kit.
2. Map its prefix to a door in [active-tab.ts](src/lib/navigation/active-tab.ts), and add a hub row in [hubRows.ts](src/lib/data/hubRows.ts) if it belongs there.
3. Add its strings to the English catalogue (and Polish, a complete language), and give it `data-*` handles for the walkthrough.
4. Animate its state changes with the shared motion primitives.

**Add an external importer**

1. Add a source with its `detect` and `preview` to [archive/sources.ts](src/lib/data/archive/sources.ts).
2. Commit through the existing Merge in [journal/restore.ts](src/lib/data/journal/restore.ts), so rows, counts and import history share one transaction.
3. Wire the file picker and messages into [settings/export](src/routes/settings/export/+page.svelte).
4. Test malformed input, size limits, repeat imports and rollback.

**Add a native plugin**

1. Write the Java plugin and register it in [AndroidPluginRegistry.java](android/app/src/main/java/dev/engender/app/AndroidPluginRegistry.java).
2. Add its JavaScript owner (usually a `*-bridge.ts`) and list it in [plugin-registry.ts](src/lib/native/plugin-registry.ts).
3. Keep `INTERNET` out of the manifest, and run [check-android-dependencies.mjs](scripts/check-android-dependencies.mjs).

**Add a preference**

Declare it in [prefs/catalogue.ts](src/lib/data/prefs/catalogue.ts) as portable or device-local, and add it to the boot keys if it must apply before the database opens.

**Change key-derivation parameters**

Run `npm run benchmark:argon2` and record the result in an ADR (ADR-0013). Old wraps keep their stored parameters.

**Record a decision**

See [Writing an ADR](CONTRIBUTING.md#writing-an-adr).
