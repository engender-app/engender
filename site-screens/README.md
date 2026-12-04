# Landing site screenshots

The landing site's tour, Features crops, guide and hero, shot from the demo
build of this commit. The folder mirrors the landing repository: `static/`
and `src/lib/cellShots.json` (each crop's pixel size, which the page reads)
are copied over that repository's own paths when it builds. The landing
repository keeps no copy; its build takes them from the latest stable
release tag here.

`.github/workflows/screenshots.yml` reshoots them, with the store listing,
on every pull request into main and commits whatever changed to the pull
request's branch. To reshoot by hand from this checkout, with Chromium,
`cwebp` and ImageMagick installed:

```sh
VITE_DEMO=1 npm run build
node --input-type=module -e 'import { serveBuild } from "./tests/serve-build.mjs"; await serveBuild(process.cwd(), { port: 5199 });' &
node scripts/site-screens/capture-landing-screens.mjs http://localhost:5199
node scripts/site-screens/capture-guide-screens.mjs http://localhost:5199
```

`capture-landing-screens.mjs` takes an optional second argument, `tour`,
`privacy` or `crops`, to refresh one set. The privacy set is the landing
page's row of four: `privacy`, `lock`, `disguise` and `export`, the last
shared with the tour. Set `CHROMIUM_PATH` if Chromium is not at
`/usr/bin/chromium-browser`.

They show the built-in demo on 12 October 2026, with a 42-minute binder
timer and a dose logged that evening. The tour and hero switch the dose panel
off; the guide keeps both. Both languages use fresh Chromium profiles. The
tour uses 864 × 1536 WebPs, the crops are 864 px wide and as tall as their
detail, and the guide and hero use the 390 × 844 phone frame. The hero has
transparent corners so the landing page's background shows through, in light
and dark.
