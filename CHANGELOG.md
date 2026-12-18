# Changelog

Every release gets a section here before it is tagged, and the release pipeline
reads it: `node scripts/release-notes.mjs` refuses a version with no section of
its own, and refuses a section that leaves one of the four call-outs
unanswered. Those four are what a person needs to know before installing an
update, and "none" is a perfectly good answer to any of them. From 1.3.0, every
release also needs What changed notes in English and Polish in
`src/lib/whatChanged/notes/<version>.json`, and the tag cannot be cut without them.

## 1.5.1
1.5.0 was prepared but never released, so this section covers everything
since 1.4.0.

On Care, each running regimen shows its dose days: the fifteen days around
today, marking the days a dose was logged, the days a slot passed with
nothing logged, and the day the next dose is due. The grid replaces the dose
spine. A logged day opens its dose, and the stock line names the reorder day
when a lead time sets one.

The Transition roadmap is now called Transition steps. It sits next to
Milestones on the hub, and each screen links to the other. Ticking a step no
longer opens a milestone sheet; the tick's toast and the step's sheet offer
"Add as a milestone" instead, and a milestone template can tick its step.
Milestones has a Timeline and a List view. The Social and Polish switches are
gone: a set of steps is added from the screen's + and removed from its group
menu, and a journal that had a switch on keeps the same steps. The Voice row
moved into the hub's Transition group.

Tryouts take kinds of your own. "New kind" at the end of the kind chips adds
one, and the Tryouts screen renames and hides them. A kind in use can be
hidden but not deleted.

Look back's rail draws milestones and surgery days as notches on the eras,
and a tap on a notch names it. Tryouts are no longer drawn on the rail, and
only an era or a regimen sets the stretch. An era can now start on the day
the one before it ends.

Country steps are data now. The Polish legal steps are a pack, and steps for
another country can be proposed through a GitHub issue form that a workflow
turns into a pull request.

The journal no longer counts its openings; only the website does, with one
empty request per opening kept as hourly totals. Web apps from before 1.5.1
still send their request until they update, and the server answers it without
counting it. The privacy policy says so in both languages.

The Android app moves to Capacitor 8.7.1, which fixes advisory
GHSA-7h4g-wwcm-g79w (critical, reachable from embedded frames) in 1.4.0's
Android build, and to SQLCipher 4.22.0, which uses LibTomCrypt instead of
OpenSSL. The other changes are internal: SvelteKit 3, Vite 8 and TypeScript
6, sixteen screens that no longer jump or pop in, and a WebKit lane in CI.

Four fixes came after 1.5.0 was prepared. With the widget disguised, TalkBack
now reads each of its buttons by place ("2 of 5") instead of only "button".
The danger notice text in the light theme moves to #A64E3A, which meets the
4.5:1 contrast floor on its ground. On Firefox, a credential change refused
because another one is running no longer shows up as a page error. On Android,
a notification permission withdrawn just as a reminder is posted drops that
notification instead of risking a crash. CI also gained Firefox, Android lint,
an emulator run, accessibility checks and a rebuild that compares the release
APK.

- Schema changes: this release uses schema 126, which adds the table for own tryout kinds. A 1.4.0 journal (schema 125) migrates on first open.
- Archive format changes: format 2 stays format 2, with a new section for own tryout kinds. Archives from 1.4.0 and earlier restore, reading the section as empty. 1.4.0 refuses a 1.5.1 archive as made by a newer version.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.4.0

1.4.0 collects about fifty small changes, most of them a step or a detour
taken out.

In the journal, "Logged at" on Today opens the entry it names, and a saved
entry's day and time can be changed. A day steps to the one before or after
it. Starred entries show a star, and Search offers Starred when it is empty.
Search now shows the words a result matched on, filters for recordings and
videos, sorts oldest first, and opens on a tag and a stretch from the tag
sheet, Wrapped and Compare. The tag picker finds, reuses and adds tags without
leaving the entry. A hold on a row in Journal or Search selects several entries
to star, unstar or move to Trash. Look back picks a common stretch in one tap,
and its charts and mood strip open the days behind them. Compare swaps its two
sides and offers the stretch after the first one.

In Meds, a dose the schedule is still waiting for can be logged from its row,
and a running regimen's dose can be changed in one step. Saving a lab result
offers another from the same draw, lab results can be read from a PDF, and a
mark on the lab chart says what it is. Doses and lab results each save as
their own CSV.

Elsewhere, records that belong together link to each other, provider fields
suggest the people already in the journal, a dilation session is ticked on its
row, a comfort list entry calls, texts or opens what it holds, voice benchmark notes show and can
be edited, the body map takes a stretch, several photos can be starred or
shared at once, a paper document can be photographed into Documents, and
clearing an effect can be undone.

Backups: a journal that was never backed up gets a notice, and a dismissed
notice comes back after two weeks. A scheduled backup that read itself back
counts as verified. Setup's last screen offers a recovery key and scheduled
backups. Every passphrase and backup password field can show what was typed.
CSV and JSON export take a date range and chosen areas, and Export & import
says how to move to another device.

Settings has a search field, text size has three steps (100%, 112.5% and
130%) instead of one switch, Trash can be emptied at once, the web app can
check for an update, and appearance can be reset.

Releases now carry build provenance, and VERIFY.md explains how to check that
a download is the one published. The other changes are internal: CONTRIBUTING
and the developer tools got easier to start with, and the development build's
demo bar gained a clock offset, journal states and a route field.

- Schema changes: none. This release uses schema 125, the same as 1.3.5.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.3.5

What changed in About now lists the last two releases instead of every one
since 1.3.0.

This release also opens translation: engender can now be translated into more
languages on Hosted Weblate, where a glossary of the app's terms, each with
what it means, keeps every language to one word per concept. A language
reaches the app once its translation is ready and the app lists it.

The other changes are internal. The local pages used to settle the English and
Polish copy are gone, now that both languages are final, and the screenshot
check no longer goes stale when only the glossary or an unshipped language
changes.

- Schema changes: none. This release uses schema 125, the same as 1.3.4.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.3.4

Video notes on Android now come from the phone's camera app, the way photos
already do, so the camera's own preview shows what is being recorded. A clip
longer than a minute used to be refused. The app now keeps its first minute and
says so, and a video picked from the gallery is cut the same way. On the web,
Camera and taking a photo use the webcam inside the page. Before, both opened
a file dialog, which on a computer meant no camera at all.

