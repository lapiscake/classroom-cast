// v0.6: board ink recolours with the background (chalk-white <-> dark blue); Line/Arrow/Rectangle/Ellipse/Text tools
// (+ Shift snap, Undo/Redo, annotated PNG in the ZIP); Laser pointer (no ink, overlay while pressed);
// phone upload queue in IndexedDB survives a reload and is sent exactly once.
import fs from 'fs';
import path from 'path';
import { U, OUT, login, pptrCookie, req, api, upload, jpeg, setRole, readZip } from './lib.mjs';
import { savePics, ok, wait, launch, newPage, find, click, bodyHas, until, ls, closeGuide, shot, advanced } from './ui.mjs';

const br = await launch();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message); } };
const inkAll = async (t, sid) => { try { return JSON.parse(await ls(t, 'cast.ink.' + sid)) || {}; } catch { return {}; } };
const items = async (t, sid, id) => (await inkAll(t, sid))[id] || [];
const drag = async (t, x0, y0, x1, y1, shift) => { if (shift) await t.keyboard.down('Shift'); await t.mouse.move(x0, y0); await t.mouse.down(); await t.mouse.move(x1, y1, { steps: 14 }); await t.mouse.up(); if (shift) await t.keyboard.up('Shift'); await wait(400); };
const stageAtCenter = t => t.evaluate(() => { const e = document.elementFromPoint(640, 400); return !!e && /^(CANVAS|IMG)$/.test(e.tagName) && !e.closest('#qrBig, .add-card, aside, [role=dialog]'); });
const clearStage = async t => { for (let i = 0; i < 5 && !(await stageAtCenter(t)); i++) { await t.keyboard.press('Escape'); await wait(300); } };
/* Pick a pen-bar tool by aria-label; opens a "Shapes" popover first if the tool is not visible. */
async function tool(t, label, key) {
  await t.mouse.move(640, 700); await wait(150);
  const re = new RegExp('^' + label + '( tool)?$', 'i');
  let el = await find(t, label, re, [], { quiet: true, visibleOnly: true });
  if (!el) { const sh = await find(t, 'Shapes button', /^shapes$/i, [], { quiet: true, visibleOnly: true }); if (sh) { await sh.click(); await wait(250); el = await find(t, label, re, [], { quiet: true, visibleOnly: true }); } }
  if (el) { await el.click(); await wait(200); return true; }
  console.log(`SELECTOR tool "${label}": not visible (also tried a "Shapes" popover)` + (key ? `; using key ${key}` : ''));
  if (key) { await t.keyboard.press(key); await wait(200); }
  return false;
}
/* Endpoints of a 2-point item in normalised coords, whatever the field names. */
function ends(it) {
  if (Array.isArray(it.p) && it.p.length >= 2) { const a = it.p[0], b = it.p[it.p.length - 1]; return Array.isArray(a) ? [a[0], a[1], b[0], b[1]] : it.p.length >= 4 ? it.p.slice(0, 4) : null; }
  for (const k of [['x1', 'y1', 'x2', 'y2'], ['x0', 'y0', 'x1', 'y1'], ['ax', 'ay', 'bx', 'by']]) if (k.every(f => typeof it[f] === 'number')) return k.map(f => it[f]);
  if (['x', 'y', 'w', 'h'].every(f => typeof it[f] === 'number')) return [it.x, it.y, it.x + it.w, it.y + it.h];
  return null;
}

