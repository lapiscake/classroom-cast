// Freeze exception: add images from the computer. More -> "Add image…" (PNG + JPG), drag-and-drop ("Drop to add"),
// paste; uploads land in the reel from 'host' named "Laptop" as JPEG (transparent PNG flattened on white); .txt -> "Can't open".
import fs from 'fs';
import path from 'path';
import { U, OUT, login, pptrCookie, req, api, jpegFile } from './lib.mjs';
import { ok, wait, launch, newPage, find, click, bodyHas, until, shot } from './ui.mjs';

const br = await launch();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message); } };
const meter = await (await br.createBrowserContext()).newPage();
/* PNG bytes from a canvas: opaque (blue) or with a transparent left half. */
const makePng = transparent => meter.evaluate(async tr => {
  const c = document.createElement('canvas'); c.width = 120; c.height = 80; const x = c.getContext('2d');
  x.fillStyle = '#2050d0'; x.fillRect(tr ? 60 : 0, 0, tr ? 60 : 120, 80);
  const b = await new Promise(r => c.toBlob(r, 'image/png')); const a = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const v of a) s += String.fromCharCode(v); return btoa(s);
}, transparent);
/* Average colour of the left-top 20x20 of a JPEG. */
const corner = buf => meter.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
  const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(2, 2, 16, 16).data; let r = 0, g = 0, b = 0; for (let k = 0; k < d.length; k += 4) { r += d[k]; g += d[k + 1]; b += d[k + 2]; } const n = d.length / 4; return [r / n, g / n, b / n].map(Math.round); }, 'data:image/jpeg;base64,' + buf.toString('base64'));

const pngB64 = await makePng(false), tpB64 = await makePng(true);
const pngPath = path.join(OUT, 'add-opaque.png'), jpgPath = jpegFile('add-photo.jpg', 8000), txtPath = path.join(OUT, 'notes.txt');
fs.writeFileSync(pngPath, Buffer.from(pngB64, 'base64')); fs.writeFileSync(txtPath, 'not an image');

try {
  const ck = await login();
  const t = await newPage(br, 1280, 800);
  await t.browserContext().setCookie(pptrCookie(ck));
  await t.goto(U + '/'); await wait(600);
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]']);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  if (!my) throw new Error('no session');
  const { sid, hostKey: key } = my;
  await wait(1000);
  const photos = async () => (await req(api(sid), { key })).json?.photos || [];
  const bytes = async id => (await req(api(sid, '/photos/' + id), { key })).buf;
  const isJpeg = b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

  // ---- More -> Add image… (PNG + JPG) ----
  await section('picker', async () => {
    await t.mouse.move(640, 420); await wait(200);
    const more = await find(t, 'More button', /^more$|^⋯$/i, ['[data-act=more]'], { visibleOnly: true });
    if (more) { await more.click(); await wait(300); }
    const item = await find(t, '"Add image…" menu item', /^add images?( or pdf)?…?\.{0,3}$/i, ['[data-act=add-image]'], { visibleOnly: true });
    ok(!!item, 'More has "Add image…"');
    let chooser = null;
    if (item) [chooser] = await Promise.all([t.waitForFileChooser({ timeout: 4000 }).catch(() => null), item.click()]);
    if (chooser) { ok(chooser.isMultiple(), 'file picker takes several files'); await chooser.accept([pngPath, jpgPath]); }
    else {
      console.log('  no file chooser opened; using input[type=file][accept*=image] directly');
      const inp = await t.$('input[type=file][accept*="image"]');
      if (!inp) console.log('SELECTOR add image input: no input[type=file][accept*=image]');
      if (inp) await inp.uploadFile(pngPath, jpgPath);
    }
    const ph = await until(async () => { const p = await photos(); return p.length >= 2 && p; }, 12000);
    ok(!!ph, 'PNG + JPG added (2 photos on the server)');
    if (ph) {
      ok(ph.every(p => p.from === 'host' && p.state === 'reel'), 'added images: reel, from host ' + JSON.stringify(ph.map(p => [p.from, p.name, p.state])));
      const b = await Promise.all(ph.map(p => bytes(p.id)));
      ok(b.every(isJpeg), 'server stores JPEG (FF D8 FF) for both, including the PNG');
    }
    ok(!!(await until(() => t.evaluate(() => [...document.querySelectorAll('#strip [aria-label], [aria-label*="item" i], [aria-label^="Photo" i]')].some(e => /Laptop/.test(e.getAttribute('aria-label') + ' ' + e.textContent))), 3000)), 'strip thumbnails label the images "Laptop"');
    ok(await t.evaluate(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('blob:') && i.naturalWidth > 0)), 'added image shows on the stage');
    await t.keyboard.press('Escape'); await wait(200);
  });

  // ---- drag and drop (transparent PNG) ----
  const drop = (files, finish = true) => t.evaluate(async (files, finish) => {
    const dt = new DataTransfer();
    for (const f of files) { const bin = atob(f.b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); dt.items.add(new File([a], f.name, { type: f.type })); }
    const el = document.elementFromPoint(640, 400) || document.body;
    for (const type of ['dragenter', 'dragover']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    await new Promise(r => setTimeout(r, 300));
    const overlay = /drop to add/i.test(document.body.innerText);
    if (finish) el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return overlay;
  }, files, finish);
  await section('drop', async () => {
    const n0 = (await photos()).length;
    const overlay = await drop([{ name: 'clear.png', type: 'image/png', b64: tpB64 }]);
    ok(overlay, 'dragging files over the presenter shows "Drop to add"');
    const ph = await until(async () => { const p = await photos(); return p.length > n0 && p; }, 10000);
    ok(!!ph, 'dropped PNG is added');
    if (ph) {
      const p = ph.at(-1), b = await bytes(p.id);
      ok(isJpeg(b) && p.from === 'host', 'dropped transparent PNG stored as JPEG, from host');
      const c = await corner(b);
      ok(c.every(v => v > 235), 'transparent area flattened onto white (corner rgb ' + c.join(',') + ')');
    }
    await wait(500);
    ok(!/drop to add/i.test(await t.evaluate(() => document.body.innerText)), 'drop overlay goes away after the drop');
  });

  // ---- paste ----
  await section('paste', async () => {
    const n0 = (await photos()).length;
    await t.evaluate(b64 => { const bin = atob(b64); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      const dt = new DataTransfer(); dt.items.add(new File([a], 'image.png', { type: 'image/png' }));
      document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })); }, pngB64);
    ok(!!(await until(async () => (await photos()).length > n0, 10000)), 'Ctrl/Cmd+V paste of an image adds it');
  });

  // ---- a .txt file is refused ----
  await section('txt', async () => {
    await wait(500);
    const n0 = (await photos()).length;
    await drop([{ name: 'notes.txt', type: 'text/plain', b64: Buffer.from('not an image').toString('base64') }]);
    ok(await bodyHas(t, /can.t open notes\.txt/i, 4000), 'toast "Can\'t open notes.txt"');
    await wait(1500);
    ok((await photos()).length === n0, '.txt is not uploaded');
    await shot(t, 'addimage-txt');
  });

  await req(api(sid), { method: 'DELETE', key });
} catch (e) { console.log('Error ' + e.message); }
await br.close();
process.exit();
