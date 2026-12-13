# What changed notes

One file per release from 1.3.0 on: `<version>.json`, for example `1.4.0.json`. The
notes are the short changelog the What changed sheet in About shows, in the app's
language. A release candidate reads the file of the release it becomes.

```json
{
  "en": ["One short paragraph for each thing a person should know."],
  "pl": ["Jeden krótki akapit na każdą rzecz, którą trzeba wiedzieć."]
}
```

English is required. Any other language that has notes needs the same number of
paragraphs, and one without them reads the English. None blank. A release too small to interrupt
anyone with adds `"announce": false`: About still lists its notes and the dot still marks
them, but Today raises no "Updated to" toast for it. An agent drafts them from the
release's changelog section in its changelog ticket, English through `humanizer` and
Polish through `humanizer-pl`, and Alicja signs them with the release.

`node scripts/release-notes.mjs <version>` checks a file that exists. With
`--require-notes`, which the tag script and the release workflow use, a missing file fails
too.
