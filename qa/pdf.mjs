// PDF import: More -> Add image or PDF… renders each page here and uploads JPEGs; stays on page 1; page-range dialog over 50 pages; Stop; bad file.
import fs from 'fs';
import path from 'path';
import { U, OUT, login, pptrCookie, req, api } from './lib.mjs';
import { ok, wait, launch, newPage, click, bodyHas, until, shot } from './ui.mjs';

const br = await launch();
const maker = await (await br.createBrowserContext()).newPage();
const makePdf = async (name, n) => {
  await maker.setContent(Array.from({ length: n }, (_, i) => `<div style="height:90vh;font:48px serif;break-after:page">Page ${i + 1} — 第${i + 1}课 一起看电视 (yì qǐ kàn diàn shì)</div>`).join(''));
  const p = path.join(OUT, name); fs.writeFileSync(p, await maker.pdf({ width: '210mm', height: '297mm', printBackground: true })); return p;
};
const three = await makePdf('three.pdf', 3), big = await makePdf('big.pdf', 55);
const bad = path.join(OUT, 'bad.pdf'); fs.writeFileSync(bad, 'not a pdf');

try {
  const ck = await login();
  const t = await newPage(br, 1280, 800);
  const errors = []; t.on('console', m => { if (/Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  await t.browserContext().setCookie(pptrCookie(ck));
  await t.goto(U + '/'); await wait(600);
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]']);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  const { sid, hostKey: key } = my;
  await wait(1000);
  const photos = async () => (await req(api(sid), { key })).json?.photos || [];
  const pick = async f => (await t.$('#imgInput')).uploadFile(f);
  const barGone = () => until(() => t.evaluate(() => document.getElementById('pdfBar').hidden), 60000);

  await pick(three);
  const ph = await until(async () => { const p = await photos(); return p.length === 3 && p; }, 30000);
  ok(!!ph, '3-page PDF → 3 photos');
  if (ph) {
    ok(ph.every(p => p.from === 'host' && Math.max(p.w, p.h) === 2000), 'pages are 2000px long edge ' + JSON.stringify(ph.map(p => [p.w, p.h])));
    const b = (await req(api(sid, '/photos/' + ph[0].id), { key })).buf;
    ok(b[0] === 0xff && b[1] === 0xd8, 'stored as JPEG'); fs.writeFileSync(path.join(OUT, 'pdf-page1.jpg'), b);
  }
  await barGone(); await wait(500);
  ok(await t.evaluate(() => !document.body.classList.contains('add-on')), '"Add a device" panel does not cover the pages');
  ok(/(^|\s)1 \/ 3(\s|$)/.test(await t.evaluate(() => document.body.innerText)), 'still on page 1 after the import');
  await shot(t, 'pdf-after');

  await pick(bad);
  ok(await bodyHas(t, /can.t open bad\.pdf/i, 8000), 'toast for a broken PDF');
  await wait(1500);

  await pick(big);
  ok(await bodyHas(t, /has 55 pages\. You can add up to 50/i, 20000), 'over 50 pages asks for a range');
  await t.$eval('#pdfPages', e => { e.value = '1-55'; }); await t.click('#pdfForm [type=submit]');
  ok(await bodyHas(t, /That.s 55 pages/i, 3000), 'too many pages refused');
  await shot(t, 'pdf-dialog');
  await t.$eval('#pdfPages', e => { e.value = '50-55'; }); await t.click('#pdfForm [type=submit]');
  ok(!!(await until(async () => (await photos()).length === 9, 40000)), 'range 50-55 adds 6 pages');
  await barGone(); await wait(500);

  await pick(big); await bodyHas(t, /has 55 pages/i, 20000); await t.click('#pdfForm [type=submit]');
  await until(async () => (await photos()).length >= 12, 40000);
  await shot(t, 'pdf-progress');
  await t.click('#pdfStop'); await barGone(); await wait(800);
  const n = (await photos()).length;
  ok(n >= 12 && n < 59, 'Stop halts the import (' + n + ' photos)');
  ok(!errors.length, 'no CSP violations ' + errors.join(' | '));
  await req(api(sid), { method: 'DELETE', key });
} catch (e) { console.log('Error ' + e.message); }
await br.close();
process.exit();
