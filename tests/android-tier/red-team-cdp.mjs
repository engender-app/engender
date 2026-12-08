/* One-shot CDP evaluate against the .test app's WebView on an emulator.

   node tests/android-tier/red-team-cdp.mjs emulator-5584 'return location.pathname'
   node tests/android-tier/red-team-cdp.mjs emulator-5584 --shot /abs/out.png

   Refuses any serial that is not an emulator and attaches only to the
   dev.engender.app.test process, never the real app id. The expression body
   runs inside an async function, so use `return`. */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const [serial, ...rest] = process.argv.slice(2);
if (!/^emulator-\d+$/.test(serial ?? '')) throw new Error('Pass an emulator serial');
const PKG = 'dev.engender.app.test';
const PORT = Number(process.env.CDP_PORT ?? 9444);
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], { encoding: 'utf8' });

const pid = adb('shell', 'pidof', PKG).trim().split(/\s+/)[0];
if (!pid) throw new Error('app not running');
adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
const list = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json());
const target = list.find((t) => t.type === 'page' && t.url.startsWith('http'));
if (!target) throw new Error('no page target: ' + JSON.stringify(list.map((t) => t.url)));

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let n = 0;
const waiting = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const w = waiting.get(m.id);
  if (!w) return;
  waiting.delete(m.id);
  m.error ? w.rej(new Error(JSON.stringify(m.error))) : w.res(m.result);
};
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++n;
    const t = setTimeout(() => rej(new Error('timeout ' + method)), 60000);
    waiting.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

if (rest[0] === '--shot') {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(rest[1], Buffer.from(shot.data, 'base64'));
  console.log('wrote', rest[1]);
} else {
  const r = await send('Runtime.evaluate', {
    expression: `(async () => { ${rest.join(' ')} })()`,
    awaitPromise: true,
    returnByValue: true
  });
  if (r.exceptionDetails) console.log('THREW', r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails));
  else console.log(JSON.stringify(r.result.value));
}
ws.close();
