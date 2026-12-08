/* Whether a picked audio or video file can be played at all, decided the
   way playback decides it: a media element loads its metadata and reports a
   length above zero (WebKit loads a PNG named .mp3 "successfully" as a
   0-second clip). The type the
   file's extension implies is a hint a picker is free to get wrong (a text
   file named .mp4 arrives as video/mp4), and a header scan only knows the
   containers it was written for. Null means unreadable, or no answer in
   time: either way nothing the app can store and show back. */

const PROBE_TIMEOUT_MS = 8000;

export async function playableDurationMs(file: Blob, kind: 'audio' | 'video'): Promise<number | null> {
  if (file.size === 0) return null;
  const url = URL.createObjectURL(file);
  const probe = document.createElement(kind);
  try {
    return await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), PROBE_TIMEOUT_MS);
      const settle = (value: number | null) => {
        clearTimeout(timer);
        resolve(value);
      };
      probe.preload = 'metadata';
      probe.muted = true;
      probe.onerror = () => settle(null);
      probe.onloadedmetadata = () => {
        if (Number.isFinite(probe.duration)) return settle(probe.duration > 0 ? probe.duration * 1000 : null);
        /* A recording made by MediaRecorder (this app's own, exported and
           picked again) carries no length in its header, and the element
           reports Infinity until it has been read to the end. Seeking far
           past it makes the element work the length out. */
        probe.ondurationchange = () => {
          if (Number.isFinite(probe.duration)) settle(probe.duration > 0 ? probe.duration * 1000 : null);
        };
        probe.currentTime = 1e101;
      };
      probe.src = url;
    });
  } finally {
    probe.removeAttribute('src');
    probe.load();
    URL.revokeObjectURL(url);
  }
}
