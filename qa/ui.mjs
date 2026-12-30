/* Puppeteer helpers shared by presenter.mjs (e2e.mjs keeps its own copies). Misses print "SELECTOR <what>: ...". */
import puppeteer from 'puppeteer-core';
import path from 'path';
import { ok, OUT, CHROME, wait } from './lib.mjs';

export async function launch() {
  return puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
}
export const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png') }).catch(() => {});
export async function newPage(br, w = 1280, h = 800) {
  const c = await br.createBrowserContext(); const p = await c.newPage(); await p.setViewport({ width: w, height: h });
  p.on('pageerror', e => console.log('PAGEERROR', e.message)); p.on('dialog', d => d.accept()); return p;
}
/* Clickable element whose aria-label/title/text matches re, or one of the css fallbacks; visible preferred. */
export async function find(page, what, re, css = [], { quiet = false, visibleOnly = false } = {}) {
  const h = await page.evaluateHandle((src, flags, css, visibleOnly) => {
    const re = new RegExp(src, flags);
    const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
    const cand = [...document.querySelectorAll('button, a, [role=button], [role=menuitem], [role=radio], [role=tab], input[type=button], label, summary')];
    const lab = e => [e.getAttribute('aria-label'), e.getAttribute('title'), e.textContent, e.value].filter(Boolean).map(x => x.trim().replace(/\s+/g, ' '));
    const hit = cand.filter(e => lab(e).some(t => re.test(t)));
    for (const c of css) for (const e of document.querySelectorAll(c)) hit.push(e);
    return hit.find(vis) || (visibleOnly ? null : hit[0]) || null;
  }, re.source, re.flags, css, visibleOnly);
  const el = h.asElement();
  if (!el && !quiet) console.log(`SELECTOR ${what}: nothing matched aria-label/title/text ${re} or css ${JSON.stringify(css)}`);
  return el;
}
export async function click(page, what, re, css = [], key) {
  await page.mouse.move(640 + Math.random() * 40, 400 + Math.random() * 40); await wait(150);   // wake an auto-hidden toolbar
  const el = await find(page, what, re, css, { quiet: !!key });
  if (el) { try { await el.click(); } catch { await el.evaluate(e => e.click()); } return true; }
  if (key) { console.log(`  ${what}: no button matched ${re}; using key "${key}"`); await page.keyboard.press(key); return true; }
  return false;
}
export const bodyHas = (page, re, ms = 5000) => page.waitForFunction((s, f) => new RegExp(s, f).test(document.body.innerText), { timeout: ms }, re.source, re.flags).then(() => true, () => false);
export const until = async (fn, ms = 8000) => { for (let t0 = Date.now(); Date.now() - t0 < ms; await wait(200)) { const v = await fn(); if (v) return v; } return null; };
/* Marks reach storage up to 0.3 s after a change (v1.14.7): wait for that, then read. */
export const ls = async (page, k) => { if (/^cast\.(ink|inkoff|rot|base|sync)\./.test(k)) await wait(350); return page.evaluate(k => localStorage.getItem(k), k); };
/* The Guide panel: a visible element mentioning keyboard shortcuts. */
export const guideOpen = page => page.evaluate(() => [...document.querySelectorAll('dialog, [role=dialog], aside, section, div')].some(e => {
  const r = e.getBoundingClientRect(); return r.width > 150 && r.height > 100 && getComputedStyle(e).visibility !== 'hidden' && /shortcut/i.test(e.innerText || '') && /guide|how to/i.test((e.getAttribute('aria-label') || '') + (e.innerText || '').slice(0, 300)); }));
export async function closeGuide(p) {
  await wait(600);
  if (!(await guideOpen(p))) return;
  await p.keyboard.press('Escape'); await wait(300);
  if (await guideOpen(p)) await click(p, 'Guide close button', /^(close|close guide|got it|done|×|✕)$/i, ['[data-act=guide-close]']);
}
/* v0.6 modes: tests of Advanced-only controls set cast.mode before the app loads. */
export const advanced = page => page.evaluateOnNewDocument(() => { try { localStorage.setItem('cast.mode', 'advanced'); } catch {} });
/* Visible buttons in the main toolbar: [{label, el}] (label = aria-label or text). */
export const toolbarLabels = page => page.evaluate(() => {
  const bar = document.getElementById('tools') || document.querySelector('nav[aria-label="Presenter tools" i], #toolbar, .toolbar'); if (!bar) return null;
  return [...bar.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); const s = getComputedStyle(b); return r.width > 0 && r.height > 0 && !b.closest('[hidden]') && s.visibility !== 'hidden' && s.display !== 'none'; })
    .map(b => (b.getAttribute('aria-label') || b.textContent || '').trim().replace(/\s+/g, ' '));
});
/* v1.13: Save asks lesson or pictures; the ZIP is behind Pictures. */
export const savePics = async p => { await p.waitForSelector('#saveDlg[open]', { timeout: 4000 }); await p.click('#savePics'); };
export { ok, wait };

// v1.14.1: Settings is in ⋯ More (Start screen: its own button)
export const openSettings = async p => {
  if (await p.evaluate(() => !document.getElementById('menu').hidden)) return;
  if (await p.evaluate(() => !!document.getElementById('gateSettings')?.getClientRects().length)) await p.click('#gateSettings');
  else { await p.mouse.move(400, 300); await p.evaluate(() => { if (document.getElementById('moreMenu').hidden) document.getElementById('moreBtn').click(); }); await new Promise(r => setTimeout(r, 150)); await p.click('#mSettings'); }
  await new Promise(r => setTimeout(r, 250));
};
