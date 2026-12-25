// v1.10: PDF from the teacher's phone. The phone only sends the file; the computer converts. API rules, order, page 1 stays up, computer closed,
// two screens, reload in the middle, Stop on either side, range, lost connection, bad / big files, background tab, not for students.
import fs from 'fs'; import path from 'path';
import { U, OUT, ok, wait, login, req, api, pptrCookie, createSession, device, jpegFile, endSession, sock, devHello } from './lib.mjs';
import { launch, newPage, until, bodyHas, shot } from './ui.mjs';
const br = await launch(), maker = await newPage(br), PART = 512 * 1024;
const section = async (n, fn) => { try { await fn(); } catch (e) { ok(false, n + ' crashed: ' + e.message); } };
const makePdf = async (name, n, pad = 0) => { await maker.setContent(Array.from({ length: n }, (_, i) => `<div style="height:90vh;font:60px serif;break-after:page">Page ${i + 1} 第${i + 1}课</div>`).join(''));
  const p = path.join(OUT, name); fs.writeFileSync(p, Buffer.concat([await maker.pdf({ width: '210mm', height: '297mm' }), Buffer.alloc(pad, 0x20)])); return p; };
const four = await makePdf('ph4.pdf', 4), twelve = await makePdf('ph12.pdf', 12, 1.6e6), long = await makePdf('ph55.pdf', 55), bad = path.join(OUT, 'phbad.pdf'), broken = path.join(OUT, 'phbroken.pdf'), big = path.join(OUT, 'phbig.pdf');
fs.writeFileSync(bad, 'just some text, no pdf'); fs.writeFileSync(broken, '%PDF-1.7\nrubbish'); fs.writeFileSync(big, Buffer.alloc(6e6, 0x25));

