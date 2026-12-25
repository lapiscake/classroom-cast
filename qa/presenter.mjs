// v0.3 presenter (no phones; photos uploaded with the host key): Guide (?) + Settings, Hand tool default (drag = no ink),
// Fit / Fit width / Fit height, zoom minimap, Grid view (G) open-by-click, Alt+ArrowRight reorder -> ZIP order,
// New board (theme default, then last chosen in this session), board ink, highlighter swatches, boards in the ZIP (1920x1080 PNG).
import fs from 'fs';
import path from 'path';
import { U, OUT, login, pptrCookie, req, api, upload, jpeg, readZip } from './lib.mjs';
import { savePics, ok, wait, launch, newPage, find, click, bodyHas, until, ls, guideOpen, closeGuide, shot, advanced } from './ui.mjs';

const br = await launch();
const vis = (page, sel) => page.evaluate(sel => [...document.querySelectorAll(sel)].some(e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 4 && r.height > 4 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; }), sel);
const MINIMAP = '[aria-label*=minimap i], [class*=minimap i], [id*=minimap i], [data-minimap]';
const inkOf = async (t, sid) => { const s = await ls(t, 'cast.ink.' + sid); return s && s !== '{}' && s !== '[]' ? s : ''; };
const boardsOf = async (t, sid) => { try { return JSON.parse(await ls(t, 'cast.boards.' + sid)) || []; } catch { return []; } };
const drag = async (t, x0, y0, x1, y1) => { await t.mouse.move(x0, y0); await t.mouse.down(); await t.mouse.move(x1, y1, { steps: 12 }); await t.mouse.up(); await wait(400); };
async function saveZip(t, tag) {
  const DL = path.join(OUT, 'dl-presenter-' + tag); fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });
  const cdp = await br.target().createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL, browserContextId: t.browserContext().id });
  await click(t, 'Save ZIP button', /save zip|download zip/i, ['[data-act=zip]'], 's'); await savePics(t);
  const f = await until(() => fs.readdirSync(DL).find(x => x.endsWith('.zip')), 15000);
  if (!f) return null;
  await wait(300); return readZip(fs.readFileSync(path.join(DL, f))).map(e => ({ ...e, base: e.name.split('/').pop() })).sort((a, b) => a.base.localeCompare(b.base));
}

