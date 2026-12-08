/* Whether a picked audio or video file can be played at all, decided the
   way playback decides it: a media element loads its metadata and reports a
   length above zero (WebKit loads a PNG named .mp3 "successfully" as a
   0-second clip). The type a file's extension implies is only a hint.

   A DOM adapter kept in data/ beside videoNotes/reencode.ts, the other
   place this layer drives a media element.

   A failure is told apart by the file's first bytes: no media container at
   all (empty, text, an image) is "not a recording", while a container this
   device cannot decode is a format problem the person can act on. No answer
   within the limit is not a refusal either: the file is let through with
   its length unknown, as before this check existed. */

const PROBE_TIMEOUT_MS = 30000;

export type Playability =
  | { playable: true; durationMs: number | null }
  | { playable: false; reason: 'not-media' | 'unsupported-format' };

type Probed = { durationMs: number } | 'failed' | 'timeout';

const ascii = (b: Uint8Array, at: number, text: string): boolean =>
  b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** Whether the first bytes belong to a known audio or video container. */
export function hasMediaContainer(b: Uint8Array): boolean {
  return (
    ascii(b, 4, 'ftyp') || // MP4, M4A, MOV, 3GP
    (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) || // EBML: WebM, Matroska
    (ascii(b, 0, 'RIFF') && (ascii(b, 8, 'WAVE') || ascii(b, 8, 'AVI '))) ||
    ascii(b, 0, 'OggS') ||
    ascii(b, 0, 'ID3') ||
    (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) || // an MPEG audio frame
    ascii(b, 0, 'fLaC') ||
    ascii(b, 0, '#!AMR')
  );
}

function probe(file: Blob, kind: 'audio' | 'video'): Promise<Probed> {
  const url = URL.createObjectURL(file);
  const element = document.createElement(kind);
  return new Promise<Probed>((resolve) => {
    const timer = setTimeout(() => resolve('timeout'), PROBE_TIMEOUT_MS);
    const settle = (value: Probed) => {
      clearTimeout(timer);
      resolve(value);
    };
    const answer = () => settle(element.duration > 0 ? { durationMs: element.duration * 1000 } : 'failed');
    element.preload = 'metadata';
    element.muted = true;
    element.onerror = () => settle('failed');
    element.onloadedmetadata = () => {
      if (Number.isFinite(element.duration)) return answer();
      /* A recording made by MediaRecorder (this app's own, exported and
         picked again) carries no length in its header, and the element
         reports Infinity until it has been read to the end. Seeking far
         past it makes the element work the length out. */
      element.ondurationchange = () => {
        if (Number.isFinite(element.duration)) answer();
      };
      element.currentTime = 1e101;
    };
    element.src = url;
  }).finally(() => {
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
  });
}

export async function checkPlayable(file: Blob, kind: 'audio' | 'video'): Promise<Playability> {
  if (file.size === 0) return { playable: false, reason: 'not-media' };
  const result = await probe(file, kind);
  if (result === 'timeout') return { playable: true, durationMs: null };
  if (result !== 'failed') return { playable: true, durationMs: result.durationMs };
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return { playable: false, reason: hasMediaContainer(head) ? 'unsupported-format' : 'not-media' };
}
