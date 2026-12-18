/* Recording a voice note in the editor.

   One seam, both platforms, unlike photoPicking.ts's camera capture: an Android photo needs
   the system camera app (photos/picker.ts), but audio capture is plain
   `getUserMedia`/`MediaRecorder`, which the same Chromium WebView Capacitor already wraps
   on Android handles exactly like the browser does. Capacitor's own WebChromeClient
   requests RECORD_AUDIO at the OS level and grants the WebView resource on approval - see
   AndroidManifest.xml's permission block - so there is no native bridge for this the way
   photos.ts needs one for the camera intent.

   No normalize step: excludes client-side audio effects, so the bytes MediaRecorder
   produced are exactly what gets stored. */

import { captureChainOf, deviceFromUserAgent } from '#lib/audio/captureChain.ts';
import { chooseFiles } from '#lib/data/fileDialog.ts';
import { VIDEO_SIZE_CEILING } from '#lib/data/videoNotes/limits.ts';
import { checkPlayable } from '#lib/data/media/playable.ts';
import { refuseAudioOverBudget } from '../data/media/audio-budget';
import { MediaBudgetError } from '../data/media/budget';
import { m } from '#lib/paraglide/messages.js';
import { toast } from './toasts.svelte';

/** A recording in an editor: one its entry already has, or one just made
    and not yet stored - the same "stored vs picked" split EditorPhoto
    draws, for the same reason (photoPicking.ts). */
export type EditorRecording =
  | { kind: 'stored'; recording: { id: string; fileName: string } }
  | { kind: 'recorded'; bytes: Uint8Array };

/** The container every recording is stored in (voiceRecordings/names.ts's
    fixed `.webm` extension). Both this app's platforms - the web build and
    Android's bundled WebView - are Chromium-based, so one fixed mime type
    is the same "no fallback chain" choice normalize() makes for JPEG. */
const RECORDING_MIME_TYPE = 'audio/webm;codecs=opus';

export interface ActiveRecording {
  /** Stops capture and returns the recorded bytes, or null if nothing was
      captured - an empty recording is not useful content to attach. */
  stop(): Promise<Uint8Array | null>;
}

/** Why the microphone did not open, for a caller that has to say something
    other than "it did not" - the benchmark flow holds a denied-permission
    state on screen (stores/voiceBenchmark.ts), where an entry's memo button
    only needs a toast. `denied` is a decision a person made and can undo in
    the OS; `unavailable` is a device with no microphone this app can reach. */
export type MicRefusal = 'unsupported' | 'denied' | 'unavailable';

/** The capture a measurement needs: the microphone as it is, with the
    browser's voice-call processing turned off.

    Chromium enables automatic gain control, noise suppression and echo
    cancellation on `{ audio: true }`, and all three are wrong for a voice
    benchmark - which is the one thing in this app whose numbers are supposed
    to be comparable across months. Gain control moves the level between
    takes, which is what the peak and the signal-to-noise checks read; noise
    suppression reshapes the spectrum, which is where the formants are. A
    memo is different and keeps them: for a recording somebody plays back,
    the processed version is the better one.

    Found on the Pixel, 2026-08-31: with the defaults, a tone played out of
    the phone's own speaker never reached its own microphone at all, which
    is echo cancellation doing exactly what it is for. */
const UNPROCESSED_AUDIO: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false
};

/** What the platform will say about the hardware, for the chain a benchmark records
    (audio/captureChain.ts, ADR-0061).

    Client hints rather than the user agent: Chrome 110 reduced the Android user agent
    string and froze its model token to `Android 10; K` on every phone, so parsing it can no
    longer tell two phones apart. `getHighEntropyValues(['model'])` still answers with the
    build model, and both of this app's platforms are Chromium in a secure context
    (capacitor.config.ts sets `androidScheme: 'https'`). Where the API is missing, or
    answers with nothing, the user agent's platform token stands in and the microphone's own
    label carries the difference.

    Not an ambient fingerprinting surface: it is read at the moment a benchmark opens the
    microphone, stored inside the same encrypted journal as the audio it describes
    (ADR-0020), and shown to nobody. */
async function deviceName(): Promise<string> {
  const hints = navigator.userAgentData;
  if (hints) {
    try {
      const { model } = await hints.getHighEntropyValues(['model']);
      if (model) return model;
    } catch {
      // An unavailable hint is an ordinary outcome, like a track with no
      // label: the fallback below is a real answer and not an error state.
    }
  }
  return deviceFromUserAgent(navigator.userAgent);
}

/** The chain a live stream is capturing through: what the hardware is, what
    the microphone calls itself, and which of the three unprocessed
    constraints actually came back honoured.

    Here rather than at the call site because this is the module that asked
    for those constraints (UNPROCESSED_AUDIO) and the only one that should
    know they are a request. `getSettings()` is the only thing that says
    what happened, and it answers only while the track is live, so this is
    read when the microphone opens and never afterwards.

    One audio track, because `openMicrophone` asks for `{ audio: ... }`:
    there is no choice of which track describes the take. */
