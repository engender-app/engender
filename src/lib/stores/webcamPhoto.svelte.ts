/* A photo taken with the webcam in the page, on the web (ADR-0033). The
   picker asks; the camera sheet (WebcamPhotoSheet.svelte) answers. The sheet
   is ProgressCamera without a ghost and without a review of its own: the shot
   goes back the way the OS camera's does, and photoReview() reviews it the
   same way. It is mounted on first use, from here rather than from the root
   layout, so neither its code nor its styles join the first load. */

import { mount } from 'svelte';

/** The shot as a JPEG, 'file' when the person asked to pick a file instead
    (no camera, or they chose to), or null when they closed the sheet. */
export type WebcamResult = Uint8Array | 'file' | null;

export const webcamPhoto = $state({ open: false });

let answer: ((result: WebcamResult) => void) | null = null;
let sheet: Promise<unknown> | null = null;

export async function takeWebcamPhoto(): Promise<WebcamResult> {
  answer?.(null);
  answer = null;
  sheet ??= import('$lib/components/WebcamPhotoSheet.svelte').then(({ default: WebcamPhotoSheet }) =>
    mount(WebcamPhotoSheet, { target: document.querySelector('[data-app-root]') ?? document.body })
  );
  await sheet;
  webcamPhoto.open = true;
  return new Promise((resolve) => {
    answer = resolve;
  });
}

export function settleWebcamPhoto(result: WebcamResult): void {
  webcamPhoto.open = false;
  const settle = answer;
  answer = null;
  settle?.(result);
}
