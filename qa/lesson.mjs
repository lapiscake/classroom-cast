// v1.13 lesson files: Save dialog, "Not saved", save → new session → open: order, boards, rotation, marks, hidden states, still editable;
// no names in the file; adding after existing pages; full session; Stop; broken, foreign, newer and hostile files; saving from End session.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { U, OUT, ok, wait, req, api, login, pptrCookie, upload, device, endSession, readZip } from './lib.mjs';
import { launch, newPage, click, until, shot, ls, savePics } from './ui.mjs';
const { zipSync, strToU8 } = createRequire(new URL('../package.json', import.meta.url))('fflate');
const br = await launch(), DL = path.join(OUT, 'dl-lesson'); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message); } };
const got = re => until(() => fs.readdirSync(DL).find(f => re.test(f)), 10000);
try {
  const ck = await login(), t = await newPage(br, 1280, 800); await t.browserContext().setCookie(pptrCookie(ck));
  const cd = await br.target().createCDPSession(); await cd.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, browserContextId: t.browserContext().id });
  const start = async () => { await t.goto(U + '/'); await wait(600); await click(t, 'Start session', /^start session$/i); const m = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }); await wait(500); return m; };
  const uncover = async () => { await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); }); await wait(200); };
  const vis = sel => t.evaluate(s => { const e = document.querySelector(s); return !!e && !!e.getClientRects().length; }, sel);
  const toast = async re => !!(await until(() => t.evaluate((s) => { const e = document.getElementById('toast'); return !e.hidden && new RegExp(s, 'i').test(e.textContent); }, re.source), 8000));
  const pic = (w, h, col) => t.evaluate((w, h, col) => { const k = document.createElement('canvas'); k.width = w; k.height = h; const x = k.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, w, h); return k.toDataURL('image/jpeg').split(',')[1]; }, w, h, col).then(b => Buffer.from(b, 'base64'));
  const strip = () => t.evaluate(() => [...document.querySelectorAll('#strip .thumb')].map(e => ({ id: e.dataset.id, board: e.classList.contains('board') })));
  const json = async k => JSON.parse(await ls(t, k) || 'null');
  const open = async f => (await t.$('#lessonInput')).uploadFile(f);
  let m = await start(), sid = m.sid, key = m.hostKey;
  const A = await pic(600, 400, '#a02020'), B = await pic(300, 500, '#2040a0');
  let file, want;
  await section('save', async () => {
    const st = await device(sid, key, 'teacher', 'Zed Secretname');
    await upload(sid, A, { key, w: 600, h: 400 }); await upload(sid, B, { dev: st, w: 300, h: 500 }); await until(async () => (await strip()).length === 2); await uncover();
    ok(!(await vis('#saveChip')), 'ordinary photos: no "Not saved"');
    await t.keyboard.press('r'); await wait(300);                                                      // photo 2 turned
    await t.keyboard.press('t'); await wait(150); await t.mouse.click(600, 300); await wait(150); await t.keyboard.type('Answer 42'); await t.keyboard.press('Escape'); await wait(200);
    ok(await vis('#saveChip'), 'a note: "Not saved" shows'); await t.click('[data-note=hide]'); await wait(200);
    await t.keyboard.press('ArrowLeft'); await wait(300); await t.keyboard.press('p'); await wait(150); await t.mouse.move(500, 300); await t.mouse.down(); await t.mouse.move(700, 380, { steps: 6 }); await t.mouse.up(); await wait(200); await t.click('#marksBtn'); await wait(200);
    await t.keyboard.press('n'); await wait(500); await t.mouse.move(500, 300); await t.mouse.down(); await t.mouse.move(700, 380, { steps: 6 }); await t.mouse.up(); await wait(300);   // board between them, with ink
    want = await strip(); ok(want.map(x => x.board).join() === 'false,true,false', 'reel: photo, board, photo');
    await t.keyboard.press('v'); await t.click('#saveChip'); await wait(200); ok(await vis('#saveName'), '"Not saved" opens the Save dialog'); await shot(t, 'lesson-save');
    await t.click('#saveName', { clickCount: 3 }); await t.keyboard.type('Fractions: 1/2'); await t.keyboard.press('Enter');
    const f = await got(/\.castlesson$/); file = f && path.join(DL, f); ok(f === 'Fractions- 1-2.castlesson', 'Enter saves the lesson under its name (' + f + ')');
    ok(!!(await until(async () => !(await vis('#saveChip')))) && !(await vis('#saveDlg')), 'saved: dialog closes, "Not saved" goes away');
    const z = readZip(fs.readFileSync(file)), doc = JSON.parse(z.find(e => e.name === 'lesson.json').data); console.log('  ' + z.map(e => e.name).join(' '));
    ok(z.length === 3 && Buffer.compare(z.find(e => e.name === 'slides/001.jpg').data, A) === 0, 'the original pictures are inside, untouched');
    ok(!/secretname/i.test(JSON.stringify(z.map(e => e.name)) + JSON.stringify(doc)), 'no device or student names');
    ok(doc.items[2].marks[0].text === 'Answer 42' && doc.items[2].marks[0].h === true && doc.items[0].off === true && doc.items[2].r === 90 && doc.items[1].bg, 'hidden note, hidden layer, rotation and board are inside');
    await t.keyboard.press('r'); await wait(200); ok(await vis('#saveChip'), 'a change after saving: "Not saved" again');
    await t.reload(); await wait(1500); ok(await vis('#saveChip'), 'also after a reload');
    await uncover(); await t.click('#moreBtn'); await wait(200); await t.click('#mEnd'); await wait(200); ok(await vis('#endWarn'), 'End session warns about unsaved changes'); await shot(t, 'lesson-end');
    await t.click('#endSave'); await wait(200); ok(await t.$eval('#saveName', e => e.value) === 'Fractions: 1/2', 'the name is remembered'); await t.click('#saveNo'); await wait(200); ok(await vis('#endGo') && await vis('#endWarn'), 'Cancel goes back to End session');
    await t.click('#endGo'); await wait(1200);
  });
  await section('open', async () => {
    m = await start(); sid = m.sid; key = m.hostKey;
    ok(!(await ls(t, 'cast.lesson.' + sid)), 'new session, nothing in it');
    await open(file); ok(await toast(/opened 3 slides/), 'says how many slides were opened'); await wait(400);
    const now = await strip(); ok(now.map(x => x.board).join() === want.map(x => x.board).join() && now.every(x => !want.some(y => y.id === x.id)), 'same order, new ids'); ok(!(await vis('#add')), 'the Add device screen is out of the way');
    ok(await t.$eval('#counter', e => e.textContent) === '1 / 3', 'the first slide is on screen'); ok(!(await vis('#saveChip')), 'nothing to save yet');
    const ink = await json('cast.ink.' + sid), rot = await json('cast.rot.' + sid), off = await json('cast.inkoff.' + sid);
    ok(ink[now[2].id][0].text === 'Answer 42' && ink[now[2].id][0].h === true && ink[now[2].id][0].item === now[2].id, 'the note is back, still hidden'); ok(rot[now[2].id] === 90 && off[now[0].id] === 1 && ink[now[0].id][0].t === 'pen' && ink[now[1].id][0].t === 'pen', 'rotation, hidden layer, ink on photo and board are back');
    const srv = (await req(api(sid), { key })).json.photos; ok(srv.length === 2 && Buffer.compare((await req(api(sid, '/photos/' + now[0].id), { key })).buf, A) === 0, 'pictures arrive unchanged'); ok(!JSON.stringify(srv).includes('Answer'), 'the server never sees the notes');
    ok(/show marks/i.test(await t.$eval('#marksBtn', e => e.textContent)), 'Show marks waits on slide 1'); await shot(t, 'lesson-open');
    await t.keyboard.press('ArrowRight'); await t.keyboard.press('ArrowRight'); await wait(500); await t.keyboard.press('v');
    const p = await t.evaluate(n => { const f = document.querySelector('.frame').getBoundingClientRect(); return [f.left + (1 - n.y) * f.width, f.top + n.x * f.height]; }, ink[now[2].id][0]); await t.mouse.click(p[0] - 8, p[1] + 8); await wait(300);
    ok(!(await json('cast.ink.' + sid))[now[2].id][0].h, 'a click on the dot reveals the answer'); await shot(t, 'lesson-revealed'); ok(await vis('#saveChip'), 'and that is a change');
    await open(file); ok(await toast(/opened 3 slides/), 'opened a second time'); await wait(300); ok((await strip()).length === 6 && await t.$eval('#counter', e => e.textContent) === '4 / 6', 'added after the pages already there');
  });
  await section('undo', async () => {
    const at = async i => { await t.evaluate(i => document.querySelectorAll('#strip .thumb')[i].click(), i); await wait(400); }, ids = (await strip()).map(x => x.id), marks = async i => (await json('cast.ink.' + sid))[ids[i]] || [];
    const off = () => t.$eval('#undoBtn', e => e.disabled), z = async () => { await t.keyboard.down('Control'); await t.keyboard.press('z'); await t.keyboard.up('Control'); await wait(150); };
    const stroke = async y => { await t.keyboard.press('v'); await t.keyboard.press('p'); await wait(100); await t.mouse.move(560, y); await t.mouse.down(); await t.mouse.move(700, y + 30, { steps: 5 }); await t.mouse.up(); await wait(200); };
    await at(4); await t.keyboard.press('v'); await t.keyboard.press('p'); await wait(100); const was = JSON.stringify(await marks(4));
    ok(await off(), 'opened slide, nothing drawn yet: Undo is off'); await z(); ok(JSON.stringify(await marks(4)) === was, 'Ctrl+Z leaves the lesson alone');
    await stroke(250); await stroke(330); ok((await marks(4)).length === 3 && !(await off()), 'two strokes on top'); await z(); await z(); await z(); await z(); ok(JSON.stringify(await marks(4)) === was && await off(), 'Undo takes back those two and stops at the lesson');
    await t.keyboard.down('Control'); await t.keyboard.press('y'); await t.keyboard.up('Control'); await wait(150); ok((await marks(4)).length === 2, 'Redo brings one back');
    await t.reload(); await wait(1500); await at(4); await t.keyboard.press('v'); await t.keyboard.press('p'); await wait(100); await z(); await z(); await z(); ok(JSON.stringify(await marks(4)) === was && await off(), 'after a reload: your stroke can go, the lesson stays');
    await at(3); await t.keyboard.press('v'); await z(); ok((await json('cast.inkoff.' + sid))[ids[3]] === 1, 'Ctrl+Z with nothing to undo does not reveal hidden marks');
    await at(4); await t.evaluate(() => document.getElementById('clearBtn').click()); await wait(200); ok(!(await marks(4)).length, 'Clear removes lesson marks too'); await z(); ok(JSON.stringify((await marks(4)).map(m => m.id)) === JSON.stringify(JSON.parse(was).map(m => m.id)), 'and Undo brings them back');
    await t.evaluate(s => { localStorage.removeItem('cast.base.' + s); localStorage.setItem('cast.lesson.' + s, 'x'); }, sid); await t.reload(); await wait(1500); await at(4); await z(); ok((await marks(4)).length === 1, 'a lesson opened before this version is safe too'); await t.keyboard.press('v');
  });
  const mk = (name, doc, files = {}) => { const p = path.join(OUT, name); fs.writeFileSync(p, Buffer.from(zipSync({ ...(doc ? { 'lesson.json': strToU8(typeof doc === 'string' ? doc : JSON.stringify(doc)) } : {}), ...files }))); return p; };
  await section('bad files', async () => {
    const n = (await strip()).length, base = { app: 'cast-lesson', v: 1, name: 'x' }, J = { 'slides/001.jpg': new Uint8Array(A) }, page = { file: 'slides/001.jpg' };
    const t1 = async (f, re, what) => { await open(f); ok(await toast(re), what); await wait(1300); };
    fs.writeFileSync(path.join(OUT, 'junk.castlesson'), 'not a zip');
    await t1(path.join(OUT, 'junk.castlesson'), /damaged/, 'not a ZIP: "damaged"');
    await t1(mk('other.zip', null, { 'a.txt': strToU8('hi') }), /not a Cast lesson/, 'another ZIP: "not a Cast lesson"');
    await t1(mk('newer.castlesson', { ...base, v: 2, items: [page] }, J), /newer Cast/, 'newer format: says so');
    await t1(mk('missing.castlesson', { ...base, items: [page, { file: 'slides/002.jpg' }] }, J), /damaged/, 'a missing picture: nothing half-opened');
    await t1(mk('proto.castlesson', { ...base, items: [{ file: '__proto__' }] }), /damaged/, 'odd file names are refused');
    const big = mk('big.castlesson', { ...base, items: Array(120).fill(page) }, J); await t1(big, /room for 116.*nothing was added/i, 'too many photos: refused before anything is added');
    ok((await strip()).length === n, 'the session is unchanged');
    const evil = { ...base, name: '<img src=x onerror=alert(1)>\u202e', items: [{ bg: 'nope', r: 33, marks: [{ t: 'text', c: 'red;}', x: 0, y: 0, text: 'x', size: .03 }, { t: 'text', c: '#112233', x: 9, y: -4, size: 99, text: '<b>hi</b>', extra: { a: 1 }, id: 'same', b: 'zzz', d: 'url(x)' }, { t: 'pen', c: '#112233', w: .01, p: [[0, 'a']] }, { t: 'pen', c: '#112233', w: 1e9, p: [[0, 0], [1, 1e99]] }, null, 7] }] };
    await open(mk('evil.castlesson', evil)); ok(await toast(/opened 1 slide/), 'hostile file: opens what is valid'); const id = (await strip()).at(-1).id, l = (await json('cast.ink.' + sid))[id];
    ok(l.length === 2 && l[0].x === 1 && l[0].y === 0 && l[0].size === .5 && !l[0].extra && !l[0].b && !l[0].d && l[0].id !== 'same' && l[1].w === .2 && (await json('cast.boards.' + sid)).at(-1).bg === 'charcoal', 'only checked fields, inside their limits');
  });
  await section('stop', async () => {
    const n = (await strip()).length; await open(mk('long.castlesson', { app: 'cast-lesson', v: 1, name: 'Long', items: Array(40).fill({ file: 'slides/001.jpg' }) }, { 'slides/001.jpg': new Uint8Array(A) }));
    await until(async () => (await strip()).length >= n + 3); await shot(t, 'lesson-progress'); await t.keyboard.press('s'); await wait(150); ok(!(await vis('#saveDlg')), 'no saving while pages are still arriving'); await t.click('#pdfStop'); ok(await toast(/^stopped/), 'Stop ends it'); await wait(400);
    const k = (await strip()).length; ok(k < n + 40 && k > n, `what arrived stays (${k - n})`);
  });
  await section('pictures', async () => {
    await t.keyboard.press('s'); await savePics(t); ok(!!(await got(/^cast-.*\.zip$/)), 'Pictures still gives the ZIP'); ok(await vis('#saveChip'), 'which does not count as saving the lesson');
    await t.setViewport({ width: 820, height: 1180 }); await wait(400); await t.keyboard.press('s'); await wait(300); await shot(t, 'lesson-save-ipad');
    ok(await t.evaluate(() => { const d = document.getElementById('saveDlg'), r = d.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && d.scrollWidth <= d.clientWidth + 1; }), 'the dialog fits an upright iPad');
  });
  await endSession(sid, key);
} catch (e) { ok(false, 'crashed: ' + e.stack); }
await br.close();
process.exit();
