# Photo alignment is a post-capture review; Android captures through the OS camera, the web through the webcam

Status: Accepted
Decided: 2026-09-03
Last reviewed: 2026-12-09
Supersedes: ADR-0034 (merged in), ADR-0104 (merged in)

On Android, still photos and video notes are captured by the OS camera app
through an implicit intent (`src/lib/data/photos/picker.ts`, `PhotosPlugin`).
On the web the page takes them with the webcam: a photo through the progress
camera without its ghost (`WebcamPhotoSheet`), a video note through
`getUserMedia` and `MediaRecorder` with a live preview
(`src/lib/stores/videoRecording.ts`). Where the web camera cannot open, the
page says so and offers a file. Aligning a new shot with an earlier one
happens after capture on both: a review screen overlays the new shot on a
reference photo at adjustable opacity before either is stored, and a retake
opens the same camera again. A video note keeps its first minute. Progress
photos keep their in-app camera, with the last shot in the same pose laid
faintly over the live picture.

## Why ordinary photos have no live overlay

A translucent overlay on a live feed means a custom camera surface on Android,
where every other device capability is delegated to the system. The review screen gives the outcome a person wants from "line up with
the last shot" (look at the new photo against the old one, retake if it is off)
for a slider and two decoded bitmaps, identically on both platforms.

## Why the platforms differ

On Android the camera app has its own preview, records outside this app's
memory, and is the camera the person already knows, so the app hands it the
job and holds the caps after capture. In a desktop browser a file input's
`capture` hint opens a file dialog, not a camera, so the page's own camera is
the only one there is.

## Why progress photos differ

For a posed body shot the review does not give the same outcome. Lining up
after the fact means retaking through the OS camera until the review looks
right, with the ghost nowhere in sight while posing. The camera permission is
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
apps cannot record its low profile. The web recorder stops itself at the minute,
its preview under its controls and mirrored for the person only; a take or pick
over the ceiling is re-encoded in the page, in real time. A note keeps its
container, MP4 or WebM, and is named for it.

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

Any other Android still that wants pose detection, a grid on a live feed, or
anything that must see the world before the shutter has to reopen this
decision.

The in-app camera is a plain WebView stream under the 1920 ideal, with none of
the OS camera's processing (HDR, night mode); acceptable for a shot taken in the
same spot each time.

Every in-page camera stops its tracks when its sheet or step closes
(`stores/progressCamera.ts`, `stores/videoRecording.ts`): a camera must never
stay live behind a screen the person has left.

History: decided 2026-09-03; video exception and camera permission added by ADR-0034
(2026-09-03), merged in 2026-11-02; progress-photo camera added by ADR-0104
(decided 2026-11-04), merged in 2026-11-26; Android video notes moved to the OS camera, web photos to the webcam, 2026-12-09.