try {
  const ck = await login();
  const t = await newPage(br, 1280, 800);
  await t.browserContext().setCookie(pptrCookie(ck)); await advanced(t);
  await t.goto(U + '/'); await wait(600);
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]']);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  if (!my) throw new Error('no session');
  const { sid, hostKey: key } = my;
  await closeGuide(t);
  const photo = (await upload(sid, jpeg(6000, 'V6'), { key, w: 64, h: 48 })).json?.photo;
  await until(() => t.evaluate(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('blob:') && i.naturalWidth > 0)), 8000);
  await clearStage(t);

  // ---- 1: board recolour ----
  await section('board recolour', async () => {
    await click(t, 'New board button', /^new board$/i, ['[data-act=board]'], 'n'); await wait(700);
    const b = (JSON.parse(await ls(t, 'cast.boards.' + sid) || '[]'))[0];
    ok(!!b && b.bg === 'charcoal', 'new board on charcoal (dark) (' + b?.bg + ')');
    await tool(t, 'Pen', 'p');
    await drag(t, 500, 350, 700, 420);
    const c0 = (await items(t, sid, b?.id)).at(-1);
    ok(c0 && String(c0.c).toLowerCase() === '#f4f1e6', 'stroke drawn in chalk-white on a dark board (' + c0?.c + ', slot ' + c0?.slot + ')');
    await t.mouse.move(640, 700); await wait(150);
    await click(t, 'board background "Ruled"', /^ruled$/i, ['[data-bg=ruled]']); await wait(500);
    const c1 = (await items(t, sid, b?.id)).at(-1);
    ok(c1 && String(c1.c).toLowerCase() === '#1c3f94', 'switching to Ruled recolours it dark blue (' + c1?.c + ')');
    await click(t, 'board background "Charcoal"', /^charcoal$/i, ['[data-bg=charcoal]']); await wait(500);
    const c2 = (await items(t, sid, b?.id)).at(-1);
    ok(c2 && String(c2.c).toLowerCase() === '#f4f1e6', 'switching back restores chalk-white (' + c2?.c + ')');
    await shot(t, 'v06-board');
    await t.keyboard.press('ArrowLeft'); await wait(500);   // back to the photo
    await clearStage(t);
  });

  // ---- 2: shapes + text on the photo ----
  const pid = photo?.id;
  await section('shapes', async () => {
    for (const [label, k] of [['Line', 'l'], ['Arrow', 'a'], ['Rectangle', 'Shift+R'], ['Ellipse', 'e']]) {
      const n0 = (await items(t, sid, pid)).length;
      await tool(t, label, k === 'Shift+R' ? null : k);
      if (k === 'Shift+R' && !(await find(t, 'x', /^rectangle( tool)?$/i, [], { quiet: true, visibleOnly: true }))) { await t.keyboard.down('Shift'); await t.keyboard.press('R'); await t.keyboard.up('Shift'); }
      await drag(t, 520, 330, 700, 450);
      const after = await items(t, sid, pid);
      ok(after.length === n0 + 1, `${label}: one drag adds one ink item (${n0} -> ${after.length})`);
      if (after.length > n0) console.log(`  ${label} item: ` + JSON.stringify(after.at(-1)).slice(0, 160));
    }
    // Shift snaps
    await tool(t, 'Line', 'l');
    await drag(t, 500, 400, 720, 440, true);
    const ln = (await items(t, sid, pid)).at(-1), e1 = ln && ends(ln);
    if (!e1) console.log('  cannot read line endpoints from ' + JSON.stringify(ln).slice(0, 160));
    else { const ang = Math.atan2((e1[3] - e1[1]) * 48, (e1[2] - e1[0]) * 64) * 180 / Math.PI; ok(Math.abs(ang / 15 - Math.round(ang / 15)) * 15 < 1.5, 'Shift snaps a line to 15° steps (' + ang.toFixed(1) + '°)'); }
    await tool(t, 'Rectangle', null);
    await drag(t, 500, 330, 700, 400, true);
    const rc = (await items(t, sid, pid)).at(-1), e2 = rc && ends(rc);
    if (e2) { const w = Math.abs(e2[2] - e2[0]) * 64, h = Math.abs(e2[3] - e2[1]) * 48; ok(Math.abs(w - h) / Math.max(w, h) < 0.05, `Shift makes a perfect square (${w.toFixed(1)} x ${h.toFixed(1)} px)`); }
    else console.log('  cannot read rectangle box from ' + JSON.stringify(rc).slice(0, 160));
  });
  await section('text', async () => {
    const n0 = (await items(t, sid, pid)).length;
    await tool(t, 'Text', 't');
    await t.mouse.click(560, 360); await wait(300);
    await t.keyboard.type('Hello'); await t.keyboard.press('Escape'); await wait(400);
    const it = await items(t, sid, pid);
    ok(it.length === n0 + 1 && it.at(-1)?.text === 'Hello', 'Text: click, type "Hello", Esc -> item with text "Hello"');
    const tx = it.at(-1) || {};
    ok(typeof tx.x === 'number' && tx.x >= 0 && tx.x <= 1 && typeof tx.y === 'number' && 'size' in tx, 'text item stored as {x, y, text, size, colour} (normalised)');
    await tool(t, 'Text', 't');
    await t.mouse.click(600, 420); await wait(300); await t.mouse.click(700, 250); await wait(300); if (await t.$('textarea.ink-text')) await t.keyboard.press('Escape'); await wait(300);
    ok((await items(t, sid, pid)).length === n0 + 1, 'an empty text note is not kept');
    // undo / redo
    const n1 = (await items(t, sid, pid)).length;
    await t.keyboard.down('Control'); await t.keyboard.press('z'); await t.keyboard.up('Control'); await wait(300);
    ok((await items(t, sid, pid)).length === n1 - 1, 'Undo removes the last item');
    await t.keyboard.down('Control'); await t.keyboard.down('Shift'); await t.keyboard.press('z'); await t.keyboard.up('Shift'); await t.keyboard.up('Control'); await wait(300);
    ok((await items(t, sid, pid)).length === n1 && (await items(t, sid, pid)).at(-1)?.text === 'Hello', 'Redo restores it');
    await shot(t, 'v06-shapes');
  });

  // ---- 3: laser ----
  await section('laser', async () => {
    const before = JSON.stringify(await inkAll(t, sid));
    await tool(t, 'Laser pointer', 'k');
    await t.mouse.move(560, 380); await t.mouse.down(); await t.mouse.move(640, 420, { steps: 8 }); await wait(100);
    const shown = await t.evaluate(() => [...document.querySelectorAll('[class*=laser i], [id*=laser i], [data-laser]')].filter(e => e.tagName !== 'BUTTON').some(e => { const r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.hidden && getComputedStyle(e).display !== 'none'; }));
    if (!shown) console.log('SELECTOR laser overlay: no visible [class*=laser]/[id*=laser] element while pressed');
    ok(shown, 'laser overlay shows while pressed');
    await shot(t, 'v06-laser');
    await t.mouse.up(); await wait(400);
    ok(JSON.stringify(await inkAll(t, sid)) === before, 'laser creates no ink');
    await t.keyboard.press('Escape'); await wait(200);
  });

  // ---- ZIP: annotated PNG differs from the original ----
  await section('zip annotated', async () => {
    const DL = path.join(OUT, 'dl-v06'); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
    const cdp = await br.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, browserContextId: t.browserContext().id });
    await click(t, 'Save ZIP button', /save zip/i, ['[data-act=zip]'], 's'); await savePics(t);
    const f = await until(() => fs.readdirSync(DL).find(x => x.endsWith('.zip')), 15000);
    const z = f ? readZip(fs.readFileSync(path.join(DL, f))) : [];
    console.log('  zip: ' + z.map(e => e.name).join(' '));
    const jpg = z.find(e => /photo[^/]*\.jpg$/i.test(e.name)), png = z.find(e => /annotated\.png$/i.test(e.name));
    ok(!!png, 'ZIP has an annotated PNG for the inked photo');
    if (jpg && png) {
      const m = await (await br.createBrowserContext()).newPage();
      const diff = await m.evaluate(async (a, b) => {
        const load = async s => { const i = new Image(); i.src = s; await i.decode(); return i; };
        const [i1, i2] = [await load(a), await load(b)]; const W = 64, H = 48;
        const px = i => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.drawImage(i, 0, 0, W, H); return x.getImageData(0, 0, W, H).data; };
        const p1 = px(i1), p2 = px(i2); let d = 0; for (let k = 0; k < p1.length; k++) d += Math.abs(p1[k] - p2[k]); return d / p1.length;
      }, 'data:image/jpeg;base64,' + jpg.data.toString('base64'), 'data:image/png;base64,' + png.data.toString('base64'));
      ok(diff > 2, 'annotated PNG differs from the original (mean pixel diff ' + diff.toFixed(1) + ')');
    }
  });

  // ---- 4: phone queue survives reload ----
  await section('phone queue', async () => {
    const c = await newPage(br, 390, 844);
    await c.browserContext().overridePermissions(new URL(U).origin, ['camera']).catch(() => {});
    let block = true;
    await c.setRequestInterception(true);
    c.on('request', r => { if (block && r.method() === 'POST' && /\/api\/sessions\/[^/]+\/photos$/.test(r.url())) r.abort('internetdisconnected'); else r.continue(); });
    await c.goto(`${new URL(U).origin}/c#${sid}`);
    const nameIn = await until(() => c.$('#name, input[aria-label="Your name" i], input[autocomplete*=name]'), 8000);
    await nameIn.type('Queue Phone'); await c.keyboard.press('Enter');
    const dev = await until(async () => { try { return JSON.parse(await ls(c, 'cast.dev')); } catch { return null; } }, 8000);
    await setRole(sid, key, dev.deviceId, 'teacher', false);
    await bodyHas(c, /choose photos/i, 8000);
    const n0 = ((await req(api(sid), { key })).json?.photos || []).length;
    fs.writeFileSync(path.join(OUT, 'v06-queue.jpg'), jpeg(8000));
    await (await c.$('#pick-gallery')).uploadFile(path.join(OUT, 'v06-queue.jpg'));
    await wait(2000);
    const idb = () => c.evaluate(() => new Promise(res => { const o = indexedDB.open('cast-queue'); o.onerror = () => res(-1);
      o.onsuccess = () => { const db = o.result; const names = [...db.objectStoreNames]; if (!names.length) { db.close(); return res(0); }
        const tx = db.transaction(names, 'readonly'); let n = 0, left = names.length; for (const s of names) { const q = tx.objectStore(s).count(); q.onsuccess = () => { n += q.result; if (!--left) { db.close(); res(n); } }; } }; }));
    ok((await idb()) === 1, 'blocked upload is kept in IndexedDB cast-queue (1 item)');
    await c.reload(); await wait(2500);
    ok((await idb()) === 1, 'after reload the queue still has 1 item');
    ok(!!(await until(async () => /sending|no connection|failed/i.test(await c.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('#strip button')].map(b => b.getAttribute('aria-label') || '').join(' '))), 5000)), 'restored item shows as pending in the strip ("Photo N: Sending…")');
    ok(await c.evaluate(() => [...document.querySelectorAll('#strip [aria-label], #strip > *')].filter(e => e.getBoundingClientRect().width > 0).length >= 1), 'restored item is in the phone strip');
    ok(((await req(api(sid), { key })).json?.photos || []).length === n0, 'nothing reached the server while blocked');
    await shot(c, 'v06-phone-sending');
    block = false;
    await c.evaluate(() => window.dispatchEvent(new Event('online')));
    const got = await until(async () => ((await req(api(sid), { key })).json?.photos || []).length > n0, 15000);
    ok(!!got, 'queued photo arrives on the server once requests are allowed');
    await wait(3000);
    ok(((await req(api(sid), { key })).json?.photos || []).length === n0 + 1, 'exactly one copy (dedupe by capture id)');
    ok(!!(await until(async () => (await idb()) === 0, 5000)), 'queue empties after the server confirms');
    await c.browserContext().close();
  });

  await req(api(sid), { method: 'DELETE', key });
} catch (e) { console.log('Error ' + e.message); }
await br.close();
process.exit();
