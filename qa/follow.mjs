// v1.8 class viewing: follow the teacher's zoom / scroll, look around, back to follow, next page, late joiner, compare, laser.
import { U, ok, wait, req, api, login, pptrCookie, upload, endSession, sock } from './lib.mjs';
import { launch, newPage, click, until, shot } from './ui.mjs';
const br = await launch();
try {
  const ck = await login(), t = await newPage(br, 1280, 800), c = await newPage(br, 390, 780);
  await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(600); await click(t, 'Start session', /^start session$/i);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }), key = my.hostKey, sid = my.sid;
  const mk = col => t.evaluate(async col => { const k = document.createElement('canvas'); k.width = 1000; k.height = 1400; const x = k.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 1400);
    x.fillStyle = col; x.font = '40px sans-serif'; for (let i = 0; i < 12; i++) x.fillText('Question ' + (i + 1), 80, 100 + i * 110);
    const b = new Uint8Array(await (await new Promise(r => k.toBlob(r, 'image/jpeg'))).arrayBuffer()); let s = ''; for (const v of b) s += String.fromCharCode(v); return btoa(s); }, col);
  for (const col of ['#a02020', '#2040a0']) await upload(sid, Buffer.from(await mk(col), 'base64'), { key, w: 1000, h: 1400 });
  await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 2));
  await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); }); await wait(300);
  await click(t, 'More', /^more$/i); await wait(200); await click(t, 'Let class watch', /^let class watch/i); await wait(500); await t.click('#watchDone');
  const w = (await req(api(sid), { key })).json.watch, link = `${U}/v#${sid}.${w.key}`;
  await c.goto(link);
  // region of the item visible in the first pane, from real layout: [x0,y0,x1,y1] + centre
  const reg = (p, sel) => p.evaluate(sel => { const f = document.querySelector(sel + ' .frame'), i = f?.getBoundingClientRect(), s = document.querySelector(sel)?.getBoundingClientRect(); if (!i?.width) return null;
    const v = [(s.left - i.left) / i.width, (s.top - i.top) / i.height, (s.right - i.left) / i.width, (s.bottom - i.top) / i.height].map(n => Math.min(1, Math.max(0, n)));
    return { v, cx: (v[0] + v[2]) / 2, cy: (v[1] + v[3]) / 2, free: document.body.classList.contains('free'), n: document.querySelectorAll('.frame').length, z: i.width * i.height / (s.width * s.height) }; }, sel);
  const T = () => reg(t, '#paneA'), C = () => reg(c, '#stage > div');
  const covers = (a, b) => a && b && a.v[0] <= b.v[0] + .02 && a.v[1] <= b.v[1] + .02 && a.v[2] >= b.v[2] - .02 && a.v[3] >= b.v[3] - .02;
  const full = r => r && r.v[0] < .01 && r.v[1] < .01 && r.v[2] > .99 && r.v[3] > .99;
  const same = () => until(async () => { const a = await T(), b = await C(); return !full(a) && covers(b, a) && !full(b) && b; }, 5000);
  ok(!!(await until(async () => full(await C()))), 'teacher at Fit: viewer shows the whole page');
  // full width of the page: a phone held upright shows the whole page, with the rest dimmed
  const zoom = async n => { await t.keyboard.down('Control'); for (let i = 0; i < n; i++) await t.mouse.wheel({ deltaY: -100 }); await t.keyboard.up('Control'); await wait(500); };
  const spot = p => p.evaluate(() => { const e = document.querySelector('.spot'); if (!e || e.hidden) return null; const f = document.querySelector('.frame').getBoundingClientRect(), r = e.getBoundingClientRect(); return [(r.left - f.left) / f.width, (r.top - f.top) / f.height, (r.right - f.left) / f.width, (r.bottom - f.top) / f.height]; });
  const spotOk = () => until(async () => { const a = await T(), s = await spot(c); return s && s.every((n, i) => Math.abs(n - a.v[i]) < .02); }, 4000);
  await t.mouse.move(640, 150); await zoom(6);
  ok(!!(await spotOk()), 'full-width zoom on a phone: the teacher\'s part is marked, the rest dimmed'); await shot(c, 'follow-spot');
  await t.keyboard.press('r'); await wait(500); await t.mouse.move(640, 150); await zoom(5); ok(!!(await spotOk()), 'also right on a rotated page');
  for (let i = 0; i < 3; i++) { await t.keyboard.press('r'); await wait(150); } await wait(500);
  // closer than the page is wide
  await t.mouse.move(400, 150); await zoom(11);
  const z1 = await same(); ok(!!z1 && !z1.free && z1.cy < .45, 'viewer follows the zoom: sees all the teacher sees ' + JSON.stringify(z1?.v.map(n => +n.toFixed(2)))); await shot(t, 'follow-teacher'); await shot(c, 'follow-viewer');
  for (let i = 0; i < 5; i++) { await t.mouse.move(640, 600); await t.mouse.down(); await t.mouse.move(640, 90, { steps: 6 }); await t.mouse.up(); await wait(120); } await wait(400);
  const z2 = await same(); ok(!!z2 && z2.cy > z1.cy + .05, 'and follows scrolling');
  ok(await c.evaluate(() => document.getElementById('follow').hidden && getComputedStyle(document.querySelector('.minimap')).display === 'none'), 'no button or minimap while following');
  // a plain tap keeps following
  await c.mouse.click(200, 300); await wait(400); ok(!(await C()).free, 'a tap does not stop following');
  // look around
  await c.mouse.move(200, 300); await c.mouse.down(); await c.mouse.move(200, 450, { steps: 6 }); await c.mouse.up(); await wait(300);
  const f1 = await C(); ok(f1.free && f1.cy < z2.cy - .02, 'dragging looks around'); ok(!(await spot(c)), 'nothing is dimmed while looking around'); ok(await c.evaluate(() => document.getElementById('follow').getBoundingClientRect().width > 0), '"Follow teacher" button shows'); await shot(c, 'follow-free');
  await t.mouse.move(640, 400); await t.mouse.down(); await t.mouse.move(640, 330, { steps: 4 }); await t.mouse.up(); await wait(600);
  ok(Math.abs((await C()).cy - f1.cy) < .01, 'teacher scrolling does not move a student who looks around');
  await c.click('#follow'); await wait(400); const z3 = await same(); ok(!!z3 && !z3.free, 'the button goes back to the teacher\'s view');
  // late joiner and rotation of the device
  const d = await newPage(br, 1024, 768); await d.goto(link); ok(!!(await until(async () => { const b = await reg(d, '#stage > div'); return !full(b) && covers(b, await T()); })), 'a late joiner opens at the teacher\'s zoom');
  await c.setViewport({ width: 780, height: 390 }); await wait(600); ok(!!(await same()) && !(await C()).free, 'turning the device keeps following'); await c.setViewport({ width: 390, height: 780 }); await wait(400);
  // next page → follow again
  await c.mouse.move(200, 400); await c.mouse.down(); await c.mouse.move(200, 520, { steps: 5 }); await c.mouse.up(); ok((await C()).free, 'looking around again');
  await t.keyboard.press('ArrowLeft'); ok(!!(await until(async () => { const b = await C(); return b && !b.free && full(b); })), 'next page: following again, whole page');
  // laser
  const dot = () => c.evaluate(() => { const k = document.querySelector('canvas.laser'); if (!k || !k.width) return null; const g = k.getContext('2d').getImageData(0, 0, k.width, k.height).data; let n = 0, x = 0, y = 0;
    for (let i = 0; i < g.length; i += 4) if (g[i + 3] > 200 && g[i] > 200 && g[i + 1] < 90) { n++; x += (i / 4) % k.width; y += Math.floor(i / 4 / k.width); }
    if (!n) return null; const f = document.querySelector('.frame').getBoundingClientRect(), s = k.getBoundingClientRect(), q = s.width / k.width; return { u: (x / n * q + s.left - f.left) / f.width, v: (y / n * q + s.top - f.top) / f.height }; });
  const point = async (u, v) => { const [x, y] = await t.evaluate((u, v) => { const f = document.querySelector('#paneA .frame').getBoundingClientRect(); return [f.left + u * f.width, f.top + v * f.height]; }, u, v); await t.mouse.move(x, y, { steps: 5 }); };
  await t.keyboard.press('k'); await point(.3, .3); await point(.4, .6); await wait(900);
  const near = (p, u, v) => p && Math.abs(p.u - u) < .03 && Math.abs(p.v - v) < .03;
  let p = await dot(); ok(near(p, .4, .6), 'laser dot at the same spot ' + JSON.stringify(p)); await shot(c, 'follow-laser');
  await wait(5600); ok(near(await dot(), .4, .6), 'a resting laser stays');
  await t.keyboard.press('v'); await wait(1000); ok(!(await dot()), 'and goes when the laser is put away');
  await t.keyboard.press('r'); await wait(500); await t.keyboard.press('k'); await point(.25, .7); await wait(900); p = await dot(); ok(near(p, .25, .7), 'laser is right on a rotated page ' + JSON.stringify(p)); await t.keyboard.press('v');
  // compare
  await t.keyboard.press('c'); await wait(200); await t.evaluate(() => document.querySelectorAll('#strip .thumb')[1].click()); await until(async () => (await C())?.n === 2);
  await t.mouse.move(200, 250); await t.keyboard.down('Control'); for (let i = 0; i < 5; i++) await t.mouse.wheel({ deltaY: -100 }); await t.keyboard.up('Control'); await wait(700);
  const two = await Promise.all([1, 2].map(n => reg(c, `#stage > div:nth-child(${n})`))); ok(two[0].z > two[1].z * 2 && full(two[1]), 'Compare: each side follows on its own');
  // relay rules
  const v = sock(sid, { role: 'viewer', key: w.key }); await v.next('watching'); await wait(500); v.msgs.length = 0;
  v.send({ t: 'cam', by: w.by, id: 'x', v: null }); v.send({ t: 'laser', by: w.by, id: 'x', pts: [[0, 0]] });
  const h = sock(sid, { role: 'host', key }); await h.next('state'); h.send({ t: 'cam', by: 'other-screen-99', id: 'x', v: null }); h.send({ t: 'cam', by: w.by, id: 'x', v: ['a', 0, 1, 1] }); h.send({ t: 'laser', by: w.by, id: 'x', pts: 'zz' }); await wait(500);
  ok(!v.msgs.some(m => ['cam', 'laser'].includes(m.t) && m.id === 'x'), 'viewers, other screens and malformed messages are not relayed');
  await endSession(sid, key);
} catch (e) { ok(false, 'crashed: ' + e.message); }
await br.close(); process.exit();
process.exit();
