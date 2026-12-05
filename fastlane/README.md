# Android store listing

English and Polish copy comes from the landing repository's
`content/play/en.md` and `pl.md`. Change a sentence there first, then copy
the blockquotes here unchanged. F-Droid reads these same files, and the
short description is its Summary, so it has no sentence punctuation.
Changelogs summarize `CHANGELOG.md`; their filenames are Android version
codes, so `1.0.0` maps to `1000000999.txt` through
`scripts/android-version.mjs`.

`npm run screenshots` reshoots the graphics and screenshots, with the landing
site's in `site-screens/`, and commits whatever changed with
`screenshots.lock`. Run it on a branch before its pull request into main: CI's
first job fails while the shots are older than the app. The README shows three of these
files. At release, `release.yml` uploads this directory's text and images to
the Play listing for stable tags, and F-Droid reads it at the tag. To
regenerate by hand from this checkout:

```sh
VITE_DEMO=1 npm run build
npm run render:mark
node scripts/store-listing-assets.mjs
```

The script owns preview port 5111 and closes its server and Chromium when
finished. It opens a fresh browser context for each language, fills every
feature from the demo persona and fixes the date to 5 October 2026. It never
opens an existing browser profile. A production build without demo controls
fails before screenshot capture.

Screenshots are 1080 × 1920 PNGs, in the default trans palette and light
theme. Their order is new entry, Look back, Today, Care, Voice (Compare
tab), Transition roadmap and Settings privacy. The listing leads with
learning about your gender from what you track, so the first two shots are a
scale being set and what Look back makes of it; the rest cover the areas the
description names. Play orders shots by file name, and the script captures
Today first because it ends the demo's running binder session. The entry screenshot is scrolled to its
note, with the first scale and the mood bar under it. Each capture waits
until finite animations are done and every box has held still for 600ms,
then keeps a shot only when two taken 500ms apart match. The script empties
`phoneScreenshots/` first, so a shot dropped from its list does not stay
behind. Feature graphics are 1024 × 500 PNGs. The script also rasterizes neutral disguise
icons from their existing SVGs. Store icons use the opaque square export from
`render:mark`; its shared 30% tile radius keeps the black outline inside Play's
corner mask. `render:mark` also updates the PWA and Apple touch icons.

Text validation runs with `npm test -- tests/node/release/store-listing-assets.test.ts`.

The Android runtime requirement is Android 8.0 or newer with WebView 104
or newer. WebView updates separately from Android; the OS version alone
does not establish whether the app can run.
