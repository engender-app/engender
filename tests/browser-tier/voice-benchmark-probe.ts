/* Record 185 Hz through the real startTake() and decodeTake() path.
   Check measurement survives MediaRecorder, Opus in WebM and decode
   through OfflineAudioContext. Synthetic buffers cover DSP in Node.
   Check the stored pitch track and the live gauge's placement on
   the absolute 185 Hz axis. */

import { mount } from 'svelte';
import { analysePassage } from '../../src/lib/audio/benchmark.ts';
import { DEFAULT_PITCH_AXIS, axisFraction } from '../../src/lib/audio/bands.ts';
import { decodePitchTrack } from '../../src/lib/audio/track.ts';
import type { PitchFrame } from '../../src/lib/audio/pitch.ts';
import { VOWEL_GATE, passageGate, type QualityGate, type QualityReport } from '../../src/lib/audio/quality.ts';
import { captureChainOfStream, openMicrophone } from '../../src/lib/stores/voiceRecording.ts';
import { installFakeMicrophone } from '../fake-microphone.mjs';
import { ANALYSIS_SAMPLE_RATE, startTake } from '../../src/lib/stores/voiceBenchmark.ts';
import VoiceGauge from '../../src/lib/components/VoiceGauge.svelte';
import VoiceTake from '../../src/lib/components/VoiceTake.svelte';
import { publish } from '../probe-handshake.mjs';

/** The oscillator's own note. Everything the figure is checked against is
    derived from this rather than from a pixel measured once. */
const SIGNAL_HZ = 185;

/** Mounts the live gauge over frames that arrived from the microphone, and
    reads back what it drew. Static: the frames are already in hand, so
    nothing here depends on a poll landing during the assertion. */
function drawnFigure(frames: readonly PitchFrame[], report: QualityReport) {
  const target = document.createElement('div');
  document.body.append(target);
  mount(VoiceGauge, {
    target,
    props: {
      frames,
      report,
      targetSeconds: 1.5,
      label: 'probe',
      advice: [],
      comfort: { lowHz: 200, highHz: 230 },
      language: 'en' as const
    }
  });

  const traces = [...target.querySelectorAll('[data-pitch-trace]')];
  /* Every y the trace was drawn at, in the figure's own 0-to-100 box. The
     claim is that they sit where the axis puts 185 Hz, which is what makes
     this an absolute axis rather than a relative one. */
  const ys = traces.flatMap((trace) =>
    (trace.getAttribute('points') ?? '')
      .split(' ')
      .filter(Boolean)
      .map((pair) => Number(pair.split(',')[1]))
  );

  return {
    traceRuns: traces.length,
    tracePoints: ys.length,
    traceMeanY: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : null,
    expectedY: (1 - axisFraction(SIGNAL_HZ, DEFAULT_PITCH_AXIS)) * 100,
    populationBands: target.querySelectorAll('[data-pitch-band], [data-pitch-middle], [data-pitch-source], [data-pitch-caveat]').length,
    comfortMarks: target.querySelectorAll('[data-pitch-comfort] line').length,
  };
}

const NAME = 'voice-benchmark-probe';
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Holds the main thread, the way a garbage collection or a heavy render
    does on a phone, so the gauge's next poll arrives late. */
function stallMainThread(ms: number) {
  const until = performance.now() + ms;
  while (performance.now() < until);
}

async function take(kind: 'steady' | 'loud' | 'wobble', seconds: number, gate: QualityGate, stallMs = 0) {
  const microphone = installFakeMicrophone(kind);
  const session = await startTake(gate);
  if (typeof session === 'string') throw new Error(`the microphone refused: ${session}`);
  if (session === null) throw new Error('the take was cancelled with no signal passed');

  // Half-second steps, each ending in the stall when there is one, so the
  // take keeps its length either way.
  for (let step = 0; step < seconds * 2; step++) {
    await delay(500 - stallMs);
    stallMainThread(stallMs);
  }
  const live = session.read();
  const frames = session.recentFrames(200);
  const finished = await session.finish();
  microphone.stop();
  if (!finished) throw new Error('nothing was captured');

  return { live, frames, liveFrames: frames.length, captureChain: session.captureChain, ...finished };
}

/** A finished benchmark, drawn from its stored track and then from none.
    The second case is every benchmark taken before schema v58: the frames
    were summarized and dropped, so the screen has to say so rather than
    draw a field with no trace, which would read as a take that
    had no voice in it. */
