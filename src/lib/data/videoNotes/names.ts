/* Use opaque relative UUID names in the shared photo store, with the
   extension of the container the bytes are in: the system camera hands back
   MP4, the web's re-encode writes WebM. Older notes are all `.webm`, MP4
   picks among them, and play the same, because playback reads the bytes.
   The orphan sweep checks table references for ownership. A video note has
   one file. Do not store a derived poster (ADR-0010). */

/** An ISO base media file (MP4, MOV, 3GP) names its brand at byte 4. */
const isMp4 = (bytes: Uint8Array): boolean =>
  bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;

export const videoFileName = (uuid: string, bytes: Uint8Array): string => `${uuid}${isMp4(bytes) ? '.mp4' : '.webm'}`;

/** The type to play `bytes` as. */
export const videoMimeOf = (bytes: Uint8Array): string => (isMp4(bytes) ? 'video/mp4' : 'video/webm');