The Android APK is half the size: 23.5 MB instead of 47.8 MB. The text
recognition models now carry only the engine the app runs, and the APK carries
native libraries only for ARM phones and tablets, so it no longer installs on
x86 Android devices.

On a tablet, setup now fills the screen instead of a 460px strip down the
middle, and paragraphs stop at a readable line length. The app stays upright:
it is locked to portrait on Android and in the installed web app.

Several things got smoother. Android's back gesture between the steps of an
entry used to draw the step behind twice, which showed as a stutter on a
tablet. While a sheet is open, the sun and faces on Today behind it stop
moving, and Today itself comes to rest seven seconds after the last touch, so
a screen left open does no animation work. On Care's changes screen, the row
for finishing the area no longer slides down the screen on a first visit.

Thirteen tag icons that the icon picker read out as "Icon unavailable" now have
names in English and Polish.

The other changes are internal: the translations are stored in the i18next
format Weblate reads, and CI no longer runs the full test tiers a third time
for a release whose commit already passed them on main.

- Schema changes: none. This release uses schema 125, the same as 1.3.3.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.3.3

On the web the app opens sooner. The first frame used to stay up until
everything on Today had finished arriving, including the sun's rings, which
opened where nobody could see them. It now hands over as soon as Today's reads
have answered, and the rows and the sun arrive while the screen fades in. On a
desktop computer a returning visit shows Today after about 0.45 s instead of
1.3 s. Android opens as it did before: there the same change dropped frames in
the fade, so its first frame still waits for Today to settle.

Dose amounts can no longer be negative anywhere: skipped slots, the scheduled
amount of a changed dose, a regimen's dose and a schedule's amounts all explain
the problem and refuse to save, so a backup the app writes always restores.

When Android refuses the camera, adding a photo now says that the camera is
off for the app. It used to say the photo picker had failed.

The public demo opens sooner on a slow connection. Its sample journal used to
draw a PDF thumbnail while it was being set up, which meant loading the whole
PDF reader first. The thumbnail now comes with the sample journal. On a slow
4G connection the demo's first screen appears after about 8.5 s instead of
12.6 s.

On Android the fingerprint permission is now declared only for Android 8.0
and 8.1, the versions whose biometric prompt still needs it. The bundled text
recognition scripts no longer contain the address of a fallback download
server; the app never used it.

On Android, adding a fingerprint to the phone now pauses fingerprint unlock in
the screen-lock mode. The journal asks for the phone's screen lock instead, and
once that has opened it offers to turn fingerprint unlock back on. The first
opening after this update counts as such a change, so it asks for the screen
lock once.

Locking holds up better. Turning the phone's clock back no longer brings the
app back unlocked after it should have locked. Backups are now named
backup-DATE and automatic ones backup-auto-DATE, so the journal's name no longer
appears in Downloads or a cloud folder. Resetting the app clears everything it
had stored in the WebView.

Dose and lab fields accept a decimal comma whatever language the phone is set
to, so 1,5 is no longer saved as 15, and they refuse numbers too large to
store. Lab values refuse zero and negative numbers. In Polish every figure now
uses a decimal comma.

An entry restored from the trash right after the app opens is no longer lost
to the clean-up of old trash. A passphrase typed with another form of the same
accented letters, as some keyboards produce, now opens the journal. Voice and
video notes refuse files the device cannot play, and going back a step while
recording stops the microphone.

On the web, the browser's Back button closes the sheet on top, asking first if
something was typed into it. After the journal was open in another tab, Try
again works once that tab is closed. A backup that was cut short is called
damaged instead of blaming the password, and a private browser window says it
cannot keep a journal.

Today moves to the new day when the time zone or the clock changes while the
app is open. Tags and scales refuse duplicate and blank names, and very long
names stay inside their rows. A year typed with leading zeros is no longer read
as a year in the 1900s, and comparing a period that has no entries says so.
Getting started leaves once every task in it is done.

The lock screen moves smoothly. Unlocking onto any screen closes the sun ring
by ring. The PIN pad no longer arrives greyed, and a wrong PIN, the wait after
several wrong PINs and a wrong passphrase fade in instead of jumping. On
Android the screen-lock buttons stay as they are while Android's prompt is up,
Back closes a sheet on the lock screen instead of leaving the app, and a return
in dark mode no longer flashes a light window. The ways out at the foot of the
lock screen sit in one row.

The other changes are internal: Gradle can take the app's version from a
project property, which F-Droid's build uses, the first-load budget file says
what it does not count, CI pins its dependencies by checksum, and a release is
published only when a second, independent build of the web bundle matches it.

- Schema changes: none. This release uses schema 125, the same as 1.3.2.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.3.2

The mood widget for the Android home screen is redrawn to look like the app.
It has your flag's colour as a band across the top with the sun's rings in the
corner, "How is today?", and the five mood faces with their names, in the
app's language. While the app is disguised as Notes, the widget leaves out the
flag's colour, the sun and the mood names.

The Safe space widget is removed. If you had it on your home screen, it is
gone after this update, and the mood widget is the only one left. Safe space
itself is still in the app.

Quick add has a Yesterday row beside Another day. It opens a new entry for
yesterday without going through the date sheet.

An era can start or end at a milestone. In the era sheet, Starts offers A
date, Milestone or No start, and Ends offers A date, Milestone or Still
running. Milestone lists your milestones with their dates, and picking one
copies its date into the era. Because the date is copied, moving the milestone
later does not move the era.

Changes you've noticed lists only the changes that go with the HRT you have
started: feminizing, masculinizing or both. Until Regimen names a hormone it
shows both, and a change you have already marked stays listed. Its HRT start
row says where the date comes from and opens that record: your HRT start
milestone, your first HRT episode, or the date you set by hand.

In the Journal, stepping the month field now shows that month's days in the
list under it. The list used to stay on the newest days. On the current month
it is still Recent entries.

In Things that help, every row has its own Remove button and drag handle, and
the separate Arrange mode is gone. Remove deletes the row at once and offers
Undo. The button is drawn in the colour other deleting actions use.

When you start recording a video note, the camera preview scrolls into view,
and Stop stays on screen on short phones.

