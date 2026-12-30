// v1.14 pen screen: signed-in second screen and approved phone / iPad. Boards, ink, notes, order, rotation, hidden states both ways; Show; faint hidden notes;
// undo per screen; drawn offline → arrives; both change one page while apart; main offline / switch; rights of the device; removal; wipe at the end; narrow toolbar.
import { U, ok, wait, req, api, login, pptrCookie, upload, device, setRole, endSession, sock } from './lib.mjs';
import { launch, newPage, click, until, shot, ls } from './ui.mjs';
const br = await launch();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message.split('\n')[0]); } };
const J = async (p, k, sid) => JSON.parse(await ls(p, `cast.${k}.${sid}`) || 'null');
const vis = (p, s) => p.evaluate(s => { const e = document.querySelector(s); return !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'; }, s);
const txt = (p, s) => p.$eval(s, e => e.textContent);
const strip = p => p.evaluate(() => [...document.querySelectorAll('#strip .thumb')].map(e => e.dataset.id));
const curId = p => p.evaluate(() => document.querySelector('#strip .thumb.cur')?.dataset.id);
const uncover = p => p.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); });
const jpg = (p, c, w = 600, h = 400) => p.evaluate((c, w, h) => { const k = document.createElement('canvas'); k.width = w; k.height = h; const x = k.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, w, h); return k.toDataURL('image/jpeg').split(',')[1]; }, c, w, h).then(b => Buffer.from(b, 'base64'));
const at = (p, u, v) => p.evaluate((u, v) => { const f = document.querySelector('#paneA .frame').getBoundingClientRect(); return [f.left + u * f.width, f.top + v * f.height]; }, u, v);
const draw = async (p, u, v, u2, v2, key = 'p') => { await p.keyboard.press('v'); await p.keyboard.press(key); await wait(80); const a = await at(p, u, v), b = await at(p, u2, v2); await p.mouse.move(...a); await p.mouse.down(); await p.mouse.move(...b, { steps: 5 }); await p.mouse.up(); await wait(60); };
const note = async (p, u, v, s) => { await p.keyboard.press('t'); await wait(100); await p.mouse.click(...await at(p, u, v)); await wait(120); await p.keyboard.type(s); await p.keyboard.press('Escape'); await wait(80); };
const ink = async (p, sid, id) => (await wait(350), (await J(p, 'ink', sid)) || {})[id] || [];   // marks reach storage up to 0.3 s after a change
const sig = l => l.map(m => `${m.id}:${m.u}:${m.text || ''}:${!!m.h}`).sort().join('|');
const same = async (a, b, sid, id, n) => !!(await until(async () => { const x = await ink(a, sid, id), y = await ink(b, sid, id); return x.length === n && sig(x) === sig(y); }, 6000));
const start = async w => { const ck = await login(), t = await newPage(br, 1280, 800); await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  const m = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }); await wait(400); return { t, ck, sid: m.sid, key: m.hostKey }; };
const openPen = async (ck, w = 1024, h = 768) => { const p = await newPage(br, w, h); await p.browserContext().setCookie(pptrCookie(ck)); await p.goto(U + '/'); await until(() => vis(p, '#penChip')); await wait(300); return p; };
const signedIn = async () => {
  const { t, ck, sid, key } = await start(); let p, brd;
  await section('second screen', async () => {
    await upload(sid, await jpg(t, '#a02020'), { key, w: 600, h: 400 }); await upload(sid, await jpg(t, '#2040a0'), { key, w: 600, h: 400 }); await until(async () => (await strip(t)).length === 2); await uncover(t);
    await t.keyboard.press('ArrowLeft'); await wait(200); await draw(t, .1, .1, .3, .2); await t.keyboard.press('v');
    p = await openPen(ck); const s = await strip(t);
    ok(await txt(p, '#penChip') === 'Pen screen' && !(await vis(t, '#penChip')), 'signing in on a second device makes it the pen screen; the first stays main');
    ok(!!(await until(async () => await curId(p) === s[0])), 'it opens on the slide the main screen shows'); ok(await same(t, p, sid, s[0], 1), 'marks made before are there');
    ok(!(await vis(p, '#addBtn')) && !(await vis(p, '#blankBtn')) && !(await vis(p, '#add')) && await vis(p, '#showBtn') && !(await vis(t, '#showBtn')), 'only pen screen buttons');
    await p.keyboard.press('ArrowRight'); await wait(200); ok(await curId(t) === s[0], 'turning pages there does not turn the main screen');
    await draw(p, .2, .5, .5, .6); ok(await same(t, p, sid, s[1], 1), 'a stroke on the pen screen arrives on the main screen'); ok(await curId(t) === s[0], 'and the main screen stays on its slide');
    await p.click('#showBtn'); ok(!!(await until(async () => await curId(t) === s[1])), 'Show puts it on the main screen'); await shot(p, 'pen-ipad'); await shot(t, 'pen-main');
  });
  await section('boards', async () => {
    await p.keyboard.press('n'); await wait(300); brd = await curId(p);
    ok(!!(await until(async () => await curId(t) === brd)), 'a new board on the pen screen shows on the main screen'); ok(await t.evaluate(() => document.getElementById('toolHand').getAttribute('aria-pressed') === 'true'), 'without picking up a pen there');
    ok((await strip(t)).join() === (await strip(p)).join(), 'same order on both');
    await draw(p, .1, .1, .4, .4); ok(await same(t, p, sid, brd, 1), 'drawing on it arrives');
    await t.keyboard.press('n'); await wait(300); const b2 = await curId(t); ok(!!(await until(async () => (await strip(p)).includes(b2))) && (await strip(t)).join() === (await strip(p)).join(), 'a board from the main screen arrives, same place'); ok(await curId(p) === brd, 'the pen screen stays where you are drawing');
    await t.keyboard.down('Alt'); await t.keyboard.press('ArrowLeft'); await t.keyboard.up('Alt'); ok(!!(await until(async () => (await strip(t)).join() === (await strip(p)).join())), 'moving a slide moves it on both');
    await click(p, 'Board background', /^board background$/i, ['#bgBtn']); await wait(150); await p.click('#bgPicker [data-id=white]'); ok(!!(await until(async () => (await J(t, 'boards', sid)).find(b => b.id === brd)?.bg === 'white')) && await same(t, p, sid, brd, 1), 'board background follows, with its pen colours');
    await t.keyboard.press('v'); await t.keyboard.press('Delete'); await wait(200); await t.click('#askYes'); ok(!!(await until(async () => !(await strip(p)).includes(b2))), 'deleting a board deletes it on both');
  });
  await section('notes and hidden', async () => {
    const s = await strip(t); await t.keyboard.press('v'); await p.keyboard.press('v'); for (const x of [t, p]) await x.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), s[0]); await wait(300);
    await note(p, .3, .5, 'Answer 42'); ok(await same(t, p, sid, s[0], 2), 'a note arrives when it is finished');
    await p.click('[data-note=hide]'); await wait(300); const bright = x => x.evaluate(() => { const c = document.querySelector('#paneA canvas.ink:not(.hl)'); if (!c.width) return 0; const g = c.getContext('2d').getImageData(c.width * .36, c.height * .5, c.width * .15, c.height * .06).data; let n = 0; for (let i = 3; i < g.length; i += 4) n += g[i] > 20; return n; });
    ok(!!(await until(async () => (await ink(t, sid, s[0])).some(m => m.h))) && await bright(t) === 0, 'hidden on the main screen'); ok(await bright(p) > 100, 'faint on the pen screen'); await shot(p, 'pen-hidden');
    await p.keyboard.press('v'); const n = (await ink(p, sid, s[0])).find(m => m.h), d = await at(p, n.x, n.y); await p.mouse.click(d[0] + 7, d[1] + 7); ok(!!(await until(async () => (await ink(t, sid, s[0])).every(m => !m.h))) && await bright(t) > 100, 'a tap on its dot reveals it on the main screen');
    await p.click('#marksBtn'); ok(!!(await until(async () => (await J(t, 'inkoff', sid))?.[s[0]] === 1)) && await bright(t) === 0 && await bright(p) > 100, 'Hide marks: gone on the main screen, faint here');
    await draw(p, .6, .6, .8, .7); ok(await same(t, p, sid, s[0], 3) && (await J(t, 'inkoff', sid))[s[0]] === 1, 'drawing on a hidden page keeps it hidden from the class'); await p.keyboard.press('v'); await p.click('#marksBtn'); await wait(200);
    await t.keyboard.press('r'); ok(!!(await until(async () => (await J(p, 'rot', sid))?.[s[0]] === 90)), 'rotation follows'); for (let i = 0; i < 3; i++) await t.keyboard.press('r'); await wait(400);
  });
  await section('undo', async () => {
    const id = (await strip(t))[1]; await t.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), id); await p.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), id); await wait(300);
    const n0 = (await ink(t, sid, id)).length; await draw(t, .1, .8, .3, .9); await until(async () => (await ink(p, sid, id)).length === n0 + 1); const mine = (await ink(t, sid, id)).at(-1).id;
    await draw(p, .5, .8, .7, .9); await until(async () => (await ink(t, sid, id)).length === n0 + 2); const theirs = (await ink(p, sid, id)).at(-1).id;
    await t.click('#undoBtn'); ok(!!(await until(async () => { const l = (await ink(p, sid, id)).map(m => m.id); return !l.includes(mine) && l.includes(theirs); })), 'undo takes back your own stroke, not the later one from the other screen');
    await t.keyboard.down('Control'); await t.keyboard.press('y'); await t.keyboard.up('Control'); ok(await same(t, p, sid, id, n0 + 2), 'redo brings it back on both');
    const key2 = async (q, k) => { await q.keyboard.down('Control'); await q.keyboard.press(k); await q.keyboard.up('Control'); await wait(120); }, ids = async () => (await ink(p, sid, id)).map(m => m.id);
    await t.reload(); await until(() => vis(t, '#penbar, #penBtn')); await wait(900); await uncover(t); await t.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), id); await wait(300); await t.keyboard.press('p'); await wait(150); for (let i = 0; i < 6; i++) await key2(t, 'z'); await wait(400);
    const l = await ids(); ok(l.includes(theirs) && !l.includes(mine), 'after a reload too: your strokes go, those from the other screen stay');
  });
  await section('apart', async () => {
    const id = await curId(t), n0 = (await ink(t, sid, id)).length; await p.setOfflineMode(true); await p.evaluate(() => dispatchEvent(new Event('offline')));
    const c = await p.createCDPSession(); await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await draw(p, .2, .2, .3, .3); await p.keyboard.press('v'); await p.keyboard.press('n'); await wait(200); const nb = await curId(p); await draw(p, .2, .2, .5, .5); await p.keyboard.press('v'); await draw(t, .7, .2, .8, .3); await t.keyboard.press('v');
    await p.setOfflineMode(false); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await p.reload(); await wait(800);
    ok(await same(t, p, sid, id, n0 + 2), 'both drew while apart: both strokes on both screens'); ok(await same(t, p, sid, nb, 1) && (await strip(t)).join() === (await strip(p)).join(), 'a board made meanwhile arrives with its drawing');
  });
  await section('main screen', async () => {
    const id = (await strip(t))[0]; await t.goto('about:blank'); ok(!!(await until(async () => /offline/i.test(await txt(p, '#penChip')))), 'the pen screen says when the main screen is offline');
    await p.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), id); await wait(200); await draw(p, .4, .1, .6, .15); const n = (await ink(p, sid, id)).length; await p.keyboard.press('v'); await t.goto(U + '/'); await wait(800);
    ok(!(await vis(t, '#penChip')) && !!(await until(async () => await txt(p, '#penChip') === 'Pen screen')), 'it comes back as the main screen'); ok(await same(t, p, sid, id, n), 'and gets what was drawn meanwhile');
    await p.click('#penChip'); await wait(200); await p.click('#askYes'); ok(!!(await until(async () => await vis(t, '#penChip') && !(await vis(p, '#penChip')))), 'Make this the main screen switches them'); await uncover(p);
    await p.keyboard.press('s'); await wait(300); ok(await vis(p, '#saveDlg'), 'the new main screen can save'); await p.click('#saveNo'); await t.keyboard.press('s'); await wait(200); ok(!(await vis(t, '#saveDlg')), 'the other one cannot');
    await p.close(); await wait(500); const q = await newPage(br, 1280, 800); await q.browserContext().setCookie(pptrCookie(ck)); await q.goto(U + '/'); await wait(1200); await uncover(q); ok(!(await vis(q, '#penChip')) && await vis(t, '#penChip'), 'main screen closed: the next one opened takes over'); ok(await same(t, q, sid, id, n), 'with every mark');
  });
  await endSession(sid, key); await wait(500); ok(!(await ls(t, 'cast.ink.' + sid)) && !(await ls(t, 'cast.sync.' + sid)), 'nothing is left behind when the session ends');
};
const phone = async () => {
  const { t, sid, key } = await start(); let p, d;
  await section('own device', async () => {
    await upload(sid, await jpg(t, '#a02020'), { key, w: 600, h: 400 }); await until(async () => (await strip(t)).length === 1); d = await device(sid, key, 'teacher', 'My iPad'); const st = await device(sid, key, 'student', 'Kid');
    await upload(sid, await jpg(t, '#00aa00', 90, 60), { dev: st, w: 90, h: 60 }); await uncover(t);
    p = await newPage(br, 411, 800); await p.goto(U + '/c'); await p.evaluate(v => localStorage.setItem('cast.dev', v), JSON.stringify({ sid, deviceId: d.deviceId, token: d.token })); await p.reload(); ok(!!(await until(() => vis(p, '#annotate'))) && await p.$eval('#mode [aria-pressed=true]', e => e.textContent) === 'Upload', 'an approved phone starts in Upload'); await shot(p, 'pen-phone-page');
    await p.click('#annotate'); ok(!!(await until(() => vis(p, '#penMode'))), 'Annotate opens the pen screen, no sign-in'); await wait(500);
    ok((await strip(p)).length === 1 && await p.evaluate(() => document.querySelector('#paneA img')?.naturalWidth === 600), 'it shows the slides'); ok(!(await p.content()).includes('Kid') && !(await vis(p, '#inboxBtn')), 'nothing about students');
    const id = (await strip(t))[0]; await draw(p, .4, .2, .7, .4); ok(await same(t, p, sid, id, 1), 'drawing on the phone arrives'); await p.keyboard.press('v'); await p.click('#boardBtn'); ok(!!(await until(async () => (await strip(t)).length === 2)), 'a new board too');
    const cut = await p.evaluate(() => [...document.querySelectorAll('#tools button')].filter(b => b.getClientRects().length).filter(b => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth || r.bottom > innerHeight; }).map(b => b.id)); ok(!cut.length, 'every button fits on an upright phone ' + cut); await shot(p, 'pen-phone');
    await p.setViewport({ width: 375, height: 667 }); await wait(300); const fit = s => p.evaluate(s => { const r = [...document.querySelectorAll(s)].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect()).sort((a, b) => a.left - b.left); return r.every((q, i) => q.left >= 0 && q.right <= innerWidth && (!i || r[i - 1].right <= q.left + 1)); }, s); ok(await fit('#top > *:not(.spacer)'), 'top bar fits a small phone');
    await p.click('#modeUpload'); ok(!!(await until(() => vis(p, '#choose'))), 'Upload goes back to Choose photos'); await wait(700); ok(await fit('#top > *:not(.spacer)'), 'its top bar fits too'); await shot(p, 'pen-upload-small'); await p.click('#annotate'); await until(() => vis(p, '#penMode')); await wait(700); ok(await same(t, p, sid, id, 1), 'and Annotate still has the drawings'); await p.setViewport({ width: 411, height: 800 });
    await p.evaluate(() => localStorage.setItem('cast.mode', 'advanced')); await p.reload(); await wait(1000); ok(await p.evaluate(() => [...document.querySelectorAll('#tools button')].filter(b => b.getClientRects().length).every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), 'also in Advanced'); await shot(p, 'pen-phone-adv');
  });
  await section('rights', async () => {
    const all = (await req(api(sid), { key })).json.photos, kid = all.find(x => x.state === 'inbox'), pic = all.find(x => x.state === 'reel'), st = await device(sid, key, 'student', 'Kid 2');
    const info = await req(api(sid), { dev: d }), s = JSON.stringify(info.json); ok(info.status === 200 && !s.includes('Kid') && !info.json.code && !s.includes(kid.id), 'the device gets no code, students or Inbox');
    ok((await req(api(sid, '/photos/' + pic.id), { dev: d })).status === 200 && (await req(api(sid, '/photos/' + kid.id), { dev: d })).status === 403, 'slides yes, Inbox photos no');
    ok((await req(api(sid), { dev: st })).status === 403 && (await req(api(sid, '/photos/' + pic.id), { dev: st })).status === 403, 'students get neither');
    ok((await req(api(sid), { method: 'DELETE', dev: d })).status === 403 && (await req(api(sid, '/watch'), { json: { on: true, by: 'screen-abcdef' }, dev: d })).status === 403, 'it cannot end the session or start class viewing');
    const w = sock(sid, { role: 'pen', id: st.deviceId, token: st.token, by: 'student-screen-1' }); await wait(400); ok(!w.all.length, 'a student cannot open a pen screen');
    const h = sock(sid, { role: 'host', key, by: 'other-screen-1', want: 'pen' }), q = sock(sid, { role: 'pen', id: d.deviceId, token: d.token, by: 'pen-screen-1' }), k = sock(sid, { role: 'device', id: st.deviceId, token: st.token }); await Promise.all([h.next('state'), q.next('state'), k.next('state')]);
    q.send({ t: 'main' }); q.send({ t: 'sync', by: 'someone-else-1', k: 'show', id: 'x' }); q.send({ t: 'sync', by: 'pen-screen-1', k: 'show', id: 'y' }); await wait(400); const got = h.all.filter(m => m.t === 'sync').map(m => m.id);
    ok(!got.includes('x') && got.includes('y') && !h.all.some(m => m.t === 'main' && m.main.by === 'pen-screen-1'), 'no other name, never the main screen'); ok(!k.all.some(m => m.t === 'sync'), 'student devices get nothing of it');
    const id = (await strip(t))[0], n = (await ink(t, sid, id)).length, bad = [{ id: '__proto__', t: 'pen', c: '#112233', w: .01, p: [[0, 0]], u: 5 }, { id: 'kbad1', t: 'text', c: 'url(x)', x: 0, y: 0, size: .1, text: 'x', u: 9e15 }, { id: 'kok1', t: 'text', c: '#112233', x: 9, y: 0, size: 9, text: '<img onerror=1>', zz: 1, u: 9e15 }, null];
    q.send({ t: 'sync', by: 'pen-screen-1', k: 'ops', ink: { [id]: { put: bad, del: { constructor: 1 } }, nope: { put: bad } }, boards: [{ id: 'bzzzzzzzz', bg: 'evil' }, 4], rot: { [id]: [33, 9e15] }, order: [1, {}, '__proto__'], ou: 'x' }); await wait(500);
    const l = await ink(t, sid, id), m = l.find(x => x.id === 'kok1'); ok(l.length === n + 1 && m.x === 1 && m.size === .5 && !m.zz && m.u < Date.now() + 61e3 && (await strip(t)).length === 2, 'what comes in is checked field by field');
    await setRole(sid, key, d.deviceId, 'student'); ok(!!(await until(() => /\/c/.test(p.url()))) && !(await ls(p, 'cast.ink.' + sid)), 'no longer your device: back to the phone page, drawings removed'); ok(await q.closed === 4003, 'and its connection is closed');
  });
  await endSession(sid, key);
};
await Promise.all([signedIn().catch(e => ok(false, 'signed-in crashed: ' + e.message)), phone().catch(e => ok(false, 'phone crashed: ' + e.message))]);
await br.close(); process.exit();
