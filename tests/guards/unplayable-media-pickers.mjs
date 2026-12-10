/* A picked voice or video file is kept only if a media element can read a
   finite duration above zero from it. Hostile files from the break test (a
   text file named .mp4, a 0-byte .mp3, a PNG named .mp3) must be refused
   with the existing toast, and a real recording must still come through.

   The real recordings are made in the page (a WAV by hand, a WebM from a
   canvas through MediaRecorder, whose header carries no length).

   Run node tests/guards/unplayable-media-pickers.mjs against the dev server. */
import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { createServer } from 'vite';
import { launchChromium } from '../browser-harness.mjs';

const server = await createServer({ server: { port: 0, fs: { allow: [process.cwd(), realpathSync('node_modules')] } } });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const hostile = {
  'text.mp4': Buffer.from('hello world\n'),
  'zero.mp3': Buffer.alloc(0),
  'img.mp3': PNG,
  // A real MP4 signature with nothing decodable behind it: a container the
  // browser cannot play gets the format message, not "not a video".
  'broken.mp4': Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64, 7)])
};

/** Runs the real picker with one file handed to the input the picker opens.
    `make` names a recording built in the page (wav or webm). */
function pick(kind, name, type, bytes, make) {
  return page.evaluate(async ({ kind, name, type, bytes, make }) => {
    const { toasts } = await import('/src/lib/stores/toasts.svelte.ts');
    toasts.length = 0;
    const makers = {
      wav: async () => {
const rate = 8000, n = rate, pcm = new DataView(new ArrayBuffer(44 + n * 2));
  const tag = (at, t) => [...t].forEach((c, i) => pcm.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF'); pcm.setUint32(4, 36 + n * 2, true); tag(8, 'WAVEfmt ');
  pcm.setUint32(16, 16, true); pcm.setUint16(20, 1, true); pcm.setUint16(22, 1, true);
  pcm.setUint32(24, rate, true); pcm.setUint32(28, rate * 2, true); pcm.setUint16(32, 2, true);
  pcm.setUint16(34, 16, true); tag(36, 'data'); pcm.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) pcm.setInt16(44 + i * 2, Math.sin(i / 10) * 8000, true);
  return new Uint8Array(pcm.buffer);
      },
      webm: async () => {
const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 48;
  const ctx = canvas.getContext('2d'); const chunks = [];
  const recorder = new MediaRecorder(canvas.captureStream(10), { mimeType: 'video/webm' });
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const stopped = new Promise((r) => (recorder.onstop = r));
  recorder.start();
  for (let i = 0; i < 20; i++) { ctx.fillStyle = 'hsl(' + i * 18 + ' 80% 50%)'; ctx.fillRect(0, 0, 64, 48); await new Promise((r) => setTimeout(r, 100)); }
  recorder.stop(); await stopped;
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
      }
    };
    const data = make ? await makers[make]() : new Uint8Array(bytes);
    const original = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      const transfer = new DataTransfer();
      transfer.items.add(new File([data], name, { type }));
      this.files = transfer.files;
      queueMicrotask(() => this.dispatchEvent(new Event('change')));
    };
    try {
      const store = await import(kind === 'audio' ? '/src/lib/stores/voiceRecording.ts' : '/src/lib/stores/videoRecording.ts');
      const result = await (kind === 'audio' ? store.pickRecording() : store.takeVideo('file'));
      return { kept: result ? result.length : null, toast: toasts.map((t) => t.message) };
    } finally {
      HTMLInputElement.prototype.click = original;
    }
  }, { kind, name, type, bytes: [...(bytes ?? [])], make });
}


try {
  await page.goto(base, { waitUntil: 'networkidle' });
  const cases = [
    ['video', 'text.mp4', 'video/mp4', hostile['text.mp4'], null, false],
    ['video', 'broken.mp4', 'video/mp4', hostile['broken.mp4'], null, false, /play that file/],
    ['audio', 'zero.mp3', 'audio/mpeg', hostile['zero.mp3'], null, false],
    ['audio', 'img.mp3', 'audio/mpeg', hostile['img.mp3'], null, false],
    ['audio', 'voice.wav', 'audio/wav', null, 'wav', true],
    ['video', 'note.webm', 'video/webm', null, 'webm', true]
  ];
  for (const [kind, name, type, bytes, make, ok, message] of cases) {
    const got = await pick(kind, name, type, bytes, make);
    console.log(name, JSON.stringify(got));
    if (ok) {
      assert.ok(got.kept > 0, `${name} is a real recording and is kept`);
      assert.equal(got.toast.length, 0, `${name} raises no toast`);
    } else {
      assert.equal(got.kept, null, `${name} is refused`);
      assert.equal(got.toast.length, 1, `${name} raises exactly one refusal toast`);
      if (message) assert.match(got.toast[0], message, `${name} says the format is the problem`);
      else assert.doesNotMatch(got.toast[0], /play that file/, `${name} is not a format problem`);
    }
  }
  assert.deepEqual(errors, []);
  console.log('unplayable-media-pickers ok');
} finally {
  await browser.close();
  await server.close();
}