An Android device whose system software is too old to store the journal now
gets a message that says so and says what to update. It used to show an
unknown error with a retry that could not work.

The Support row at the end of Settings opened an error page, because the
tip page it linked to had moved. It now links to engender.app/support,
which sends you to the tip page wherever it lives, and reads "Support my
work".

The hint under Hide sensitive titles is one sentence, and the voice screen
says that recordings are saved as journal entries. When the theme changes, the
band under the status bar changes colour with the rest of the screen. In
Polish, three effect names are reworded: "Atrofia pochwy", "Suchość" and
"Zmiana odczuwania orgazmu".

The other changes are internal, to how the app tells its platforms apart and
how it is built.

- Schema changes: none. This release uses schema 125, the same as 1.3.1.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.3.1

Settings > Licences now covers the code compiled into the app's two
WebAssembly builds: SQLite with SQLite3 Multiple Ciphers and the libraries
built into it, and the libraries linked into the text recognition engine. The
text recognition language models are listed under Apache-2.0, the licence
their source ships with, instead of MIT.

In Polish, Tryouts is now called "Próby genderowe" in More, on its own
screen, in search and in the photo library's filter.

The demo at demo.engender.app opens on a journal with every part of the app
filled in, not only the entries, so each screen can be tried. Start over and
the language switch rebuild the same journal.

- Schema changes: none. This release uses schema 125, the same as 1.3.0.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.3.0

On Android, engender appears in the share sheet for images. Sharing one photo
or several from another app opens the app, asks for the lock if one is set,
and then asks which day the photos belong to. Nothing from a share is kept
until the journal is open. While the app is disguised as Notes, it is not in
the share sheet.

On Android, a long press on the app icon offers New entry, which opens a new
entry for today. If a lock is set, the app asks for it first. While the app is
disguised as Notes, the long press offers no such option.

About, in Settings, has a Report a problem row. It shows the whole report before
anything leaves the app: the app and schema version, web or Android, the phone
model, the browser or WebView version, the system version and build, the access
mode, whether disguise is on and the app language, with an empty line for what
happened. Send by email opens a draft to help@engender.app in your own mail app,
and Copy puts the same text on the clipboard for a GitHub issue. The report holds
nothing from the journal.

There is a public demo at demo.engender.app. It opens an invented journal, and a
bar on every screen says so and cannot be closed. The bar switches the language
and the theme, shows the app in a phone frame or across the browser window, and
starts the demo over. The demo keeps its journal apart from a real one in the
same browser, does not offer to install itself, and stops journal exports,
backups and imports before they write anything. Search engines are asked not to
list it, and it sends no page-opening count. The invented journal now belongs to
Nina and names no real clinic or lab.

After an error the app did not expect, the next start shows a notice on Today
that opens the same report with the error's type and where in the code it
happened. The note is kept on the device until then, outside the journal, and
never holds the error's message. Its switch is After a crash, on Notices and
notifications. If the app fails twice in a row before it can be unlocked, the
lock screen offers Report a problem. Each release now carries its web source
maps as a separate download, so a reported location can be read back to the code.
On Android the same notice follows a stop of the app itself, and each release
also carries the Android mapping file that reads such a location back.

In Chrome and Edge, the web app can back up to a folder. On the export screen,
choose a folder and set a backup password. A backup is then written weekly, or
monthly if you choose, and Back up now writes one at any time. A web app does
nothing while it is closed, so a due backup is written when you open the app or
come back to it, after unlock. As on Android, the app reads the encrypted
archive back and opens it before it counts as a backup, keeps the five newest it
wrote, and says when one fails. The Today notice about an old backup counts
these backups. The password is kept inside the encrypted journal, so it
cannot be read while the journal is locked. When the browser stops letting the
app use the folder, the app does not ask by itself: the screen says so, with the
time a backup has been waiting since, and Allow again asks for the same folder.
Firefox and Safari have no folder picker and keep the manual export.

The web app can also merge from that folder, as Android does. Switch on Merge
backups from other devices, and after unlock the app looks in the folder for a
newer backup another device saved there and merges it into your journal. It
never merges a backup it wrote itself, and says when it merged one or why it
could not. Both devices need the same backup password. A phone and a computer
that share the folder through Syncthing or a cloud folder then hold the same
journal. The switch is off until you turn it on. The app reads the folder only
while the browser lets it: choose "Allow on every visit" when the browser asks,
or install the app.

The Journal's recent entries put each day's date beside its entries instead of
on a dark bar above them: the weekday over the day's number, with today's number
on a small dark block. An entry shows its time and presentation on one line next
to the mood face, then the note. A thin line joins the faces of one day. Tags on
an entry are drawn plainer, as an outline with no colour, and an entry with no
note no longer says so. Earlier
days load by themselves as you scroll near the end of the list, so the Show more
days button is gone, and once you have scrolled past the first entries a Back to
top button takes you up again. Search results, the other entry lists and On this day use
the same layout, with the month named over each month's first day.

About, in Settings, has a What changed list: a few lines on each release from
this one on, in English or Polish. After an update Today says so once, and a dot
on the settings gear stays until you have read them.

On a phone, a button no longer stays shaded after you tap it. The shade that
answers a mouse pointer resting on a control now shows only where there is a
mouse.

The flag names in setup and in Settings are all the same size. A long name
used to shrink to fit under its flag. Now it breaks over two lines, with a
hyphen where the word splits.

The Journal's search box has the same clear button as the search on Transition,
in place of the browser's small blue cross. Clearing empties the results and
leaves the cursor in the box.

The mood names under the faces, Add a margin note and the captions under photos
were set in the phone's own font. They now use the app's typeface like the text
around them.

In Photos, the word on each tile that says where a photo came from, such as
Entry or Milestone, sits on a plain strip the colour of the card instead of a
dark see-through band over the picture.

Search boxes, chips, checkboxes and the chart picker now have the same edge as
a text field. The first three had a faint line that was hard to see against the
page, and the chart picker had a thick dark one. Buttons keep their thin
outline.

The icon squares in Settings, its screens and setup are now plain outlined
squares with the icon in the colour of the text. They were filled with a colour
that is not one of your flag's. A few lists elsewhere that also used that
colour, such as the body map's region row, the dilation row under Surgery and a
document's link, now take the flag colour of the screen they are on.

