// v1.14.7: dead connections are noticed, hanging uploads end, Save makes sound ZIPs piece by piece, marks are stored in batches, files of the version before are kept.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { U, OUT, ok, skip, wait, req, api, login, pptrCookie, upload, jpeg, device, endSession, newTeacher, jpegFile } from './lib.mjs';
import { launch, newPage, click, until } from './ui.mjs';
const br = await launch(), done = [];
const SOCK = () => { const W = window.WebSocket; window.__ws = []; window.WebSocket = class extends W { constructor(...a) { super(...a); window.__ws.push(this); }
  set onmessage(f) { super.onmessage = e => { if (!this.__dead) f(e); }; } get onmessage() { return super.onmessage; } }; window.__kill = () => { for (const w of window.__ws) w.__dead = true; }; };
const phone = async (T, d, prep) => { const p = await newPage(br, 390, 780); if (prep) await prep(p); await p.goto(U + '/v'); await p.evaluate(v => localStorage.setItem('cast.dev', v), JSON.stringify({ sid: T.sid, ...d })); await p.goto(U + '/c'); await until(() => p.evaluate(() => document.getElementById('dot').classList.contains('green'))); return p; };
const photos = async T => (await req(api(T.sid), { key: T.hostKey })).json.photos.length;
const start = async (opts = []) => { const ck = await login(), t = await newPage(br, 1280, 800); for (const f of opts) await t.evaluateOnNewDocument(f); await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  const s = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }); done.push(s); await wait(400); return { t, ...s }; };
const online = p => p.evaluate(() => dispatchEvent(new Event('online')));
const part = async (what, fn) => { try { await fn(); } catch (e) { ok(false, what + ' crashed: ' + e.stack); } };

