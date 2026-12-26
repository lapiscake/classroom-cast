// v1.14.4: the stroke being drawn is added piece by piece. Just before the pen is lifted it must look like the full redraw just after. Also: thumbnails are small copies, empty ink layers take no memory, a resting laser stays, the grid gives its canvases back.
import { U, ok, wait, req, login, pptrCookie, upload, jpeg, endSession } from './lib.mjs';
import { launch, newPage, click, until, shot, advanced } from './ui.mjs';
const br = await launch(), ck = await login(), t = await newPage(br, 1280, 800); let sid, key;
try {
  await advanced(t); await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  ({ sid, hostKey: key } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }));
  const big = Buffer.from(await t.evaluate(async () => { const c = document.createElement('canvas'); c.width = 2000; c.height = 1500; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 2000, 1500); x.fillStyle = '#3c3'; x.fillRect(0, 0, 1000, 1500); return c.toDataURL('image/jpeg', .8).split(',')[1]; }), 'base64');
  await upload(sid, big, { key, w: 2000, h: 1500 }); await upload(sid, jpeg(4000, 'L'), { key });
  await until(() => t.evaluate(() => [...document.querySelectorAll('#strip .thumb img')].filter(i => i.naturalWidth).length === 2));
  await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); document.querySelector('#strip .thumb').click(); }); await wait(500);
  const th = await t.evaluate(() => [...document.querySelectorAll('#strip .thumb img')].map(i => i.naturalWidth)); ok(th[0] === 480 && th[1] === 64, 'thumbnails are small copies, tiny pictures stay as they are ' + th);
  const size = () => t.evaluate(() => [...document.querySelectorAll('#paneA .frame canvas')].map(c => c.width)); ok((await size()).every(w => w === 0), 'no marks: ink layers take no memory');
  const grab = i => t.evaluate(i => { const c = document.querySelectorAll('#paneA .frame canvas')[i]; if (!c.width) return 0; window.snap = window.snap || []; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; window.snap.push(d); return d.some(v => v) ? 1 : 0; }, i);
  const diff = () => t.evaluate(() => { const [a, b] = window.snap.splice(0); let far = 0, ink = 0; for (let i = 3; i < a.length; i += 4) { if (b[i]) ink++; if (Math.abs(a[i] - b[i]) > 90) far++; } return { far, ink }; });
  for (const [k, what, layer] of [['p', 'pen', 1], ['h', 'highlighter', 0], ['a', 'arrow', 1], ['e', 'ellipse', 1], ['Shift+R', 'rectangle', 1], ['h', 'highlighter over highlighter', 0], ['p', 'pen over all', 1]]) {
    await t.keyboard.press('v'); if (k === 'Shift+R') { await t.keyboard.down('Shift'); await t.keyboard.press('R'); await t.keyboard.up('Shift'); } else await t.keyboard.press(k); await wait(150);
    await t.mouse.move(480, 200); await t.mouse.down(); for (let i = 1; i <= 60; i++) { await t.mouse.move(480 + Math.sin(i / 9) * 150 + i * 2, 200 + i * 5 - (i > 40 ? (i - 40) * 8 : 0)); await wait(8); } await wait(120);
    const had = await grab(layer); await t.mouse.up(); await wait(200); await grab(layer); const d = await diff(); ok(had && d.ink > 500 && d.far <= d.ink * .005, `${what}: same while drawing as when finished ` + JSON.stringify(d));
  }
  await shot(t, 'live-marks');
  await t.keyboard.press('v'); await t.keyboard.press('k'); await t.mouse.move(600, 300); await t.mouse.move(640, 340, { steps: 8 }); await wait(1500);
  const lz = () => t.evaluate(() => { const c = document.querySelector('#paneA canvas.laser'); if (!c.width) return 0; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
  ok(await lz() > 100, 'a resting laser stays'); await shot(t, 'live-laser'); await t.keyboard.press('v'); await wait(900); ok(await lz() === 0, 'and is gone when put away');
  await t.keyboard.press('g'); await wait(700); ok(await t.evaluate(() => { const c = document.querySelector('#gridList canvas'); return c && c.getContext('2d').getImageData(200, 135, 1, 1).data[3] > 0; }), 'grid tiles are painted'); await shot(t, 'live-grid');
  await t.keyboard.press('g'); await wait(200); ok(await t.evaluate(() => !document.querySelector('#gridList canvas')), 'closed grid keeps no canvases');
  await t.keyboard.press('g'); await wait(500); ok(await t.evaluate(() => document.querySelectorAll('#gridList canvas').length === 2), 'and opens again');
} catch (e) { ok(false, 'crashed: ' + e.message); }
if (sid) await endSession(sid, key);
await br.close(); process.exit();
