# Photo alignment is a post-capture review, and only progress photos get a live camera surface

Status: Accepted
Decided: 2026-09-03
Last reviewed: 2026-12-09
Supersedes: ADR-0034 (merged in), ADR-0104 (merged in)

Still photos and video notes are captured by the OS camera app: an implicit
intent on Android and a `capture` hint on the web file input
(`src/lib/data/photos/picker.ts`, `src/lib/stores/videoRecording.ts`).
Aligning a new shot with an earlier one happens after capture. A review screen
overlays the new shot on a reference photo at adjustable opacity before either
is stored, and a retake re-invokes the same native camera. A video note keeps
its first minute, cut after capture. The app builds no live camera preview for
either. The one exception is a progress photo, which is taken in an in-app
camera with the last shot in the same pose laid faintly over the live
picture.

## Why ordinary photos have no live surface

A translucent overlay on a live feed is a custom camera surface: a
`getUserMedia` view on web and a native camera view on Android. That is a
platform commitment well beyond what alignment needs, and it breaks the pattern
every other device capability follows, which is delegating to the native
picker. The review screen gives the outcome a person wants from "line up with
the last shot" (look at the new photo against the old one, retake if it is off)
for a slider and two decoded bitmaps, identically on both platforms.

## Why video no longer differs

Video notes used to record in the editor because a camera app's clip could
break the caps. The camera app has its own preview, and the caps now hold
after capture.

## Why progress photos differ

For a posed body shot the review does not give the same outcome. Lining up
after the fact means retaking through the OS camera until the review looks
right, with the ghost nowhere in sight while posing. The preview infrastructure
from the old video recorder carried over, and the camera permission is
already declared. Progress photos (`/transition/progress-photos`) open an
in-app camera through `getUserMedia`, without the microphone
(`src/lib/stores/progressCamera.ts`,
`src/lib/components/ProgressCamera.svelte`). The newest shot in the chosen pose
sits over the picture at 40% opacity. The shot is one video frame drawn to a
canvas, cropped to the 3:4 the preview shows, then normalized like any picked
photo, so the stored file is what was lined up and carries no camera metadata.

Neither the preview nor the stored shot is mirrored, for either camera. A
preview that mirrored the front camera would have to mirror the ghost with it,
and switching cameras would flip the ghost in one frame. Where `getUserMedia`
fails (no camera, permission refused, no API) the sheet says so and offers the
OS camera or a file, stored without a ghost and without the post-capture
review.

## What the review does and does not do

Nothing about the review is stored. The composite is drawn client-side from the
new shot's bytes and the reference photo's bytes, and both the slider position
and the decoded reference are discarded when the photo is accepted. A rejected
retake leaves nothing behind.

The reference photo is not a cross-area concept. Each calling screen knows what
"the last photo of this context" means for its data and hands the review a
callback resolving to a `ReferencePhoto` (`stores/photoPicking.ts`) through
`photoReview()` (`stores/photoReview.svelte.ts`), which holds the shared
capture, review, accept and cancel state machine. A screen that never calls
`photoReview()` gets no review. The review compares against one reference,
right after a capture. It is not the compare screen
(`src/lib/data/photos/compare-state.ts`), which picks any two stored photos
after the fact. The two share no code.

## Video, specifically

On Android the camera writes to one disposable cache file behind the camera
`FileProvider`, as for a photo, and is asked for a one-minute
`EXTRA_DURATION_LIMIT`, which it may ignore. `VideoTrim` then copies the first
minute's samples without decoding, leaving the camera's metadata, location
included, behind. `VideoTranscode` re-encodes on the
device's codecs only what would not work as it is: audio the WebView cannot
decode becomes AAC, and a picture over the ceiling
(`src/lib/data/videoNotes/limits.ts`) is re-encoded at the rate that fits.
Gallery picks take the same path. `EXTRA_VIDEO_QUALITY` is not used: some camera
apps cannot record its low profile. The web does the same in the page, in real time.
A note keeps its container, MP4 or WebM, and is named for it.

The manifest declares `CAMERA`, so the camera app starts only once it is
granted. The camera, autofocus and microphone
`<uses-feature>` lines are all `required="false"`, so a device without a camera
still installs and runs the rest of the journal. The web build needs a secure
context for `getUserMedia`, which it has (ADR-0019 and `androidScheme: 'https'`
in `capacitor.config.ts`).

### Known exposure

HEVC from a camera set to it is stored as is. It plays where the device
decodes HEVC; an exported note may not play in a browser.

## Consequences

Any other still photo that wants pose detection, a grid burned into a live
feed, or anything that must see the world before the shutter has to reopen this
decision. Pointing at the progress camera does not inherit it, because it exists
for a reason other stills do not share.

The in-app progress camera is a plain WebView stream at whatever resolution the
device offers under the 1920 ideal, with none of the OS camera's processing
(HDR, night mode). For a shot taken in the same spot each time that is
acceptable, and it is why the OS camera stays the fallback rather than being
removed.

The progress camera stops every track when its sheet closes
(`stores/progressCamera.ts`). A camera must never stay live behind a screen the
person has left, which is the same obligation voice recording carries for the
microphone.

History: decided 2026-09-03; video exception and camera permission added by ADR-0034
(2026-09-03), merged in 2026-11-02; progress-photo camera added by ADR-0104
(decided 2026-11-04), merged in 2026-11-26; video notes moved to the OS camera, 2026-12-09.
