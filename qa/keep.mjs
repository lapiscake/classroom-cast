// v1.14.5: Settings → Keep tool when changing slides (off: as before; on: stays, also after the grid; a board's own pen does not follow to a photo). Pen size: a line as thick as the pen.
import { U, ok, wait, req, login, pptrCookie, upload, jpeg, endSession } from './lib.mjs';
import { launch, newPage, click, until, shot, ls } from './ui.mjs';
const br = await launch(), ck = await login(), t = await newPage(br, 1280, 800); let sid, key;
try {
  await t.evaluateOnNewDocument(() => { if (!sessionStorage.getItem('q')) { sessionStorage.setItem('q', '1'); localStorage.setItem('cast.mode', 'advanced'); } });
  await t.browserContext().setCookie(pptrCookie(ck)); await t.goto(U + '/'); await wait(500); await click(t, 'Start session', /^start session$/i);
  ({ sid, hostKey: key } = await until(async () => { const r = await req('/api/my/session', { cookie: ck }); return r.status === 200 && r.json; }));
  for (let i = 0; i < 3; i++) await upload(sid, jpeg(4000, 'K' + i), { key }); await until(() => t.evaluate(() => document.querySelectorAll('#strip .thumb').length === 3));
  const unc = () => t.evaluate(() => { const b = document.getElementById('addClose'); if (b.offsetParent) b.click(); });
  const tool = () => t.evaluate(() => ['Hand', 'Pen', 'Hl', 'Laser', 'Text'].find(n => document.getElementById('tool' + n).getAttribute('aria-pressed') === 'true') || (document.getElementById('shapesBtn').getAttribute('aria-pressed') === 'true' ? 'Shape' : '?'));
  const go = async i => { await t.evaluate(i => document.querySelectorAll('#strip .thumb')[i].click(), i); await wait(250); }, k = async x => { await t.keyboard.press(x); await wait(200); };
  const is = async (want, what) => { const v = await tool(); ok(v === want, `${what}: ${want}` + (v === want ? '' : ` (is ${v})`)); };
  const more = async () => { await t.click('#moreBtn'); await wait(100); await t.click('#mSettings'); await wait(150); }, sw = () => t.$eval('#keepToolBtn', e => e.getAttribute('aria-checked'));
  await wait(300); await unc(); await go(0);
  { const s = await t.$eval('#imgBtn', e => e.title); ok(/paste a screenshot: (⌘V|Ctrl\+V)$/.test(s), 'Add image tooltip: ' + s); }
  await k('p'); await is('Pen', 'off: pen on'); await k('ArrowRight'); await is('Hand', 'off: next slide');
  await k('k'); await k('ArrowRight'); await is('Laser', 'off: the laser stays, as before'); await k('v');
  await more(); ok(await sw() === 'false', 'switch is off by default'); await shot(t, 'keep-settings'); await t.click('#keepToolBtn'); ok(await sw() === 'true' && await ls(t, 'cast.keepTool') === '1', 'switched on and remembered'); await k('Escape');
  await go(0); await is('Hand', 'on: Hand stays Hand');
  await k('p'); await t.evaluate(() => document.querySelectorAll('#swatches .swatch')[1].click()); await k('ArrowRight'); await is('Pen', 'on: next slide'); await go(2); await is('Pen', 'on: thumbnail');
  ok(await t.evaluate(() => document.querySelectorAll('#swatches .swatch')[1].getAttribute('aria-pressed') === 'true'), 'same colour');
  await t.mouse.move(560, 250); await t.mouse.down(); await t.mouse.move(700, 280, { steps: 5 }); await t.mouse.up(); await wait(200); ok(Object.keys(JSON.parse(await ls(t, 'cast.ink.' + sid) || '{}')).length === 1, 'and it draws there at once');
  await k('g'); await wait(300); await t.evaluate(() => document.querySelector('#gridList .tile').click()); await wait(300); await is('Pen', 'on: opened from the grid');
  await k('g'); await k('g'); await is('Pen', 'on: grid closed again');
  await k('h'); await k('ArrowRight'); await is('Hl', 'on: highlighter'); await k('t'); await k('ArrowLeft'); await is('Text', 'on: text'); await k('e'); await k('ArrowRight'); await is('Shape', 'on: ellipse');
  await t.click('#penDone'); await wait(150); await go(0); await is('Hand', 'on: after Done');
  await k('p'); await k('Escape'); await go(1); await is('Hand', 'on: after Esc');
  await t.evaluate(() => document.getElementById('penDone').offsetParent && document.getElementById('penDone').click()); await k('n'); const b = await tool(); ok(b !== 'Hand', 'a new board turns a tool on (' + b + ')'); await go(0); await is('Hand', 'on: from the board to a photo, Hand as before');
  await k('p'); const bi = await t.evaluate(() => [...document.querySelectorAll('#strip .thumb')].findIndex(e => e.classList.contains('board'))); await go(bi); await is('Pen', 'on: pen onto the board'); await go(0); await is('Pen', 'on: and back, still the pen');
  const size = () => t.evaluate(() => { const b = document.getElementById('sizeBtn'); return [getComputedStyle(b.querySelector('path')).strokeWidth, b.getAttribute('aria-label'), b.disabled, b.textContent.trim()].join(); });
  const seen = []; for (let i = 0; i < 3; i++) { seen.push(await size()); await (await t.$('#penbar')).screenshot({ path: `out/keep-size${i}.png` }); await t.click('#sizeBtn'); await wait(120); }
  ok(seen.join('|') === '4px,Pen size: medium,false,|7px,Pen size: thick,false,|2.5px,Pen size: thin,false,' && await size() === seen[0], 'size button: real thickness, tap for the next ' + seen.join(' | '));
  for (const [x, off] of [['h', true], ['t', true], ['k', true], ['e', false], ['p', false]]) { await k(x); ok(await t.$eval('#sizeBtn', e => e.disabled) === off, `size button with ${x}: ${off ? 'greyed out' : 'on'}`); }
  await t.reload(); await wait(1200); await unc(); await is('Hand', 'after a reload'); await more(); ok(await sw() === 'true', 'the setting is still on'); await t.click('#keepToolBtn'); await k('Escape'); await k('p'); await k('ArrowRight'); await is('Hand', 'switched off again: next slide');
} catch (e) { ok(false, 'crashed: ' + e.message); }
if (sid) await endSession(sid, key);
await br.close(); process.exit();