function drawnTake(pitchTrack: string | null) {
  const target = document.createElement('div');
  document.body.append(target);
  mount(VoiceTake, {
    target,
    props: { pitchTrack, medianHz: SIGNAL_HZ, p10Hz: 176, p90Hz: 194, language: 'en' as const }
  });

  return {
    traceRuns: target.querySelectorAll('[data-pitch-trace]').length,
    hasMedian: target.querySelectorAll('[data-pitch-median]').length,
    spanEdges: target.querySelectorAll('[data-pitch-span]').length,
    saysNoTrack: target.querySelectorAll('[data-vb-no-track]').length,
    marksText: target.querySelector('[data-vb-take-marks]')?.textContent?.trim() ?? ''
  };
}

/** The two ways this app opens a microphone, described rather than
    recorded.

    Against Chromium's own fake device, not the oscillator the takes above
    use: a stream synthesized out of a `MediaStreamAudioDestinationNode`
    has no capture settings to report, and what is being proved here is
    that the three flags are read back off a real track rather than
    restated from the constraints that were asked for. A device that
    refuses the unprocessed request and opens anyway is ADR-0061's whole
    case, and this is the only tier where `getSettings()` exists at all.

    Nothing is recorded: each stream is opened, described and stopped. It
    runs before the first take, because `installFakeMicrophone` replaces
    `getUserMedia` for the rest of the page's life and the oscillator it
    hands back has no capture settings of its own. */
async function openedChains() {
  const chains: Record<'unprocessed' | 'processed', string> = { unprocessed: '', processed: '' };
  for (const unprocessed of [true, false]) {
    const stream = await openMicrophone(unprocessed);
    if (typeof stream === 'string') throw new Error(`the microphone refused: ${stream}`);
    chains[unprocessed ? 'unprocessed' : 'processed'] = await captureChainOfStream(stream);
    for (const open of stream.getTracks()) open.stop();
  }
  return chains;
}

async function run() {
  // First, while the real getUserMedia is still in place (see openedChains).
  const chains = await openedChains();

  /* A steady take, long enough to clear the gate's reading floor twice over.
     The word count is the oscillator's own rather than a whole passage's:
     the floor scales with it, so 20 English words asks for 1.66s
     of voice and four seconds of tone answers it with room to spare, where
     a hundred words would ask for more than the take is long. */
  const PROBE_WORDS = 20;
  /* Stalled every half second for longer than the gap between two polls:
     the gauge has to pick up the audio that arrived meanwhile rather than
     join the two sides of each gap, or it calls this clean tone noisy. */
  const steady = await take('steady', 4, passageGate(PROBE_WORDS, 'en'), 200);
  const analysed = analysePassage(steady.samples, ANALYSIS_SAMPLE_RATE, PROBE_WORDS, 'en');

  const loud = await take('loud', 2, VOWEL_GATE);

  /* The figure, over the frames the live gauge actually saw. */
  const figure = drawnFigure(steady.frames, steady.live);

  /* The stored track, decoded back the way the screen decodes it. */
  const stored = decodePitchTrack(analysed.pitchTrack);
  const storedVoiced = (stored ?? []).filter((frame) => frame.hz !== null);

  return {
    /* What a benchmark writes down about the equipment, and what the same
       microphone looks like under the browser's processing. */
    captureChain: steady.captureChain,
    openedChains: chains,
    figure,
    take: drawnTake(analysed.pitchTrack),
    takeWithoutTrack: drawnTake(null),
    storedPoints: stored?.length ?? 0,
    storedVoicedPoints: storedVoiced.length,
    storedSpanSeconds: stored?.length ? stored[stored.length - 1].atSeconds : 0,
    storedWorstHzError: storedVoiced.length
      ? Math.max(...storedVoiced.map((frame) => Math.abs((frame.hz as number) - SIGNAL_HZ)))
      : null,
    sampleRate: ANALYSIS_SAMPLE_RATE,
    // The decode's own answer about what it produced.
    decodedSeconds: steady.samples.length / ANALYSIS_SAMPLE_RATE,
    storedBytes: steady.bytes.length,
    // What the stored take measures after the codec round trip.
    medianHz: analysed.figures?.f0MedianHz ?? null,
    semitoneSd: analysed.figures?.semitoneSd ?? null,
    passageFailed: analysed.quality.failed,
    // The live gauge saw the same take arrive frame by frame.
    liveFrames: steady.liveFrames,
    liveVoicedSeconds: steady.live.longestVoicedSeconds,
    liveFailedWhileSteady: steady.live.failed,
    // And a take at full scale is caught rather than stored.
    loudPeak: loud.live.peak,
    loudFailed: loud.live.failed
  };
}

run().then(
  (result) => publish(NAME, result),
  (error) => publish(NAME, { error: String(error?.message ?? error) })
);