// like an Illustrator design: 1,000 small gradients, each with its own transparency mask (30 s per page without the graphics card)
const heavy = path.join(OUT, 'phheavy.pdf'), ob = (n, d, s) => `${n} 0 obj\n${s === undefined ? d : `<<${d}/Length ${s.length}>>\nstream\n${s}\nendstream`}\nendobj\n`;
fs.writeFileSync(heavy, '%PDF-1.4\n' + ob(1, '<</Type/Catalog/Pages 2 0 R>>') + ob(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>')
  + ob(3, '<</Type/Page/Parent 2 0 R/MediaBox[0 0 842 595]/Contents 4 0 R/Resources<</ExtGState<</G 5 0 R>>/Shading<</S 8 0 R>>>>>>')
  + ob(4, '', Array.from({ length: 1000 }, (_, i) => `q ${10 + i % 40 * 20} ${10 + (i / 40 | 0) * 22} 16 16 re W n /G gs 842 0 0 595 0 0 cm /S sh Q`).join('\n'))
  + ob(5, '<</Type/ExtGState/SMask<</Type/Mask/S/Luminosity/G 6 0 R>>>>')
  + ob(6, '/Type/XObject/Subtype/Form/BBox[-32768 -32768 32767 32767]/Group<</S/Transparency/CS/DeviceGray>>/Resources<</Shading<</M 9 0 R>>>>', '1 0 0 1 0 0 cm /M sh')
  + ob(7, '<</FunctionType 2/Domain[0 1]/C0[1 0.8 0.2]/C1[0.1 0.2 0.9]/N 1>>') + ob(8, '<</ShadingType 2/ColorSpace/DeviceRGB/Coords[0 0 1 0]/Extend[true true]/Function 7 0 R>>')
  + ob(9, '<</ShadingType 2/ColorSpace/DeviceGray/Coords[0 0 1 0]/Extend[true true]/Function 10 0 R>>') + ob(10, '<</FunctionType 2/Domain[0 1]/C0[0.4]/C1[1]/N 1>>') + 'trailer<</Root 1 0 R/Size 11>>\n%%EOF');

const api_ = async () => {
  const { sid, hostKey: key } = await createSession(await login()), T = await device(sid, key, 'teacher'), T2 = await device(sid, key, 'teacher', 'Other'), S = await device(sid, key, 'student');
  const P = (p, o) => req(api(sid, '/pdfs' + p), o), id = () => crypto.randomUUID(), by = 'screen-aaaa-1111', by2 = 'screen-bbbb-2222';
  const put = (i, n, body, dev = T) => P(`/${i}/${n}`, { method: 'PUT', dev, body });
  const data = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(Array.from({ length: 700000 }, (_, i) => i * 7 & 255))]), a = data.subarray(0, PART), b = data.subarray(PART), i1 = id();
  const V = fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim(), h0 = sock(sid, { role: 'host', key }); ok((await h0.next('state')).v === V, 'the server says which version is current');
  const sent = async () => { const x = id(); await P('', { dev: T, json: { id: x, name: 'x', size: 20 } }); return { x, s: (await put(x, 0, Buffer.from('%PDF-1.7 123456789 0'))).json.screen }; };
  const o1 = await sent(); ok(o1.s === 'old', 'only an old page open: the phone is told'); ok((await P('/' + o1.x, { key, json: { action: 'claim', by } })).status === 200, 'an old page still gets the job when it is the only one'); await P('/' + o1.x, { method: 'DELETE', dev: T });
  const h = sock(sid, { role: 'host', key, v: V }); await h.next('state');
  const o2 = await sent(); ok(o2.s === 'new' && (await P('/' + o2.x, { key, json: { action: 'claim', by } })).status === 409 && (await P('/' + o2.x, { key, json: { action: 'claim', by: by2, v: V } })).status === 200, 'an up-to-date page goes before an old one'); await P('/' + o2.x, { method: 'DELETE', dev: T }); await wait(200); h.msgs.length = 0; const ds = sock(sid, devHello(T)); await ds.next('state');
  ok((await P('', { dev: S, json: { id: id(), name: 'x', size: 100 } })).status === 403 && (await P('', { json: { id: id(), name: 'x', size: 100 } })).status === 403, 'students and strangers cannot send PDFs');
  ok((await P('', { dev: T, json: { id: id(), name: 'x', size: 5 * 1024 * 1024 + 1 } })).status === 413, 'over 5 MB refused');
  ok((await P('', { dev: T, json: { id: i1, name: 'Unit\u0000 1.pdf', size: data.length } })).status === 201, 'announce');
  ok((await put(i1, 0, a, T2)).status === 404 && (await P('/' + i1, { method: 'DELETE', dev: T2 })).status === 404, 'another phone cannot touch it');
  let cut = 0; for (let k = 0; k < 40; k++) await put(i1, 1, a, k % 2 ? T2 : T).then(r => { if (r.status !== (k % 2 ? 404 : 400)) cut++; }, () => cut++);
  ok(cut === 0, 'a refused part gets its answer, never a cut connection (' + cut + ' of 40)');
  ok((await put(i1, 1, a)).status === 400 && (await put(i1, 2, b)).status === 400, 'wrong part size or number refused');
  await put(i1, 1, b); await put(i1, 1, b); ok((await P('', { dev: T, json: { id: i1, name: 'x', size: data.length } })).json.state === 'up', 'a part sent twice counts once');
  const rd = (await put(i1, 0, a)).json; ok(rd.state === 'ready' && rd.screen === 'new', 'complete → ready (parts in any order), and a computer is open');
  const ev = await h.next('pdf'); ok(ev?.pdf.id === i1 && ev.pdf.name === 'Unit 1.pdf', 'the computer is told, name cleaned');
  const act = (i, o) => P('/' + i, { key, json: { v: V, ...o } });
  ok((await P('/' + i1, { key })).status === 410 && (await P('/' + i1, { dev: T })).status === 403, 'bytes only for a computer that claimed it');
  ok((await act(i1, { action: 'claim', by })).status === 200 && (await act(i1, { action: 'claim', by: by2 })).status === 409 && (await act(i1, { action: 'claim', by })).status === 200, 'one screen gets it; the same screen may resume');
  ok((await P('/' + i1, { key })).buf.equals(data), 'file arrives byte for byte');
  h.send({ t: 'pdf-beat', by: by2, id: i1 }); ok((await h.next('pdf-gone'))?.id === i1, 'a screen that lost the job is told');
  ok((await act(i1, { action: 'end', by: by2, state: 'done' })).status === 410, 'another screen cannot end it');
  await act(i1, { action: 'end', by, state: 'done' });
  ok((await put(i1, 1, b)).json.state === 'done' && (await P('/' + i1, { key })).status === 410, 'done: file deleted, a late repeat of a part is harmless');
  const bt = id(); await P('', { dev: T, json: { id: bt, name: 'x', size: 20 } }); ok((await put(bt, 0, Buffer.alloc(20, 65))).status === 415, 'not a PDF → 415');
  const ids = []; for (let k = 0; k < 3; k++) { const x = id(); ids.push(x); await P('', { dev: T, json: { id: x, name: 'x', size: 20 } }); await put(x, 0, Buffer.from('%PDF-1.7 123456789 0')); }
  ok((await P('', { dev: T, json: { id: id(), name: 'x', size: 20 } })).status === 409, 'at most 3 waiting');
  const h2 = sock(sid, { role: 'host', key }); ok((await h2.next('state')).pdfs.length === 3, 'a computer that opens later sees what is waiting');
  h.msgs.length = 0; await P('/' + ids[0], { method: 'DELETE', dev: T }); ok((await h.next('pdf-gone'))?.id === ids[0], 'Stop on the phone tells the computer');
  await endSession(sid, key); ok((await put(ids[1], 0, Buffer.alloc(20))).status >= 400, 'gone with the session');
};