The PL / EN switch on the first screen of setup has the same shape as the other
switches in the app, in the colours of the band it sits on. Picking a language
moves the selection to it before the app reloads in that language.

Actions written as words now all look alike: bold, never underlined, in the
colour Skip and Cancel already had. That includes the small actions beside a
section heading, Select over photos, Add a second scale, and the website links
on Support resources, which keep their arrow.

The web app no longer keeps the lab slip scanner of 1.0.0-rc.1. A browser tab
still open on that release has to be reloaded before it can scan a slip.

- Schema changes: none. This release uses schema 125, the same as 1.2.0.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.2.0

On Android, the app closed as soon as you tapped to add a photo from the
gallery, attach a document or choose a backup folder, if an app lock was set.
That is fixed. The cause was the cover the app draws over itself before another
app opens, which arrived with the app lock work in 1.1.

Photos has an Add button of its own: pick any number of photos, name the day
they belong to, and they land on that day without an entry having to be written
first. Media has a Videos row that lists video notes, newest first.

There are 14 more emotion words: affirmed, playful, loved, peaceful, scared,
self-conscious, insecure, grieving, hopeless and exhausted join the existing
families, and a new family, confused, holds uncertain, conflicted and lost.
Existing journals get them on the next start. The Settings footer shows only
the app name.

A very large image in a format other than JPEG (a 268 MP PNG, say) could close
the app on a phone with little memory. The app now refuses such an image with
the "too many pixels" message when it is more than the phone can decode. On a
phone with 2 GB that is anything over 67 MP. JPEG photos are not affected. The
photo picker no longer offers videos. A recording or video file that cannot be
read now says so, where before the button did nothing.

- Schema changes: none. This release uses schema 125, the same as 1.1.3.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.1.3

Back from a system settings page the app opens (app info for camera or
microphone, notifications, exact alarms, battery) returns to engender. Before,
it could land on the home screen instead. 1.1.2 was tagged but never published,
so this is also the first release with its smaller Android app.

- Schema changes: none. This release uses schema 125, the same as 1.1.2.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.1.2

The Android app is 21 MB smaller. It no longer carries a second copy of the OCR
files and an old OCR chunk that only the web app's offline cache uses. The web
app is unchanged.

- Schema changes: none. This release uses schema 125, the same as 1.1.1.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.1.1

The Meds screen has a + button in its header that adds a regimen episode. Before
this, a journal with no regimen yet had no way to reach the regimen screen
except the start card on Today, which goes away once the journal has a few
entries.

- Schema changes: none. This release uses schema 125, the same as 1.1.0.
- Archive format changes: none.
- Security migrations: none.
- Minimum supported version: 1.0.0-rc.1.

## 1.1.0

engender is a journal for your gender and your transition. Mark euphoria,
dysphoria and anything else each day on scales you name, keep photos and care
records beside your entries on your own device, then open Look back to see
those days together. You choose which areas to use and what to record.

Use engender as an installable web app or an Android app. Both work offline
and encrypt the journal at rest. There are no accounts, analytics or backend
for journal data. The app includes English and Polish interfaces.

You can record medication doses, lab results, appointments, procedures and
milestones, and prepare a summary for a clinician. Encrypted backups keep a
copy of the journal or move it between web and Android. Text and PDF exports
let you share selected records.

App lock and disguise mode help keep journal content out of view, and the lock
can close the journal as soon as you leave the app. Android reminders use a
generic label by default. The Android build does not request the INTERNET
permission.

This is the first stable release. It supports updates from 1.0.0-rc.1. Earlier development
builds, including the August web beta, do not establish a supported update
path.

Pre-squash development journals are not supported; export text or PDF from the old build before starting a new journal.
This release does not open one: it says so at start and offers to restore a
saved backup or start over. A backup from a released version restores; one
made by a development build may not, which is why the text or PDF is worth
taking first.

### Removed since rc.1

Export an encrypted backup from rc.1 first if you want to keep a copy of the
records listed here. You need rc.1 to restore the removed records from that
backup.

- Measurements and sizes: the screen, its Today tile and nudge, and every
  measurement and size you recorded. The measurement unit and nudge
  settings are gone too. Lab results are not affected.
- The hormone curve and Care's row for it. It held no data.
- Affirmations, including the line in the check-in notification, and See this
  again, with what you saved in them.
- The journaling pause, with its saved pauses and its Today tile setting.
  "Pause check-in until..." on the check-in row replaces it.
- Saved questions and the random draw, and the counterevidence snapshots in Good
  moments. Safe Space keeps breathing, good moments, the comfort list and
  resources.
- The Words reading and its ignored-words list, and Highest days in Look back.
- The Wrapped share card and the range period. Week, month and year summaries
  stay. The Wrapped and On this day notifications, Entry nudges and the scales
  follow-up sheet are gone too.
- The roadmap's social, presentational and medical tracks, including their
  checkmarks and "Not my path" choices. Your own goals stay. Statuses on the
  six Polish legal steps that became institutions, and on the old "Bank,
  insurers, clinic, phone operator" step, are cleared. Documents filed under
  removed steps stay in the journal and become unfiled.
- Tryouts of the presentation step and garment kinds, with their felt-sense
  readings and photos. A milestone linked to one keeps its record.
- Mood ratings and notes saved through "How does it feel?" on milestones,
  including anniversary ratings and notes.
- Saved entry templates, including their tags, scales and starter text.
- Tally counts of misgendering and correct gendering. The misgendered entry
  tag stays.
- Hair staging records and the start date used by Hair progress. An installed
  update moves hair photos to the Hair pose in Progress photos. Restoring an
  rc.1 backup skips those photos.
- Your choice of reminder type (Appointment, Injection, Medication or Other).
- If you tracked the same medication under spellings that differ only in
  capitalization or surrounding spaces, the newest stock record is kept and
  old duplicate stock records and their reminders are removed.
- If more than one dilation schedule was saved for the same procedure, the
  newest schedule is kept. Logged sessions stay.
- Voice's reference pitch bands, the body map's injection-interval and
  days-since-surgery axes, and Care's "Fold by N days" and "Mood between
  injections" charts.
- The Day One, TransTracks, Track & Graph and Pixels importers. Daylio stays.
- The old addresses of moved screens. A saved bookmark to one now opens the
  not-found screen, with a button to Today.
