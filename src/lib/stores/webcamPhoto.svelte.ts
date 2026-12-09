/* A photo taken with the webcam in the page, on the web (ADR-0033). The
   picker asks; the one camera sheet, mounted in the root layout
   (WebcamPhotoSheet.svelte), answers. The sheet is ProgressCamera without a
   ghost and without a review of its own: the shot goes back the way the OS
   camera's does, and photoReview() reviews it the same way. */

/** The shot as a JPEG, 'file' when the person asked to pick a file instead
    (no camera, or they chose to), or null when they closed the sheet. */
export type WebcamResult = Uint8Array | 'file' | null;

/** `loaded` mounts the sheet, on first use only, so the camera's code stays
    out of the first load. */
export const webcamPhoto = $state({ open: false, loaded: false });

let answer: ((result: WebcamResult) => void) | null = null;

export function takeWebcamPhoto(): Promise<WebcamResult> {
  answer?.(null);
  webcamPhoto.loaded = true;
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
