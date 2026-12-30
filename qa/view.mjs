// v1.14.9: the View bar. Fit, Width, Height, 100% on wide screens, plus Rotate and Maximise up to 600 px;
// stays open while trying sizes, closes on a click elsewhere, View, Esc or Maximise.
import { U, ok, wait, login, pptrCookie, req, upload, endSession } from './lib.mjs';
import { launch, newPage, click, until, shot } from './ui.mjs';
const br = await launch(), done = [];
try {
  for (const [mode, w, h] of [['simple', 1366, 768], ['advanced', 1366, 768], ['advanced', 1024, 768], ['simple', 768, 1024], ['simple', 601, 900], ['advanced', 600, 900], ['simple', 390, 780], ['simple', 360, 740]]) {
    const at = `${mode} ${w}x${h}: `, small = w <= 600, ck = await login(), t = await newPage(br, w, h); await t.browserContext().setCookie(pptrCookie(ck));
    await t.evaluateOnNewDocument(m => { localStorage.setItem('cast.mode', m); localStorage.setItem('cast.guide', 'closed'); }, mode);
    await t.goto(U + '/'); await wait(600); await click(t, 'Start session', /^start session$/i, []);
    const { sid, hostKey } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }); done.push({ sid, hostKey });
    await t.keyboard.press('Escape'); await upload(sid, Buffer.from(await t.evaluate(() => { const k = document.createElement('canvas'); k.width = 1700; k.height = 2200; const x = k.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 1700, 2200); x.fillStyle = '#246'; x.font = '60px sans-serif'; for (let y = 100; y < 2200; y += 100) x.fillText('Line ' + y + ' of the page', 100, y); return k.toDataURL('image/jpeg').split(',')[1]; }), 'base64'), { key: hostKey, w: 1700, h: 2200 });
    await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 1 && document.getElementById('viewBtn').getBoundingClientRect().width > 0)); await t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); }); await wait(500);
    const open = () => t.$eval('#viewPop', e => !e.hidden);
    const bar = () => t.evaluate(() => { const p = document.getElementById('viewPop').getBoundingClientRect(), v = [...document.querySelectorAll('#viewPop .vbtn')].filter(b => b.getBoundingClientRect().width); return { n: v.map(b => b.querySelector('span').textContent), seps: [...document.querySelectorAll('#viewPop .vsep')].filter(s => s.getBoundingClientRect().height).length, fits: p.left >= 0 && p.right <= innerWidth && v.every(b => b.getBoundingClientRect().right <= p.right) }; });
    const tf = () => t.evaluate(() => [...document.querySelectorAll('#stage img, #stage canvas, #stage [style*="transform"]')].map(e => getComputedStyle(e).transform + getComputedStyle(e).width).join('|'));
    await t.click('#viewBtn'); await wait(200); const b = await bar(), want = ['Fit', 'Width', 'Height', '100%', ...(small ? ['Rotate', 'Maximise'] : [])];
    ok(await open() && JSON.stringify(b.n) === JSON.stringify(want) && b.seps === (small ? 2 : 0) && b.fits, at + 'the bar holds ' + JSON.stringify(b)); await shot(t, `view-${mode}-${w}`);
    const seen = []; for (const f of ['width', 'height', 'actual', 'fit']) { await t.click(`#viewPop [data-fit=${f}]`); await wait(450); seen.push(await tf()); if (!await open()) ok(false, at + f + ' closed the bar'); }
    ok(await open() && new Set(seen).size >= 3, at + 'sizes change the slide, the bar stays open (' + new Set(seen).size + ' looks)');
    const o = await t.$eval('#stage', e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + 40]; }); await t.mouse.click(...o); await wait(200); ok(!await open(), at + 'a click on the slide closes it');
    await t.click('#viewBtn'); await wait(100); const on = await open(); await t.click('#viewBtn'); await wait(100); ok(on && !await open(), at + 'View opens and closes it');
    await t.click('#viewBtn'); await wait(100); await t.keyboard.press('Escape'); await wait(100); ok(!await open(), at + 'Esc closes it');
    if (small) {
      await t.click('#viewBtn'); await wait(100); const was = await tf(); await t.click('#viewPop [data-view=rotate]'); await wait(700); ok(await tf() !== was && await open(), at + 'Rotate turns the slide, the bar stays open');
      await t.click('#viewPop [data-view=fs]'); await wait(700); ok(await t.evaluate(() => !!document.fullscreenElement) && !await open(), at + 'Maximise fills the screen and closes the bar');
      await t.click('#viewBtn'); await wait(200); const m = await bar(), icons = await t.evaluate(() => [...document.querySelectorAll('#viewPop [data-view=fs] svg')].filter(s => s.getBoundingClientRect().width).length); ok(m.n[5] === 'Minimise' && icons === 1, at + 'then it says ' + m.n[5]);
      await t.click('#viewPop [data-view=fs]'); await wait(700); ok(await t.evaluate(() => !document.fullscreenElement), at + 'Minimise goes back');
    }
    await t.close();
  }
} catch (e) { ok(false, 'crashed: ' + e.stack); }
for (const s of done) await endSession(s.sid, s.hostKey).catch(() => {});
await br.close(); process.exit();