const setup = async () => {
  const ck = await login(), { sid, hostKey: key } = await createSession(ck);
  const phone = async role => { const d = await device(sid, key, role, 'QA ' + role), p = await newPage(br, 390, 844); p.urls = []; p.csp = []; p.on('request', r => p.urls.push(r.url())); p.on('console', m => { if (/Content Security Policy/i.test(m.text())) p.csp.push(m.text()); });
    await p.evaluateOnNewDocument(v => localStorage.setItem('cast.dev', JSON.stringify(v)), { sid, ...d }); await p.goto(U + '/c#' + sid); await until(() => p.$eval('#s-cam', e => !e.hidden)); return p; };
  const screen = async pre => { const t = await newPage(br, 1280, 800); if (pre) await pre(t); await t.browserContext().setCookie(pptrCookie(ck)); t.gets = []; t.on('request', r => { if (r.method() === 'GET' && /\/photos\//.test(r.url())) t.gets.push(r.url()); }); await t.goto(U + '/'); await until(() => t.$eval('#app', e => !e.hidden)); await wait(500); return t; };
  const photos = async () => ((await req(api(sid), { key })).json?.photos || []).filter(x => x.state === 'reel');
  const has = n => until(async () => (await photos()).length >= n, 40000), idle = p => until(() => p.$eval('#pdf-box', e => e.hidden), 40000), seen = (p, s) => p.$eval(s, e => !e.hidden && e.getBoundingClientRect().width > 0);
  const text = p => p.$eval('#pdf-text', e => e.textContent), counter = t => t.$eval('#counter', e => e.textContent), pick = async (p, f) => (await p.$('#pick-pdf')).uploadFile(f);
  return { ck, sid, key, phone, screen, photos, has, idle, seen, text, counter, pick, end: () => endSession(sid, key) };
};
const uiA = async () => {
  const { phone, screen, photos, has, idle, seen, text, counter, pick, end } = await setup(), p = await phone('teacher'), st = await phone('student'), t = await screen();
  await (await p.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: 6 });
  ok(await seen(p, '#choose-pdf') && !(await seen(st, '#choose-pdf')), 'Choose PDF for the teacher\'s phone only');
  ok(await seen(p, '#pdf-tip') && !(await seen(st, '#pdf-tip')), 'complex PDF note on the teacher\'s phone only'); await shot(p, 'phonepdf-tip');
  ok(await p.evaluate(() => { const c = document.querySelector('#controls').getBoundingClientRect(); return c.top >= 0 && c.bottom <= innerHeight + 1; }), 'the note fits on the phone');
  await p.click('#pdf-tip-ok'); ok(!(await seen(p, '#pdf-tip')) && await seen(p, '#choose-pdf'), 'OK hides it'); await p.reload(); await until(() => p.$eval('#choose-pdf', e => !e.hidden)); await wait(300); ok(!(await seen(p, '#pdf-tip')), 'and it stays away after a reload'); await (await p.createCDPSession()).send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await pick(p, four); ok(await bodyHas(p, /PDF sent ✓/, 15000) && await seen(p, '#choose-pdf'), 'phone: sent, and done'); await has(4); await idle(p); const ph = await photos();
  ok(ph.length === 4 && ph.every((x, i) => Math.max(x.w, x.h) === 2000 && x.from === 'host' && (!i || ph[i - 1].seq < x.seq)), '4 pages, in order, made by the computer');
  await wait(400); ok(await counter(t) === '1 / 4' && await t.$eval('#newPill', e => e.hidden), 'big screen stays on page 1');
  ok(await bodyHas(t, /Added 4 pages in \d+\.\d s/), 'computer says how long it took: ' + await t.$eval('#toast', e => e.textContent)); ok(!t.gets.length, 'no page is downloaded again (' + t.gets.length + ')');
  ok(!p.urls.some(u => /pdfjs/.test(u)), 'the phone never loads the PDF engine');
  await (await p.$('#pick-gallery')).uploadFile(jpegFile('after.jpg', 4000)); ok(!!(await until(async () => await counter(t) === '5 / 5')), 'a photo afterwards is shown at once');
  await pick(p, big); ok(await bodyHas(p, /5\.7 MB\. The limit from a phone is 5 MB/), 'too big: says so before sending');
  await pick(p, bad); ok(await bodyHas(p, /isn.t a PDF/, 8000), 'not a PDF: explained'); await idle(p);
  await pick(p, broken); ok(await bodyHas(t, /Can.t open phbroken/, 15000), 'broken PDF: explained on the computer'); await idle(p); await wait(1300);
  // long PDF: the computer asks
  await pick(p, long); await until(() => t.$eval('#pdfDlg', e => e.open), 15000); ok(await t.$eval('#pdfDlg', e => e.open) && !(await seen(p, '#pdf-box')), 'over 50 pages: the computer asks, the phone is free'); await t.keyboard.press('Escape'); await until(() => t.$eval('#pdfDlg', e => !e.open));
  // stop: while sending (phone), while adding (computer)
  await p.setRequestInterception(true); let slow = true; p.on('request', async r => { if (slow && /\/pdfs\/[^/]+\/1$/.test(r.url()) && r.method() === 'PUT') await wait(1500); r.continue().catch(() => {}); });
  const n0 = (await photos()).length; await pick(p, twelve); await until(async () => /\d+%/.test(await text(p))); await shot(p, 'phonepdf-sending'); ok(await seen(p, '#choose'), 'photos can be sent meanwhile');
  await p.click('#pdf-stop'); ok(await bodyHas(p, /Stopped/), 'Stop on the phone'); await wait(2500); ok((await photos()).length === n0, 'nothing of a stopped PDF arrives'); slow = false;
  await pick(p, twelve); await has(n0 + 2); await t.click('#pdfStop'); ok(await bodyHas(t, /Stopped\. \d+ pages? added/, 8000), 'Stop on the computer'); await wait(500); const n = (await photos()).length; await wait(900); ok(n < n0 + 12 && (await photos()).length === n, 'and it stays stopped (' + (n - n0) + ' of 12)');
  ok(!p.csp.length, 'no CSP violations'); await end();
};
const uiB = async () => {
  const { ck, phone, screen, photos, has, idle, text, counter, pick, end } = await setup(), p = await phone('teacher');
  await pick(p, twelve); ok(await bodyHas(p, /PDF sent ✓ Open Cast on the computer/, 15000), 'computer closed: says so, the PDF waits'); await shot(p, 'phonepdf-wait');
  await shot(p, 'phonepdf-wait'); await p.close();   // phone put away
  let t = await screen(); const t2 = await screen(), at = parseInt(await counter(t2)); await has(4); await t.reload(); await has(12); await wait(2500);
  const ph = await photos(); ok(ph.length === 12, 'opened later on two screens, one reloaded in the middle: 12 pages, none twice (' + ph.length + ')');
  ok(ph.every((x, i) => !i || ph[i - 1].seq < x.seq), 'still in order'); ok(parseInt(await counter(t2)) === at, 'the other screen stays where it was (' + await counter(t2) + ')');
  await t2.close();
  // weak connection while sending
  const q = await phone('teacher'); await q.setRequestInterception(true); let fail = 2; q.on('request', r => { /\/pdfs\/[^/]+\/1$/.test(r.url()) && fail-- > 0 ? r.abort('failed') : r.continue(); });
  await pick(q, twelve); ok(!!(await until(async () => /Waiting for the connection/.test(await text(q)), 8000)), 'connection lost while sending: says so'); await has(24); await idle(q); ok((await photos()).length === 24, 'then carries on');
  // a page still open from before an update, in front, next to an up-to-date one
  ok(await t.$eval('#updBar', e => e.hidden), 'no update notice on a current page');
  const v = fs.readFileSync(new URL('../VERSION', import.meta.url), 'utf8').trim(), oldJs = (await (await fetch(U + '/assets/present.' + v + '.js')).text()).replaceAll('"' + v + '"', '"1.10.1"'), old = await newPage(br, 1280, 800);
  await old.setRequestInterception(true); old.on('request', r => /assets\/present\..*\.js$/.test(r.url()) ? r.respond({ contentType: 'text/javascript', body: oldJs }) : r.continue());
  await old.browserContext().setCookie(pptrCookie(ck)); await old.goto(U + '/'); ok(!!(await until(() => old.$eval('#updBar', e => !e.hidden))), 'an old page offers Reload'); await shot(old, 'phonepdf-update'); await old.bringToFront();
  const c1 = (await photos()).length; await pick(q, four); await has(c1 + 4); ok(await bodyHas(t, /Added 4 pages/, 8000) && !(await old.$eval('#toast', e => /Added/.test(e.textContent))), 'the up-to-date page converts, not the old one'); await old.close();
  // background tab: no animation frames
  await t.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => true }); window.requestAnimationFrame = () => 0; });
  await pick(q, four); ok(!!(await until(async () => (await photos()).length === c1 + 8, 20000)), 'works while the computer shows another tab');
  const secs = async (f, n) => { const c = (await photos()).length; await t.$eval('#toast', e => { e.textContent = ''; }); const t1 = Date.now(); await pick(q, f); await has(c + n); const s = (Date.now() - t1) / 1000; await until(() => t.$eval('#toast', e => /Added/.test(e.textContent))); return s; };
  const hs = await secs(heavy, 1); ok(hs < 12, 'design PDF with 1,000 gradient masks in reasonable time (' + hs.toFixed(1) + ' s)');
  if (process.env.EXTRA_PDF) { const s = await secs(process.env.EXTRA_PDF, 2); ok(s < 15, 'extra PDF: ' + s.toFixed(1) + ' s from phone to all pages, computer says ' + await t.$eval('#toast', e => e.textContent)); }
  await end();
};
// which screen converts (v1.11.2): computers before iPads, the computer used last first, an iPad alone after 5 s
const uiC = async () => {
  const { phone, screen, photos, has, idle, pick, end } = await setup(), p = await phone('teacher');
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const pad = await screen(async t => { await t.setUserAgent(mac); await t.evaluateOnNewDocument(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 })); });
  const away = t => t.evaluate(() => { const n = Date.now.bind(Date); Date.now = () => n() + 30 * 60e3; });   // as if nobody touched it for 30 min
  const a = await screen(), b = await screen(), all = { pad, a, b };
  const send = async (scr) => { for (const t of scr) await t.$eval('#toast', e => { e.textContent = ''; }); const c = (await photos()).length; await pick(p, four); await until(async () => (await photos()).length > c, 30000); const first = Date.now(); await has(c + 4); await idle(p); await wait(700);
    const by = []; for (const t of scr) if (/^Added 4/.test(await t.$eval('#toast', e => e.textContent))) by.push(Object.keys(all).find(k => all[k] === t)); return { by: by.join(), n: (await photos()).length - c, first }; };
  await away(a); await b.mouse.click(640, 300);
  let r = await send([pad, a, b]); ok(r.by === 'b' && r.n === 4, 'iPad and two computers: the computer used last converts, once ' + JSON.stringify(r));
  ok(await a.$eval('#toast', e => /another screen/.test(e.textContent)), 'the other computer says so');
  await away(b); await a.mouse.click(640, 300);
  r = await send([pad, a, b]); ok(r.by === 'a' && r.n === 4, 'then the other computer was used last: it converts ' + JSON.stringify(r));
  await b.close(); await a.evaluate(() => { const n = Date.now.bind(Date); Date.now = () => n() + 90 * 60e3; });
  r = await send([pad, a]); ok(r.by === 'a' && r.n === 4, 'an idle computer still goes before an iPad ' + JSON.stringify(r));
  await a.close(); await wait(500); const t0 = Date.now();
  r = await send([pad]); ok(r.by === 'pad' && r.n === 4 && r.first - t0 >= 5000 && r.first - t0 < 12000, 'only an iPad open: it converts after 5 s (' + ((r.first - t0) / 1000).toFixed(1) + ' s to page 1)');
  ok(await pad.$eval('#pdfTip', e => !e.hidden && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth), 'iPad converting: complex PDF note'); await shot(pad, 'phonepdf-ipad-tip');
  await pad.click('#pdfTipOk'); await send([pad]); ok(await pad.$eval('#pdfTip', e => e.hidden), 'dismissed: not shown again for the next PDF');
  await pad.reload(); await until(() => pad.$eval('#app', e => !e.hidden)); await wait(500); await send([pad]); ok(await pad.$eval('#pdfTip', e => e.hidden), 'nor after a reload');
  await end();
  const s2 = await setup(), p2 = await s2.phone('teacher'); await p2.evaluate(v => localStorage.setItem('cast.pdfTip', v), 'OLDSESSION'); await p2.reload(); await until(() => p2.$eval('#choose-pdf', e => !e.hidden)); await wait(300); ok(await s2.seen(p2, '#pdf-tip'), 'a new session shows the note again');
  const c = await s2.screen(); await s2.pick(p2, four); await s2.has(4); ok(await c.$eval('#pdfTip', e => e.hidden), 'never on a computer'); await s2.end();
};
await Promise.all([section('api', api_), section('uiA', uiA), section('uiB', uiB), section('uiC', uiC)]);
await br.close(); process.exit();
process.exit();
