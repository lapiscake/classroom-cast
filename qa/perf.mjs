// Not part of the suite: memory and CPU of the main screen with many photos and marks (Retina, MacBook Air size).
//   ./qa/run.sh http://127.0.0.1:8791/ perf        N=40 photos, MARKS=150 strokes on the first one
// CPU = seconds used per scenario by the page's process and Chrome's GPU process; memory = their physical footprint in MB.
import { execFileSync } from 'child_process';
import { U, ok, wait, req, login, pptrCookie, upload, endSession } from './lib.mjs';
import { launch, newPage, click, until } from './ui.mjs';
const N = +(process.env.N || 40), MARKS = +(process.env.MARKS || 150);
const br = await launch(), ck = await login(), t = await newPage(br, 1440, 790); let sid, key;
const cdp = await br.target().createCDPSession();
const procs = async () => (await cdp.send('SystemInfo.getProcessInfo')).processInfo;
const foot = pid => { try { const o = execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8' }), m = o.match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/i); return +m[1] * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2].toUpperCase()]; } catch { return NaN; } };
const mem = async what => { const p = await procs(), sum = ty => Math.round(p.filter(x => x.type === ty).reduce((a, x) => a + (foot(x.id) || 0), 0)); console.log(`MEM  ${what.padEnd(34)} page ${sum('renderer')} MB   gpu ${sum('GPU')} MB`); };
const run = async (what, fn) => {
  const cpu = async () => { const p = await procs(), s = ty => p.filter(x => x.type === ty).reduce((a, x) => a + x.cpuTime, 0); return [s('renderer'), s('GPU')]; };
  await t.evaluate(() => { window.__long = 0; window.__max = 0; window.__po = window.__po || new PerformanceObserver(l => { for (const e of l.getEntries()) { window.__long++; window.__max = Math.max(window.__max, e.duration); } }); window.__po.observe({ type: 'longtask' }); });
  const a = await cpu(), t0 = Date.now(); await fn(); const b = await cpu(), l = await t.evaluate(() => [window.__long, Math.round(window.__max)]);
  console.log(`CPU  ${what.padEnd(34)} page ${(b[0] - a[0]).toFixed(2)} s   gpu ${(b[1] - a[1]).toFixed(2)} s   in ${((Date.now() - t0) / 1000).toFixed(1)} s   long tasks ${l[0]} (max ${l[1]} ms)`);
};
try {
  await t.setViewport({ width: 1440, height: 790, deviceScaleFactor: 2 });
  await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  ({ sid, hostKey: key } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }));
  await t.goto('about:blank'); const mk = await br.newPage(); let first;
  for (let i = 0; i < N; i++) {   // photo-like: gradients, text-like lines, some noise
    const b64 = await mk.evaluate(async i => { const c = document.createElement('canvas'); c.width = 2000; c.height = 1500; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 2000, 1500); g.addColorStop(0, `hsl(${i * 31},45%,82%)`); g.addColorStop(1, `hsl(${i * 31 + 60},35%,60%)`); x.fillStyle = g; x.fillRect(0, 0, 2000, 1500);
      for (let k = 0; k < 9000; k++) { x.fillStyle = `rgba(${k * 7 % 90},${k * 3 % 80},${k % 120},.5)`; x.fillRect(Math.random() * 2000, Math.random() * 1500, 3 + Math.random() * 30, 2 + Math.random() * 5); }
      const b = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .82))).arrayBuffer()); let s = ''; for (let k = 0; k < b.length; k += 8192) s += String.fromCharCode(...b.subarray(k, k + 8192)); return btoa(s); }, i);
    const buf = Buffer.from(b64, 'base64'); if (!i) console.log('photo', Math.round(buf.length / 1024), 'KB'); const r = await upload(sid, buf, { key, w: 2000, h: 1500 }); first = first || r.json.photo.id;
  }
  await mk.close();
  await t.goto(U + '/'); await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length > 0), 20000);
  await t.evaluate((sid, id, n) => { const l = []; for (let k = 0; k < n; k++) { const p = [], x = .1 + (k % 15) * .05, y = .08 + Math.floor(k / 15) * .08; for (let j = 0; j < 60; j++) p.push([+(x + j * .0008).toFixed(4), +(y + Math.sin(j / 4) * .015).toFixed(4)]); l.push({ id: 'kp' + k, item: id, t: k % 10 ? 'pen' : 'hl', c: k % 10 ? '#1f6fe0' : '#ffe14d', w: k % 10 ? .003 : .012, p, at: 1 }); } localStorage.setItem('cast.ink.' + sid, JSON.stringify({ [id]: l })); }, sid, first, MARKS);
  await t.goto('about:blank'); await wait(500);
  await t.goto(U + '/'); await run('open the session', async () => { await until(() => t.evaluate(n => document.querySelectorAll('#strip .thumb').length === n, N), 20000); await wait(4000); });
  await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); });
  await mem('opened');
  await run('idle 5 s', () => wait(5000));
  await run('scroll all thumbnails', async () => { for (let i = 0; i <= 40; i++) { await t.evaluate(f => { const s = document.getElementById('strip'); s.scrollLeft = f * s.scrollWidth; }, i / 40); await wait(100); } });
  await mem('thumbnails seen');
  await run('20 slides, one by one', async () => { await t.evaluate(() => document.querySelector('#strip .thumb').click()); await wait(400); for (let i = 0; i < 20; i++) { await t.keyboard.press('ArrowRight'); await wait(250); } });
  await mem('slides flipped');
  await run('grid view opened', async () => { await t.keyboard.press('g'); await wait(4000); }); await t.keyboard.press('g'); await wait(1000);
  await mem('grid closed');
  await t.evaluate(() => document.querySelector('#strip .thumb').click()); await wait(800); await t.keyboard.press('p'); await wait(300);
  const scribble = async n => { for (let s = 0; s < n; s++) { await t.mouse.move(420, 150 + s * 40); await t.mouse.down(); for (let i = 1; i <= 150; i++) { await t.mouse.move(420 + i * 4, 150 + s * 40 + Math.sin(i / 5) * 25); await wait(6); } await t.mouse.up(); await wait(100); } };
  await run(`draw 6 strokes over ${MARKS} marks`, () => scribble(6));
  await t.keyboard.press('v'); await run('zoom to 3x and pan', async () => { for (let i = 0; i < 6; i++) { await t.keyboard.press('+'); await wait(200); } await t.mouse.move(700, 350); await t.mouse.down(); for (let i = 0; i < 150; i++) { await t.mouse.move(700 + Math.sin(i / 10) * 200, 350 + Math.cos(i / 10) * 100); await wait(8); } await t.mouse.up(); });
  await t.keyboard.press('p'); await wait(200); await run('draw 6 strokes, zoomed', () => scribble(6)); await mem('zoomed, drawn on');
  await t.keyboard.press('0'); await t.keyboard.press('k'); await wait(300);
  await run('laser moving 4 s', async () => { for (let i = 0; i < 400; i++) { await t.mouse.move(700 + Math.sin(i / 12) * 250, 350 + Math.cos(i / 12) * 150); await wait(8); } });
  await run('laser resting 5 s', () => wait(5000));
  await t.keyboard.press('v'); await wait(800); await mem('end');
  ok(true, 'measured');
} catch (e) { ok(false, 'crashed: ' + e.stack); }
if (sid) await endSession(sid, key);
await br.close(); process.exit();