export async function captureChainOfStream(stream: MediaStream): Promise<string> {
  const [track] = stream.getAudioTracks();
  return captureChainOf(await deviceName(), track.label, track.getSettings());
}

/** Opens the microphone, or says why it stayed shut. Refusal is an ordinary
    outcome here rather than an error, the same treatment pickPhotos gives a
    cancelled picker (photoPicking.ts) - and nothing is said to the person
    from in here, because what to say depends on the screen that asked.

    `unprocessed` asks for the raw capture; see UNPROCESSED_AUDIO. It is a
    request rather than a guarantee - a device that only offers the processed
    path still opens, because a benchmark under processing beats no
    benchmark. */
export async function openMicrophone(unprocessed = false): Promise<MediaStream | MicRefusal> {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(RECORDING_MIME_TYPE)) return 'unsupported';
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: unprocessed ? UNPROCESSED_AUDIO : true });
  } catch (error) {
    console.error('the microphone could not be opened', error);
    // Capacitor's WebChromeClient turns an Android permission refusal into
    // the same NotAllowedError the browser raises, so one check covers both
    // platforms (see this module's header).
    return error instanceof DOMException && error.name === 'NotAllowedError' ? 'denied' : 'unavailable';
  }
}

/** Captures from a stream the caller already opened, and owns stopping it.
    Split from startRecording() so a second caller can hold the same stream
    open for live analysis (stores/voiceBenchmark.ts) instead of opening a
    second one - two getUserMedia calls means two microphone indicators and,
    on Android, two permission moments for one recording. */
export function recordStream(stream: MediaStream): ActiveRecording {
  const chunks: Blob[] = [];
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: RECORDING_MIME_TYPE });
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw error;
  }
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  try {
    recorder.start();
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw error;
  }

  return {
    async stop() {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } finally {
        // Closes the mic indicator the OS/browser shows while a stream is
        // live - stopping the recorder alone leaves the track open. In a
        // `finally` so a failed stop still lets the tracks go.
        for (const track of stream.getTracks()) track.stop();
      }
      await stopped;
      if (chunks.length === 0) return null;
      return new Uint8Array(await new Blob(chunks, { type: RECORDING_MIME_TYPE }).arrayBuffer());
    }
  };
}

/** Opens the microphone and starts capturing. Null if the browser refused -
    permission denied, no microphone, or an unsupported codec - reported with
    a toast and treated as an ordinary outcome rather than an error. A
    cancelled owner gets neither recording nor delayed refusal feedback. */
export async function startRecording(signal?: AbortSignal): Promise<ActiveRecording | null> {
  if (signal?.aborted) return null;
  const stream = await openMicrophone();
  if (signal?.aborted) {
    if (typeof stream !== 'string') for (const track of stream.getTracks()) track.stop();
    return null;
  }
  if (stream === 'unsupported') {
    toast(m.recording_unsupported());
    return null;
  }
  if (stream === 'denied' || stream === 'unavailable') {
    toast(m.recording_mic_failed());
    return null;
  }
  return recordStream(stream);
}

/** A recording the person already has, chosen from wherever the device keeps
    them, rather than made here (asked for 2026-08-25: photos offered a
    gallery and these two did not).

    A file input rather than a bridge of its own, which is the same call
    photos/picker.ts makes for the web half: the chooser Android's WebView
    opens for `<input type="file">` is the document picker, and it needs no
    media permission to read the one file somebody hands over.

    `accept` is a hint the dialog is free to ignore, so what the file is gets
    decided by reading it - the comment fileDialog.ts already carries. Null
    for every ordinary outcome, refusal included: backing out of a picker is
    not an error, and neither is picking the wrong thing. */
export async function pickRecording(): Promise<Uint8Array | null> {
  const [file] = await chooseFiles('audio/*');
  if (!file) return null;
  if (!file.type.startsWith('audio/')) {
    toast(m.recording_not_audio());
    return null;
  }
  /* The same 10 MiB ceiling the app already applies to a stored video note,
     because the thing being protected is the same one ADR-0008 is about -
     the archive somebody has to be able to export - and a second number for
     audio is a product call nobody has made. It is about forty minutes of
     the app's own opus, so nothing recorded here can reach it; what it stops
     is an hour of uncompressed WAV going into a backup. */
  if (file.size > VIDEO_SIZE_CEILING) {
    toast(m.recording_too_large());
    return null;
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  /* Bytes and length are different budgets: a few hundred kilobytes of low
     bitrate speech can be hours long, and the decoder behind the waveform
     pays for the hours (data/media/audio-budget.ts). Checked here, on the
     header, so a recording the app will not open is not stored either. */
  try {
    refuseAudioOverBudget(bytes);
  } catch (error) {
    if (!(error instanceof MediaBudgetError)) throw error;
    toast(m.recording_too_long());
    return null;
  }
  /* The header scan lets through what it does not recognise, and so does a
     zero-byte file: playback is the test that matters. */
  const playable = await checkPlayable(file, 'audio');
  if (!playable.playable) {
    toast(playable.reason === 'not-media' ? m.recording_not_audio() : m.media_format_unsupported());
    return null;
  }
  return bytes;
}