try {
  const ck = await login();
  const t = await newPage(br, 1280, 800);
  await t.browserContext().setCookie(pptrCookie(ck)); await advanced(t);
  await t.goto(U + '/');
  await t.evaluate(() => localStorage.setItem('cast.theme', 'slate'));
  await t.reload(); await wait(800);

  // ---- session; v0.6: the Guide never opens by itself ----
  await click(t, 'Start session button', /^start session$/i, ['[data-act=start]']);
  const my = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; });
  if (!my) throw new Error('no session');
  const { sid, hostKey: key } = my;
  await wait(1500);
  ok(!(await guideOpen(t)), 'Guide does not open by itself (v0.6)');
  await t.keyboard.type('?'); await wait(400);
  ok(await guideOpen(t), '"?" opens the Guide');
  ok(await bodyHas(t, /shortcut/i, 1000), 'Guide lists keyboard shortcuts');
  await shot(t, 'presenter-guide');
  await click(t, 'Close guide button', /^close guide$/i, ['#guideClose']); await wait(300);
  ok(!(await guideOpen(t)), '"Close guide" closes it');
  await t.reload(); await wait(1500);
  ok(!(await guideOpen(t)), 'Guide stays closed after a reload');
  await t.keyboard.type('?'); await wait(400);
  ok(await guideOpen(t), '"?" opens the Guide');
  await t.keyboard.type('?'); await wait(400);
  ok(!(await guideOpen(t)), '"?" closes the Guide');
  ok(!!(await find(t, 'Guide button', /^guide$/i, ['#guideBtn'])), 'Guide button in the header');
  ok(!!(await find(t, 'Settings button', /settings/i, ['[data-act=settings]'])), 'Settings (gear) button exists');
  for (const tag of ['P1', 'P2', 'P3']) await upload(sid, jpeg(6000, tag), { key, w: 64, h: 48 });
  ok(await t.waitForFunction(() => new Set([...document.querySelectorAll('img')].filter(i => i.src.startsWith('blob:') && i.naturalWidth > 0).map(i => i.src)).size >= 3, { timeout: 10000 }).then(() => true, () => false),
    '3 host-uploaded photos show (stage + strip)');
  // close Guide / Add device panel until the stage is under the pointer
  const stageAtCenter = () => t.evaluate(() => { const e = document.elementFromPoint(640, 400); return !!e && /^(CANVAS|IMG)$/.test(e.tagName) && !e.closest('#qrBig, .add-card, aside, [role=dialog]'); });
  for (let i = 0; i < 4 && !(await stageAtCenter()); i++) { await t.keyboard.press('Escape'); await wait(350); }
  ok(await stageAtCenter(), 'stage is uncovered after Esc (Add device panel closed)');

  // ---- Hand tool default: dragging a photo makes no ink ----
  const hand = await find(t, 'Hand tool button', /^hand\b|hand tool|pan/i, ['[data-tool=hand]', '[data-act=hand]']);
  ok(!!hand, 'Hand tool button exists');
  if (hand) { const pr = await hand.evaluate(e => e.getAttribute('aria-pressed') ?? e.getAttribute('aria-checked') ?? (e.classList.contains('on') || e.classList.contains('active') ? 'true' : null)); ok(pr === null || pr === 'true', 'Hand tool is selected by default on photos (aria-pressed=' + pr + ')'); }
  const ink0 = await inkOf(t, sid);
  await drag(t, 600, 380, 760, 470);
  ok((await inkOf(t, sid)) === ink0, 'drag on a photo in Hand mode creates no ink');

  // ---- Fit buttons, minimap ----
  for (const [label, re] of [['Fit width', /^fit width$/i], ['Fit height', /^fit height$/i], ['Fit', /^fit$|^fit to screen$/i]])
    ok(await click(t, label + ' button', re, []), `"${label}" button exists`);
  await wait(300);
  ok(!(await vis(t, MINIMAP)), 'no minimap at Fit');
  await t.mouse.move(640, 400);
  for (let i = 0; i < 5; i++) { await t.mouse.wheel({ deltaY: -300 }); await wait(80); }
  await wait(500);
  const mm = await vis(t, MINIMAP);
  if (!mm) console.log('SELECTOR minimap: no visible ' + MINIMAP + ' after wheel zoom');
  ok(mm, 'zoom minimap appears after wheel zoom');
  await shot(t, 'presenter-zoomed');
  await click(t, 'Fit button', /^fit$|^fit to screen$/i, [], '0'); await wait(500);
  ok(!(await vis(t, MINIMAP)), 'minimap hidden again after Fit');

  // ---- Grid view ----
  const GRID = '[aria-label^="All items" i]';
  const gridSel = async () => { const v = await t.evaluate(sel => [...document.querySelectorAll(sel)].some(e => { const r = e.getBoundingClientRect(); return r.width > 300 && r.height > 150 && !e.closest('[hidden]') && e.querySelectorAll('[aria-label*=", item " i]').length >= 3; }), GRID); return v; };
  await t.keyboard.press('g'); await wait(500);
  let gOpen = await gridSel();
  ok(gOpen, 'G opens Grid view with tiles');
  if (gOpen) { await t.keyboard.press('Escape'); await wait(400); ok(!(await gridSel()), 'Esc closes Grid view'); }
  await click(t, 'Grid view button', /grid view|^grid$/i, ['[data-act=grid]'], 'g'); await wait(500);
  gOpen = await gridSel();
  ok(gOpen, 'Grid view button opens the grid');
  await shot(t, 'presenter-grid');
  if (gOpen) {
    const tile = await t.$(`${GRID} [aria-label$=", item 2" i]`);
    if (!tile) console.log('SELECTOR grid tile: no [aria-label$=", item 2"] inside ' + GRID);
    if (tile) await tile.click();
    await wait(600);
    ok(!(await gridSel()), 'clicking a tile opens it (grid closes)');
  }

  // ---- reorder: go to the first photo, Alt+ArrowRight -> P2, P1, P3 ----
  for (let i = 0; i < 5; i++) { await t.keyboard.press('ArrowLeft'); await wait(120); }
  await t.keyboard.down('Alt'); await t.keyboard.press('ArrowRight'); await t.keyboard.up('Alt'); await wait(600);
  let z = await saveZip(t, 'order');
  ok(!!z, 'Save ZIP downloads');
  if (z) {
    const jpgs = z.filter(e => /\.jpg$/i.test(e.base));
    console.log('  zip: ' + z.map(e => e.base).join(' '));
    ok(jpgs.length === 3 && jpgs.every(e => /^\d{2}-photo[A-Za-z0-9_-]*\.jpg$/.test(e.base)), 'ZIP photo names are NN-photo-*.jpg');
    const order = jpgs.map(e => ['P1', 'P2', 'P3'].find(tag => e.data.includes(Buffer.from('cast-qa ' + tag + '\0')) || e.data.includes(Buffer.from('cast-qa ' + tag))) || '?').join(',');
    ok(order === 'P2,P1,P3', 'Alt+ArrowRight moved the first photo right; ZIP follows the new order (' + order + ')');
  }

  // ---- boards ----
  await click(t, 'New board button', /^new board$|add board/i, ['[data-act=board]', '[data-act=new-board]'], 'n'); await wait(700);
  let bs = await boardsOf(t, sid);
  ok(bs.length === 1, 'New board adds a board (cast.boards.<sid>)');
  ok(bs[0]?.bg === 'slate', 'first board background = presenter theme (slate) (' + bs[0]?.bg + ')');
  const ink1 = await inkOf(t, sid);
  await drag(t, 500, 350, 700, 450);
  const ink2 = await inkOf(t, sid);
  ok(ink2 !== ink1 && bs[0] && ink2.includes(bs[0].id), 'a new board opens in pen mode: drag draws ink on it');
  ok(await click(t, 'board background "Ruled"', /^ruled$/i, ['[data-bg=ruled]']), 'board background picker has "Ruled"');
  await wait(400);
  bs = await boardsOf(t, sid);
  ok(bs[0]?.bg === 'ruled', 'board background changed to ruled');
  ok(await t.evaluate(k => sessionStorage.getItem(k), 'cast.boardBg.' + sid) === 'ruled', 'last chosen background saved for this session (sessionStorage cast.boardBg.<sid>)');
  await click(t, 'New board button', /^new board$|add board/i, ['[data-act=board]', '[data-act=new-board]'], 'n'); await wait(700);
  bs = await boardsOf(t, sid);
  ok(bs.length === 2 && bs[1]?.bg === 'ruled', 'next new board uses the last chosen background (' + bs[1]?.bg + ')');
  await shot(t, 'presenter-board');

  // ---- highlighter: 3 swatches ----
  ok(await click(t, 'Highlighter button', /highlighter/i, ['[data-tool=highlighter]', '[data-tool=hl]']), 'Highlighter tool exists');
  await wait(300);
  const sw = [];
  for (const c of ['yellow', 'green', 'pink']) sw.push(!!(await find(t, `highlighter swatch ${c}`, new RegExp('\\b' + c + '\\b', 'i'), [`[data-color=${c}]`], { visibleOnly: true })));
  ok(sw.every(Boolean), 'highlighter offers yellow, green and pink (' + sw.join(',') + ')');
  await shot(t, 'presenter-highlighter');

  // ---- ZIP with boards ----
  z = await saveZip(t, 'boards');
  if (z) {
    console.log('  zip: ' + z.map(e => e.base).join(' '));
    const items = z.filter(e => /\.(jpg|png)$/i.test(e.base) && !/annotated/i.test(e.base));
    const pngs = items.filter(e => /^\d{2}-board[A-Za-z0-9_-]*\.png$/.test(e.base));
    ok(pngs.length === 2, 'ZIP has 2 NN-board.png files (' + pngs.length + ')');
    ok(items.map(e => e.base.slice(0, 2)).join() === items.map((_, i) => String(i + 1).padStart(2, '0')).join(), 'ZIP numbering 01..' + items.length + ' with no gaps');
    const p0 = pngs[0]?.data;
    ok(p0 && p0.subarray(1, 4).toString() === 'PNG' && p0.readUInt32BE(16) === 1920 && p0.readUInt32BE(20) === 1080, 'board PNG is 1920x1080');
    const order = items.filter(e => /\.jpg$/i.test(e.base)).map(e => ['P1', 'P2', 'P3'].find(tag => e.data.includes(Buffer.from('cast-qa ' + tag))) || '?').join(',');
    ok(order === 'P2,P1,P3', 'photo order kept after adding boards (' + order + ')');
  } else ok(false, 'second ZIP downloads');

  await req(api(sid), { method: 'DELETE', key });
} catch (e) { console.log('Error ' + e.message); }
await br.close();
process.exit();
