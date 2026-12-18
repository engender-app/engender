# Web Back closes the top surface, and a sheet with typed text asks first

Status: Accepted
Decided: 2026-12-08
Last reviewed: 2026-12-17
Amends: web Back, which left the page with a sheet open

## Context

Android's hardware Back already closes the top sheet, picker or confirmation before it navigates (`platform-sync.ts`, `overlayLock.dismissActiveOverlay`). The browser's Back did not: with a sheet open it left the page, and with text typed into a plain sheet it dropped the text without a question. Record sheets asked through their own leave guard, so the same gesture meant different things on neighbouring screens.

## Decision

- On the web, every registered overlay (sheet, picker, confirmation) shares one extra history entry, the cover, pushed when the first surface opens. Back pops it and dismisses the top surface; a fresh cover is pushed straight back so the stack still matches what is open. The cover reuses SvelteKit's history index, so the router ignores the pop: no navigation, no `beforeNavigate`.
- The cover comes off once the last surface is gone and the router is quiet, so Forward finds no stale sheet. A screen that rewrites the address under a sheet hands the rewrite to the entry below. `smartBack` steps over the cover.
- A sheet with typed text asks Discard / Keep editing before it closes, for Back, Escape and the scrim alike (a field is compared with what it held when it first took focus). A screen that asks in its own words passes `onRequestClose`; record sheets do, so they are never asked twice.
- A delete question opens over its record sheet, so Back or cancel returns to the draft and only a completed delete closes it.
- Android keeps its native path: no cover entry, the same `dismissActiveOverlay`. The Discard question and the quick add fan take no entry.

## Cost

The cover depends on two router details (the `sveltekit:metadata` state key and `navigating`); `overlayLock.test.ts` fails if either changes. A surface that closes and navigates in the same tick can leave a same-address entry under the new screen, which makes Forward bounce at that point.
