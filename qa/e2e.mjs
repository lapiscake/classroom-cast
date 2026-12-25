// End to end (v0.2) with real browsers, each in its own incognito context (fake camera):
// presenter Start -> phone 1 joins with the code (/j) + name -> presenter approves "My phone" (remember) -> Choose photos
// -> auto-shows, phone says "Sent ✓" -> more photos from the library -> phone 2 joins (/c#sid) as student
// -> Inbox -> Show now -> second screen auto-joins -> Blank -> ZIP holds reel photos only -> themes -> End -> remembered phone rejoins next session.
// Selectors are found by visible text / aria-label / title; a miss prints "SELECTOR <what>: tried ..." so the UI can be aligned.
import fs from 'fs';
import path from 'path';
import puppeteer from 'puppeteer-core';
import { ok, U, OUT, CHROME, wait, login, pptrCookie, req, api, upload, jpeg, jpegFile, THEMES, readZip } from './lib.mjs';
import { savePics, openSettings } from './ui.mjs';
const stripSays = async (pg, re, ms = 6000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(200)) { const l = await pg.$$eval('#strip button', a => a.map(b => b.getAttribute('aria-label') || '').join(' | ')).catch(() => ''); if (re.test(l)) return true; } return false; };

const br = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const shot = (p, n) => p.screenshot({ path: path.join(OUT, 'e2e-' + n + '.png') }).catch(() => {});
const newPage = async (w, h) => { const c = await br.createBrowserContext(); const p = await c.newPage(); await p.setViewport({ width: w, height: h });
  p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => { console.log('  dialog: ' + d.message().slice(0, 80)); d.accept(); }); return p; };
const fail = async (m, pages) => { ok(false, m); for (const [n, p] of Object.entries(pages || {})) await shot(p, 'fail-' + n); };

/* Find a clickable element whose text, aria-label or title matches re (or that matches one of the CSS fallbacks). */
async function find(page, what, re, css = [], scope = null) {
  const h = await page.evaluateHandle((src, flags, css, scope) => {
    const re = new RegExp(src, flags);
    const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const root = scope || document;
    const cand = [...root.querySelectorAll('button, a, [role=button], [role=menuitem], [role=radio], input[type=button], input[type=submit], label, summary')];
    const lab = e => [e.getAttribute('aria-label'), e.getAttribute('title'), e.textContent, e.value].filter(Boolean).map(x => x.trim().replace(/\s+/g, ' '));
    const hit = cand.filter(e => lab(e).some(t => re.test(t)));
    for (const c of css) for (const e of root.querySelectorAll(c)) hit.push(e);
    return hit.find(vis) || hit[0] || null;
  }, re.source, re.flags, css, scope);
  const el = h.asElement();
  if (!el) console.log(`SELECTOR ${what}: nothing matched text/aria-label/title ${re} or css ${JSON.stringify(css)}`);
  return el;
}
async function click(page, what, re, css = [], key, scope = null) {
  await page.mouse.move(300 + Math.random() * 200, 300 + Math.random() * 100);   // wake an auto-hidden toolbar
  await wait(150);
  const el = await find(page, what, re, css, scope);
  if (el) { try { await el.click(); } catch { await el.evaluate(e => e.click()); } return true; }
  if (key) { console.log(`  ${what}: falling back to key "${key}"`); await page.keyboard.press(key); return true; }
  return false;
}
const bodyHas = (page, re, ms = 5000) => page.waitForFunction((s, f) => new RegExp(s, f).test(document.body.innerText), { timeout: ms }, re.source, re.flags).then(() => true, () => false);

/* Mean brightness (0..255) of the central 40% of a page, measured by loading a screenshot in a CSP-free page. */
const meter = await (await br.createBrowserContext()).newPage();
async function brightness(page) {
  const vp = page.viewport();
  const b64 = await page.screenshot({ type: 'jpeg', encoding: 'base64', clip: { x: vp.width * 0.3, y: vp.height * 0.3, width: vp.width * 0.4, height: vp.height * 0.4 } });
  return meter.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
    const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += (d[k] + d[k + 1] + d[k + 2]) / 3; return s / (d.length / 4); }, 'data:image/jpeg;base64,' + b64);
}
const blobImgs = page => page.evaluate(() => [...new Set([...document.querySelectorAll('img')].filter(i => i.src.startsWith('blob:') && i.naturalWidth > 0).map(i => i.src))].length);

