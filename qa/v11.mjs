// v1.1 field fixes: header/strip/toolbar never cover a fitted image; strip hide/show (cast.strip); View in Simple toolbar,
// not in More; pen bar inside the stage for every dock; new board follows the theme, then the last pick in this session.
import { U, login, pptrCookie, req, api, upload, jpeg } from './lib.mjs';
import { ok, wait, launch, newPage, click, until, toolbarLabels, shot } from './ui.mjs';
const br = await launch();
const rect = (t, sel) => t.evaluate(s => { const e = document.querySelector(s); if (!e || e.closest('[hidden]')) return null; const r = e.getBoundingClientRect(); return r.width && r.height ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null; }, sel);
const hit = (a, b) => !!(a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1);
const imgRect = t => t.evaluate(() => { const i = [...document.querySelectorAll('#stage img, #stage canvas')].filter(e => e.getBoundingClientRect().width > 50).sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0]; if (!i) return null; const r = i.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
const bars = async t => ({ head: await rect(t, 'header, .topbar, #topbar'), strip: await rect(t, '#strip, .strip'), tools: await rect(t, '#tools') });
async function open(w, h, mode, theme) {
  const ck = await login(); const t = await newPage(br, w, h); await t.browserContext().setCookie(pptrCookie(ck));
  await t.evaluateOnNewDocument((m, th) => { localStorage.setItem('cast.mode', m); if (th) localStorage.setItem('cast.theme', th); localStorage.setItem('cast.guide', 'closed'); }, mode, theme || '');
  await t.goto(U + '/'); await wait(600); await click(t, 'Start session', /^start session$/i, []);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  await t.keyboard.press('Escape'); await wait(300);
  return { t, ...my };
}
try {
  // 1. layout: tall portrait photo fitted at several sizes in both modes
  for (const mode of ['simple', 'advanced']) for (const [w, h] of [[1872, 1450], [1366, 768], [1280, 720], [1024, 768], [768, 1024]]) {
    const { t, sid, hostKey } = await open(w, h, mode);
    await upload(sid, jpeg(0), { key: hostKey, w: 900, h: 1300 }); await wait(1500);
    const i = await imgRect(t), b = await bars(t);
    ok(i && !hit(i, b.head) && !hit(i, b.strip) && !hit(i, b.tools), `${mode} ${w}x${h}: fitted image clear of header/strip/toolbar ${JSON.stringify({ i, ...b })}`.slice(0, 400));
    if (mode === 'simple' && w === 1366) {
      const l = await toolbarLabels(t) || [];
      ok(l.some(x => /^view$/i.test(x)), 'Simple toolbar has "View" ' + JSON.stringify(l));
      ok(l.some(x => /^rotate$/i.test(x)), 'Simple toolbar has "Rotate" ' + JSON.stringify(l));
      const tf = () => t.evaluate(() => [...document.querySelectorAll('#stage img, #stage canvas, #stage [style*="rotate"]')].map(e => e.style.transform || getComputedStyle(e).transform).join('|'));
      const before = await tf(); await t.click('#rotBtn'); await wait(700);
      ok((await tf()) !== before && !(await t.$eval('#viewPop', e => !e.hidden)), 'Rotate button turns the photo in one tap (View stays closed)');
      await t.click('#rotBtn'); await t.click('#rotBtn'); await t.click('#rotBtn'); await wait(700);
      await click(t, 'More', /^more$/i, []); await wait(300);
      ok(!(await t.evaluate(() => /view options/i.test(document.getElementById('moreMenu')?.innerText || ''))), 'More no longer has "View options…"');
      await t.keyboard.press('Escape'); await wait(200);
      ok(await click(t, 'Hide thumbnails', /^hide thumbnails$/i, []), 'strip handle "Hide thumbnails"'); await wait(500);
      const i2 = await imgRect(t);
      ok(await t.evaluate(() => localStorage.getItem('cast.strip')) === 'hidden', 'cast.strip = hidden');
      ok(i2 && i && (i2.b - i2.t) > (i.b - i.t), 'stage grows when thumbnails hidden');
      ok(!!(await t.$('[aria-label="Show thumbnails"]')), '"Show thumbnails" to bring it back');
      await t.reload(); await wait(1500);
      ok(!!(await t.$('[aria-label="Show thumbnails"]')), 'strip stays hidden after reload');
      await t.click('[aria-label="Show thumbnails"]'); await wait(300);
    }
    // Maximise / Minimise (v1.11): last in the toolbar, on screen, same button both ways
    const fsb = () => t.evaluate(() => { const v = [...document.querySelectorAll('#tools button')].map(e => [e.id, e.getBoundingClientRect()]).filter(x => x[1].width > 0), b = document.getElementById('fsBtn'), r = b.getBoundingClientRect(), bar = document.getElementById('tools');
      return { label: b.getAttribute('aria-label'), last: v.every(x => x[1].right <= r.right + 1), fits: v.every(x => x[1].left >= 0 && x[1].right <= innerWidth) && bar.scrollWidth <= bar.clientWidth, icons: [...b.querySelectorAll('svg')].filter(s => s.getBoundingClientRect().width > 0).length, fs: !!document.fullscreenElement, head: document.querySelector('.top').getBoundingClientRect().height, tools: bar.getBoundingClientRect().height }; });
    let f = await fsb(); ok(f.label === 'Maximise' && f.last && f.fits && f.icons === 1 && !f.fs, `${mode} ${w}x${h}: Maximise is the last button and all buttons fit ${JSON.stringify(f)}`);
    await t.click('#fsBtn'); await wait(700); f = await fsb();
    ok(f.fs && f.label === 'Minimise' && f.last && f.icons === 1 && !f.head && f.tools > 0, `${mode} ${w}x${h}: maximised, slim toolbar with Minimise ${JSON.stringify(f)}`);
    if (w === 1366) await shot(t, 'v11-max-' + mode);
    await t.click('#fsBtn'); await wait(700); f = await fsb();
    ok(!f.fs && f.label === 'Maximise' && f.head > 0, `${mode} ${w}x${h}: Minimise goes back`);
    if (w === 1366) await shot(t, 'v11-min-' + mode);
    await t.close();
  }
  // 2. pen bar inside stage for every dock (Advanced, board)
  for (const [w, h] of [[1366, 768], [1280, 720], [1024, 768], [768, 1024]]) for (const dock of ['left', 'right', 'top', 'bottom']) {
    const ck = await login(); const t = await newPage(br, w, h); await t.browserContext().setCookie(pptrCookie(ck));
    await t.evaluateOnNewDocument(d => { localStorage.setItem('cast.mode', 'advanced'); localStorage.setItem('cast.guide', 'closed'); const p = JSON.parse(localStorage.getItem('cast.penbar') || '{}'); localStorage.setItem('cast.penbar', JSON.stringify({ ...p, dock: d, collapsed: false })); }, dock);
    await t.goto(U + '/'); await wait(600); await click(t, 'Start session', /^start session$/i, []); await wait(1200); await t.keyboard.press('Escape');
    await t.keyboard.press('n'); await wait(800);
    const pb = await rect(t, '.penbar'), b = await bars(t), vw = w, vh = h;
    const inView = pb && pb.l >= 0 && pb.t >= 0 && pb.r <= vw && pb.b <= vh;
    ok(inView && !hit(pb, b.head) && !hit(pb, b.tools) && !hit(pb, b.strip), `pen bar docked ${dock} at ${w}x${h} inside the stage ${JSON.stringify(pb)}`);
    const done = await t.evaluate(() => { const d = [...document.querySelectorAll('.penbar button')].find(x => /done/i.test(x.textContent + (x.getAttribute('aria-label') || ''))); if (!d) return false; const r = d.getBoundingClientRect(); return r.bottom <= innerHeight && r.right <= innerWidth && r.height > 0; });
    ok(done, `pen bar ${dock} ${w}x${h}: Done visible`);
    await t.close();
  }
  // 3. new board background follows theme, then last pick in this session; theme change resets
  const { t, sid } = await open(1366, 768, 'simple', 'chalk');
  const boards = () => t.evaluate(s => JSON.parse(localStorage.getItem('cast.boards.' + s) || '[]'), sid);
  await t.keyboard.press('n'); await wait(700);
  let bs = await boards(); ok(bs.at(-1)?.bg === 'chalk', 'Chalkboard theme → first board chalk (' + bs.at(-1)?.bg + ')');
  await click(t, 'Ruled', /^ruled$/i, ['[data-bg=ruled]']); await wait(300);
  await t.keyboard.press('Escape'); await t.keyboard.press('n'); await wait(700);
  bs = await boards(); ok(bs.at(-1)?.bg === 'ruled', 'next board uses last pick in this session (ruled) (' + bs.at(-1)?.bg + ')');
  await t.evaluate(() => localStorage.setItem('cast.boardBg', 'grid'));
  await t.keyboard.press('Escape'); await click(t, 'Settings', /^settings/i, ['#gearBtn', '#mSettings']); await wait(300);
  if (!(await click(t, 'Slate theme', /^slate$/i, ['[data-theme=slate]']))) { await click(t, 'More', /^more$/i, []); await wait(200); await click(t, 'Settings…', /^settings/i, ['#mSettings']); await wait(300); await click(t, 'Slate theme', /^slate$/i, ['[data-theme=slate]']); }
  await wait(300); await t.keyboard.press('Escape'); await t.keyboard.press('Escape'); await t.keyboard.press('n'); await wait(700);
  bs = await boards(); ok(bs.at(-1)?.bg === 'slate', 'theme change → new board follows new theme (slate), ignores global cast.boardBg (' + bs.at(-1)?.bg + ')');
  await shot(t, 'v11-boards');
  // 4. Compare shows the thumbnails to pick from, in full screen and with thumbnails hidden (v1.11.1)
  for (const how of ['full screen', 'thumbnails hidden']) {
    const { t, sid, hostKey } = await open(1366, 768, 'advanced');
    for (let k = 0; k < 20; k++) await upload(sid, jpeg(0), { key: hostKey, w: 900, h: 1300 });
    await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 20), 15000); await wait(1000);
    await t.click(how === 'full screen' ? '#fsBtn' : '#stripToggle'); await wait(700);
    ok(!(await rect(t, '#strip')), `${how}: thumbnails hidden before Compare`);
    await t.click('#cmpBtn'); await wait(600);
    const s = await rect(t, '#strip'), i = await imgRect(t), b = await bars(t);
    ok(s && !hit(i, s) && !hit(s, b.tools), `${how}: Compare shows the thumbnails, photo clear of them ${JSON.stringify({ s, i })}`);
    const cur = await rect(t, '#strip .thumb.picked'); ok(cur && cur.l >= 0 && cur.r <= 1366, `${how}: the current photo's thumbnail is in view ${JSON.stringify(cur)}`);
    if (how === 'full screen') await shot(t, 'v11-fs-pick');
    const at = await t.evaluate(() => { const e = [...document.querySelectorAll('#strip .thumb:not(.picked)')].map(x => x.getBoundingClientRect()).find(q => q.left >= 0 && q.right <= innerWidth); return e && [e.left + e.width / 2, e.top + e.height / 2]; });
    if (at) await t.mouse.click(...at); await wait(800);
    ok(await t.evaluate(() => !!document.getElementById('paneB')) && !(await rect(t, '#strip')), `${how}: picking starts Compare, thumbnails hide again`);
    if (how === 'full screen') ok(await t.evaluate(() => !!document.fullscreenElement), 'still full screen in Compare');
    await t.click('#cmpBtn'); await wait(400); await t.click('#cmpBtn'); await wait(400); await click(t, 'Cancel', /^cancel$/i, ['#pickbar button']); await wait(400);
    ok(!(await rect(t, '#strip')), `${how}: Cancel hides the thumbnails again`);
    await t.close();
  }
} catch (e) { ok(false, 'v11 crashed: ' + e.message); }
await br.close();
