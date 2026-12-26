// v1.12 text notes: make, wrap, select, edit, move, width, size, background, hide / reveal, delete, colour, undo; Hide marks;
// class viewers never get hidden text; ZIP leaves hidden marks out; rotated page; Simple mode; touch; old plain text still works.
import fs from 'fs';
import path from 'path';
import { U, OUT, ok, wait, req, api, login, pptrCookie, upload, endSession, readZip } from './lib.mjs';
import { savePics, launch, newPage, click, find, until, shot, ls, advanced } from './ui.mjs';
const br = await launch();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message); } };
try {
  const ck = await login(), t = await newPage(br, 1280, 800);
  await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(600); await click(t, 'Start session', /^start session$/i);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }), key = my.hostKey, sid = my.sid;
  const b64 = await t.evaluate(async () => { const k = document.createElement('canvas'); k.width = 1200; k.height = 900; const x = k.getContext('2d'); x.fillStyle = '#7b8a99'; x.fillRect(0, 0, 1200, 900); return (k.toDataURL('image/jpeg')).split(',')[1]; });
  for (let i = 0; i < 2; i++) { await upload(sid, Buffer.from(b64, 'base64'), { key, w: 1200, h: 900 }); }
  await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 2));
  await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); }); await wait(500);
  const pid = await t.evaluate(() => document.querySelector('#strip .thumb.cur').dataset.id);
  const notes = async () => (JSON.parse(await ls(t, 'cast.ink.' + sid) || '{}')[pid] || []);
  const last = async () => (await notes()).at(-1);
  const vis = sel => t.evaluate(s => { const e = document.querySelector(s); if (!e || e.closest('[hidden]')) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; }, sel);
  const act = async a => { await t.click(`[data-note=${a}]`); await wait(200); };
  const undo = async () => { await t.keyboard.down('Control'); await t.keyboard.press('z'); await t.keyboard.up('Control'); await wait(250); };
  const px = (p, x, y) => p.evaluate((x, y) => { const c = document.querySelectorAll('.frame canvas')[1], r = c.getBoundingClientRect(); if (!c.width) return [0, 0, 0, 0]; return [...c.getContext('2d').getImageData(Math.round((x - r.left) / r.width * c.width), Math.round((y - r.top) / r.height * c.height), 1, 1).data]; }, x, y);

  const uncover = async p => { await p.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); }); await wait(200); };
  await section('make', async () => {
    ok(!(await vis('#marksBtn')), 'no Hide marks button while the page has no marks');
    await t.keyboard.press('p'); await wait(200);
    ok(!!(await vis('#toolText')) && !(await vis('#shapesBtn')), 'Simple mode: Text button in the pen bar, no Shapes');
    await t.click('#toolText'); await wait(150);
    await t.mouse.click(500, 250); await wait(200);
    ok(await t.evaluate(() => document.activeElement?.className === 'ink-text'), 'a click opens a text field with the caret in it');
    ok(!!(await vis('.note-bar')), 'the small bar shows while typing');
    await t.keyboard.type('First line'); await wait(150); const w1 = (await vis('.note-box')).w; await t.keyboard.type(' and more'); await wait(150); const b2 = await vis('.note-box');
    ok(b2.w > w1 + 20, `the box grows with the text (${w1 | 0} -> ${b2.w | 0})`);
    await t.keyboard.press('Enter'); await t.keyboard.type('Second'); await wait(150); ok((await vis('.note-box')).h > b2.h * 1.5, 'Enter makes a new line');
    await shot(t, 'notes-typing');
    await t.mouse.click(700, 480); await wait(300);
    let n = await notes(); ok(n.length === 1 && n[0].text === 'First line and more\nSecond' && n[0].b === 'card', 'a click outside keeps it, on a card');
    ok(!(await vis('.ink-text')) && !(await vis('.note-bar')), 'and makes no second box');
    ok(!!(await vis('#marksBtn')), 'Hide marks button appears');
    const c = await px(t, b2.x + 5, b2.y + b2.h * .6); ok(c[0] > 240 && c[3] > 200, 'light card on a photo ' + c);
  });
  await section('wrap', async () => {
    await t.mouse.click(700, 420); await wait(200); await t.keyboard.type('This is a much longer explanation that has to wrap before it reaches the end of the page, because nobody wants to scroll'); await wait(100);
    const b = await vis('.note-box'), f = await vis('.frame'), ta = await t.$eval('.ink-text', e => [e.scrollHeight, e.clientHeight]);
    ok(b.x + b.w <= f.x + f.w + 2 && b.h > 90, `long text wraps inside the page (${b.w | 0} x ${b.h | 0})`); ok(ta[0] <= ta[1] + 3, 'nothing is cut off while typing ' + ta);
    await t.keyboard.press('Escape'); await wait(200); ok((await notes()).length === 2 && !!(await vis('.note-bar')), 'Esc keeps the text and leaves it selected');
    // width handle
    const h = await vis('.note-handle'); await t.mouse.move(h.x + 20, h.y + 22); await t.mouse.down(); await t.mouse.move(h.x - 100, h.y + 22, { steps: 6 }); await t.mouse.up(); await wait(250);
    const c = await vis('.note-box'); ok(c.w < b.w - 80 && c.h > b.h && (await last()).tw > 0, `the side handle makes it narrower and taller (${c.w | 0} x ${c.h | 0})`);
    await undo(); ok(!(await last()).tw, 'one undo brings the width back');
    await shot(t, 'notes-wrap');
    await act('del'); ok((await notes()).length === 1, 'bin deletes the note'); await undo(); ok((await notes()).length === 2, 'undo brings it back');
    await t.mouse.click(760, 440); await wait(200); await t.keyboard.press('Delete'); await wait(300);
    ok((await notes()).length === 1 && (await t.evaluate(() => document.querySelectorAll('#strip .thumb').length)) === 2, 'Delete key removes the selected note, not the photo');
  });
  await section('edit', async () => {
    await t.mouse.click(520, 265); await wait(200); ok(!!(await vis('.note-bar')) && !(await vis('.ink-text')), 'first tap selects'); await shot(t, 'notes-selected');
    await t.mouse.click(520, 265); await wait(200); ok(!!(await vis('.ink-text')), 'second tap edits');
    await t.keyboard.type('!'); await t.keyboard.press('Escape'); await wait(200); ok((await last()).text.endsWith('Second!'), 'text changed');
    const s0 = (await last()).size; await act('bigger'); await act('bigger'); const s1 = (await last()).size; ok(s1 > s0 * 1.35, 'A+ twice: bigger'); await act('smaller'); ok((await last()).size < s1, 'A−: smaller');
    await act('style'); ok((await last()).b === 'yellow', 'background: yellow'); await act('style'); ok(!(await last()).b, 'background: none'); await act('style'); ok((await last()).b === 'card', 'background: card again');
    await t.click('#swatches .swatch:nth-child(2)'); await wait(200); ok((await last()).c === '#1f6fe0', 'a pen bar colour changes the selected note');
    const a = await last(); await t.mouse.move(520, 265); await t.mouse.down(); await t.mouse.move(620, 365, { steps: 6 }); await t.mouse.up(); await wait(250);
    const b = await last(); ok(b.x > a.x + .05 && b.y > a.y + .05 && b.text === a.text, 'drag moves it'); await undo(); ok(Math.abs((await last()).x - a.x) < .001, 'one undo moves it back');
    await t.mouse.move(520, 265); await t.mouse.down(); await t.mouse.move(1270, 700, { steps: 8 }); await t.mouse.up(); await wait(250);
    const q = await vis('.note-box'), f = await vis('.frame'); ok(q.x + q.w <= f.x + f.w + 2 && q.y + q.h <= f.y + f.h + 2, 'it cannot leave the page'); await undo();
    await t.mouse.click(520, 265); await wait(150); if (!(await vis('.ink-text'))) { await t.mouse.click(520, 265); await wait(150); }
    await t.click('#swatches .swatch:nth-child(1)'); await wait(150); ok(!!(await vis('.ink-text')), 'changing the colour while typing keeps the text field'); await t.keyboard.press('Escape'); await wait(150);
  });
  const c = await newPage(br, 900, 700);
  const got = []; const cdp = await c.createCDPSession(); await cdp.send('Network.enable'); cdp.on('Network.webSocketFrameReceived', e => got.push(e.response.payloadData));
  await section('move by the border', async () => {
    if (!(await vis('.note-bar'))) { await t.mouse.click(520, 265); await wait(150); }
    if (!(await vis('.ink-text'))) { await t.mouse.click(520, 265); await wait(150); }
    const a = await vis('.note-box'), s0 = await last(); ok(await t.evaluate((x, y) => getComputedStyle(document.elementFromPoint(x, y)).cursor === 'move', a.x + 40, a.y - 6), 'the border has the move cursor');
    await t.mouse.move(a.x + 40, a.y - 6); await t.mouse.down(); await t.mouse.move(a.x + 100, a.y + 54, { steps: 5 }); await t.mouse.up(); await wait(150);
    const b = await vis('.note-box'); ok(Math.abs(b.x - a.x - 60) < 3 && Math.abs(b.y - a.y - 60) < 3 && await t.evaluate(() => document.activeElement?.className === 'ink-text'), 'dragging the border moves the note and typing goes on');
    await t.keyboard.press('Escape'); await wait(200); const s1 = await last(); ok(s1.x > s0.x + .05 && s1.text === s0.text, 'the new place is kept');
    await t.mouse.move(b.x + 40, b.y - 6); await t.mouse.down(); await t.mouse.move(b.x + 90, b.y - 6, { steps: 5 }); await t.mouse.up(); await wait(200); ok((await last()).x > s1.x + .03, 'the border also works on a selected note');
    await undo(); await undo(); ok(Math.abs((await last()).x - s0.x) < .001, 'two undos bring it back');
    await t.keyboard.press('Escape'); await wait(100); await t.keyboard.press('t'); await t.mouse.move(700, 560); await t.mouse.move(520, 265); await wait(100); ok(await t.evaluate(() => getComputedStyle(document.getElementById('paneA')).cursor === 'move'), 'move cursor over any note'); await t.mouse.click(520, 265); await wait(150);
  });
  await section('dot colour', async () => {
    if (!(await vis('.note-bar'))) { await t.mouse.click(520, 265); await wait(150); }
    await act('dot'); ok(!!(await vis('.nb-pal')), 'the dot button opens the colours'); await shot(t, 'notes-dots'); const nb = await vis('.note-bar'); ok(nb.h > 90 && nb.w < 320, 'in a second row');
    await t.click('[data-dot="#e5322d"]'); await wait(200); ok((await last()).d === '#e5322d' && !(await vis('.nb-pal')) && !!(await vis('.note-bar')), 'red chosen, colours close, note stays selected');
    await t.keyboard.press('Escape'); await wait(100); await t.mouse.click(330, 560); await wait(200); await t.keyboard.type('Next'); await t.keyboard.press('Escape'); await wait(200); ok((await last()).text === 'Next' && (await last()).d === '#e5322d', 'a new note follows the last dot colour');
    await act('hide'); const n = await last(), f = await vis('.frame'), p = await px(t, f.x + n.x * f.w + 10, f.y + n.y * f.h + 10); ok(p[0] > 200 && p[1] < 80, 'its dot is red ' + p); await undo(); await undo(); await t.mouse.click(520, 265); await wait(150);
  });
  await section('hide and class viewing', async () => {
    await t.keyboard.press('v'); await wait(150); await t.mouse.click(520, 265); await wait(300); ok((await last()).h === true, 'Hand: a click closes any note to a dot'); await wait(400); { const n = await last(), f = await vis('.frame'); await t.mouse.click(f.x + n.x * f.w + 8, f.y + n.y * f.h + 8); } await wait(300); ok(!(await last()).h, 'and a click on the dot opens it'); await t.keyboard.press('t'); await wait(150); await t.mouse.click(520, 265); await wait(150);
    await t.keyboard.press('Escape'); await wait(150); await t.mouse.click(520, 265); await wait(150); await act('hide');
    const n = await last(); ok(n.h === true && !(await vis('.note-bar')), 'eye: the note is hidden'); await shot(t, 'notes-dot');
    await req(api(sid, '/watch'), { method: 'POST', key, json: {} });
    await t.keyboard.press('v'); await click(t, 'More', /^more$/i); await wait(200); await click(t, 'Let class watch', /^let class watch/i); await wait(500); await t.click('#watchDone');
    const w = (await req(api(sid), { key })).json.watch; await c.goto(`${U}/v#${sid}.${w.key}`);
    ok(!!(await until(() => c.evaluate(() => document.body.dataset.state === 'live'))), 'class viewer connects'); await wait(600);
    ok(got.some(m => m.includes('"h":true') && m.includes('#e5322d')) && !got.some(m => m.includes('First line')), 'the class gets a dot, never the hidden text');
    const f = await vis('.frame'); await t.mouse.click(f.x + n.x * f.w + 8, f.y + n.y * f.h + 8); await wait(500);
    ok(!(await last()).h, 'Hand: a click on the dot shows the note'); ok(!!(await until(() => got.some(m => m.includes('First line')))), 'and now the class sees it'); await wait(200);
    await wait(500); await t.mouse.click(520, 265); await wait(300); ok((await last()).h === true, 'Hand: another click hides it again'); await wait(500); await t.mouse.click(f.x + n.x * f.w + 8, f.y + n.y * f.h + 8); await wait(300); ok(!(await last()).h, 'and a third shows it');
    await t.mouse.move(520, 265); await t.mouse.down(); await t.mouse.move(560, 300, { steps: 5 }); await t.mouse.up(); await wait(200); ok(!(await last()).h, 'dragging across it does not hide it'); await shot(c, 'notes-viewer');
    const ink = p => p.evaluate(() => { const k = document.querySelectorAll('.frame canvas')[1]; if (!k.width) return 0;   // nothing drawn: the layer is empty
      const d = k.getContext('2d').getImageData(0, 0, k.width, k.height).data; let s = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) s++; return s; });
    await t.click('#marksBtn'); ok(!!(await until(async () => !(await ink(t)) && !(await ink(c)))), 'Hide marks: gone here and for the class'); ok(/show marks/i.test(await t.$eval('#marksBtn', e => e.textContent)), 'button says Show marks');
    await t.reload(); await wait(1500); await uncover(t); await t.evaluate(id => document.querySelector(`#strip .thumb[data-id="${id}"]`).click(), pid); await wait(500);
    ok(!(await ink(t)) && (await notes()).length === 1, 'still hidden after a reload, nothing lost');
    await t.click('#marksBtn'); ok(!!(await until(async () => (await ink(t)) && (await ink(c)))), 'Show marks: back for both');
    await t.click('#marksBtn'); await t.keyboard.press('p'); await wait(150); await t.keyboard.down('Control'); await t.keyboard.press('y'); await t.keyboard.up('Control'); await wait(200); ok((await ink(t)) === 0 && /show marks/i.test(await t.$eval('#marksBtn', e => e.textContent)), 'Redo with nothing to redo: hidden marks stay hidden'); await wait(150); await t.mouse.move(700, 450); await t.mouse.down(); await t.mouse.move(800, 480, { steps: 5 }); await t.mouse.up(); await wait(300);
    ok((await ink(t)) > 100 && (await notes()).length === 2, 'drawing on a hidden layer shows it again'); await undo();
  });
  await section('zip', async () => {
    const DL = path.join(OUT, 'dl-notes'); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
    const cd = await br.target().createCDPSession(); await cd.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, browserContextId: t.browserContext().id });
    const save = async () => { for (const f of fs.readdirSync(DL)) fs.rmSync(path.join(DL, f)); await t.keyboard.press('s'); await savePics(t); const f = await until(() => fs.readdirSync(DL).find(x => x.endsWith('.zip'))); await wait(300); const z = readZip(fs.readFileSync(path.join(DL, f))); return (Array.isArray(z) ? z.map(e => e.name) : Object.keys(z)); };
    ok((await save()).some(n => /annotated/.test(n)), 'ZIP has the annotated picture');
    await t.click('#marksBtn'); await wait(200); ok(!(await save()).some(n => /annotated/.test(n)), 'with marks hidden it has only the photo'); await t.click('#marksBtn'); await wait(200);
  });
  await section('rotated and zoomed', async () => {
    for (const r of [90, 180, 270]) {
      await t.keyboard.press('v'); await t.keyboard.press('r'); await wait(400); await t.keyboard.press('t'); await wait(150);
      await t.mouse.click(430, 560); await wait(150); await t.keyboard.type('Turned ' + r); const b = await vis('.note-box'); await t.keyboard.press('Escape'); await wait(150);
      ok(b.w > b.h * 2, `rotated ${r}: the note reads upright`);
      const p = await px2(t, b); ok(p > 40, `and is drawn where it was typed (${p})`); if (r === 90) await shot(t, 'notes-rotated');
      await act('del');
    }
    await t.keyboard.press('v'); await t.keyboard.press('r'); await wait(400);
  });
  /* opaque pixels of the ink canvas under a screen box, whatever the rotation */
  async function px2(p, b) { return p.evaluate(b => { document.querySelector('.note-box').hidden = true; const c = document.querySelectorAll('.frame canvas')[1], m = new DOMMatrix(getComputedStyle(document.querySelector('.frame')).transform), r = c.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2; m.e = m.f = 0; const i = m.inverse(); let n = 0;
    for (let k = 1; k < 100; k++) { const q = i.transformPoint(new DOMPoint(b.x + b.w * k / 100 - cx, b.y + b.h / 2 - cy)), x = Math.round((q.x / c.offsetWidth + .5) * c.width), y = Math.round((q.y / c.offsetHeight + .5) * c.height); if (c.getContext('2d').getImageData(x, y, 1, 1).data[3] > 100) n++; } return n; }, b); }
  await section('old text and boards', async () => {
    await t.evaluate((k, id) => { const o = JSON.parse(localStorage.getItem(k)); o[id].push({ id: 'kold', item: id, t: 'text', c: '#e5322d', x: .1, y: .8, text: 'Old label', size: .03, r: 0, at: 1 }); localStorage.setItem(k, JSON.stringify(o)); }, 'cast.ink.' + sid, pid);
    await t.reload(); await wait(1500); await uncover(t); await t.evaluate(id => document.querySelector(`#strip .thumb[data-id="${id}"]`).click(), pid); await wait(500);
    await t.keyboard.press('t'); await wait(150); const f = await vis('.frame'); await t.mouse.click(f.x + f.w * .1 + 20, f.y + f.h * .8 + 12); await wait(200);
    ok(!!(await vis('.note-bar')), 'text from before v1.12 can be selected'); await act('style'); ok((await last()).b === 'card', 'and changed'); await shot(t, 'notes-old');
    await t.keyboard.press('Escape'); await t.keyboard.press('n'); await wait(600); await t.keyboard.press('t'); await wait(150); await t.mouse.click(500, 300); await wait(150); await t.keyboard.type('On a dark board'); const b = await vis('.note-box'); await t.keyboard.press('Escape'); await wait(200);
    const q = await px(t, b.x + 5, b.y + b.h / 2); ok(q[0] < 60 && q[3] > 200, 'dark card on a dark board ' + q); await shot(t, 'notes-board');
    await t.keyboard.press('Escape'); await t.keyboard.press('ArrowLeft'); await wait(300);
  });
  await section('touch', async () => {
    await t.keyboard.press("v");
    const m = await newPage(br, 1024, 768); await m.setViewport({ width: 1024, height: 768, hasTouch: true }); await m.browserContext().setCookie(pptrCookie(ck)); await advanced(m); await m.goto(U + '/'); await wait(1800); await uncover(m);
    await m.evaluate(id => document.querySelector(`#strip .thumb[data-id="${id}"]`).click(), pid); await wait(500);
    await m.keyboard.press('t'); await wait(200); await shot(m, 'notes-touch'); await m.touchscreen.tap(600, 430); await wait(300);
    ok(await m.evaluate(() => document.activeElement?.className === 'ink-text'), 'touch: a tap opens the text field'); await m.keyboard.type('Finger'); await m.touchscreen.tap(840, 120); await wait(300);
    ok(await m.evaluate(k => JSON.stringify(JSON.parse(localStorage.getItem(k))).includes('Finger'), 'cast.ink.' + sid), 'touch: tap outside keeps it');
    ok(!!(await find(m, 'Shapes', /^shapes$/i, [], { visibleOnly: true })) && !!(await find(m, 'Text', /^text$/i, [], { visibleOnly: true })), 'Advanced: Text and Shapes are separate buttons'); await m.click('#shapesBtn'); await wait(200); await shot(m, 'notes-advanced');
    ok((await m.$$('#shapeMenu [data-shape]')).length === 4, 'Shapes has only the four shapes');
    ok(await m.evaluate(() => { const n = document.getElementById('tools'); return n.scrollWidth <= n.clientWidth + 1; }), 'the toolbar still fits at 1024 px');
  });
  await endSession(sid, key);
} catch (e) { ok(false, 'crashed: ' + e.stack); }
await br.close();
process.exit();
