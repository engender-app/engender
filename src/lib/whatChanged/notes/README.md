# What changed notes

One file per release that needs the What changed sheet: `<version>.json`, for example
`1.4.0.json`. A release needs one when it removes records, changes the Archive format or
asks the person to do something. Fixes and additions do not.

```json
{
  "en": ["One short paragraph for each thing a person should know."],
  "pl": ["Jeden krótki akapit na każdą rzecz, którą trzeba wiedzieć."]
}
```

Both languages, the same number of paragraphs. An agent drafts them from the release's
changelog section in its changelog ticket, English through `humanizer` and Polish through
`humanizer-pl`, and Alicja signs them with the release.