- The automatic archiving of a procedure 90 days after the operation. Archiving
  is your choice.
- Disguise inside the unlocked app. Disguise now covers what someone near your
  phone sees: the launcher icon and name, the lock and gate screens, widgets,
  notifications and the web tab icon and title.

### New since rc.1

- Reminders follow the dose schedule. Turn on "Remind me" in a schedule and the
  reminder is made, changed and ended with it. A dose reminder offers Taken and
  Skip, and tapping it opens the dose log for that drug.
- Each regimen has a drug class, HRT or other. Timelines count from the first
  HRT regimen, and the clinician summary leaves out other drugs unless you
  switch them in. The summary also has a "Changes noticed" section.
- Appointments can wait without a date. They carry the service, the date you
  were referred and dated status updates, and show "waiting since" as a fact.
  Appointments store a time of day, and you can keep a record for each provider.
- A list of name and document changes per institution, each one submitted,
  waiting or done.
- An optional cost on records, with a currency and a refunded flag, and one
  cost view in Look back. It never converts between currencies.
- Today can show the time since your starting milestone. Each milestone has a "don't
  celebrate" switch, and anniversaries respect muted eras.
- Search filters by mode, body region and a scale's range.
- Stock purchases take an expiry date and a pharmacy note. Wear shows weekly
  hours, and the photo library has a Starred chip.
- Hair removal adds cheeks, jawline, sideburns and a surgical-site area, session
  length in minutes, and an optional pain rating. Dilation stages can be set as
  times a day.
- Trash can delete an entry forever. Other deletions show a timed Undo.
- Merging a backup applies edits and deletions, and Android can merge a newer
  backup from your backup folder after unlock. The web build has no folder sync.
- Resources lists Polish 24-hour lines.
- "Back up now" no longer changes the saved backup password without asking.
- On Android, the daily check-in shows the five mood faces once notification
  titles are shown. Touching one opens a new entry for today with that mood
  picked, behind the lock if one is set. Nothing is saved until you save.

### Changed since rc.1

- A new entry opens on "How is today?": the mood faces and your scales. Save
  there and the entry is done, or go on through short steps that each fit
  the screen: mode and tags, then your body and anything the day offers,
  then the note, with photos, video and voice last. A step with nothing to
  show is skipped. Save entry stays at the bottom of every step. Editing a
  saved entry keeps its single page.
- On Android 14 and later, a back swipe on a new entry shows the step before
  under your finger, and letting go of the swipe halfway puts the current
  step back.
- On Android 11 and later, the bottom of the screen moves up and down with the
  keyboard instead of jumping once it has finished opening or closing.
- The lock screen shows Today's sun in your flag's colours where it used to
  show the app's name, and it stays in place as Today opens around it. With
  disguise on it is still the plain "Notes" screen.
- Today shows fewer tiles: the voice benchmark nudge, the hair removal recovery
  notice, the active tryout tile and the appointment-today tile are gone, and
  the patch schedule now sits in the dose panel with no separate Today toggle.
  Quick add offers "Log dose" only while a regimen is
  running. Onboarding no longer asks which areas you want.
- The onset bands in Changes sit behind "What the literature says", sourced from
  SOC8 or the studies it cites. Duplicate and stereotype-coded effects are hidden
  from the catalogue, and rows that use them keep them.
- Lab slip scans keep the slip's own value and unit instead of converting it.
- Surgery has one Notes field and one Checklist for every phase.
- Built-in scales that duplicate each other are hidden in new journals only.
  Custom scales can be renamed and hidden.
- The clinician summary is one layer with one set of labels.
- Tile snoozes, opened-letter marks and the has-entries flag move from browser
  storage into the encrypted preferences, and letter marks now travel with
  backups.
- Screens say less. Subtitles and hints that repeated a title or a button are
  gone, and the file you export is called a backup everywhere; some screens
  called it an archive.
- The roadmap's Polish legal steps start switched off in Polish too. Turn on
  "Polish legal steps" to see your progress on the steps still on the roadmap.
- On Android, "Screen capture" in Settings > Security is now "Block
  screenshots", a switch that is off until you turn it on. If you had screen
  capture off, the blocker is on after the update. On, it also blocks screen
  recording and blanks the Recents preview.
- On Android, the Recents preview is hidden while disguise is on or a PIN or
  passphrase is set. Recents then shows a plain grey card. Coming back from
  Home no longer flashes the journal before the lock screen. Screenshots follow
  the Block screenshots switch (before Android 13 disguise blocks them too). The
  launcher icon names changed, so after updating check that the icon you expect
  is on your home screen.

### Fixes and smaller changes

If the journal remains on a device but its access information is missing or
unreadable, the app now offers recovery instead of first-run setup. A retained
recovery key opens the same journal and asks for a new access mode. Without a
usable key, restoring a backup and reset still require confirmation. Setup also
refuses to create a new key over retained data.

The "A new version is ready" notice now sits under the coloured header of the
screen you are on, as wide as the screen's content. On a wide screen it used
to take a column of its own beside the menu and, at 1024px, leave the screen
about a quarter of the window. Closing the notice now keeps it closed when you
move between screens or the app locks and you unlock it; the next time you
open the app it offers the update again. Unlocking quickly also restores the
screen you were using instead of leaving its content blank.

Replacing the recovery key no longer stops the old key working before you have
the new one. The old key keeps opening the journal until you confirm the new
key is written down. If the app closes or is killed first, the next unlock
says the replacement did not finish, and you can type the new key to finish,
make another, or keep the old one.

Today's sun and mood faces pause after 30 seconds without input. Touch,
keyboard or assistive input resumes them from where they stopped. Hidden Today
screens pause too. Reduced-motion settings still remove these loops.

Back during first-run setup now returns to the previous step and keeps your
answers. Finishing setup removes it from the way back from Today.

Android now recovers when its WebView renderer stops instead of closing the
app. The journal opens as it does after restarting the app, with an unsaved
entry draft kept.

Android Back now backgrounds the app from a lock or key screen. Unlocking
returns to the screen that was locked, including after Back and reopening.

An address the app does not know now opens a screen of its own. A stale
bookmark used to land on a bare "404 Not Found" in English with nothing to
press. It now has a header, one sentence in your language and a button to
Today, and it never shows the address that failed.

