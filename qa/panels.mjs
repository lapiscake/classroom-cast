// v1.14.1: More = every action, Settings = preferences only (no scrolling), both modes; upright phone: one toolbar row, whole pen bar on screen.
import { U, ok, wait, login, pptrCookie, req, upload, jpeg, endSession } from './lib.mjs';
import { launch, newPage, click, until, shot, openSettings } from './ui.mjs';
const br = await launch(), ck = await login(), t = await newPage(br, 1280, 720);
const shown = sel => t.evaluate(s => [...document.querySelectorAll(s)].filter(e => e.getClientRects().length).map(e => e.id || e.dataset.ui || e.dataset.wheel || e.dataset.theme), sel);
// inside the screen, not scrolled away, none on top of another
const box = sel => t.evaluate(s => { const r = [...document.querySelectorAll(s)].filter(e => e.getClientRects().length).map(e => { const b = e.getBoundingClientRect(); return { id: e.id || e.getAttribute('aria-label'), l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; });
  const off = r.filter(b => b.l < 0 || b.r > innerWidth || b.t < 0 || b.b > innerHeight).map(b => b.id), hit = []; r.forEach((a, i) => r.slice(i + 1).forEach(b => { if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) hit.push(a.id + '×' + b.id); }));
  return { n: r.length, off, hit, rows: new Set(r.map(b => Math.round((b.t + b.b) / 2 / 12))).size, minW: Math.min(...r.map(b => b.w)), minH: Math.min(...r.map(b => b.h)) }; }, sel);
const scrolls = s => t.$eval(s, e => e.scrollHeight > e.clientHeight + 1);
const mode = async m => { await t.evaluate(m => localStorage.setItem('cast.mode', m), m); await t.reload(); await wait(1000); await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); }); await wait(200); };
let sid, key;
try {
  await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  ({ sid, hostKey: key } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }));
  for (let i = 0; i < 3; i++) await upload(sid, jpeg(4000, 'P' + i), { key });
  await wait(800);
  for (const m of ['simple', 'advanced']) {
    await t.setViewport({ width: 1280, height: 720 }); await mode(m);
    ok(!(await t.$('#gearBtn')) && (await shown('#moreBtn')).length === 1, `${m}: More on the toolbar, no gear`);
    await t.click('#moreBtn'); await wait(200); const items = await shown('#moreMenu button');
    ok(['mAdd', 'mDevices', 'mWatch', 'mLesson', 'mZip', 'mGuide', 'mSettings', 'extendBtn', 'simple', 'advanced'].every(i => items.includes(i)), `${m}: More has every action ` + items);
    ok(['mImage', 'mGrid', 'mCompare', 'mEnd'].every(i => items.includes(i) === (m === 'simple')), `${m}: buttons already on the toolbar are ${m === 'simple' ? 'only in More' : 'not repeated'}`);
    let b = await box('#moreMenu button'); ok(!b.off.length && !b.hit.length && !(await scrolls('#moreMenu')), `${m}: More fits without scrolling ` + JSON.stringify(b)); await shot(t, 'panels-more-' + m);
    await t.click('#mSettings'); await wait(200); const st = await shown('#menu button');
    ok(['hideNamesBtn', 'soundBtn', 'signoutMenu'].every(i => st.includes(i)) && !st.some(i => /extend|simple|advanced|zip|lesson/i.test(i)) && st.includes('auto') === (m === 'advanced'), `${m}: Settings has preferences only ` + st);
    b = await box('#menu button'); ok(!b.off.length && !b.hit.length && !(await scrolls('#menu')), `${m}: Settings fits without scrolling ` + JSON.stringify(b)); await shot(t, 'panels-settings-' + m);
    await t.keyboard.press('Escape');
    for (const [w, h] of [[411, 800], [360, 640]]) {
      await t.setViewport({ width: w, height: h }); await wait(400); await t.keyboard.press('v'); await t.keyboard.press('p'); await wait(300);
      b = await box('#tools button'); ok(!b.off.length && !b.hit.length && b.rows === 1 && b.minW >= 36, `${m} ${w}: toolbar in one row ` + JSON.stringify(b));
      b = await box('#penbar button'); ok(b.n > 5 && !b.off.length && !b.hit.length && b.rows <= (m === 'simple' ? 1 : 2) && b.minW >= 36 && b.minH >= 36, `${m} ${w}: whole pen bar on screen ` + JSON.stringify(b)); await shot(t, `panels-phone-${m}-${w}`);
      await t.evaluate(() => document.getElementById('moreBtn').click()); await wait(200); b = await box('#moreMenu button'); ok(!b.off.length && !b.hit.length && (await shown('#mEnd, #mGrid')).length === 2, `${m} ${w}: More fits and has the rest ` + JSON.stringify(b)); if (w === 411) await shot(t, 'panels-phone-more-' + m);
      await t.click('#mSettings'); await wait(200); b = await box('#menu button'); ok(!b.off.length && !b.hit.length, `${m} ${w}: Settings fits ` + JSON.stringify(b)); await t.keyboard.press('Escape'); await wait(100);
    }
  }
  await t.setViewport({ width: 1280, height: 720 }); await mode('advanced'); await openSettings(t); await t.click('[data-wheel=zoom]'); await mode('simple'); await openSettings(t);
  ok((await shown('#menu [data-wheel]')).length === 3, 'Simple: a changed scroll wheel setting can still be changed back');
} catch (e) { ok(false, 'crashed: ' + e.message); }
if (sid) await endSession(sid, key);
await br.close(); process.exit();
