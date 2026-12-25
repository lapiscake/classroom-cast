// v1.14.3: Undo and Hide marks belong to the slide on screen: after changing slides (thumbnail, keys, buttons, fast), reloading, with a second screen. Refresh keeps the slide.
import { U, ok, wait, req, login, pptrCookie, upload, jpeg, endSession } from './lib.mjs';
import { launch, newPage, click, until, ls } from './ui.mjs';
const br = await launch(), ck = await login(), t = await newPage(br, 1280, 800); let sid, key;
try {
  await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  ({ sid, hostKey: key } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }));
  for (let i = 0; i < 3; i++) await upload(sid, jpeg(4000, 'U' + i), { key }); await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 3));
  const unc = () => t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); });
  const ids = await t.evaluate(() => [...document.querySelectorAll('#strip .thumb')].map(e => e.dataset.id));
  const go = async i => { await t.evaluate(i => document.querySelectorAll('#strip .thumb')[i].click(), i); await wait(350); };
  const marks = async i => (JSON.parse(await ls(t, 'cast.ink.' + sid) || '{}')[ids[i]] || []).length;
  const pen = async () => { await t.keyboard.press('v'); await t.keyboard.press('p'); await wait(100); };
  const stroke = async y => { await pen(); await t.mouse.move(560, y); await t.mouse.down(); await t.mouse.move(700, y + 30, { steps: 5 }); await t.mouse.up(); await wait(200); };
  // the buttons agree with the marks on slide i
  const agree = async (i, what) => { const n = await marks(i), s = await t.evaluate(() => ({ cur: document.getElementById('counter').textContent, undo: !document.getElementById('undoBtn').disabled, hide: !!document.getElementById('marksBtn').getClientRects().length })); ok(s.cur === `${i + 1} / 3` && s.undo === n > 0 && s.hide === n > 0, `${what}: slide ${i + 1} with ${n} marks ` + JSON.stringify(s)); };
  await wait(400); await unc(); await go(0); await stroke(200); await agree(0, 'drawn');
  await go(1); await agree(1, 'thumbnail'); await go(0); await agree(0, 'and back');
  await t.keyboard.press('ArrowRight'); await wait(350); await agree(1, 'arrow key'); await t.keyboard.press('ArrowLeft'); await wait(350); await agree(0, 'and back');
  await t.click('#nextBtn'); await wait(350); await agree(1, 'Next'); await t.click('#prevBtn'); await wait(350); await agree(0, 'Prev');
  for (const k of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowLeft']) await t.keyboard.press(k); await wait(600); await agree(0, 'fast');
  for (let r = 1; r <= 3; r++) { await t.reload(); await wait(1200); await unc(); await pen(); await go(0); await agree(0, 'reload ' + r); await go(2); await agree(2, 'reload ' + r); }
  await go(0); await t.reload(); await wait(1200); await unc(); await pen(); const c = +(await t.$eval('#counter', e => e.textContent))[0] - 1; await agree(c, 'reload, untouched');
  const p = await newPage(br, 1024, 768); await p.browserContext().setCookie(pptrCookie(ck)); await p.goto(U + '/'); await until(() => p.evaluate(() => !!document.getElementById('penChip')?.getClientRects().length)); await wait(600);
  await go(1); await agree(1, 'pen screen open'); await go(0); await agree(0, 'pen screen open');
  await p.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), ids[0]); await p.keyboard.press('p'); await wait(500); ok(await p.$eval('#undoBtn', e => e.disabled), 'pen screen: nothing of its own to undo there');
  const cur = q => q.$eval('#counter', e => e.textContent), again = async q => { await q.reload(); await until(() => q.evaluate(() => !!document.querySelector('#strip .thumb.cur'))); await wait(1200); };
  for (const i of [1, 0]) { await go(i); await again(t); await unc(); ok(await cur(t) === `${i + 1} / 3`, `main screen refreshed on slide ${i + 1}: stays there (${await cur(t)})`); await pen(); }
  await p.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), ids[1]); await wait(300); await again(p); ok(await cur(p) === '2 / 3' && await cur(t) === '1 / 3', `pen screen refreshed: stays on its own slide (${await cur(p)}), main screen does not move`);
  await p.goto('about:blank'); await p.goto(U + '/'); await until(() => p.evaluate(() => !!document.querySelector('#strip .thumb.cur'))); await wait(1200); ok(await cur(p) === '1 / 3', `pen screen opened anew: goes to the slide on the main screen (${await cur(p)})`);
  await go(1); await t.keyboard.press('n'); await wait(500); await again(t); await unc(); ok(await cur(t) === '3 / 4', `a board too (${await cur(t)})`); await t.evaluate(id => document.querySelector(`#strip [data-id="${id}"]`).click(), ids[0]); await wait(300);
  { const c = await t.browserContext().newPage(); await t.goto('about:blank'); await c.setViewport({ width: 1280, height: 800 }); await c.goto(U + '/'); await until(() => c.evaluate(() => !!document.querySelector('#strip .thumb.cur'))); await wait(800); ok(await cur(c) === '1 / 4', `tab closed and opened again: same slide (${await cur(c)})`); await c.close(); await t.bringToFront(); await t.goto(U + '/'); await wait(1500); await unc(); await pen(); }
  await t.click('#undoBtn'); await wait(250); ok(await marks(0) === 0, 'the button takes the stroke back');
} catch (e) { ok(false, 'crashed: ' + e.message); }
if (sid) await endSession(sid, key);
await br.close(); process.exit();