Safari tabs now offer installation advice: Add to Home Screen on iOS, Add to
Dock on macOS. The notice keeps the encrypted-backup reminder and appears even
when Safari grants persistent storage.

Android can open after an update even when storage is completely full. The
backup scheduler used to crash before the journal could show its storage
notice. A scheduler that cannot start reports a failed automatic backup; free
space and reopen the app to restart scheduling.

Running out of storage space now says so. Saving an entry or a photo, opening
a journal whose update needs room, and exporting each tell you to free up some
space and try again, where they used to show a general error. An export says
whether this device or the place you picked to save it is full, and it stops
before writing when that place reports too little room. A photo that could not
be written no longer leaves an empty file behind.

Reminders and Notifications check again when you come back from Android's
settings. Allowing notifications or exact alarms there and returning used to
leave the "not allowed" notice up until you left the screen. Reminders now has
one notice for each permission. When exact alarms are off, it says reminders
may arrive late until they are allowed again, and that turning them off
cancels reminders already set until the app next opens or the phone restarts.
If Android does not answer when the app checks, both screens say so and offer
to try again.

Hide sensitive titles now says what happens to shown titles in Android's
notification history. With the setting off and Android's notification history
on, reminder names and details stay there for about a day. Reminders still
hide their titles by default.

The calendar button on an entry's or a milestone's photo in the library now
sits on the photo's top-left corner. It used to cover the start of the date
under the photo, and a tap on that part of the date opened the day editor
instead of the photo.

An era's name on the Milestones timeline no longer runs into the today dot.
The last letter of an era ending today used to touch the dot's ring, and at
200% text the name was cut off. A band that is too short for its name now
grows a little at its roomier end.

The dates on Two scales at once no longer sit under dots or trail lines, and
every one is readable. A date used to be written up and to the right of its
dot whatever was drawn there, and older dates faded with their dots until some
were barely visible. A date now goes on whichever side of its dot is clear, is
left out if no side is, and is drawn at full strength. While the path plays or
you scrub it, the dates fade out, and they fade back in once it stops.

A chosen switcher option scrolls clear of the arrow at the switcher's edge
instead of ending under it. The arrows fade in and out as the switcher
scrolls. Wrapped's periods are one word each now (Week, Month, Year), so the
Polish ones fit whole at 200% zoom.

At 200% zoom on a phone, or with text at 200%, Journal's month name is whole
again. It used to lose its last letters ("Octobe") and run into the search
button, which now sits on the line under the month. On Lab results, the
buttons beside Back move to their own line under it, so Back no longer sits
partly under the first of them. A long word in an In the room question breaks
onto the next line instead of running off the screen. And the bottom few
pixels of every Back button, which used to land on the screen's title, now
count as Back.

The next appointment card on Appointments uses the app's own font. Its visit
type, day and place had been showing in the system font.

Export & import no longer shows a tick beside "No export recorded on this
device". The tick now means a backup was made in the last 30 days, and an
older one keeps its warning mark. When an export changes the mark, the old one
fades out and the new one fades in.

A double tap writes once when adding a custom effect type, an appointment prep
item or a felt-sense reading, ticking or flagging a prep item, using Add to
appointment prep or saving a dilation schedule. A failed write there now says
so and keeps what was typed. Adding the same item again later still adds it.

Saving or deleting an entry returns to the list that opened it, including
Voice recordings, margin-note search results, Today tiles and chart markers.
Voice keeps its selected tab.

History Back and Forward restore the question shown in In the room alongside
its answers. A fresh visit starts at the first question; locking clears the
held position and answers.

Taken and changed doses require an amount greater than zero. The editor
explains invalid amounts, and the save boundary rejects them. Existing dose
records and skipped slots keep their values.

Closing a changed margin note asks before discarding it. Keep editing returns
to the same note; an untouched note closes without a question.

Good moments and Tryouts draw once, when everything they show has loaded. A
running tryout with readings no longer says "No felt sense recorded yet"
first.

Modes and Templates close when navigation changes the screen, including
browser Back. Legacy manager links still open their sheet in Settings.

Back from a day or entry restores the Journal month and expanded recent days
on web and Android. Opening Journal afresh still starts at the current month
and five days.

Regimen episodes, dose pauses and tryouts refuse an end date before their
start. Equal dates and an empty end date remain valid. Existing records are
left as stored.

Screen readers announce lab values and units, crisis line numbers and web
domains, and voice benchmark pitches.

Arrow keys in the Language sheet move focus without changing the language or
reloading the app. Enter, Space or a tap applies the choice.

A failed Restore in Trash now says so and leaves the entry in the list to try
again. A second tap while a restore is running does nothing. A restored row
closes its height instead of vanishing, and restoring the last one hands the
screen to the empty state the same way.

Deleting a second entry while the first one's "Moved to trash" message is
still up no longer covers the first Restore. The newer message now appears
above the older one, so both Restore buttons can be tapped, and the older
message stays where it was. When one goes, the other slides into its place.

Month names in Year wrapped no longer run together. A phone shows the months
six to a row and 200% zoom four to a row, so names such as Sept and Oct stay
apart. A wide window keeps all twelve in one row.

A month counted from the 29th, 30th or 31st ends on the last day of a shorter
month. "Last logged" lines, milestone gaps, sealed letters and photo
comparisons say "1 month" from 31 January to 28 February, where they said "28
days", and "2 months" from 31 December to 28 February, where they said "1
month".

Keyboard focus follows Today edits, access-mode and recovery-key steps, and
successful Trash restores and notice dismissals. Unlocking focuses the arrived
screen's heading, including on Android with other doors retained in the
background.

Saving a custom scale, reminder or new tryout no longer leaves its completed
form in Back history. Deleting a document also removes its detail screen from
that history.

Tryout reflections and recovery notes keep spaces while you type. Recovery
notes also keep line breaks and can be cleared before saving. Surrounding
whitespace is removed only when saving the draft.

Letters opened from a link stay folded after closing. Saving a lab result
after following a link keeps the selected analyte on screen.

An opened letter's row takes a tap across its whole height, at least 48px,
where an unread one had answered only on its 23px line of text. The year tabs
on the photo library's rail reach a full 48px; they were 47px.

A new recovery key comes back on screen after unlocking when the app locked
before "I have written it down" was tapped. Leaving the app to copy the key
under the Immediately lock had lost it, and replacing a key had already
stopped the old one from working.