const dead = part('connections', async () => {
  const S = await start([SOCK]), w = (await req(api(S.sid, '/watch'), { key: S.hostKey, json: { on: true, by: 'qa-screen-1' } })).json;
  const v = await newPage(br, 800, 600); await v.evaluateOnNewDocument(SOCK); await v.goto(`${U}/v#${S.sid}.${w.key}`); const d = await device(S.sid, S.hostKey, 'student', 'Ana'), p = await phone(S, d, p => p.evaluateOnNewDocument(SOCK));
  await wait(800); const n = x => x.evaluate(() => window.__ws.length), all = [['main screen', S.t], ['class viewer', v], ['phone', p]];
  for (const [, x] of all) await online(x); await wait(11500);
  for (const [what, x] of all) ok(await n(x) === 1, what + ': a working connection is left alone');
  for (const [, x] of all) { await x.evaluate(() => window.__kill()); await online(x); } await upload(S.sid, jpeg(3000, 'dead'), { key: S.hostKey }); const t0 = Date.now();
  for (const [what, x] of all) ok(await until(async () => await n(x) === 2, 14000), `${what}: a dead connection is replaced (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  ok(await until(() => S.t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 1 && document.getElementById('dot').classList.contains('ok')), 4000), 'and the photo sent meanwhile appears');
});

const hang = part('uploads', async () => {
  const T = await newTeacher(); done.push(T); const mk = async name => { const d = await device(T.sid, T.hostKey, 'teacher', name), s = { posts: 0 };
    s.p = await phone(T, d, async p => { await p.setRequestInterception(true); p.on('request', q => { if (q.method() === 'POST' && q.url().endsWith('/photos') && ++s.posts === 1) return; q.continue(); }); }); return s; };
  const a = await mk('A'), b = await mk('B'), pick = (s, f) => s.p.$('#pick-gallery').then(h => h.uploadFile(jpegFile(f, 4000)));
  await pick(a, 'st-a.jpg'); await until(() => a.posts === 1); await wait(3400); ok(await photos(T) === 0, 'an upload hangs'); const t0 = Date.now(); await online(a.p); ok(await until(async () => await photos(T) === 1, 3000), `back online: sent again at once (${Date.now() - t0} ms)`);
  await pick(b, 'st-b.jpg'); await until(() => b.posts === 1); const t1 = Date.now(); ok(await until(async () => await photos(T) === 2, 28000) && Date.now() - t1 > 18000, `without any sign: sent again after the time limit (${((Date.now() - t1) / 1000).toFixed(0)} s)`);
  await wait(600); ok(await photos(T) === 2 && a.posts === 2 && b.posts === 2, 'nothing arrives twice'); ok(await b.p.$eval('#count', e => e.textContent) === '1 sent', 'the phone says sent');
});

const ink = part('marks and Save', async () => {
  const S = await start([() => { const o = Storage.prototype.setItem; window.__set = []; Storage.prototype.setItem = function (k, v) { window.__set.push(k.split('.').slice(0, 2).join('.')); return o.call(this, k, v); }; const u = URL.createObjectURL; window.__zips = []; URL.createObjectURL = b => { if (/zip|octet/.test(b.type)) window.__zips.push(b); return u.call(URL, b); }; }]), { t, sid } = S;
  for (let i = 0; i < 3; i++) await upload(sid, jpeg(6000, 'Z' + i), { key: S.hostKey }); await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 3)); await wait(300); await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); });
  const stroke = async y => { await t.mouse.move(560, y); await t.mouse.down(); await t.mouse.move(680, y + 20, { steps: 3 }); await t.mouse.up(); }, saved = () => t.evaluate(s => Object.values(JSON.parse(localStorage.getItem('cast.ink.' + s) || '{}')).flat().length, sid);
  await t.keyboard.press('p'); await wait(200); await t.evaluate(() => { window.__set = []; }); const t0 = Date.now(); for (let i = 0; i < 8; i++) await stroke(180 + i * 30); await wait(400); const ms = Date.now() - t0, w = await t.evaluate(() => window.__set.filter(k => k === 'cast.ink').length);
  ok(await saved() === 8 && w <= Math.ceil(ms / 300) && w < 8, `8 quick strokes: all stored, in ${w} writes`);
  await stroke(450); await t.reload(); await wait(900); ok(await saved() === 9, 'a stroke right before a reload is kept');
  await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); }); await t.keyboard.press('n'); await wait(300);
  await t.keyboard.press('s'); await t.waitForSelector('#saveDlg[open]'); await t.click('#savePics'); ok(await until(() => t.evaluate(() => window.__zips.length === 1), 8000), 'pictures saved');
  const b64 = await t.evaluate(async () => { const b = new Uint8Array(await window.__zips[0].arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); }), f = path.join(OUT, 'steady.zip'), dir = path.join(OUT, 'steady-zip'); fs.writeFileSync(f, Buffer.from(b64, 'base64'));
  const run = (c, a) => { try { return execFileSync(c, a, { encoding: 'utf8' }); } catch (e) { return 'ERROR ' + (e.stderr || e.message); } };
  const u = run('/usr/bin/unzip', ['-t', f]); ok(/No errors detected/.test(u), 'unzip finds no errors'); fs.rmSync(dir, { recursive: true, force: true }); const x = run('/usr/bin/ditto', ['-x', '-k', f, dir]); const files = x.startsWith('ERROR') ? [] : fs.readdirSync(path.join(dir, fs.readdirSync(dir)[0])).sort();
  ok(files.map(n => n.replace(/-laptop/i, '')).join() === '01-photo.jpg,02-photo.jpg,03-photo-annotated.png,03-photo.jpg,04-board.png', 'the Mac opens it: ' + files); const py = run('/usr/bin/python3', ['-I', '-c', 'import zipfile,sys;print(zipfile.ZipFile(sys.argv[1]).testzip())', f]); ok(py.trim() === 'None', 'Python too');
  await endSession(sid, S.hostKey); await wait(1500); ok(await t.evaluate(s => Object.keys(localStorage).filter(k => k.includes(s)).join(), sid) === '', 'session over: no marks are left behind');
});

const kept = part('kept files', async () => {
  const root = new URL('../.deployed/', import.meta.url), cur = fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim(); const old = fs.existsSync(root) ? fs.readdirSync(root).filter(v => /^\d/.test(v) && v !== cur) : [];
  if (!old.length) return skip('no earlier version deployed from this computer');
  for (const v of old) { const r = await req(`/assets/present.${v}.js`), c = await req(`/assets/present.${v}.css`); ok(r.status === 200 && r.buf.length > 1e5 && c.status === 200 && /css/.test(c.headers.get('content-type')), `files of ${v} are still there`); }
});
await Promise.all([dead, hang, ink, kept]);
for (const s of done) await endSession(s.sid, s.hostKey).catch(() => {});
await br.close(); process.exit();
