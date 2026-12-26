// v1.7 class viewing: watch code/key API, what a viewer may and may not do, relay, a class of 35, and the UI end to end
// (code entry, QR link, page change, ink, undo, rotate, blank, board, compare, reload on both sides, second screen, stop, session end).
import { U, ok, wait, req, api, login, pptrCookie, newTeacher, upload, jpeg, sock, device, endSession, photoAction } from './lib.mjs';
import { launch, newPage, click, until, shot, bodyHas } from './ui.mjs';

const BY = 'screen-one-1234', watch = (s, body, key = s.hostKey) => req(api(s.sid, '/watch'), { key, json: body });
const pic = (s, id, k) => req(api(s.sid, '/photos/' + id), { headers: { authorization: 'Watch ' + k } });
const viewer = (s, key) => sock(s.sid, { role: 'viewer', key });
const br = await launch();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message); } };

await section('api', async () => {
  const s = await newTeacher(), other = await newTeacher();
  const p1 = (await upload(s.sid, jpeg(5000), { key: s.hostKey })).json.photo, p2 = (await upload(s.sid, jpeg(6000), { key: s.hostKey })).json.photo;
  const stud = await device(s.sid, s.hostKey, 'student'), inb = (await upload(s.sid, jpeg(5000), { dev: stud })).json.photo;
  const h = sock(s.sid, { role: 'host', key: s.hostKey }); await h.ready;
  const st = await h.next('state'); ok(st.watch && st.watch.on === false && !st.watch.key, 'off by default');
  ok((await req(api(s.sid, '/watch'), { json: { on: true, by: BY } })).status === 403, 'only the host can turn it on');
  ok((await watch(s, { on: true, by: BY }, other.hostKey)).status === 403, 'another teacher\'s key → 403');
  ok((await watch(s, { on: true })).status === 400, 'missing screen id → 400');
  const [a, b] = await Promise.all([watch(s, { on: true, by: BY }), watch(s, { on: true, by: BY })]);
  const w = a.json; ok(a.status === 200 && /^\d{6}$/.test(w.code) && w.key.length === 43 && b.json.code === w.code, 'two quick starts give one code');
  ok(w.code !== s.code, 'watch code differs from the join code');
  const look = await req('/api/watch/' + w.code); ok(look.json?.sid === s.sid && look.json.key === w.key && !look.json.hostKey, 'code → sid + viewer key');
  ok((await req('/api/watch/' + s.code)).status === 404 && (await req('/api/join/' + w.code)).status === 404, 'join and watch codes do not mix');
  ok((await req('/api/watch/' + w.code, { headers: { origin: 'https://evil.example' } })).status === 403, 'cross-site lookup → 403');
  // relay
  const v = viewer(s, w.key); await v.ready; ok(!!(await v.next('watching')), 'viewer connects with the key');
  const vn = await h.next(m => m.t === 'viewers' && m.id); ok(vn?.n === 1, 'host is told: 1 watching');
  ok((await pic(s, p1.id, w.key)).status === 403, 'photo not on screen → 403');
  h.send({ t: 'view', by: BY, blank: false, items: [{ id: p1.id, r: 90 }] });
  const vw = await v.next('view'); ok(vw && vw.items.length === 1 && vw.items[0].r === 90 && Object.keys(vw.items[0]).join() === 'id,r', 'viewer gets the item and rotation, no names');
  const g = await pic(s, p1.id, w.key); ok(g.status === 200 && g.buf[0] === 0xff, 'photo on screen loads');
  ok((await pic(s, p2.id, w.key)).status === 403 && (await pic(s, inb.id, w.key)).status === 403, 'other pages and Inbox photos → 403');
  h.send({ t: 'view', by: BY, blank: false, items: [{ id: inb.id, r: 0 }] });
  ok((await v.next('view'))?.items.length === 0 && (await pic(s, inb.id, w.key)).status === 403, 'an Inbox photo can never be shown to viewers');
  h.send({ t: 'view', by: 'other-screen-99', blank: false, items: [{ id: p2.id, r: 0 }] }); await wait(400);
  ok(!v.msgs.some(m => m.t === 'view'), 'a screen that is not chosen is ignored');
  h.send({ t: 'view', by: BY, blank: false, items: [{ id: p2.id, r: 0 }] }); await v.next('view');
  h.send({ t: 'ink', by: BY, id: p2.id, reset: true, put: [{ id: 'k1', t: 'pen', c: '#111111', w: .002, p: [[.1, .1], [.2, .2]] }], del: [] });
  ok((await v.next('ink'))?.put[0].id === 'k1', 'ink is relayed');
  h.send({ t: 'view', by: BY, blank: true, items: [{ id: p2.id, r: 0 }] });
  ok((await v.next('view'))?.items.length === 0 && (await pic(s, p2.id, w.key)).status === 403, 'Blank: nothing listed, nothing loads');
  // what a viewer cannot do
  const h2 = sock(s.sid, { role: 'host', key: s.hostKey }); await h2.ready; await h2.next('state');
  v.send({ t: 'view', by: BY, blank: false, items: [{ id: p2.id, r: 0 }] }); v.send({ t: 'shown', id: p1.id }); await wait(400);
  ok(!v.msgs.some(m => m.t === 'view') && (await pic(s, p2.id, w.key)).status === 403, 'a viewer cannot change the screen');
  ok((await req(api(s.sid), { key: w.key })).status === 403 && (await upload(s.sid, jpeg(4000), { key: w.key })).status === 403, 'viewer key cannot list or upload');
  ok((await req(api(s.sid, '/photos/' + p1.id), { method: 'DELETE', headers: { authorization: 'Watch ' + w.key } })).status === 403, 'viewer key cannot delete');
  await upload(s.sid, jpeg(5000), { dev: stud, fast: true }); await photoAction(s.sid, s.hostKey, inb.id, 'reel'); await wait(400);
  ok(v.all.every(m => ['watching', 'view', 'ink'].includes(m.t)), 'viewer hears only view and ink: ' + [...new Set(v.all.map(m => m.t))]);
  const bad = viewer(s, 'x'.repeat(43)); await bad.ready; ok(!!(await bad.next('watch-off')) && (await bad.closed) === 4004, 'wrong key is refused');
  // a class
  h.msgs.length = 0;
  const cls = Array.from({ length: 35 }, () => viewer(s, w.key)); await Promise.all(cls.map(c => c.next('watching', 8000)));
  const ids = []; for (let i = 0; i < 35; i++) { const m = await h.next(x => x.t === 'viewers' && x.id); if (m) ids.push(m.id); }
  ok(new Set(ids).size === 35, '35 more viewers join');
  v.msgs.length = 0; h.send({ t: 'view', by: BY, to: ids, blank: false, items: [{ id: p1.id, r: 0 }] });
  const got = await Promise.all(cls.map(c => c.next('view'))); ok(got.every(m => m?.items[0].id === p1.id) && !v.msgs.some(m => m.t === 'view'), 'catch-up goes only to the new viewers');
  const t0 = Date.now(); const all = await Promise.all(cls.map(() => pic(s, p1.id, w.key))); ok(all.every(r => r.status === 200), '35 devices load the page together (' + (Date.now() - t0) + ' ms)');
  for (let i = 0; i < 25; i++) if ((await req('/api/watch/' + w.code)).status !== 200) { ok(false, 'code lookup blocked at ' + i); break; }
  ok((await req('/api/watch/' + w.code)).status === 200, 'more than 20 students behind one IP can type the code');
  const rest = Array.from({ length: 64 }, () => viewer(s, w.key)); await Promise.all(rest.map(c => c.next('watching', 8000)));
  const extra = viewer(s, w.key); await extra.ready; ok(!!(await extra.next('full')), 'viewer 101 is refused');
  const h3 = sock(s.sid, { role: 'host', key: s.hostKey }); await h3.ready; ok((await h3.next('state'))?.watch.n === 100, 'the teacher can still connect with 100 watching');
  // stop
  const off = await watch(s, { on: false }); ok(off.json?.on === false && (await v.closed) === 4004, 'Stop disconnects viewers');
  ok((await req('/api/watch/' + w.code)).status === 404 && (await pic(s, p1.id, w.key)).status === 403, 'old code and key are dead');
  const again = (await watch(s, { on: true, by: BY })).json; ok(again.key !== w.key, 'starting again makes a new key');
  const v2 = viewer(s, again.key); await v2.next('watching'); await endSession(s.sid, s.hostKey);
  ok((await v2.closed) === 4000 && (await req('/api/watch/' + again.code)).status === 404, 'ending the session ends viewing and frees the code');
  await endSession(other.sid, other.hostKey);
});