Copy on the recovery key works on Android. It used to fail every time with
"Could not complete this action". The key now goes on the clipboard, and the
app clears it a minute later, as the note under the button says.

Lab result, wear duration and wear reminder fields keep a decimal point or a
minus sign while it is being typed. Typed one key at a time, 72.5 had been
saved as 572 and 0.5 as 50.

Turning disguise on or off in Settings is saved before Android swaps the
launcher icon and restarts the app, so the next launch no longer undoes it.

With disguise on, an app opened from a widget, a reminder or the check-in
notification shows Notes and the neutral icon in Recents, and a screen reader
announces Notes. These had opened under the real name and icon. With disguise
off, the same taps show the chosen flag rather than the default one.

Hidden tabs give visible journal refreshes a short head start after a save,
then refresh their cached readings in the background.

Photo normalization runs in a worker to avoid Android’s idle-encoder delay.
Dose comparisons reuse schedules already read for the same operation.

Android channel guidance retains Play's existing signing key and records the
planned F-Droid route using the GitHub APK's developer signature.
GitHub/F-Droid switching remains unverified pending reproducibility and
installed-update proof.

The Node test suite runs 480 seeded importer and sniffer fuzz cases. A
24,000-case run is available with `FUZZ_LONG=1 FUZZ_SEED=7`. Failures retain
their exact inputs and seed/index receipts for replay.

The entry editor keeps Save, star and mood controls above the Android keyboard
in landscape. Wide layouts use one footer row without shrinking touch targets.
When the keyboard leaves too little height for both text and navigation, the
editor hides the bottom navigation until the frame grows again.

Recovery-key creation, replacement and access-mode changes now require fresh
current-protection approval. Web device-bound mode explains its
unlocked-session exception; Android unlocked mode requires biometrics or an
existing recovery key. Recovery unlock approves one immediate protection
setup. Cancelled or stale prompts cannot publish a replacement wrap.

Release verification rejects APKs and App Bundles signed by an unexpected
certificate, even when the signature itself is valid.

Android manual exports survive activity recreation while the save picker is
open. Interrupted writes leave a cleanup record for the chosen destination;
the app retries removal at its next start and reports when access is refused.

Archive import identifies non-object JSON headers as corrupt files before key
derivation, including a header containing only `null`.

Android always asks keyboards not to learn words typed in the app. Keyboard
support controls whether the request works; previously learned words remain.

A scheduled Android backup failure posts one notice across later checks and
app restarts. Quiet-hours holds survive restarts; a later failure can notify
again after a successful backup or a destination change.

Leaving or locking the entry editor cancels pending voice and video capture.
Repeated taps open one stream, and video recorder failures close the camera
and microphone. Failed captures offer a retry without attaching partial media.

Web rollback with `--previous` returns to the release active before the last
switch, including after an earlier rollback. Listing and deploy output
identify the same target. Missing or stale history requires a named rollback;
the schema safety guard remains in place.

Android's key gate keeps its retry available when a cold start reaches the
prompt after the app has gone into the background. Returning to the app no
longer leaves the unlock button waiting for a prompt that never opened.

Android requires WebView 104 or newer. The declared floor now covers the
computed CSS transforms and door selectors used during navigation. The source
guard checks those features alongside JavaScript API calls.

Medication stock treats trimmed drug-name case variants as one count,
including Unicode names. A refill updates the existing row and its run-out
reminder. The upgrade from rc.1 keeps the latest updated complete stock row
when older journals contain case duplicates; a later local rowid breaks
timestamp ties. The chosen row's automatic reminder survives, while manual
reminders remain untouched.

Legacy Archives with case-duplicate stock restore one complete choice and its
automatic reminder. Archives have no edit timestamps, so the last eligible row
in Archive order wins. Merge keeps this device's stock and reminder owners.

Android opts out of WebView diagnostic uploads while keeping Google Safe
Browsing enabled at its default. Both privacy policies explain that the
keyboard and browser can make network requests independently of the app.

A browser restart after an interrupted Start over discards the erased
journal's mirrors before onboarding. Reset keeps credential wraps until the
other journal files are removed, so a refused data deletion keeps their key.

Archive import refuses headers asking for more than 64 MiB of Argon2id memory,
six iterations or one lane before deriving a key. This allows twice the
released profile's combined cost. Archives written with the released default
keep opening; export still uses 64 MiB and three iterations. Import also
refuses chunks under 64 KiB, a declared body over 8 GiB and a payload longer
than 128 MiB before reading them, and fails instead of deriving the key on the
main thread when the key-derivation worker cannot start.

Android reminders reschedule after clock changes and exact-alarm permission
grants, even while the journal is closed. After permission is revoked, the
next app launch or boot restores inexact alarms, including when launch stops
at the journal gate. A pending reminder missed while the phone is off is
delivered once at boot, with quiet hours and title hiding preserved. Recurring
reminders then resume at the next future occurrence; one-off reminders stay
one-off. After a time zone change, a daily slot already delivered less than 12
hours ago does not repeat. Future daily slots remain eligible, including after
restart.

An open web page keeps its cached release assets when another page applies an
update. Deferred screens and journal reopening continue offline; retained
pages keep their drafts and pending saves until they choose to reload.

An open web page can open its first PDF after a deployment changes the PDF
worker filename. Deployment and rollback keep exact workers from the selected
and outgoing releases reachable, without changing the original release files.

Archive Merge restores a bundled goal's status when this device has only
hidden it. The local hidden choice stays in place, and a locally recorded
status still wins over the Archive's.

Changing from device-bound access to a secret now reports an incomplete change
when the old key cannot be removed. Retrying a published PIN keeps its binding
key. On the web, a successful secret unlock also removes leftover device-bound
material from an interrupted change and verifies that it is gone.

SQLite transaction failures keep their original message when rollback also
fails. Full-disk errors remain identifiable, with rollback refusal retained as
secondary diagnostic information.

A damaged Daylio backup receives the importer's existing failure type.
Malformed JSON fields are refused before parsing can fail on a string or
collection operation. Duplicate incoming identities that would fail during
commit are refused during preview. Unexpected runtime failures remain visible
to callers.

Source packages exclude root local-evidence paths, and CI rejects them if they
are tracked. Application evidence routes and intentional fixtures remain in
the source package.

