// v0.6 Simple (default) / Advanced modes: Simple toolbar + contextual Add device / Inbox, ⋯ More menu, Simple pen bar,
// shortcuts still work, Esc closes More first, Add device panel auto-opens then auto-closes on first approval,
// join card primary button, Advanced shows everything and persists.
import { U, login, pptrCookie, req, api, upload, jpeg, join, setRole, sock, devHello } from './lib.mjs';
import { ok, wait, launch, newPage, find, click, bodyHas, until, ls, guideOpen, shot, toolbarLabels } from './ui.mjs';

const br = await launch();
const section = async (name, fn) => { try { await fn(); } catch (e) { ok(false, name + ' crashed: ' + e.message); } };
const wake = async t => { await t.mouse.move(640 + Math.random() * 30, 420); await wait(250); };
const labels = async t => { await wake(t); const l = await toolbarLabels(t); if (!l) console.log('SELECTOR toolbar: no #tools / nav[aria-label="Presenter tools"]'); return l || []; };
const has = (l, re) => l.some(x => re.test(x));
const show = l => '[' + l.join(' | ') + ']';
const visible = (t, re) => find(t, String(re), re, [], { quiet: true, visibleOnly: true }).then(Boolean);
const addPanelOpen = t => t.evaluate(() => { const q = document.querySelector('#qrBig, .add-card'); return !!q && q.getBoundingClientRect().width > 0 && !q.closest('[hidden]'); });
const MORE = /^more$|^⋯$/i;
async function openMore(t) { await wake(t); const el = await find(t, 'More button', MORE, ['[data-act=more]'], { visibleOnly: true }); if (el) { await el.click(); await wait(300); } return !!el; }
const moreOpen = t => t.evaluate(() => [...document.querySelectorAll('[aria-label="More options" i], [role=menu], .more-menu, #more, [class*=more-pop i]')]
  .some(e => e.tagName !== 'BUTTON' && e.getBoundingClientRect().width > 0 && !e.closest('[hidden]') && getComputedStyle(e).visibility !== 'hidden' && /end session/i.test(e.innerText || '')));
async function cardPrimary(t, name) {
  return t.evaluate(n => {
    const card = [...document.querySelectorAll('body *')].filter(e => e.innerText && e.innerText.includes(n + ' wants to join') && e.querySelector('button')).sort((a, b) => a.innerText.length - b.innerText.length)[0];
    if (!card) return null;
    const btns = [...card.querySelectorAll('button')].map(b => ({ t: (b.getAttribute('aria-label') || b.textContent).trim(), p: /primary|main|default/.test(b.className) || b.getAttribute('data-primary') !== null || b.getAttribute('autofocus') !== null || document.activeElement === b, bg: getComputedStyle(b).backgroundColor }));
    const flagged = btns.filter(b => b.p);
    if (flagged.length === 1) return flagged[0].t;
    const bgs = btns.map(b => b.bg), odd = btns.filter(b => bgs.filter(x => x === b.bg).length === 1 && !/rgba\(0, 0, 0, 0\)|transparent/.test(b.bg));
    return odd.length === 1 ? odd[0].t : 'unclear: ' + JSON.stringify(btns);
  }, name);
}

