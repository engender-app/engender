# Landing site screenshots

The landing site's tour, Features crops, guide and hero, shot from the demo
build of this commit. The folder mirrors the landing repository: `static/`
and `src/lib/cellShots.json` (each crop's pixel size, which the page reads)
are copied over that repository's own paths when it builds. The landing
repository keeps no copy; its build takes them from the latest stable
release tag here.

`npm run screenshots` reshoots them, with the store listing, and commits
whatever changed. Run it before a pull request into main; CI fails while they
are stale. To reshoot one set by hand from this checkout, with Chromium,
`cwebp` and ImageMagick installed:

```sh
VITE_DEMO=1 npm run build
node --input-type=module -e 'import { serveBuild } from "./tests/serve-build.mjs"; await serveBuild(process.cwd(), { port: 5199 });' &
node scripts/site-screens/capture-landing-screens.mjs http://localhost:5199
node scripts/site-screens/capture-guide-screens.mjs http://localhost:5199
```

`capture-landing-screens.mjs` takes an optional second argument, `tour` or
`crops`, to refresh one set. Set `CHROMIUM_PATH` to use a different Chromium than the one the browser
tests find.

They show the built-in demo on 12 October 2026, with a 42-minute binder
timer and a dose logged that evening. The tour switches the dose panel off;
the guide keeps both. The hero is that day's new entry with three gender
scales ticked and set apart from each other, and nothing below the last one
down to the save button: the landing page cuts the phone in that gap. Both
languages use fresh Chromium profiles. The tour uses 864 × 1536 WebPs, the
crops are 864 × 1160 so every Features panel is filled, and the guide and hero
use the 390 × 844 phone frame. The hero has transparent corners so the landing
page's background shows through, in light and dark.
