// v1.14.6: Grid Select by tap, Remove holds for a remembered phone, Annotate waits for photos, Remember stays unticked, sign-in clock,
// upload limit per device, slide on screen first, strip keeps its scroll, thumbnails and images retried, screen awake, clicker keys.
import fs from 'fs';
import path from 'path';
import { U, OUT, ok, wait, req, api, login, pptrCookie, upload, jpeg, join, device, setRole, sock, devHello, endSession, newTeacher, jpegFile, uuid } from './lib.mjs';
import { launch, newPage, click, until, shot, ls, bodyHas } from './ui.mjs';
const br = await launch(); const done = [];
const WAKE = () => { window.__wl = { on: 0, off: 0 }; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { window.__wl.on++; const l = new EventTarget(); l.release = async () => { window.__wl.off++; l.dispatchEvent(new Event('release')); }; window.__lock = l; return l; } } }); };
const open = async (ck, prep) => { const t = await newPage(br, 1280, 800); await t.evaluateOnNewDocument(WAKE); if (prep) await prep(t); await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); return t; };
const thumbs = (t, n) => until(() => t.evaluate(n => document.querySelectorAll('#strip .thumb').length === n, n));
const cur = t => t.evaluate(() => [...document.querySelectorAll('#strip .thumb')].findIndex(e => e.classList.contains('cur')));
const uncover = t => t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); });
try {
  // ---- server: upload limit per device
  { const T = await newTeacher(); done.push(T); const a = await device(T.sid, T.hostKey, 'student', 'Ana'), b = await device(T.sid, T.hostKey, 'student', 'Ben'), c = await device(T.sid, T.hostKey, 'teacher', 'Mine');
    const r = await Promise.all([a, b, c].map((dev, i) => upload(T.sid, jpeg(0, 'pd' + i), { dev, fast: true })).concat(upload(T.sid, jpeg(0, 'pdh'), { key: T.hostKey, fast: true })));
    ok(r.every(x => x.status === 201), 'four uploaders at the same moment: all 201 (' + r.map(x => x.status) + ')');
    const again = await upload(T.sid, jpeg(0, 'pd9'), { dev: a, fast: true }); ok(again.status === 429, 'the same student again at once: 429 (' + again.status + ')');
    const s = (await req(api(T.sid), { key: T.hostKey })).json.photos.filter(p => p.state === 'reel').map(p => p.seq); ok(new Set(s).size === s.length, 'reel numbers are unique (' + s + ')'); }

  // ---- server + phone: Remove holds for a remembered phone
  { const T = await newTeacher(); done.push(T); const d = (await join(T.sid, 'Lost')).dev, s = sock(T.sid, devHello(d)); await s.ready; await s.next('state');
    await setRole(T.sid, T.hostKey, d.deviceId, 'teacher', true); const trust = (await s.next('trusted')).trust;
    const p = await newPage(br, 390, 780); await p.goto(U + '/v'); await p.evaluate(t => localStorage.setItem('cast.trust', t), trust); await p.goto(U + '/c'); ok(await bodyHas(p, /choose photos/i, 8000), 'remembered phone is in');
    const k = await req(api(T.sid, '/devices/' + d.deviceId), { method: 'DELETE', key: T.hostKey }); ok(k.status === 204, 'removed (' + k.status + ')');
    ok(await bodyHas(p, /removed this phone from this session/i, 4000), 'the phone says so'); await shot(p, 'fixes-removed');
    const r = await req('/api/phone', { method: 'POST', json: { trust } }); ok(r.status === 404 && r.json.error === 'removed', '/api/phone refuses it (' + r.status + ' ' + r.json?.error + ')');
    await wait(6500); const ds = (await req(api(T.sid), { key: T.hostKey })).json.devices; ok(!ds.length && await bodyHas(p, /removed this phone/i, 500), 'still out after its own retry');
    await p.goto(U + '/v'); await p.goto(U + '/c#' + T.sid); ok(await bodyHas(p, /your name/i, 5000), 'scanning the code again: asks for a name like any phone');
    await p.type('#name', 'Lost again'); await p.click('#join'); ok(await bodyHas(p, /waiting for teacher/i, 5000), 'and waits for approval');
    await p.reload(); ok(await bodyHas(p, /waiting for teacher/i, 5000), 'also after a reload');
    await endSession(T.sid, T.hostKey); const n = (await req('/api/sessions', { method: 'POST', cookie: T.cookie, json: {} })).json; done.push(n);
    ok((await req('/api/phone', { method: 'POST', json: { trust } })).json?.sid === n.sid, 'it joins the next session'); await p.browserContext().close(); }

  // ---- phone: Preparing, Annotate waits
  { const T = await newTeacher(); done.push(T); const d = await device(T.sid, T.hostKey, 'teacher', 'Mine'); const p = await newPage(br, 390, 780);
    await p.evaluateOnNewDocument(() => { const o = window.createImageBitmap; window.createImageBitmap = async (...a) => { if (a[0] instanceof File) await new Promise(r => setTimeout(r, 900)); return o.apply(window, a); }; });
    await p.goto(U + '/v'); await p.evaluate(v => localStorage.setItem('cast.dev', v), JSON.stringify({ sid: T.sid, ...d })); await p.goto(U + '/c'); await bodyHas(p, /choose photos/i, 8000); await wait(400);
    ok(await p.$eval('#prep', e => e.hidden), 'nothing is preparing at first');
    await (await p.$('#pick-gallery')).uploadFile(...[1, 2, 3].map(i => jpegFile(`fx${i}.jpg`, 5000)));
    ok(await bodyHas(p, /Preparing 1 of 3…/, 800), '"Preparing 1 of 3…" at once'); await shot(p, 'fixes-preparing'); await p.click('#annotate'); await wait(150);
    ok(/\/c$/.test(p.url()) && await bodyHas(p, /wait until the photos are ready/i, 500), 'Annotate waits'); ok(await bodyHas(p, /Preparing 3 of 3…/, 4000), 'it counts up');
    ok(await until(() => p.$eval('#prep', e => e.hidden), 5000), 'gone when ready'); await p.click('#annotate'); ok(await until(() => p.url().endsWith('/#pen'), 4000), 'then Annotate opens');
    await p.goto(U + '/v'); await p.goto(U + '/c'); ok(await until(async () => (await req(api(T.sid), { key: T.hostKey })).json.photos.length === 3, 9000), 'all three photos arrive'); await p.browserContext().close(); }

  // ---- presenter
  const ck = await login(); const calls = []; let failNext = '', hold = '';
  const t = await open(ck, async t => { await t.setRequestInterception(true); t.on('request', q => {
    const u = new URL(q.url()), m = q.method(); if (u.pathname === '/auth/touch') calls.push('touch'); if (m === 'GET' && /\/photos\//.test(u.pathname)) calls.push(u.pathname.split('/').pop());
    if (failNext && m === 'GET' && u.pathname.includes(failNext)) return q.abort(); if (hold === 'post' && m === 'POST' && u.pathname.endsWith('/photos')) { hold = ''; calls.push('failed-post'); return q.abort(); } q.continue(); }); });
  await wait(500); ok(calls.filter(c => c === 'touch').length === 1, 'opening Cast restarts the sign-in clock, once');
  await click(t, 'Start session', /^start session$/i); const { sid, hostKey: key } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }); done.push({ sid, hostKey: key });
  await wait(500); ok(await t.evaluate(() => window.__wl.on - window.__wl.off) === 1, 'screen kept awake in a session'); await t.evaluate(() => window.__lock.release()); await t.mouse.click(5, 400); await wait(100); ok(await t.evaluate(() => window.__wl.on - window.__wl.off) === 1, 'and again after the browser dropped it');
  ok(calls.filter(c => c === 'touch').length === 1, 'clicking around does not send it again'); await t.evaluate(() => { const n = Date.now; Date.now = () => n() + 21 * 60e3; }); await t.keyboard.press('Shift'); await wait(200); ok(calls.filter(c => c === 'touch').length === 2, 'use after 20 minutes does'); await t.reload(); await wait(800);

  // Remember stays unticked
  const j = (await join(sid, 'Pat')).dev; await t.waitForSelector('.req'); await t.click('.req .remember input'); await t.evaluate(() => { window.__card = document.querySelector('.req'); });
  await join(sid, 'Quinn'); await until(() => t.evaluate(() => document.querySelectorAll('.req').length === 2)); await join(sid, 'Rae'); await until(() => t.evaluate(() => !!document.querySelector('.requests .all')));
  ok(await t.evaluate(() => window.__card === document.querySelector('.req') && !window.__card.querySelector('input').checked), 'Remember stays unticked when others ask to join'); await shot(t, 'fixes-requests');
  ok(await t.$eval('.requests .all', e => e.textContent) === 'Allow all 3 as students' && await t.evaluate(() => document.querySelector('.requests').firstChild.classList.contains('all')), 'Allow all is on top');
  await t.evaluate(() => [...window.__card.querySelectorAll('button')].find(b => /phone or iPad/.test(b.textContent)).click()); await until(async () => (await req(api(sid), { key })).json.devices.find(d => d.id === j.deviceId)?.role === 'teacher');
  ok(!(await req('/api/my/devices', { cookie: ck })).json.length, 'and the phone is not remembered');
  ok(await until(() => t.evaluate(() => document.querySelector('.req .primary')?.textContent === 'Student')), 'then Student is the main button');
  await t.evaluate(() => [...document.querySelectorAll('.req button')].find(b => b.textContent === 'Student').click()); ok(await until(() => t.evaluate(() => document.querySelectorAll('.req').length === 1)), 'one card less'); await t.evaluate(() => [...document.querySelectorAll('.req button')].find(b => b.textContent === 'Deny').click()); ok(await until(() => t.evaluate(() => !document.querySelector('.requests').children.length)), 'no cards left');

  // strip, clicker
  for (let i = 0; i < 24; i++) await upload(sid, jpeg(3000, 'S' + i), { key }); await thumbs(t, 24); await wait(400); await uncover(t);
  const left = () => t.$eval('#strip', e => Math.round(e.scrollLeft)); ok(await cur(t) === 23 && await left() > 300, 'newest slide shown, strip scrolled to it');
  await t.mouse.move(640, 300); await t.$eval('#strip', e => { e.scrollLeft = 0; }); const x = await join(sid, 'Una'); await t.waitForSelector('.req'); await wait(200); ok(await left() === 0, 'strip stays where the teacher scrolled it'); await setRole(sid, key, x.dev.deviceId, 'denied');
  await t.keyboard.press('PageUp'); await wait(250); ok(await cur(t) === 22 && await left() > 300, 'Page Up: slide before, and the strip follows'); await t.keyboard.press('PageDown'); await wait(250); ok(await cur(t) === 23, 'Page Down: next slide');

  // grid
  await t.keyboard.press('g'); await wait(300); await t.click('#gridSelect'); await t.evaluate(() => { const l = document.querySelectorAll('#gridList .tile'); l[1].click(); l[3].click(); }); await wait(150);
  ok(await t.evaluate(() => document.querySelectorAll('#gridList .tile.sel').length === 2 && !document.getElementById('grid').hidden && document.getElementById('gridTitle').textContent === '2 selected'), 'Select, then plain taps: 2 selected'); await shot(t, 'fixes-grid');
  await t.keyboard.press('PageUp'); await wait(150); ok(await cur(t) === 23, 'Page Up in the grid scrolls, slide unchanged'); await t.click('#gridSelect'); await t.evaluate(() => document.querySelectorAll('#gridList .tile')[4].click()); await wait(300); ok(await cur(t) === 4 && await t.$eval('#grid', e => e.hidden), 'Select off: a tap opens');

  // refresh: the slide on screen first, then a few at a time
  const ids = (await req(api(sid), { key })).json.photos.map(p => p.id); calls.length = 0; await t.reload(); await thumbs(t, 24); await wait(1500);
  const got = calls.filter(c => c !== 'touch'); ok(got[0] === ids[4], 'after a refresh the slide on screen is asked for first (' + ids.indexOf(got[0]) + ', slide ' + await cur(t) + ', order ' + got.slice(0, 8).map(x => ids.indexOf(x)) + ')'); ok(got.length === 24 && new Set(got).size === 24, 'every picture is fetched once (' + got.length + ')'); ok(await t.evaluate(() => [...document.querySelectorAll('#strip .thumb img')].every(i => i.naturalWidth > 0)), 'all thumbnails are there');

  // thumbnail that failed
  failNext = ids[7]; await t.reload(); await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb')[7]?.classList.contains('broken'))); ok(true, 'a thumbnail failed to load'); failNext = '';
  await t.evaluate(() => document.querySelectorAll('#strip .thumb')[7].click()); ok(await until(() => t.evaluate(() => { const e = document.querySelectorAll('#strip .thumb')[7]; return !e.classList.contains('broken') && e.querySelector('img').naturalWidth > 0; }), 4000), 'opening the slide brings its thumbnail back');

  // image from the computer, network error once
  await uncover(t); hold = 'post'; const f = path.join(OUT, 'fx-img.jpg'); fs.writeFileSync(f, jpeg(4000, 'img')); await (await t.$('#imgInput')).uploadFile(f); ok(await thumbs(t, 25) && calls.includes('failed-post'), 'an image is tried again after a network error');
  await wait(300); await endSession(sid, key); await bodyHas(t, /start session/i, 5000); ok(await t.evaluate(() => window.__wl.on === window.__wl.off), 'session over: the screen may sleep again');
} catch (e) { ok(false, 'crashed: ' + e.stack); }
for (const s of done) await endSession(s.sid, s.hostKey).catch(() => {});
await br.close(); process.exit();
