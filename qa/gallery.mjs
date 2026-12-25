// v1.4 phone: library only, the web app never opens a camera. "Choose photos" = <input multiple accept=image/*> (no capture),
// up to 10 per pick, uploads in order at once, Undo on the last, camera=() header, ?debug timings, no overlaps at 4 sizes.
import puppeteer from 'puppeteer-core';
import { U, CHROME, ok, wait, login, req, api, createSession, device, jpegFile } from './lib.mjs';
const br = await puppeteer.launch({ executablePath: CHROME, headless: true });
async function phone(vw = 390, vh = 844, land = false, q = '') {
  const { sid, hostKey } = await createSession(await login());
  const d = await device(sid, hostKey, 'teacher', 'QA library');
  const ctx = await br.createBrowserContext(); const p = await ctx.newPage();
  await p.setViewport({ width: vw, height: vh, isMobile: true, hasTouch: true, isLandscape: land });
  await p.evaluateOnNewDocument(dev => { localStorage.setItem('cast.dev', JSON.stringify(dev)); window.__gum = 0;
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { window.__gum++; throw new Error('blocked'); }; }, { sid, deviceId: d.deviceId, token: d.token });
  await p.goto(U + '/c' + q + '#' + sid); await wait(1500);
  const photos = async () => (await req(api(sid), { key: hostKey })).json?.photos || [];
  return { p, ctx, photos };
}
const files = n => Array.from({ length: n }, (_, i) => jpegFile(`lib-${n}-${i}.jpg`, 3000 + i));
try {
  const { p, ctx, photos } = await phone();
  const inp = await p.$eval('#pick-gallery', e => ({ accept: e.accept, capture: e.hasAttribute('capture'), multiple: e.multiple }));
  ok(inp.accept === 'image/*' && !inp.capture && inp.multiple, 'one library input: accept image/*, multiple, no capture ' + JSON.stringify(inp));
  ok(!!(await p.$('[aria-label="Choose photos"]')), 'button "Choose photos"');
  ok(await p.evaluate(() => /take photos with your camera app/i.test(document.body.innerText)), 'hint: take photos with your camera app');
  ok(!(await p.$('video, #shutter, #take, #done, input[capture]')), 'no camera UI anywhere');
  ok(await p.evaluate(() => window.__gum) === 0, 'never calls getUserMedia');
  ok(/camera=\(\)/.test((await fetch(U + '/c')).headers.get('permissions-policy') || ''), 'Permissions-Policy camera=()');
  await (await p.$('#pick-gallery')).uploadFile(...files(1)); await wait(2000);
  ok((await photos()).length === 1, '1 photo picked → uploaded at once');
  ok(await p.$eval('#undo', e => !e.hidden && /sent ✓/i.test(e.textContent)), '"Sent ✓ · Undo" shows');
  await (await p.$('#pick-gallery')).uploadFile(...files(3)); await wait(4000);
  const ph = await photos();
  ok(ph.length === 4 && ph.every((x, i, a) => i === 0 || a[i - 1].seq < x.seq), '3 picked → 3 more uploads in order');
  await p.click('#undo'); await wait(1500);
  ok((await photos()).length === 3, 'Undo removes the last photo only');
  await (await p.$('#pick-gallery')).uploadFile(...files(12));
  ok(!!(await p.waitForFunction(() => /pick the rest again/i.test(document.body.innerText), { timeout: 4000 }).catch(() => null)), '12 picked → toast "pick the rest again"');
  await wait(9000);
  ok((await photos()).length === 13, '12 picked → only 10 uploaded (' + (await photos()).length + ')');
  await ctx.close();
  { const { p, ctx } = await phone(390, 844, false, '?debug');
    await (await p.$('#pick-gallery')).uploadFile(...files(1)); await wait(2500);
    const t = await p.$eval('#debug', e => !e.hidden && e.textContent);
    ok(t && /warm \d+ ms/.test(t) && /process \d+ ms/.test(t) && /upload \d+ ms/.test(t), '?debug shows warm / process / upload times');
    await ctx.close(); }
  { const { p, ctx } = await phone(); ok(await p.$eval('#debug', e => e.hidden), 'debug panel hidden without ?debug'); await ctx.close(); }
  for (const [W, H] of [[375, 667], [390, 844], [412, 915], [412, 740]]) for (const land of [false, true]) {
    const { p, ctx } = await phone(land ? H : W, land ? W : H, land);
    await (await p.$('#pick-gallery')).uploadFile(...files(2)); await wait(2500);
    const r = await p.evaluate(() => {
      const vis = e => e && !e.hidden && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
      const R = {}; for (const [k, s] of Object.entries({ snack: '#undo', choose: '#choose', pdf: '#choose-pdf', tip: '#pdf-tip', hint: '#ready-hint', strip: '#strip', top: '#top' })) { const e = document.querySelector(s); if (vis(e)) { const b = e.getBoundingClientRect(); R[k] = [b.left, b.top, b.right, b.bottom]; } }
      const ks = Object.keys(R), bad = []; for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) { const a = R[ks[i]], c = R[ks[j]]; if (a[0] < c[2] && c[0] < a[2] && a[1] < c[3] && c[1] < a[3]) bad.push(ks[i] + '×' + ks[j]); }
      const off = Object.entries(R).filter(([, v]) => v[3] > innerHeight + .5 || v[2] > innerWidth + .5 || v[0] < -.5 || v[1] < -.5).map(([k]) => k);
      return { bad, off, keys: ks, h: R.choose ? R.choose[3] - R.choose[1] : 0 };
    });
    ok(!r.bad.length && !r.off.length && r.keys.includes('choose') && r.h >= 56, `${W}x${H} ${land ? 'landscape' : 'portrait'}: nothing overlaps ${JSON.stringify(r)}`);
    await ctx.close();
  }
} catch (e) { ok(false, 'gallery crashed: ' + e.message); }
await br.close();
process.exit();
