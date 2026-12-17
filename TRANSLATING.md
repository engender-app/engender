# Translating engender

Translation happens on Hosted Weblate, in the project
[`engender`](https://hosted.weblate.org/projects/engender/). Besides the
packs, it has two components. `app` holds the app's text: `messages/en.json` is the English
source and each language gets its own `messages/<code>.json`. `glossary` holds
the app's terms, each with a note on what it means, so a word means the same
thing everywhere. Read the glossary before you start.

## Translating

1. Start a new translation of `app` and of `glossary` in your language.
2. Translate the strings. Keep `{{name}}` placeholders exactly as they are.
   Weblate shows the plural forms your language needs.
3. Strings you leave untranslated stay out of the file, and the app shows the
   English for them.

Strings labelled `security`, `medical` or `helplines` come first. Keep their
meaning, and every number in them, exactly as strong as the English.

Where your language has gendered forms, address the reader without them. Only
the Polish catalogue has an automatic check for this.

Your translations are committed to the public repository under your Weblate
name and e-mail. To keep those private, set **Commit name** and **Commit
e-mail** in your Weblate account settings before you start. They apply only to
commits made after you change them.

## Country packs

A country's legal steps in Transition steps are a pack: a folder
`src/lib/data/packs/<country>/` with `pack.json` (the order of the steps, which
have notes, the review date), a text file in the country's own language
(`pl.json` for Poland) and one file per translation (`en.json`). Packs are not
part of `app`; each has its own Weblate component, `pack-<country>`.

### Writing or updating a pack

Use the packs page at [engender.app/packs](https://engender.app/packs). It
loads the current packs, lets you add, reorder and write steps, and needs a
note on what could change, a note on gender on documents, and sources.
Then send it one of two ways:

- **On GitHub.** The page opens the Roadmap pack issue form with your file in
  it. A bot checks the file and opens a pull request, or comments on the issue
  with what is wrong and opens nothing. You do not need to understand the
  pull request.
- **By email.** The page downloads `pack-<country>.json` and opens an email to
  the support address. Attach the file. The maintainer sends it through the
  same checks.

A reviewer reads the steps against their sources before merging. A country's
volunteers, listed in `.github/CODEOWNERS`, review its pack; without one, the
maintainer does.

When a step's meaning changes (a fee, a deadline, a court), give it a new key
(`pl-legal-court-fee` becomes `pl-legal-court-fee-2`) and list the old key
under `renamed`. Translations of the old wording drop out, so the step shows in
the country's own language until it is translated again. People who ticked the
old step keep their tick.

When a step no longer applies at all, remove it and list its key under
`retired`. A check fails any pack that drops a key from the last release without
listing it under `renamed` or `retired`.

### Translating a pack

Open the pack's component, `pack-<country>`, in the Weblate project
[`engender`](https://hosted.weblate.org/projects/engender/) and translate it
like `app`. The source is the country's own language, not English. A step you
leave untranslated shows in that source language. Keep every number and date
exactly as the source has it.

### The language check

Every pack file, from the form, an email or Weblate, goes through
`npm run check:packs`. It fails a file that holds a slur or an outdated
clinical word about trans or intersex people. The pull request still opens so
nothing sent is lost; the red check tells the reviewer to read it closely.

## Listing a language in the app

A language Weblate adds reaches the app only when it is listed. Add its code
to `locales` in `project.inlang/settings.json`, with its `messages/<code>.json`
beside the others (`{}` is a valid file for a language not started yet). That
is the one list of languages: Settings, the welcome screen, the build and the type checks
read it, and `npm run build` and `npm run check:copy` should pass without
another edit.

List a language only after a native speaker other than its translator has
read the whole file, the voice reading passage and every line about medication
included.

`check:copy` lets a listed language leave keys out but not hold keys the
English catalogue lacks. It also fails any catalogue that uses a banned term,
listed in `BANNED_TERMS` in `scripts/check-copy.mjs`. When a language is fully translated and reviewed, add
its code to `COMPLETE_LOCALES` in `scripts/check-copy.mjs` so it stays
complete.

A few things have no Weblate string and read as English until someone adds
them:

- What changed notes: add a list under the language's code in
  `src/lib/whatChanged/notes/<version>.json`, with as many paragraphs as the
  English list.
- The install name and description: copy `static/manifest.webmanifest` and
  `static/manifest-notes.webmanifest` to `manifest-<code>.webmanifest` and
  `manifest-notes-<code>.webmanifest` and translate them.
- Voice speaking-rate figures in `src/lib/audio/quality.ts`: a language is
  measured before it gets its own.
- The sample journal in the demo.
- The guide and privacy pages that Settings links to at
  `engender.app/<code>/`.