await section('ui', async () => {
  const ck = await login(), t = await newPage(br, 1280, 800), c = await newPage(br, 390, 780);
  const csp = []; for (const p of [t, c]) p.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
  await t.browserContext().setCookie(pptrCookie(ck));
  await t.goto(U + '/'); await wait(600); await click(t, 'Start session', /^start session$/i);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  const s = { sid: my.sid, hostKey: my.hostKey };
  // real pictures: 600x400 red, 400x600 blue
  const mk = (w, h, col) => t.evaluate(async (w, h, col) => { const k = document.createElement('canvas'); k.width = w; k.height = h; const x = k.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, w, h);
    const b = await new Promise(r => k.toBlob(r, 'image/jpeg')); return btoa(String.fromCharCode(...new Uint8Array(await b.arrayBuffer()))); }, w, h, col);
  for (const [w, h, col] of [[600, 400, '#c03030'], [400, 600, '#3050c0']]) await upload(s.sid, Buffer.from(await mk(w, h, col), 'base64'), { key: s.hostKey, w, h });
  await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 2));
  await t.evaluate(() => document.getElementById('addClose').offsetParent && document.getElementById('addClose').click()); await wait(300);
  await click(t, 'More', /^more$/i); await wait(200); await click(t, 'Let class watch', /^let class watch/i);
  await until(() => t.evaluate(() => document.getElementById('watchDlg').open)); await shot(t, 'watch-dialog');
  const code = await t.$eval('#watchCode', e => e.textContent.replace(/\D/g, '')); ok(code.length === 6 && !!(await t.$('#watchQr svg')), 'dialog shows a QR code and a 6-digit code');
  await c.goto(U + '/v'); await wait(400); await shot(c, 'watch-code');
  await c.type('#code', '000000'); ok(await bodyHas(c, /isn.t being shown/i), 'wrong code is explained');
  await c.$eval('#code', e => { e.value = ''; }); await c.type('#code', code);
  // state of the viewer page: size of picture shown, ink pixels, state
  const view = () => c.evaluate(() => { const i = document.querySelectorAll('.frame img'), k = document.querySelector('.frame canvas:not(.hl)'); let ink = 0;
    if (k && k.width) { const d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data; for (let n = 3; n < d.length; n += 4) ink += d[n] / 255; ink = Math.round(ink); }   // total ink, not pixels touched: edges are smoothed a little differently on the graphics card
    const f = document.querySelector('.frame'); return { st: document.body.dataset.state, n: i.length, w: i[0]?.naturalWidth, h: i[0]?.naturalHeight, ink, tr: f ? f.style.transform : '' }; });
  const sees = (f, ms = 8000) => until(async () => { const v = await view(); return f(v) && v; }, ms);
  ok(!!(await sees(v => v.st === 'live' && v.w === 400)), 'viewer shows the current photo');
  ok(await bodyHas(t, /1 watching/), 'teacher sees "1 watching"');
  await t.click('#watchDone'); await wait(200);
  await t.keyboard.press('ArrowLeft'); ok(!!(await sees(v => v.w === 600)), 'previous page follows');
  const draw = async (x0, x1) => { await t.mouse.move(x0, 330); await t.mouse.down(); await t.mouse.move((x0 + x1) / 2, 350, { steps: 4 }); await t.mouse.move(x1, 330, { steps: 4 }); await t.mouse.up(); };
  await t.keyboard.press('p'); await wait(200); await draw(550, 700);
  const one = await sees(v => v.ink > 50); ok(!!one, 'pen mark appears'); await shot(c, 'watch-ink');
  await draw(550, 750); const two = await sees(v => v.ink > one.ink); ok(!!two, 'second mark appears');
  await t.click('#undoBtn'); ok(!!(await sees(v => v.ink <= one.ink * 1.05 && v.ink > 0)), `undo is followed (${one.ink} → ${two?.ink} → ${(await view()).ink})`);
  await t.keyboard.press('v'); await t.keyboard.press('r'); ok(!!(await sees(v => /rotate\(90deg\)/.test(v.tr))), 'rotate is followed');
  await t.keyboard.press('b'); ok(!!(await sees(v => v.st === 'blank')), 'Blank is followed');
  await t.keyboard.press('b'); ok(!!(await sees(v => v.st === 'live' && v.w === 600 && v.ink > 0)), 'unblank brings the page and ink back');
  await c.reload(); ok(!!(await sees(v => v.st === 'live' && v.w === 600 && v.ink > 0 && /rotate\(90deg\)/.test(v.tr))), 'viewer reload: back with ink and rotation, no code');
  await t.reload(); await wait(1500); ok(!!(await until(() => t.evaluate(() => !document.getElementById('watchChip').hidden))), 'teacher reload: still sharing');
  await t.keyboard.press('ArrowLeft'); await t.keyboard.press('ArrowRight'); ok(!!(await sees(v => v.st === 'live' && v.w === 400)), 'pages still follow after a teacher reload');
  await t.keyboard.press('n'); ok(!!(await sees(v => v.w === 1920 && v.h === 1080)), 'a new board is shown'); await wait(300); await draw(500, 800); ok(!!(await sees(v => v.w === 1920 && v.ink > 50)), 'drawing on the board is shown'); await shot(c, 'watch-board');
  await t.keyboard.press('v'); await t.keyboard.press('c'); await wait(200); await t.evaluate(() => document.querySelector('#strip .thumb').click());
  ok(!!(await sees(v => v.n === 2)), 'Compare shows two pages'); await wait(500); await shot(c, 'watch-compare');
  await t.keyboard.press('Escape'); ok(!!(await sees(v => v.n === 1)), 'and goes back to one');
  // second screen of the same teacher
  const t2 = await newPage(br, 1280, 800); await t2.browserContext().setCookie(pptrCookie(ck)); await t2.goto(U + '/'); await wait(1800);
  const before = await view(); await t2.keyboard.press('ArrowLeft'); await wait(700); ok((await view()).w === before.w, 'the teacher\'s other screen does not disturb viewers');
  ok(await t2.evaluate(() => !document.getElementById('watchChip').getClientRects().length), 'class viewing belongs to the main screen');
  await t2.click('#penChip'); await wait(200); await t2.click('#askYes'); await wait(700);
  await t2.evaluate(() => document.querySelectorAll('#strip .thumb')[1].click()); const a = await sees(v => v.w === 400); await t2.evaluate(() => document.querySelectorAll('#strip .thumb')[0].click());
  ok(!!a && !!(await sees(v => v.w === 600)), 'made the main screen, it takes the class with it');
  // QR link in a second viewer, then a dropped connection
  const url = await req(api(s.sid), { key: s.hostKey }).then(r => `${U}/v#${s.sid}.${r.json.watch.key}`);
  const c2 = await newPage(br, 1024, 768); await c2.goto(url); ok(!!(await until(() => c2.evaluate(() => document.body.dataset.state === 'live' && document.querySelector('.frame img')?.naturalWidth === 600))), 'QR link opens straight into the picture');
  await wait(300); await shot(c2, 'watch-tablet');
  await c2.setOfflineMode(true); await c2.evaluate(() => 0); await c2.setOfflineMode(false);
  await t2.evaluate(() => document.getElementById('watchChip').click()); await wait(300); await t2.click('#watchStop');
  ok(await bodyHas(c, /watching has stopped/i) && await bodyHas(c2, /watching has stopped/i), 'Stop tells every viewer');
  ok(await t.evaluate(() => document.getElementById('watchChip').hidden), 'chip goes away on every screen');
  ok(!(await c.evaluate(() => location.hash)), 'the dead link is dropped from the address');
  ok(!csp.length, 'no CSP violations ' + csp.join(' | '));
  await endSession(s.sid, s.hostKey);
});
await br.close();
process.exit();