try {
  const ck = await login();
  const t = await newPage(br, 1280, 800);
  await t.browserContext().setCookie(pptrCookie(ck));
  await t.goto(U + '/'); await wait(600);
  ok(['simple', null].includes(await ls(t, 'cast.mode')), 'default mode is Simple (cast.mode ' + await ls(t, 'cast.mode') + ')');
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]']);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  if (!my) throw new Error('no session');
  const { sid, hostKey: key } = my;
  await wait(1500);
  ok(!(await guideOpen(t)), 'Guide does not open by itself');
  ok(await addPanelOpen(t), 'first session, no device: Add device panel opens by itself');

  let l = await labels(t);
  ok(has(l, /add device/i), 'Simple, no device online: toolbar shows "Add device" ' + show(l));
  ok(has(l, MORE), 'Simple toolbar has "More"');
  ok(!has(l, /inbox/i), 'no Inbox button (none waiting, no student online)');

  // ---- first join: My phone is primary; approving closes the Add device panel ----
  const ph = (await join(sid, 'Ann Phone')).dev;
  await bodyHas(t, /Ann Phone\s*wants to join/, 8000);
  const p1 = await cardPrimary(t, 'Ann Phone');
  ok(/my phone/i.test(p1 || ''), 'no "My phone" yet: join card primary is "My phone" (' + p1 + ')');
  await shot(t, 'modes-joincard');
  const card = await t.evaluateHandle(() => [...document.querySelectorAll('body *')].filter(e => /Ann Phone\s*wants to join/.test(e.innerText || '') && e.querySelector('button')).sort((a, b) => a.innerText.length - b.innerText.length)[0]);
  const mp = card.asElement() && await card.asElement().$$('button');
  let clicked = false; for (const b of mp || []) if (/my phone/i.test(await b.evaluate(e => e.getAttribute('aria-label') || e.textContent))) { await b.click(); clicked = true; break; }
  if (!clicked) console.log('SELECTOR join card "My phone" button');
  ok(await bodyHas(t, /phone connected/i, 4000), 'toast "Phone connected — take a photo"');
  ok(!!(await until(async () => !(await addPanelOpen(t)), 4000)), 'Add device panel closes by itself after the first approval');
  const phS = sock(sid, devHello(ph)); await phS.ready; await phS.next('state', 3000); await wait(800);
  l = await labels(t);
  ok(!has(l, /add device/i), 'a device online: "Add device" leaves the toolbar ' + show(l));

  // ---- items ----
  await upload(sid, jpeg(4000, 'M1'), { dev: ph });
  await until(() => t.evaluate(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('blob:') && i.naturalWidth > 0)), 8000);
  l = await labels(t);
  for (const [n, re] of [['Pen', /^pen\b/i], ['New board', /new board/i], ['Blank', /^blank/i], ['More', MORE]]) ok(has(l, re), `Simple toolbar with 1 item has "${n}"`);
  ok(!has(l, /^prev|^next/i), 'with 1 item: no Prev/Next');
  for (const [n, re] of [['Compare', /compare/i], ['Grid view', /grid/i], ['Save', /^save…/i], ['End session', /end session/i], ['Fit', /^fit/i]]) ok(!has(l, re), `Simple toolbar hides "${n}"`);
  ok(has(l, /^rotate$/i), 'Simple toolbar shows "Rotate" (v1.4.1)');
  ok(l.filter(x => !/^prev|^next/i.test(x)).length <= 7, `Simple toolbar has at most 7 buttons besides Prev/Next (${l.length}) ` + show(l));
  await upload(sid, jpeg(4000, 'M2'), { dev: ph }); await wait(1200);
  l = await labels(t);
  ok(has(l, /^prev/i) && has(l, /^next/i), 'with 2 items: Prev and Next ' + show(l));
  await shot(t, 'modes-simple-toolbar');

  // ---- second join: Student is primary; an online student shows Inbox ----
  const st = (await join(sid, 'Bo Student')).dev;
  await bodyHas(t, /Bo Student\s*wants to join/, 8000);
  const p2 = await cardPrimary(t, 'Bo Student');
  ok(/student/i.test(p2 || ''), 'after a "My phone": join card primary is "Student" (' + p2 + ')');
  await setRole(sid, key, st.deviceId, 'student');
  const stS = sock(sid, devHello(st)); await stS.ready; await stS.next('state', 3000); await wait(1000);
  l = await labels(t);
  ok(has(l, /inbox/i), 'approved student online: "Inbox" appears ' + show(l));

  // ---- More menu ----
  await section('more', async () => {
    ok(await openMore(t), '"More" opens');
    for (const [n, re] of [['Add device', /add device/i], ['Devices', /^devices/i], ['Grid view', /grid view/i], ['Compare', /^compare/i], ['Save', /^save…/i], ['Open lesson', /^open lesson/i], ['Guide', /^guide/i], ['Settings', /^settings/i], ['End session', /end session/i]])
      ok(await visible(t, re), `More has "${n}"`);
    ok(await visible(t, /^simple( mode)?$/i) && await visible(t, /^advanced( mode)?$/i), 'More has the Simple mode / Advanced mode switch');
    const last = await t.evaluate(() => { const pop = document.querySelector('[aria-label="More options" i]') || document; const m = [...pop.querySelectorAll('button')].filter(b => b.getBoundingClientRect().width > 0 && !b.closest('[hidden]') && /end session/i.test(b.textContent + (b.getAttribute('aria-label') || ''))).pop();
      if (m && /danger|red/.test(m.className)) return true;
      if (!m) return null; const red = c => { const v = (c.match(/\d+/g) || []).map(Number); return v.length >= 3 && v[0] > 150 && v[0] > v[1] + 60 && v[0] > v[2] + 60; }; const st = getComputedStyle(m); return red(st.color) || red(st.backgroundColor); });
    ok(last === true, 'End session in More is red');
    await shot(t, 'modes-more');
    // Esc closes More before anything else (pen stays on)
    await t.keyboard.press('Escape'); await wait(300);
    ok(!(await moreOpen(t)), 'Esc closes More');
    await t.keyboard.press('p'); await wait(300);
    await openMore(t);
    await t.keyboard.press('Escape'); await wait(300);
    ok(!(await moreOpen(t)) && await visible(t, /^hand\b/i), 'with Pen on, Esc closes More first and the pen bar stays');
    await t.keyboard.press('Escape'); await wait(300);
  });

  // ---- Simple pen bar ----
  await section('simple pen bar', async () => {
    await wake(t); await click(t, 'Pen button', /^pen\b/i, [], 'p'); await wait(400);
    for (const [n, re] of [['Hand', /^hand\b/i], ['Pen', /^pen\b|pen tool/i], ['Highlighter', /highlighter/i], ['Text', /^text$/i], ['Undo', /^undo/i], ['Done', /^done$/i]]) ok(await visible(t, re), `Simple pen bar has "${n}"`);
    for (const [n, re] of [['Line', /^line$/i], ['Arrow', /^arrow$/i], ['Rectangle', /^rectangle$/i], ['Ellipse', /^ellipse$/i], ['Shapes', /^shapes$/i], ['Laser pointer', /laser/i], ['Redo', /^redo/i], ['Clear', /^clear/i], ['Pen size', /pen size|^size|thin|thick|^(s|m|l)$/i], ['Dock', /dock|collapse/i]])
      ok(!(await visible(t, re)), `Simple pen bar hides "${n}"`);
    await shot(t, 'modes-simple-penbar');
    await t.keyboard.press('Escape'); await wait(200); await t.keyboard.press('Escape'); await wait(200);
  });

  // ---- shortcuts still work in Simple ----
  await section('shortcuts', async () => {
    await t.keyboard.press('k'); await t.mouse.move(560, 380); await t.mouse.down(); await t.mouse.move(640, 420, { steps: 6 }); await wait(100);
    const laser = await t.evaluate(() => [...document.querySelectorAll('[class*=laser i], [id*=laser i], [data-laser]')].filter(e => e.tagName !== 'BUTTON').some(e => e.getBoundingClientRect().width > 0 && !e.hidden && getComputedStyle(e).display !== 'none'));
    await t.mouse.up(); await wait(200);
    ok(laser, 'K (laser) works in Simple');
    await t.keyboard.press('Escape'); await wait(200);
    await t.keyboard.press('g'); await wait(500);
    ok(await t.evaluate(() => [...document.querySelectorAll('[aria-label^="All items" i]')].some(e => e.getBoundingClientRect().width > 300 && !e.closest('[hidden]'))), 'G (Grid view) works in Simple');
    await t.keyboard.press('Escape'); await wait(300);
  });

  // ---- Advanced ----
  await section('advanced', async () => {
    await openMore(t);
    ok(await click(t, 'Advanced mode switch', /^advanced( mode)?$/i, ['[data-mode=advanced]']), 'switch to Advanced');
    await wait(500); await t.keyboard.press('Escape'); await wait(200);
    ok(await ls(t, 'cast.mode') === 'advanced', 'cast.mode = advanced');
    const check = async when => {
      const l2 = await labels(t);
      for (const [n, re] of [['Compare', /compare/i], ['Grid view', /grid/i], ['View', /^view/i], ['Add image', /add image/i], ['End', /^end/i]]) ok(has(l2, re), `Advanced toolbar (${when}) has "${n}" ` + (has(l2, re) ? '' : show(l2)));
      await click(t, 'Pen button', /^pen\b/i, [], 'p'); await wait(400);
      ok(await visible(t, /^line$|^shapes$/i), `Advanced pen bar (${when}) has shapes`);
      ok(await visible(t, /laser/i) && await visible(t, /^redo/i) && await visible(t, /^clear/i), `Advanced pen bar (${when}) has laser, redo, clear`);
      await t.keyboard.press('Escape'); await wait(200); await t.keyboard.press('Escape'); await wait(200);
    };
    await check('after switch');
    await shot(t, 'modes-advanced');
    await t.reload(); await wait(2000);
    ok(await ls(t, 'cast.mode') === 'advanced', 'Advanced persists across reload');
    await check('after reload');
  });

  phS.close(); stS.close();
  await req(api(sid), { method: 'DELETE', key });
} catch (e) { console.log('Error ' + e.message); }
await br.close();
process.exit();
