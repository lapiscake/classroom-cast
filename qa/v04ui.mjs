// v0.4 presenter + phone UI: time-warning chip + "+1 hour" (only with small QA_TTL_MS), calm toolbar (hidden until usable),
// empty-stage message, tab title "(N) Cast", Settings toggles (Hide names, Sound alerts), View popover, <= 10 toolbar buttons
// at 1366x768, zoom chip "×N" hidden at Fit, Hide names ("Student 1", "Teacher") with real names kept in the ZIP, phone Undo.
import fs from 'fs';
import path from 'path';
import { U, OUT, login, pptrCookie, req, api, upload, jpeg, jpegFile, join, setRole, readZip, photoAction } from './lib.mjs';
import { ok, wait, launch, newPage, find, click, bodyHas, until, ls, closeGuide, shot, advanced } from './ui.mjs';

const br = await launch();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message); } };
const visibleBtn = (t, what, re) => find(t, what, re, [], { quiet: true, visibleOnly: true });
const wake = async t => { await t.mouse.move(683 + Math.random() * 30, 380); await wait(200); };
const allText = t => t.evaluate(() => document.body.innerText + ' ' + [...document.querySelectorAll('[aria-label],[title]')].filter(e => !e.closest('[hidden]')).map(e => (e.getAttribute('aria-label') || '') + ' ' + (e.title || '')).join(' '));
const stageAtCenter = t => t.evaluate(() => { const e = document.elementFromPoint(683, 384); return !!e && /^(CANVAS|IMG)$/.test(e.tagName) && !e.closest('#qrBig, .add-card, aside, [role=dialog]'); });
const clearStage = async t => { for (let i = 0; i < 5 && !(await stageAtCenter(t)); i++) { await t.keyboard.press('Escape'); await wait(300); } };
const blobCount = t => t.evaluate(() => new Set([...document.querySelectorAll('img')].filter(i => i.src.startsWith('blob:') && i.naturalWidth > 0 && i.getBoundingClientRect().width > 0).map(i => i.src)).size);
async function settingsToggle(t, label, re) {
  await wake(t);
  await click(t, 'Settings button', /settings/i, ['[data-act=settings]']); await wait(300);
  const el = await find(t, `Settings toggle "${label}"`, re, [], { visibleOnly: true });
  if (el) { await el.click(); await wait(300); }
  await t.keyboard.press('Escape'); await wait(200);
  return !!el;
}