/* Visible text inputs (not file/checkbox/hidden). */
const textInputs = page => page.$$eval('input', l => l.map((e, i) => [e, i]).filter(([e]) => !/^(hidden|file|checkbox|radio|button|submit)$/i.test(e.type)
  && e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden').map(([, i]) => i)).then(async idx => { const all = await page.$$('input'); return idx.map(i => all[i]); });
/* The smallest element holding `text` that also holds buttons (a join-request card, an inbox item). */
const cardWith = (page, re) => page.evaluateHandle((s, f) => { const re = new RegExp(s, f);
  const els = [...document.querySelectorAll('body *')].filter(e => re.test(e.innerText || '') && e.querySelector('button'));
  return els.sort((a, b) => a.innerText.length - b.innerText.length)[0] || null; }, re.source, re.flags).then(h => h.asElement());
const liveTracks = page => page.evaluate(() => [...document.querySelectorAll('video')].reduce((n, v) => n + (v.srcObject ? v.srcObject.getVideoTracks().filter(t => t.readyState === 'live').length : 0), 0));
const videoRunning = (page, ms = 10000) => page.waitForFunction(() => [...document.querySelectorAll('video')].some(v => v.readyState >= 2 && v.videoWidth > 0 && v.srcObject), { timeout: ms }).then(() => true, () => false);
const ls = (page, k) => page.evaluate(k => localStorage.getItem(k), k);
const until = async (fn, ms = 8000) => { for (let t0 = Date.now(); Date.now() - t0 < ms; await wait(250)) { const v = await fn(); if (v) return v; } return null; };

/* v0.3: the Guide opens once on first visit; close it so it doesn't cover the stage. */
async function closeGuide(p) {
  await wait(600);
  if (!(await p.evaluate(() => /keyboard shortcuts|guide/i.test(document.body.innerText) && !!document.querySelector('dialog[open], [role=dialog], [aria-label*=guide i], .guide')))) return;
  await p.keyboard.press('Escape'); await wait(300);
  const still = await p.evaluate(() => { const g = document.querySelector('dialog[open], [role=dialog], [aria-label*=guide i], .guide'); return g && g.getBoundingClientRect().width > 0 && /shortcut/i.test(g.innerText); });
  if (still) await click(p, 'Guide close button', /^(close|got it|done|×|✕)$/i, ['[data-act=guide-close]']);
}
async function enterCode(p, code) {
  const boxes = await p.$$('input[aria-label^="Code digit" i]');
  if (boxes.length !== 6) console.log(`SELECTOR code digits: expected 6 input[aria-label^="Code digit"], found ${boxes.length}`);
  ok(boxes.length === 6, 'code entry has 6 boxes labelled "Code digit 1..6"');
  if (boxes.length === 6) {
    ok((await Promise.all(boxes.map(b => b.evaluate(e => e.inputMode === 'numeric')))).every(Boolean), 'code boxes have inputmode="numeric"');
    await boxes[0].click(); await p.keyboard.type(code, { delay: 60 });   // auto-advance between boxes
    await wait(900);
    if (await p.$('input[aria-label^="Code digit" i]')) {
      const vals = (await Promise.all((await p.$$('input[aria-label^="Code digit" i]')).map(b => b.evaluate(e => e.value)))).join('');
      if (vals && vals !== code) console.log('  code boxes hold "' + vals + '" (auto-advance?)');
      if (!(await click(p, 'code submit button', /^(join|continue|next|go|enter|ok)\b/i, ['button[type=submit]']))) await p.keyboard.press('Enter');
    }
    return true;
  }
  const ins = await textInputs(p);
  if (!ins.length) { console.log('SELECTOR code entry: no visible text input on /j'); return false; }
  if (ins.length >= 6) for (let i = 0; i < 6; i++) { await ins[i].click(); await ins[i].type(code[i]); }
  else { await ins[0].click(); await ins[0].type(code.toLowerCase()); }   // lower case on purpose: the page should upper-case it
  await wait(900);
  if (await ins[0].evaluate(e => e.isConnected && e.getBoundingClientRect().width > 0 && !/name/i.test(e.name + e.id + e.placeholder + e.autocomplete)))
    if (!(await click(p, 'code submit button', /^(join|continue|next|go|enter|ok)\b/i, ['button[type=submit]']))) await p.keyboard.press('Enter');
  return true;
}
async function enterName(p, name) {
  const ok1 = await until(async () => (await textInputs(p)).length > 0, 8000);
  if (!ok1) { console.log('SELECTOR name entry: no visible text input'); return false; }
  const ins = await textInputs(p);
  const el = (await Promise.all(ins.map(async e => [e, await e.evaluate(x => /name/i.test(x.name + x.id + x.placeholder + x.autocomplete + (x.labels?.[0]?.textContent || ''))) ]))).find(([, m]) => m)?.[0] || ins[0];
  await el.click({ clickCount: 3 }); await el.type(name);
  if (!(await click(p, 'name submit button', /^(join|continue|next|go|let me in|ask to join|send|done|ok)\b/i, ['button[type=submit]']))) await p.keyboard.press('Enter');
  return true;
}
async function approve(t, name, roleRe, what) {
  const re = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*wants to join', 'i');
  if (!(await bodyHas(t, re, 8000))) { console.log(`SELECTOR join card: text "${name} wants to join" not found`); return false; }
  const card = await cardWith(t, re);
  if (!card) { console.log('SELECTOR join card: no element with that text holding buttons'); return false; }
  return click(t, what, roleRe, [], null, card);
}

try {
  // ---- teacher ----
  const user = 'e2e' + Date.now() % 1e7, ck = await login(user);
  const t = await newPage(1280, 800);
  await t.browserContext().setCookie(pptrCookie(ck)); await t.evaluateOnNewDocument(() => localStorage.setItem('cast.mode', 'advanced'));
  await t.goto(U + '/'); await closeGuide(t);
  ok(await t.evaluate(() => getComputedStyle(document.body).backgroundColor) === THEMES.charcoal, 'default theme Charcoal (#1f2124 body background)');
  if (!(await bodyHas(t, /Start session/i, 10000))) { await fail('presenter shows "Start session" when signed in', { teacher: t }); throw new Error('stop'); }
  ok(true, 'signed-in presenter shows "Start session"');
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]', '[data-start]']);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  ok(!!my, 'session started (GET /api/my/session)');
  if (!my) throw new Error('no session');
  const { sid, hostKey: key, code } = my;
  const origin = new URL(U).origin;
  const photos = async () => (await req(api(sid), { key })).json?.photos || [];
  ok(await bodyHas(t, new RegExp(code.split('').join('\\s*')), 8000), 'Add device panel shows the join code ' + code);
  ok(/^\d{6}$/.test(code), 'join code is 6 digits: ' + code);
  ok(await bodyHas(t, new RegExp(new URL(U).host.replace(/\./g, '\\.') + '/j/' + code), 3000), 'Add device panel shows "<host>/j/<code>"');
  ok(await t.evaluate(() => !!document.querySelector('img[src^="data:"], canvas, svg path, svg rect')), 'a QR code is drawn');
  ok(!(await t.evaluate(() => /#h=/.test(document.body.innerHTML))), 'no #h= host link anywhere (removed in v0.2)');
  await shot(t, '1-waiting');

  // ---- phone 1: /j -> code -> name -> waiting ----
  const c = await newPage(390, 844);
  await c.browserContext().overridePermissions(origin, ['camera']).catch(() => {});
  await c.goto(U + '/j');
  await enterCode(c, code);
  await enterName(c, 'QA Teacher');
  ok(await bodyHas(c, /waiting for (the )?teacher/i, 8000), 'phone 1 shows "Waiting for teacher to let you in"');
  const dev1 = JSON.parse(await ls(c, 'cast.dev') || 'null');
  ok(dev1 && dev1.sid === sid && dev1.deviceId && dev1.token, 'phone 1 saved cast.dev {sid, deviceId, token}');
  ok(await ls(c, 'cast.name') === 'QA Teacher', 'phone 1 remembered cast.name');
  await shot(c, '2-phone-waiting');
  ok(await approve(t, 'QA Teacher', /my phone/i, '"My phone" approve button'), 'presenter: join card for QA Teacher, clicked "My phone"');
  const ready = await bodyHas(c, /choose photos/i, 8000);
  ok(ready, 'phone 1 approved: ready screen with "Choose photos"');
  ok((await liveTracks(c)) === 0, 'no camera running after approval');
  ok(!!(await until(() => ls(c, 'cast.trust'), 5000)), 'phone 1 stored cast.trust (remember on by default)');
  ok(await bodyHas(c, /remembered/i, 3000), 'phone 1 toast "This phone is remembered"');

  // Choose photos (v1.4: library only, never a camera) -> auto-show
  const pick = await c.$('#pick-gallery');
  ok(!!pick && await pick.evaluate(e => e.multiple && !e.hasAttribute('capture')), 'Choose photos = library picker (multiple, no capture)');
  await pick.uploadFile(jpegFile('e2e-pick.jpg', 20000));
  const shown = await t.waitForFunction(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('blob:') && i.naturalWidth > 0), { timeout: 8000 }).then(() => true, () => false);
  ok(shown, 'teacher-phone photo auto-shows on the presenter');
  ok(await stripSays(c, /sent ✓/i), 'phone 1 strip says "Sent ✓" (v1.2: phone never reports on-screen)');
  ok(!/on screen ✓/i.test(await c.evaluate(() => document.body.innerText)), 'phone 1 never shows "On screen"');
  let ph = await photos();
  ok(ph.length === 1 && ph[0].state === 'reel' && ph[0].name === 'QA Teacher', 'server: 1 reel photo named "QA Teacher"');
  if (ph[0]) { const g = await req(api(sid, '/photos/' + ph[0].id), { key }); ok(g.buf[0] === 0xff && g.buf[1] === 0xd8 && !g.buf.subarray(0, 64).includes(Buffer.from('Exif')), 'shot is a JPEG without EXIF'); }
  ok((await brightness(t)) > 20, 'stage is showing a picture (not black)');
  await shot(t, '3-presenter-photo'); await shot(c, '3-phone-sent');
  ok(!(await c.$('video')) && (await liveTracks(c)) === 0, 'phone never opens a camera (no video element)');

  // gallery from phone 1
  const gal = await c.$('input[type=file][multiple]');
  if (!gal) console.log('SELECTOR gallery input: input[type=file][multiple] not found on capture page');
  ok(!!gal, 'capture page has a multi-select gallery input');
  if (gal) {
    await gal.uploadFile(jpegFile('gal-1.jpg', 20000), jpegFile('gal-2.jpg', 30000));
    ok(!!(await until(async () => (await photos()).length >= 3, 10000)), 'two gallery images uploaded (3 reel photos)');
    ok(await t.waitForFunction(() => new Set([...document.querySelectorAll('img')].filter(i => i.src.startsWith('blob:') && i.naturalWidth > 0).map(i => i.src)).size >= 3, { timeout: 8000 }).then(() => true, () => false),
      'presenter has 3 photo images (stage + strip) (' + (await blobImgs(t)) + ')');
  }

  // ---- phone 2: /c#sid -> student; name with markup must show as text ----
  const sName = 'Ben <i>x</i>';
  const d = await newPage(390, 844);
  await d.browserContext().overridePermissions(origin, ['camera']).catch(() => {});
  await d.goto(`${origin}/j/${code}`);
  await wait(800);
  ok(!(await d.evaluate(() => [...document.querySelectorAll('input[aria-label^="Code digit" i]')].some(e => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]')))), '/j/<code> skips code entry, straight to name (code boxes not visible)');
  await enterName(d, sName);
  ok(await bodyHas(d, /waiting for (the )?teacher/i, 8000), 'phone 2 (via /j/<code>) waits for approval');
  ok(await bodyHas(t, /Ben <i>x<\/i>\s*wants to join/, 8000) && !(await t.evaluate(() => [...document.querySelectorAll('i')].some(e => e.textContent === 'x'))), 'presenter shows the markup name as text (escaped)');
  ok(await approve(t, sName, /^student$|allow as student/i, '"Student" approve button'), 'presenter: clicked "Student" for phone 2');
  ok(await bodyHas(d, /choose photos/i, 8000), 'phone 2 approved as student: ready screen');
  ok(await bodyHas(d, /Ben <i>x<\/i>/, 2000), 'student UI shows the name');
  const before = await blobImgs(t), b0 = (await photos()).length;
  const gal2 = await d.$('input[type=file][multiple]');
  if (gal2) await gal2.uploadFile(jpegFile('stu-1.jpg', 15000));
  const inb = await until(async () => (await photos()).find(p => p.state === 'inbox'), 10000);
  ok(!!inb && inb.seq === 0, 'student photo lands in the Inbox (state inbox, seq 0)');
  ok(await stripSays(d, /sent ✓/i), 'student photo in Inbox shows "Sent ✓" on phone 2');
  ok(await bodyHas(t, /inbox[\s\S]{0,40}\b1\b|\b1\b[\s\S]{0,40}inbox/i, 5000) || !!(await find(t, 'Inbox badge', /inbox.*1|1.*inbox/i)), 'presenter Inbox shows a count of 1');
  await shot(t, '4-inbox-badge');
  await click(t, 'Inbox button', /inbox/i, ['[data-act=inbox]'], 'i');
  await wait(500);
  const item = await cardWith(t, /Ben <i>x<\/i>/);
  if (!item) console.log('SELECTOR inbox item: no element with the student name holding buttons');
  ok(item && await click(t, '"Show now" button', /show now/i, [], null, item), 'Inbox: clicked "Show now"');
  ok(!!(await until(async () => (await photos()).find(p => p.id === inb?.id && p.state === 'reel'), 5000)), 'Show now moves it to the reel');
  ok(!/on screen|not used|waiting for teacher/i.test(await d.evaluate(() => [...document.querySelectorAll('#strip button')].map(b => b.getAttribute('aria-label')).join(' '))), 'phone 2 strip never shows on-screen/approval states');
  await shot(t, '5-show-now');
  await wait(3200);
  const gal2b = await d.$('input[type=file][multiple]');
  if (gal2b) await gal2b.uploadFile(jpegFile('stu-2.jpg', 15000));
  ok(!!(await until(async () => (await photos()).filter(p => p.state === 'inbox').length === 1, 10000)), 'second student photo waits in the Inbox (not auto-shown)');
  await t.keyboard.press('Escape');

  // ---- second screen: same teacher, another computer -> auto-joins ----
  const t2 = await newPage(1024, 700);
  await t2.browserContext().setCookie(pptrCookie(await login(user))); await t2.evaluateOnNewDocument(() => localStorage.setItem('cast.mode', 'advanced'));
  await t2.goto(U + '/'); await closeGuide(t2);
  ok(await t2.waitForFunction(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('blob:') && i.naturalWidth > 0), { timeout: 10000 }).then(() => true, () => false),
    'second screen (same Google account) auto-joins and shows photos');
  ok(!(await find(t2, 'none', /^start session$/i).then(e => e && e.evaluate(x => x.getBoundingClientRect().width > 0))), 'second screen does not offer "Start session"');
  await t2.browserContext().close();

  // ---- Blank ----
  await click(t, 'Blank button', /^blank$|blank screen|\bblank\b/i, ['[data-act=blank]'], 'b');
  await wait(600);
  const dark = await brightness(t); ok(dark < 12, 'Blank turns the stage black (brightness ' + dark.toFixed(1) + ')');
  await upload(sid, jpeg(4000, 'while-blank'), { key });
  await wait(2000);
  const still = await brightness(t); ok(still < 12, 'a new reel photo does not un-blank (brightness ' + still.toFixed(1) + ')');
  await click(t, 'Blank button (un-blank)', /^blank$|blank screen|\bblank\b|unblank/i, ['[data-act=blank]'], 'b');
  await wait(800);
  ok((await brightness(t)) > 20, 'un-blank shows a photo again');

  // ---- Save ZIP: reel only ----
  const reel = (await photos()).filter(p => p.state === 'reel').length, inbox = (await photos()).filter(p => p.state === 'inbox').length;
  const DL = path.join(OUT, 'dl-e2e'); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const cdp = await br.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, browserContextId: t.browserContext().id, eventsEnabled: true });
  await click(t, 'Save ZIP button', /save zip|download zip|^save$/i, ['[data-act=zip]', '[data-act=save]'], 's'); await savePics(t);
  let zip = null; for (let i = 0; i < 60 && !zip; i++) { await wait(250); zip = fs.readdirSync(DL).find(f => f.endsWith('.zip')); }
  ok(!!zip, 'Save ZIP downloads a .zip (' + zip + ')');
  if (zip) {
    await wait(300); const zb = fs.readFileSync(path.join(DL, zip)), z = zb.toString('latin1');
    ok(/^cast-\d{4}-\d{2}-\d{2}-\d{4}\.zip$/.test(zip), 'zip named cast-YYYY-MM-DD-HHMM.zip');
    const names = readZip(zb).map(e => e.name.split('/').pop()).filter(n => /\.jpg$/i.test(n));
    console.log('  zip entries: ' + names.join(' '));
    ok(z.startsWith('PK') && names.length === reel, `zip holds the ${reel} reel photos only, not the ${inbox} inbox one (${names.length})`);
    ok(names.length > 0 && names.every(n => /^\d{2}-photo[A-Za-z0-9_-]*\.jpg$/.test(n)) && names.some(n => n.startsWith('01-')), 'zip names are NN-photo-<safe-name>.jpg (v0.3)');
    ok(!/[<>]/.test(names.join('')), 'unsafe characters stripped from zip names');
  }

  // ---- themes ----
  for (const [label, id] of [['Chalkboard', 'chalk'], ['Black', 'black']]) {
    await openSettings(t);
    await wait(300);
    await click(t, `theme swatch ${label}`, new RegExp('^' + label + '$', 'i'), [`[data-theme=${id}]`]);
    await wait(300);
    const bg = await t.evaluate(() => getComputedStyle(document.body).backgroundColor);
    ok(bg === THEMES[id], `theme ${label} sets body background ${THEMES[id]} (${bg})`);
    ok(await ls(t, 'cast.theme') === id, `theme saved in localStorage cast.theme = ${id}`);
    await t.keyboard.press('Escape');
  }
  await shot(t, '6-theme-black');
  await t.reload(); await wait(1500); await closeGuide(t);
  ok(await t.evaluate(() => getComputedStyle(document.body).backgroundColor) === THEMES.black, 'theme survives a reload');

  // ---- End session -> phones show ended ----
  await click(t, 'End session button', /^end session$|^end$/i, ['[data-act=end]']);
  await wait(500);
  const conf = await t.evaluateHandle(() => {
    const scope = document.querySelector('dialog[open], [role=dialog], [role=alertdialog], .modal') || document;
    return [...scope.querySelectorAll('button')].find(b => /end/i.test(b.textContent + (b.getAttribute('aria-label') || '')) && !/save|cancel|keep/i.test(b.textContent)) || null;
  });
  if (conf.asElement()) await conf.asElement().click(); else console.log('  no in-page confirm button found (ok if window.confirm was used)');
  ok(await bodyHas(d, /session ended/i, 8000), 'student phone shows "Session ended"');
  ok(await ls(d, 'cast.dev') === null, 'student phone cleared cast.dev');
  ok(await bodyHas(c, /session ended|no live session/i, 8000), 'teacher phone shows ended / no live session');
  ok((await liveTracks(c)) === 0 && (await liveTracks(d)) === 0, 'no camera running on either phone');
  ok(await bodyHas(t, /Start session/i, 8000), 'presenter goes back to "Start session"');
  ok((await req(api(sid, '/status'))).status === 404, 'server: session status -> 404 after End');
  await shot(t, '7-ended'); await shot(c, '7-phone1-ended'); await shot(d, '7-phone2-ended');

  // ---- remembered phone joins the next session with no scan and no approval ----
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]']);
  const my2 = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  ok(my2 && my2.sid !== sid, 'teacher starts a new session');
  await c.goto(U + '/c');
  ok(await bodyHas(c, /choose photos/i, 12000) && !(await bodyHas(c, /waiting for (the )?teacher to let/i, 500)), 'remembered phone goes straight to the camera screen');
  ok(JSON.parse(await ls(c, 'cast.dev') || '{}').sid === my2?.sid, 'remembered phone joined the new session');
  ok(!(await bodyHas(t, /wants to join/i, 1500)), 'presenter shows no join request for the remembered phone');
  await shot(c, '8-remembered');
  if (my2) await req(api(my2.sid), { method: 'DELETE', key: my2.hostKey });
} catch (e) { if (e.message !== 'stop') console.log('Error ' + e.message); }
await br.close();
process.exit();
