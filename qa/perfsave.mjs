// Not part of the suite: what Save and storing marks cost. ./qa/run.sh <url> perfsave      N=40 photos (half of them marked)
import { execFileSync } from 'child_process';
import { U, ok, wait, req, login, pptrCookie, upload, endSession } from './lib.mjs';
import { launch, newPage, click, until } from './ui.mjs';
const N = +(process.env.N || 40), br = await launch(), ck = await login(), t = await newPage(br, 1440, 790); let sid, key;
try {
  await t.evaluateOnNewDocument(() => { const o = Storage.prototype.setItem, j = JSON.stringify; window.__c = { n: 0, bytes: 0, ms: 0 }; Storage.prototype.setItem = function (k, v) { const a = performance.now(); o.call(this, k, v); window.__c.ms += performance.now() - a; window.__c.n++; window.__c.bytes += v.length; };
    JSON.stringify = function (...a) { const s = performance.now(), r = j.apply(this, a); window.__c.ms += performance.now() - s; return r; };
    const u = URL.createObjectURL; URL.createObjectURL = b => { if (b.type === 'application/zip') window.__zip = b.size; return u.call(URL, b); };
    window.__max = 0; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__max = Math.max(window.__max, e.duration); }).observe({ type: 'longtask' }); });
  await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  ({ sid, hostKey: key } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }));
  const mk = await br.newPage(), b64 = await mk.evaluate(async () => { const c = document.createElement('canvas'); c.width = 2000; c.height = 1500; const x = c.getContext('2d'); x.fillStyle = '#ddd'; x.fillRect(0, 0, 2000, 1500); for (let k = 0; k < 9000; k++) { x.fillStyle = `rgba(${k * 7 % 90},${k * 3 % 80},${k % 120},.5)`; x.fillRect(Math.random() * 2000, Math.random() * 1500, 3 + Math.random() * 30, 2 + Math.random() * 5); }
    const b = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', .85))).arrayBuffer()); let s = ''; for (let k = 0; k < b.length; k += 8192) s += String.fromCharCode(...b.subarray(k, k + 8192)); return btoa(s); }); await mk.close();
  const buf = Buffer.from(b64, 'base64'), ids = []; for (let i = 0; i < N; i++) ids.push((await upload(sid, buf, { key, w: 2000, h: 1500 })).json.photo.id);
  await until(() => t.evaluate(() => !!localStorage.getItem('cast.host'))); await t.goto(U + '/favicon.svg');
  await t.evaluate((sid, ids) => { const o = {}; for (const id of ids) o[id] = Array.from({ length: 80 }, (_, k) => ({ id: 'k' + id + k, item: id, t: 'pen', c: '#1f6fe0', w: .003, at: 1, p: Array.from({ length: 40 }, (_, j) => [+(.05 + (k % 10) * .09 + j * .0015).toFixed(4), +(.06 + Math.floor(k / 10) * .1 + Math.sin(j / 4) * .015).toFixed(4)]) })); localStorage.setItem('cast.ink.' + sid, JSON.stringify(o)); }, sid, ids.slice(0, N / 2));
  await t.goto(U + '/'); await until(() => t.evaluate(n => document.querySelectorAll('#strip .thumb').length === n, N), 20000); await wait(4000); await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); });
  await t.keyboard.press('p'); await wait(300); await t.evaluate(() => { window.__c = { n: 0, bytes: 0, ms: 0 }; });
  for (let s = 0; s < 12; s++) { await t.mouse.move(500, 120 + s * 35); await t.mouse.down(); await t.mouse.move(700, 130 + s * 35, { steps: 8 }); await t.mouse.up(); await wait(60); } await wait(500);
  const c = await t.evaluate(() => window.__c); console.log(`MARKS photo ${Math.round(buf.length / 1024)} KB; 12 quick strokes, ${N * 40} marks in the session: ${c.n} writes, ${(c.bytes / 1e6).toFixed(1)} MB, ${c.ms.toFixed(0)} ms`);
  const cdp = await br.target().createCDPSession(), foot = async () => { const p = (await cdp.send('SystemInfo.getProcessInfo')).processInfo.filter(x => x.type === 'renderer'); return Math.max(...p.map(x => { try { const m = execFileSync('footprint', ['-p', String(x.id)], { encoding: 'utf8' }).match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/i); return +m[1] * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2].toUpperCase()]; } catch { return 0; } })); };
  await t.keyboard.press('v'); await wait(500); const base = await foot(); let peak = base; await t.evaluate(() => { window.__max = 0; }); await t.keyboard.press('s'); await t.waitForSelector('#saveDlg[open]'); const t0 = Date.now(); await t.click('#savePics');
  while (!(await t.evaluate(() => window.__zip)) && Date.now() - t0 < 90e3) peak = Math.max(peak, await foot()); peak = Math.max(peak, await foot());
  const [z, m] = await t.evaluate(() => [window.__zip, window.__max]); console.log(`SAVE  ${(z / 1e6).toFixed(0)} MB file in ${((Date.now() - t0) / 1000).toFixed(1)} s; page memory ${Math.round(base)} → peak ${Math.round(peak)} MB; longest freeze ${Math.round(m)} ms`);
  ok(z > 1e6, 'measured');
} catch (e) { ok(false, 'crashed: ' + e.stack); }
if (sid) await endSession(sid, key);
await br.close(); process.exit();