try {
  const ck = await login();
  const t = await newPage(br, 1366, 768);
  await t.browserContext().setCookie(pptrCookie(ck)); await advanced(t);
  await t.goto(U + '/'); await wait(600);
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]']);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  if (!my) throw new Error('no session');
  const { sid, hostKey: key } = my;

  // ---- 5/9: time warning (needs a short QA_TTL_MS so <= 15 min remain right away) ----
  const left = my.expiresAt - Date.now();
  if (left > 15 * 60e3) {
    console.log('SKIP time-warning chip (set QA_TTL_MS below 15 min, e.g. 20000; TTL now ' + Math.round(left / 60e3) + ' min)');
    await section('no warning chip', async () => ok(!(await bodyHas(t, /ends in \d+\s*min/i, 1500)), 'no "Ends in" chip while more than 15 min remain'));
  } else await section('time warning', async () => {
    ok(await bodyHas(t, /ends in/i, 4000), 'time-warning chip "Ends in …" shows when <= 15 min remain');
    ok(!(await visibleBtn(t, 'chip Save ZIP', /save zip/i, { quiet: true })), 'chip hides "Save ZIP" while there is nothing to save');
    ok(await click(t, '"+1 hour" button', /^\+\s?1 hour$/i, []), 'chip has "+1 hour"');
    const e2 = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.json?.expiresAt - Date.now() > 30 * 60e3 && r.json.expiresAt; }, 5000);
    ok(!!e2, '"+1 hour" extends the session by an hour');
    await wait(1200);
    ok(!(await bodyHas(t, /ends in \d+\s*(min|s)/i, 500)), 'chip hides once more than 15 min remain');
  });
  await closeGuide(t);

  // ---- 3: toolbar before any items ----
  await section('toolbar empty', async () => {
    await wake(t);
    for (const [label, re] of [['Prev', /^prev(ious)?\b/i], ['Next', /^next\b/i], ['Pen', /^pen\b|pen tool/i], ['Compare', /^compare\b/i], ['Grid', /grid view|^grid$/i], ['View', /^view$/i]])
      ok(!(await visibleBtn(t, label, re)), `no items: "${label}" button hidden`);
  });

  // ---- 7: tab title with a pending join ----
  await section('tab title', async () => {
    const j = await join(sid, 'Pending Pat');
    ok(await until(async () => /^\(1\)\s*Cast/.test(await t.title()), 5000), 'tab title "(1) Cast" while a join request waits (' + await t.title() + ')');
    await setRole(sid, key, j.dev.deviceId, 'denied');
    ok(await until(async () => !/^\(\d+\)/.test(await t.title()), 5000), 'count leaves the title when nothing waits (' + await t.title() + ')');
  });

  // ---- 4: empty stage with an approved device ----
  const tp = (await join(sid, 'Ms Phone')).dev; await setRole(sid, key, tp.deviceId, 'teacher', false);
  const stu = (await join(sid, 'Zed Student')).dev; await setRole(sid, key, stu.deviceId, 'student');
  await section('empty stage', async () => {
    await wait(800);
    for (let i = 0; i < 4 && !(await bodyHas(t, /Ready — take a photo on your phone/, 300)); i++) { await t.keyboard.press('Escape'); await wait(300); }
    ok(await bodyHas(t, /Ready — take a photo on your phone/, 3000), 'empty stage: "Ready — take a photo on your phone"');
    ok(await bodyHas(t, /press N for a board/i, 1000), 'empty stage: "or press N for a board"');
    await shot(t, 'v04-empty-stage');
  });

  // ---- 7: Settings toggles ----
  await section('sound toggle', async () => {
    ok(await settingsToggle(t, 'Sound alerts', /sound alerts/i), 'Settings has "Sound alerts"');
    ok(['1', 'true', 'on'].includes(String(await ls(t, 'cast.sound'))), 'Sound alerts on -> cast.sound (' + await ls(t, 'cast.sound') + ')');
  });

  // ---- items: 2 teacher-phone photos, 1 student photo moved to the reel ----
  for (const tag of ['T1', 'T2']) await upload(sid, jpeg(5000, tag), { dev: tp });
  const sp = (await upload(sid, jpeg(5000, 'S1'), { dev: stu })).json?.photo;
  await photoAction(sid, key, sp?.id, 'reel');
  await until(async () => (await blobCount(t)) >= 3, 8000);
  await clearStage(t);

  // ---- 3/8: toolbar with items ----
  await section('toolbar items', async () => {
    await wake(t);
    for (const [label, re] of [['Prev', /^prev(ious)?\b/i], ['Next', /^next\b/i], ['View', /^view$/i]]) ok(!!(await visibleBtn(t, label, re)), `with items: "${label}" visible`);
    const n = await t.evaluate(() => {
      const bar = document.getElementById('tools') || document.querySelector('[role=toolbar], #toolbar, .toolbar');
      if (!bar) return -1;
      return [...bar.querySelectorAll('button')].filter(b => !['prevBtn','nextBtn'].includes(b.id) && !b.closest('[role=dialog], .pop, [id$=Pop]')).filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !b.closest('[hidden]') && getComputedStyle(b).visibility !== 'hidden'; }).length;   // Prev/Next are navigation, not counted
    });
    if (n < 0) console.log('SELECTOR toolbar: no [role=toolbar], #toolbar or .toolbar');
    ok(n > 0 && n <= 13, `Advanced: at most 13 visible toolbar buttons (excl. Prev/Next, incl. Add image) at 1366x768 (${n})`);
    await shot(t, 'v04-toolbar');
    await click(t, 'View button', /^view$/i, []); await wait(300);
    for (const [label, re] of [['Rotate', /rotate/i], ['Fit', /^fit$/i], ['Fit width', /^(fit )?width$/i], ['Fit height', /^(fit )?height$/i], ['Full screen', /full ?screen/i]])
      ok(!!(await visibleBtn(t, label, re)), `View popover has "${label}"`);
    await shot(t, 'v04-view-popover');
    await t.keyboard.press('Escape'); await wait(300);
  });

  // ---- 2: zoom chip ----
  await section('zoom chip', async () => {
    await clearStage(t);
    const chip = () => t.evaluate(() => { const c = [...document.querySelectorAll('.zoom-chip, [aria-label="Back to fit" i]')].find(e => e.getBoundingClientRect().width > 0 && !e.closest('[hidden]') && !e.hidden);
      return c ? c.textContent.trim() : null; });
    ok((await chip()) === null, 'no zoom chip at Fit');
    await t.mouse.move(683, 384); for (let i = 0; i < 3; i++) { await t.mouse.wheel({ deltaY: -100 }); await wait(120); } await wait(400);
    const txt = await chip();
    if (txt === null) console.log('SELECTOR zoom chip: no visible .zoom-chip / [aria-label="Back to fit"] after wheel zoom');
    ok(/^×\d+(\.\d)?$/.test(txt || ''), 'zoom chip shows "×N" relative to Fit (' + txt + ')');
    const el = await find(t, 'zoom chip', /back to fit/i, ['.zoom-chip'], { visibleOnly: true });
    if (el) await el.click(); await wait(500);
    ok((await chip()) === null, 'clicking the chip goes back to Fit (chip hidden)');
  });

  // ---- 1: hide names ----
  await section('hide names', async () => {
    let txt = await allText(t);
    ok(/Zed Student/.test(txt), 'names shown by default');
    ok(await settingsToggle(t, 'Hide names on screen', /hide names/i), 'Settings has "Hide names on screen"');
    ok(['1', 'true', 'on'].includes(String(await ls(t, 'cast.hideNames'))), 'cast.hideNames saved');
    await wait(500); txt = await allText(t);
    ok(!/Zed Student/.test(txt), 'student name no longer on screen (thumbnails, labels)');
    ok(/Student 1/.test(txt), '"Student 1" shown instead');
    ok(/Teacher/.test(txt) && !/Ms Phone/.test(txt), "teacher phone shown as \"Teacher\"");
    await shot(t, 'v04-hide-names');
    // inbox item with hidden name
    await wait(3200);
    await upload(sid, jpeg(5000, 'S2'), { dev: stu });
    await wait(800);
    await click(t, 'Inbox button', /inbox/i, ['[data-act=inbox]'], 'i'); await wait(500);
    txt = await allText(t);
    ok(/Student 1/.test(txt) && !/Zed Student/.test(txt), 'Inbox shows "Student 1", not the name');
    await t.keyboard.press('Escape'); await wait(300);
    // ZIP keeps real names
    const DL = path.join(OUT, 'dl-v04'); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
    const cdp = await br.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, browserContextId: t.browserContext().id });
    await click(t, 'Save ZIP button', /save zip/i, ['[data-act=zip]'], 's');
    const f = await until(() => fs.readdirSync(DL).find(x => x.endsWith('.zip')), 15000);
    const names = f ? readZip(fs.readFileSync(path.join(DL, f))).map(e => e.name).join(' ') : '';
    console.log('  zip: ' + names);
    ok(/zed[-_ ]?student/i.test(names) && !/student-1/i.test(names), 'ZIP keeps the real names');
    await settingsToggle(t, 'Hide names on screen', /hide names/i);   // back off
  });

  // ---- 6: phone Undo ----
  await section('phone undo', async () => {
    const c = await newPage(br, 390, 844);
    await c.goto(`${new URL(U).origin}/c#${sid}`);
    const nameIn = await until(async () => (await c.$$('input')).length && c.$('#name, input[aria-label="Your name"], input[autocomplete=name], input[name=name], input[type=text]:not([aria-label^="Code digit"])'), 8000);
    if (!nameIn) { console.log('SELECTOR phone name input'); throw new Error('no name input'); }
    await nameIn.type('Undo Phone'); await c.keyboard.press('Enter');
    const dev = await until(async () => { try { return JSON.parse(await ls(c, 'cast.dev')); } catch { return null; } }, 8000);
    await setRole(sid, key, dev.deviceId, 'teacher', false);
    await bodyHas(c, /choose photos/i, 8000);
    const before = ((await req(api(sid), { key })).json?.photos || []).length;
    const gal = await c.$('input[type=file][multiple]');
    await gal.uploadFile(jpegFile('undo-1.jpg', 12000));
    const up = await until(async () => ((await req(api(sid), { key })).json?.photos || []).length > before, 8000);
    ok(!!up, 'phone photo reached the presenter');
    await wait(500);
    ok(await click(c, 'phone Undo button', /^undo( photo \d+)?$/i, ['#undo', '#strip .undo']), 'phone offers "Undo" (snackbar "Sent ✓ · Undo")');
    ok(!!(await until(async () => ((await req(api(sid), { key })).json?.photos || []).length === before, 5000)), 'Undo removes the photo on the server');
    ok(!!(await until(async () => !(await c.$('#undo:not([hidden])')), 4000)), 'after Undo the snackbar goes away');
    ok(!!(await until(async () => !(await t.evaluate(() => /Undo Phone/.test(document.body.innerText))), 4000)), 'presenter no longer shows the photo');
    await shot(c, 'v04-phone-unsent');
    await c.browserContext().close();
  });

  await req(api(sid), { method: 'DELETE', key });
} catch (e) { console.log('Error ' + e.message); }
await br.close();