Android saves each PIN attempt before checking it. Closing or restarting the
app keeps the count and its growing wait. A correct PIN clears both; missing
access settings or device keys still do not count as guesses.

Android no longer requests unused network-state and foreground-service
permissions. Scheduled encrypted backups retain their wake lock, which both
privacy policies now explain. Release checks inspect the complete APK
permission set and refuse unexpected dependency additions.

Daylio photo previews locate ZIP members once instead of rescanning preceding
attachments for every photo. Stored and deflated backups retain the same
attachment identities, content and size limits.

Archive Replace now commits portable preferences with its journal rows. An
interrupted restore keeps a complete old or incoming pair. Restored language
choices take effect after commit and recover on the next opening; Merge still
keeps this device's preferences.

Care-caption collisions and reported appointment-debrief failures now fail CI
instead of appearing only in guard logs.

Lock and disguise clear journal announcements, pending speech and toast
actions. Fresh gate feedback and later authenticated confirmations remain
available.

Browser history navigation waits for an admitted journal transaction before
retiring its worker. Saves can commit before returning through Back or
Forward; stalled workers still reach the existing disposal limit.

Repeated browser Back and Forward navigation can resume the journal even when
an earlier return was cancelled while reopening. Explicit locks still require
fresh authentication.

Web unlock and retained navigation now check journal compatibility before
reopening access. Older pages refuse a journal upgraded by newer code and
offer the same update recovery as cold boot. Supported older journals use the
existing migration path.

A PIN entered during another access change now waits for that operation
instead of counting as a wrong guess. Cold start, session unlock and the
current-PIN check in Settings also keep unreadable or changed access settings
outside the wrong-attempt count and explain how to reopen the app. Leaving or
locking still cancels the pending unlock.

When a browser no longer holds a journal's PIN binding, unlock shows the
existing lost-key guidance. It does not count the attempt as a wrong PIN or
create a replacement key.

Boot housekeeping waits for pending journal writes before purging expired
Trash and sweeping orphaned media. Android stock-reminder reconciliation no
longer makes those passes give up before they start.

Dose schedules now pair logged doses consistently across Today, Care and
Transition. An early or late dose within the schedule's tolerance covers its
slot, so a covered weekly slot no longer prompts another dose today.

New automatic dose rows retain their scheduled episode, day and position after
a time zone change. Logged timestamps stay unchanged. Existing duplicate rows
are left for the person to review; this update does not merge or delete them.

Care links now carry episode IDs instead of typed drug names. Marks, Log and
Back keep their lane and date without adding medication text to browser
history. Existing browser history is not rewritten.

Journal text fields now disable browser autofill and session restoration on
the web. Android keeps its existing keyboard suggestions. Text already kept in
browser profiles is not removed.

Archive restore and verification now reject known malformed rows as corrupt
before Merge or Replace touches destination files or starts a transaction.
Checks include missing identities and references, wrong scalar types, unsafe
integers, invalid stored categories or directions, repeated identities and
unknown template tags. SQLite still enforces remaining constraints inside the
transaction; storage failures keep their own errors.

Archive restore and verification also refuse attachments that share physical
file names across different owners, including thumbnails and document
previews. Merge and Replace reject them before changing files or rows.
Missing-file placeholders and ordinary destination filename collisions still
restore.

Merging an older Archive after renaming medication stock now keeps the current
count and restores unrelated missing entries. An existing stock uuid or
trimmed, case-insensitive drug key keeps the destination's choice. Replace
still restores the Archive's counts.

Opening or closing a photo, picking a photo filter, zooming or paging a
document and changing a comparison keep the screen where it was. They used to
jump back to the top.

Regimen rows show the interval in the app's language. In Polish they used to
say "daily" and "weekly" in English, and an episode still running read "lut
2026 do trwa". It now reads "od lut 2026", and an ended one "od sty 2025 do
lut 2026". The clinician summary's interval column follows the same words. An
interval you typed yourself is shown as you wrote it.

Web installation now includes English and Polish lab recognition before
offline readiness. OCR assets share an immutable generation; a failed update
keeps the installed release usable. Recognition still starts only when a scan
is requested.

Android lab scanning finds its bundled English and Polish language data on the
first offline scan. Release checks reject missing or renamed OCR assets in the
APK.

Android automatic backups sync the local file and folder, then check the
delivered bytes before reporting success or pruning older backups. Unsupported
providers report incomplete delivery and preserve the last good backup.

Android PIN and journal passphrase changes wait until the credential wrap is
saved to app-private storage and synced. Released OPFS wraps move there on
first use. A failed change asks you to keep both credentials until the active
one is checked.

Search queries held for returning from an entry stay in memory and are cleared
on lock. They no longer leave plaintext copies in browser storage. Reloading
an entry clears the held query and filters.

- Schema changes: this release uses schema 125. Journals from 1.0.0-rc.1 start at schema 88 and migrate forward on first open.
- Archive format changes: format 2 stays format 2. Archives made by rc.1 still restore, and the sections of the removed areas are skipped on restore. A 1.1.0 archive holds sections rc.1 does not know, so rc.1 may refuse it as made by a newer version. Archives from development builds are not a supported restore path.
- Security migrations: Android moves existing PIN and passphrase credential wraps to app-private storage on first use. Play retains its separate signing key and update path. The planned F-Droid route preserves the GitHub APK developer signature, but switching between GitHub and F-Droid remains unverified pending reproducibility and installed-update checks. Before uninstalling to leave an incompatible channel, export an Archive and verify restoration on a separate disposable installation.
- Minimum supported version: 1.0.0-rc.1.

## 1.0.0-rc.1

This first release candidate includes the current app and the updated English
and Polish wording, Android widget labels, store descriptions and privacy
policies. It is intended for testing before the stable 1.0.0 release.

The journal stays on your device. Export an encrypted archive before replacing
an existing installation. Earlier development builds do not establish a
supported update path.

- Schema changes: this candidate establishes schema 88. Pre-squash development journals are not supported; export text or PDF from the old build before starting a new journal.
- Archive format changes: this candidate establishes archive format 2. Archives from development builds are not a supported restore path.
- Security migrations: none for this first candidate.
- Minimum supported version: 1.0.0-rc.1 is the first release candidate; there is no earlier supported version to update from.
