/* Cast presenter: sign-in → live session (auto-joins on a 2nd screen) → stage with reel, inbox, devices, pen, compare, blank, ZIP, end.
   See README.md. User-supplied names are only ever written with textContent. */
import {LS_HOST, LS_PDFTIP, LS_THEME, MAX_PHOTOS, THEMES, timed, sendTime, api, camUrl, joinUrlText, watchUrl, uuid} from '../shared/proto.js';
import {authMe, createSession, mySession, myDevices, forgetDevice, signOut, touch, Host, DeviceHost, savedDevice, HttpError} from './api.js';
import {Conn} from './conn.js';
import {InkStore, PEN_COLORS, HL_COLORS, HL_NAMES, SHAPES, SIZES} from './ink.js';
import {Viewer, input} from './viewer.js';
import {qrSvg} from './qr.js';
import {startLink, stopLink} from './link.js';
import {buildZip, download} from './zip.js';
import {buildLesson, readLesson, isLessonFile, cleanName, measure} from './lesson.js';
import {reorderable} from './reorder.js';
import {renderGrid, clearGridImages, forgetGridImage, paintItem} from './grid.js';
import {buildGuide} from './guide.js';
import {fileToJpeg, isImageFile} from '../shared/image.js';
import {openPdf, isPdfFile, parsePages, PDF_MAX_PAGES} from './pdf.js';
import {Caster, SCREEN_ID} from './watch.js';
import {Sync} from './sync.js';
import {initActivity, openActivity, closeActivity, activityOpen} from './activity.js';
import {renderRequests, renderDevices, renderTrusted, renderInbox} from './panels.js';
import {defaultBg, rememberBg, resetBg, BOARD_BGS, bgInfo, drawBg, bgImage, paintThumb, loadBoards, saveBoards, newBoardId, DARK_PENS, LIGHT_PENS} from './boards.js';

const $ = id => document.getElementById(id);
const S = {
  host:null, conn:null, store:null, photos:[], inbox:[], devices:new Map(), code:'', joinOpen:true, idx:-1, expiresAt:0,
  blank:false, pen:false, tool:{mode:'hand', color:PEN_COLORS[0]}, lastInk:'pen', dock:'left', collapsed:false, dockOpen:false, penColor:null, hlColor:null, order:null, grid:false, sel:new Set(), selMode:false, tiles:new Map(), mode:'single', pick:[], panes:[], active:null,
  add:false, addDismissed:false, panel:null /* 'inbox' | 'drawer' | 'menu' */, trusted:null,
  unseen:new Set(), thumbs:new Map(), inboxCards:new Map(), zipping:false, bgOpen:false,
  watch:{on:false, n:0}, viewOpen:false, alias:new Map(), maxed:false, warned5:false, createdAt:0,
  sync:null, main:null /* {by, on} */, second:false /* this is a pen screen */, dev:false /* … on the teacher's own approved device, no sign-in */
};
const PEN_PAGE = location.hash === '#pen';   // opened with Annotate on the phone page (/c)
const lsBool = k => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const LS_HIDE = 'cast.hideNames', LS_SOUND = 'cast.sound', LS_KEEP = 'cast.keepTool', LS_ALIAS = sid => `cast.alias.${sid}`;
S.hideNames = lsBool(LS_HIDE); S.sound = lsBool(LS_SOUND); S.keepTool = lsBool(LS_KEEP);
const LS_MODE = 'cast.mode';
S.ui = (() => { try { return localStorage.getItem(LS_MODE) === 'advanced' ? 'advanced' : 'simple'; } catch { return 'simple'; } })();
const simple = () => S.ui === 'simple';
document.body.classList.toggle('mode-simple', simple());

/* ---------- theme ---------- */
function applyTheme(id) {
  const t = THEMES.find(x => x.id === id) || THEMES[0];
  document.documentElement.dataset.theme = t.id;
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = t.bg;
  for (const b of $('themes').children) b.setAttribute('aria-pressed', b.dataset.id === t.id);
  return t.id;
}
for (const t of THEMES) {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'theme'; b.dataset.id = t.id;
  b.setAttribute('aria-label', `${t.label} background`);
  const sw = document.createElement('i'); sw.style.background = t.bg;
  b.append(sw, document.createTextNode(t.label));
  b.onclick = () => { try { localStorage.setItem(LS_THEME, t.id); } catch {} applyTheme(t.id); if (S.host) resetBg(S.host.sid); };
  $('themes').append(b);
}
applyTheme(localStorage.getItem(LS_THEME));

/* last pen / highlighter colours (global) */
const LS_PEN = 'cast.pen';
try { const v = JSON.parse(localStorage.getItem(LS_PEN)) || {}; S.penColor = v.pen || null; S.hlColor = HL_COLORS.includes(v.hl) ? v.hl : HL_COLORS[0]; S.tool.size = ['S', 'M', 'L'].includes(v.size) ? v.size : 'M'; } catch { S.hlColor = HL_COLORS[0]; S.tool.size = 'M'; }
const LS_PENBAR = 'cast.penbar';
try { const v = JSON.parse(localStorage.getItem(LS_PENBAR)) || {}; if (['left', 'right', 'top', 'bottom'].includes(v.dock)) S.dock = v.dock; S.collapsed = !!v.collapsed; } catch {}
const savePenbar = () => { try { localStorage.setItem(LS_PENBAR, JSON.stringify({dock:S.dock, collapsed:S.collapsed})); } catch {} };
const savePen = () => { try { localStorage.setItem(LS_PEN, JSON.stringify({pen:S.penColor, hl:S.hlColor, size:S.tool.size})); } catch {} };

/* ---------- small UI helpers ---------- */
let toastT;
function toast(msg, ms = 2500) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => { t.hidden = true; }, ms);
}
function ask(title, text, yes = 'OK') {
  const d = $('askDlg'); $('askTitle').textContent = title; $('askText').textContent = text; $('askYes').textContent = yes;
  return new Promise(res => {
    const done = v => { $('askYes').onclick = $('askNo').onclick = d.onclose = null; if (d.open) d.close(); res(v); };
    $('askYes').onclick = () => done(true); $('askNo').onclick = () => done(false); d.onclose = () => done(false);
    d.showModal();
  });
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtCode = c => (c || '').length === 6 ? `${c.slice(0, 3)} ${c.slice(3)}` : (c || '');

/* ---------- gate (sign in / start) ---------- */
const SIGNIN_MSG = {failed:'Sign-in failed. Please try again.', denied:'That account is not allowed to use Cast.', notset:'Sign-in is not set up on this server yet.'};
const OFFLINE = 'Can’t reach Cast. Check the connection.';

function gate(state, msg, auto) {
  document.title = 'Cast';
  $('app').hidden = true; $('gate').hidden = false;
  $('gateBusy').hidden = state !== 'busy';
  $('signinBtn').hidden = state !== 'signin';
  $('gateAbout').hidden = state !== 'signin';
  if (state === 'signin' && me_configured !== false) startLink(() => boot()); else { stopLink(); $('linkBox').hidden = true; }
  $('startBtn').hidden = state !== 'start';
  $('retryBtn').hidden = state !== 'retry';
  $('who').hidden = state !== 'start';
  if (state === 'signin') { $('activityGate').hidden = $('activityBtn').hidden = true; closeActivity(); }
  $('gateMsg').hidden = !msg; $('gateMsg').textContent = msg || '';
  clearTimeout(gateMsgT); if (msg && auto) gateMsgT = setTimeout(() => { $('gateMsg').hidden = true; }, 8000);
  document.body.classList.add('at-gate');
  const gs = $('gateSettings'); if (state === 'start') gs.setAttribute('aria-label', 'Settings'); else gs.removeAttribute('aria-label');   // one "Settings" at a time
  if (state !== 'start' && S.panel) { S.panel = null; $('menu').hidden = true; }
}
/* "session has ended" shows only right after this browser's own session ended (this page, or a reload within 10 min) */
const SS_ENDED = 'cast.ended';
let gateMsgT, me_configured;
function recentEnd() {
  let t = 0; try { t = +sessionStorage.getItem(SS_ENDED) || 0; sessionStorage.removeItem(SS_ENDED); } catch {}
  return Date.now() - t < 10 * 60e3;
}

/* v1.14.6: the sign-in ends after 6 hours without use, so using Cast (a tap, a key, the wheel) says so, at most every 20 minutes */
const TOUCH_EVERY = 20 * 60e3;
let signedIn = false, touchedAt = 0, touching = null;
function used() {
  if (!signedIn || Date.now() - touchedAt < TOUCH_EVERY) return;
  touchedAt = Date.now(); touching = touch();
}
/* signed in + live session → join it (resume, or a second screen); else Start */
async function boot(msg = '', auto = false) {
  gate('busy', msg, auto);
  if (PEN_PAGE) return bootPen();
  let me;
  try { me = await authMe(); } catch { return gate('retry', OFFLINE); }
  me_configured = me && me.configured;
  if (!me || !me.signedIn) return gate('signin', msg || (me && me.configured === false ? SIGNIN_MSG.notset : ''));
  signedIn = true; used();
  const nm = me.name || me.email || ''; const ini = (nm.match(/\b\w/g) || ['?']).slice(0, 2).join('');
  $('whoName').textContent = nm; $('acctName').textContent = nm; $('acctEmail').textContent = me.email || ''; $('acctEmail').hidden = !me.name;
  $('whoAvatar').textContent = $('acctAvatar').textContent = ini;
  const su = me.superuser === true; $('activityGate').hidden = !su; $('activityBtn').hidden = !su; if (!su) closeActivity();
  let live;
  try { live = await mySession(); } catch (e) { return e instanceof HttpError && e.status === 401 ? gate('signin', msg) : gate('retry', OFFLINE); }
  forgetStaleCache(live && live.sid);
  if (live) return join(live, msg);
  gate('start', msg, auto); $('startBtn').focus();
}

/* the teacher's own phone or iPad, approved on the main screen: a pen screen without sign-in */
const toPhonePage = () => location.replace('/c');
async function bootPen() {
  const dev = savedDevice(); if (!dev) return toPhonePage();
  const host = new DeviceHost(dev);
  try { enter(host, await host.info(), true); }
  catch (e) { if (e instanceof HttpError && e.status < 500) toPhonePage(); else gate('retry', OFFLINE); }   // that page explains: ended, removed, waiting
}

function forgetStaleCache(sid) {   // cast.host is only a cache: drop ink of an old session
  let c = null; try { c = JSON.parse(localStorage.getItem(LS_HOST)); } catch {}
  if (c && c.sid && c.sid !== sid) { InkStore.wipe(c.sid); localStorage.removeItem(LS_HOST); }
}

async function join(s, msg) {
  gate('busy', msg);
  const host = new Host(s.sid, s.hostKey);
  try {
    const info = await host.info();
    localStorage.setItem(LS_HOST, JSON.stringify({sid:s.sid, hostKey:s.hostKey}));
    enter(host, {...info, code:info.code || s.code, expiresAt:info.expiresAt || s.expiresAt});
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) { InkStore.wipe(s.sid); localStorage.removeItem(LS_HOST); gate('start', recentEnd() ? 'That session has ended.' : '', true); }
    else gate('retry', OFFLINE);
  }
}

$('startBtn').onclick = async () => {
  const b = $('startBtn'); b.disabled = true;
  try { const s = await createSession(); forgetStaleCache(s.sid); await join(s); }
  catch (e) {
    if (e instanceof HttpError && e.status === 401) boot('Please sign in again.');
    else toast('Couldn’t start a session. Try again.');
  } finally { b.disabled = false; }
};
async function doSignOut() {
  signedIn = false; await touching;   // an answer that arrives later would sign in again
  try { await signOut(); } catch {}
  leave(); boot('Signed out. The session keeps running until it is ended.');
}
$('signoutBtn').onclick = doSignOut;
function setAcct(open) { $('acctMenu').hidden = !open; $('acctBtn').setAttribute('aria-expanded', open); }
$('acctBtn').onclick = e => { e.stopPropagation(); setAcct($('acctMenu').hidden); };
document.addEventListener('click', e => { if (!$('acctMenu').hidden && !e.target.closest('.acct')) setAcct(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('acctMenu').hidden) { setAcct(false); $('acctBtn').focus(); e.stopImmediatePropagation(); } }, true);
$('retryBtn').onclick = () => boot();

/* the slide on screen survives a refresh: per tab, and per browser for the main screen (tab closed by accident) */
const SS_CUR = 'cast.cur', LS_CUR = sid => `cast.cur.${sid}`;
function keepCur(id) { const sid = S.host.sid; try { sessionStorage.setItem(SS_CUR, sid + ':' + id); } catch {} if (!S.second) lsSet(LS_CUR(sid), id); }
function lastCur(sid) {   // {id, tab: it was open in this very tab}
  try { const [s, id] = (sessionStorage.getItem(SS_CUR) || '').split(':'); if (s === sid && id) return {id, tab:true}; return {id:localStorage.getItem(LS_CUR(sid)) || '', tab:false}; } catch { return {id:'', tab:false}; }
}
const reloaded = () => { try { return performance.getEntriesByType('navigation')[0].type === 'reload'; } catch { return false; } };

/* ---------- session ---------- */
function enter(host, info, dev = false) {
  S.dev = dev; S.main = null; S.second = null; S.enteredAt = Date.now(); document.body.classList.toggle('pen-dev', dev);
  S.host = host; S.store = new InkStore(host.sid); S.store.onFull = () => toast('This browser’s storage is full. Save your lesson now: a reload would lose your latest marks.', 0); S.order = null; S.grid = false; S.sel.clear(); S.selMode = false;
  S.photos = []; S.inbox = []; S.devices = new Map(); S.views = new Map();
  S.code = info.code != null ? String(info.code) : ''; S.joinOpen = info.joinOpen !== false; S.expiresAt = info.expiresAt || 0;
  S.createdAt = info.createdAt || 0; S.prevLive = -1; S.maxed = false; S.warned5 = false; S.viewOpen = false; loadAlias(host.sid);
  S.blank = false; S.pen = S.autoPen = false; S.gridTool = null; S.tool.mode = 'hand'; S.mode = 'single'; S.pick = []; S.add = false; S.addDismissed = false; S.panel = null; S.unseen.clear();
  for (const p of info.photos || []) (p.state === 'inbox' ? S.inbox : S.photos).push(p);
  for (const b of loadBoards(host.sid)) S.photos.push({...b, board:true});
  sortAll();
  for (const d of info.devices || []) S.devices.set(d.id, d);
  const last = lastCur(host.sid), at = posOf(last.id); S.idx = at >= 0 ? at : S.photos.length - 1;
  S.stripAt = '';
  const now = S.photos[S.idx]; if (now && !now.board) host.photo(now.id).catch(() => {});   // the slide on screen downloads before the thumbnails
  $('gate').hidden = true; $('app').hidden = false; document.body.classList.remove('at-gate');
  $('stage').className = 'stage'; $('stage').innerHTML = '<div id="paneA"></div>';
  S.panes = [makePane($('paneA'))]; S.active = S.panes[0];
  $('strip').textContent = ''; S.thumbs.clear(); $('gridList').textContent = ''; S.tiles.clear(); clearGridImages();
  $('inboxList').textContent = ''; S.inboxCards.clear();
  $('qrBig').textContent = ''; $('qrBig').append(qrSvg(camUrl(host.sid), 'QR code to add a device'));
  setWatchState(info.watch);
  S.sync = new Sync(host.sid, S.store, SCREEN_ID, {
    items:() => S.photos, order:() => S.photos.map(p => p.id), cur:() => curId() || '', second:() => !!S.second,
    busy:m => S.panes.some(p => p.cur === m), send:m => !!S.conn && S.conn.send(m), on:remote,
  });
  S.sync.placed = at >= 0 && last.tab && reloaded();   // a refreshed pen screen stays on its slide; a newly opened one goes to the main screen's
  S.linked = false; setMain(dev ? info.main : null);   // a signed-in screen learns its place when it is connected
  S.conn = new Conn(host.sid, () => dev ? {role:'pen', id:host.dev.deviceId, token:host.dev.token, by:SCREEN_ID} : {role:'host', key:host.key, by:SCREEN_ID, ...(S.linked ? {want:S.second ? 'pen' : 'main'} : {})}, {onMsg, onStatus, onTrouble:checkAlive});
  renderAll();
  if (S.idx >= 0) showIdx(S.idx);
  tick(); wake(); initGuide(); stayAwake();
}

/* The projector must not go dark while the teacher talks. The browser drops the lock when the tab is hidden. */
let screenLock = null;
async function stayAwake() {
  if (!S.host || screenLock || document.hidden || !navigator.wakeLock) return;
  const mine = screenLock = {};
  try {
    const l = mine.l = await navigator.wakeLock.request('screen');
    l.addEventListener('release', () => { if (screenLock === mine) screenLock = null; });
    if (!S.host || screenLock !== mine) l.release().catch(() => {});
  } catch { if (screenLock === mine) screenLock = null; }   // refused (battery saver): tried again at the next tap
}
/* marks are written to this browser a moment after each change (ink.js): do it now when the page may go away */
const writeNow = () => { if (S.store) S.store.write(); };
addEventListener('pagehide', writeNow); document.addEventListener('visibilitychange', () => { if (document.hidden) writeNow(); });
function letSleep() { const s = screenLock; screenLock = null; if (s && s.l) s.l.release().catch(() => {}); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) stayAwake(); });

/* ---------- v1.14: main screen and pen screens (see sync.js; the server decides who is main) ---------- */
function setMain(main) {
  const was = S.second, off = S.main && S.main.on && main && !main.on;
  S.main = main || null; S.second = S.dev || !!(main && main.by && main.by !== SCREEN_ID);
  S.store.peek = S.second; document.body.classList.toggle('second', S.second);
  const chip = $('penChip'), on = !!(main && main.on); chip.hidden = !S.second;
  chip.textContent = on ? 'Pen screen' : S.dev ? 'Main offline' : 'Main screen offline'; chip.classList.toggle('off', !on);
  if (S.second && off) toast('The main screen is offline. Keep drawing: it arrives when that screen is back.', 5000);
  if (was === S.second) return;
  if (S.second) {
    S.panel = null; S.add = S.blank = false; if (S.mode !== 'single') exitCompare();
    toast('This is a pen screen. What you draw here appears on the main screen.', 5000);
  } else if (was) {
    toast('This is now the main screen.');
    if (S.claim && S.watch.on && S.watch.by !== SCREEN_ID) postWatch({on:true, by:SCREEN_ID});   // the class follows
  }
  S.claim = false;
  for (const p of S.panes) if (p.id) { p.paint(); p.refreshMini(true); }
  renderAll();
}
async function claimMain() {
  if (!await ask('Make this the main screen?', 'The other screen becomes a pen screen. Slides, drawings and notes stay on both.', 'Make main')) return;
  S.claim = true; if (!S.conn || !S.conn.send({t:'main'})) { S.claim = false; toast('No connection. Try again in a moment.'); }
}
async function aboutPen() {
  if (!S.dev) return claimMain();
  toast('The main screen is offline. What you draw here arrives when it is back.', 5000);
}
function showOnMain() {
  const id = curId(); if (!id) return;
  toast(S.sync.show(id) && S.main && S.main.on ? 'Shown on the main screen' : 'The main screen is offline.');
}
/* what the other screens changed */
const quietly = fn => { S.quiet = true; try { fn(); } finally { S.quiet = false; } };
const remote = {
  board(b, isNew, live) {
    if (isNew) S.photos.push(b); else itemOf(b.id).bg = b.bg;
    sortAll(); saveMyBoards(); S.store.touch();
    if (!isNew) { for (const p of S.panes) if (p.wanted === b.id) setPane(p, b.id); return; }
    if (S.second) { if (S.idx < 0) quietly(() => showIdx(0)); return; }
    if (live) { S.addDismissed = true; quietly(() => arrived(b.id)); }
    if (S.idx < 0) quietly(() => showIdx(S.photos.length - 1));
  },
  boardGone(id) { quietly(() => removePhoto(id)); renderAll(); },
  order(ids) { S.order = ids; sortAll(); renderAll(); },
  items(ids) {
    for (const p of S.panes) if (ids.has(p.id)) {
      const r = S.store.rotation(p.id);
      if (((p.r % 360) + 360) % 360 !== r) p.setRotation(r); else { p.paint(); p.refreshMini(true); }
    }
    renderAll();
  },
  show(id) { if (!S.second && itemOf(id)) { S.addDismissed = true; quietly(() => showNow(id)); } },
  cur(id) { if (Date.now() - S.enteredAt < 8000 && itemOf(id) && !marking()) quietly(() => showIdx(posOf(id))); },
};

/* Reel order is presenter-local (cast.order.<sid>): known ids keep their place, new items are appended by seq. */
const LS_ORDER = sid => `cast.order.${sid}`;
function sortAll() {
  const cur = S.photos[S.idx] && S.photos[S.idx].id;
  if (!S.order) { try { S.order = JSON.parse(localStorage.getItem(LS_ORDER(S.host.sid))) || []; } catch { S.order = []; } }
  const pos = new Map(S.order.map((id, i) => [id, i]));
  const known = S.photos.filter(p => pos.has(p.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
  const rest = S.photos.filter(p => !pos.has(p.id)).sort((a, b) => a.seq - b.seq);
  S.photos = known.concat(rest);
  saveOrder();
  if (cur) S.idx = posOf(cur);
  S.inbox.sort((a, b) => (a.at || 0) - (b.at || 0));
}
function saveOrder() {
  S.order = S.photos.map(p => p.id);   // unknown / removed ids are pruned here
  const v = JSON.stringify(S.order), k = LS_ORDER(S.host.sid);
  try { if (v === (localStorage.getItem(k) || '[]')) return; localStorage.setItem(k, v); } catch {}
  S.store.touch();
}
function moveItem(id, k) {
  const from = posOf(id); if (from < 0) return;
  const cur = S.photos[S.idx] && S.photos[S.idx].id;
  const [it] = S.photos.splice(from, 1);
  S.photos.splice(Math.max(0, Math.min(S.photos.length, k)), 0, it);
  saveOrder(); S.sync.reordered();
  S.idx = posOf(cur);
  renderAll();
}

async function checkAlive() {
  if (!S.host) return;
  const host = S.host;
  try { await host.info(); }
  catch (e) { if (e instanceof HttpError && [401, 403, 404].includes(e.status) && S.host === host) ended('This session has ended.'); }
}

/* stop presenting here (session may live on) */
function leave() {
  const host = S.host; if (!host) return null;
  S.host = null; letSleep();
  if (S.conn) S.conn.stop(); S.conn = null; setWatchState(null); dropPhoneJobs();
  host.forgetAll();
  for (const p of S.panes) p.destroy();
  S.panel = null; S.panes = []; S.active = null; S.photos = []; S.inbox = []; S.devices = new Map(); S.trusted = null; S.order = null; S.grid = false;
  if (S.store) { S.store.close(); S.store.onSave = null; } S.sync = null; S.second = S.dev = false; document.body.classList.remove('second', 'pen-dev');
  S.thumbs.clear(); S.inboxCards.clear(); S.tiles.clear(); clearGridImages();
  for (const id of ['strip', 'gridList', 'inboxList', 'qrBig', 'requests', 'devList', 'trustList']) $(id).textContent = '';
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  exitFullscreen();
  return host;
}
function ended(msg) {
  const dev = S.dev, host = leave(); if (!host) return;
  InkStore.wipe(host.sid);
  if (dev) return toPhonePage();
  localStorage.removeItem(LS_HOST);
  try { sessionStorage.setItem(SS_ENDED, String(Date.now())); } catch {}
  boot(msg, true);
}

/* ---------- WebSocket messages ---------- */
function onStatus(s) {
  const d = $('dot'); d.className = 'dot ' + s;
  d.setAttribute('aria-label', {ok:'Connected', wait:'Reconnecting', off:'Offline'}[s]);
  d.title = d.getAttribute('aria-label');
  document.body.classList.toggle('conn-bad', s !== 'ok');
}

/* what class viewers see: the item(s) on the stage; nothing while blanked */
const caster = new Caster({
  snapshot:() => ({blank:S.blank, items:S.blank || !S.host ? [] : (S.mode === 'compare' ? S.pick : [S.photos[S.idx] && S.photos[S.idx].id]).map(itemOf).filter(Boolean).map(it => ({id:it.id, r:S.store.rotation(it.id), ...(it.board ? {bg:it.bg} : {})}))}),
  // not the stroke being drawn, nothing from a hidden layer, and only the place of a hidden note
  marks:id => (S.store.hidden(id) ? [] : S.store.get(id)).filter(m => !S.panes.some(p => p.cur === m)).map(m => m.h ? {id:m.id, item:m.item, t:'text', h:true, x:m.x, y:m.y, r:m.r, d:m.d} : m),
  region:id => {
    const p = S.panes.find(q => q.id === id), v = p && p.view(); if (!v) return undefined;
    return v.full ? null : [v.x0, v.y0, v.x1, v.y1].map(n => +n.toFixed(4));
  },
  send:m => !!S.conn && S.conn.send(m),
});
const isTeacherPhoto = p => !p.from || p.from === 'host' || (S.devices.get(p.from) || {}).role === 'teacher';

function onMsg(m) {
  if (!S.host) return;
  switch (m.t) {
    case 'state': {
      if (m.v && m.v !== APP_VERSION) $('updBar').hidden = false;   // this page was open before an update (the update itself reconnects every page)
      if (m.expiresAt) S.expiresAt = m.expiresAt;
      if (m.code != null) S.code = String(m.code);
      if (typeof m.joinOpen === 'boolean') S.joinOpen = m.joinOpen;
      if (m.createdAt) S.createdAt = m.createdAt;
      if (Array.isArray(m.devices)) { S.devices = new Map(m.devices.map(d => [d.id, d])); }
      const all = m.photos || [], ids = new Set(all.map(p => p.id));
      for (const p of [...S.photos.filter(x => !x.board), ...S.inbox]) if (!ids.has(p.id)) removePhoto(p.id);
      const reelIds = new Set(S.photos.map(p => p.id));
      S.inbox = all.filter(p => p.state === 'inbox');
      const fresh = all.filter(p => p.state !== 'inbox' && !reelIds.has(p.id));
      for (const p of fresh) addReel(p);
      sortAll();
      if ('main' in m) setMain(m.main); S.linked = true;
      const last = !S.second && fresh.filter(isTeacherPhoto).pop();
      if (last) arrived(last.id); else for (const p of fresh) { S.unseen.add(p.id); pulse(p.id); }
      if (S.idx < 0 && S.photos.length) showIdx(S.photos.length - 1);
      setWatchState(m.watch); caster.resync(); S.sync.hi();   // (re)connected: viewers may have missed something
      for (const x of m.pdfs || []) phonePdf(x);   // sent while this screen was away
      retryPics(); renderAll(); tick();
      break;
    }
    case 'photo': if (m.cid && m.photo) seedPhoto(m.photo.id, m.cid); {
      const p = m.photo; if (!p) break;
      S.inbox = S.inbox.filter(x => x.id !== p.id);
      const known = S.photos.some(x => x.id === p.id);
      if (!known) addReel(p); else Object.assign(S.photos.find(x => x.id === p.id), p);
      sortAll();
      if (S.second) { if (!known && !(m.quiet && !m.mine) && (m.mine || uploading.has(m.cid))) arrived(p.id); else if (!known) { S.unseen.add(p.id); pulse(p.id); } }   // a pen screen stays on its page
      else if (m.show) showNow(p.id);
      else if (!known && m.quiet) pulse(p.id);   // a later page of a PDF
      else if (!known) { if (isTeacherPhoto(p)) arrived(p.id); else { S.unseen.add(p.id); pulse(p.id); } }
      if (S.idx < 0 && S.photos.length) showIdx(S.photos.length - 1);
      renderAll();
      break;
    }
    case 'inbox': {
      const p = m.photo; if (!p || S.inbox.some(x => x.id === p.id)) break;
      S.inbox.push(p); sortAll(); S.host.photo(p.id, true).catch(() => {});
      alertNew('inboxBtn');
      renderAll();
      break;
    }
    case 'deleted': removePhoto(m.id); renderAll(); break;
    case 'device': {
      const d = m.device; if (!d) break;
      const was = S.devices.get(d.id);
      if (d.role === 'removed') S.devices.delete(d.id); else S.devices.set(d.id, d);
      if (d.role === 'pending' && (!was || was.role !== 'pending')) alertNew('addBtn');
      renderAll();
      break;
    }
    case 'main': setMain(m.main); break;
    case 'sync': S.sync.receive(m); break;
    case 'status': if (S.dev && m.status !== 'teacher') ended(''); break;
    case 'settings': if (typeof m.joinOpen === 'boolean') { S.joinOpen = m.joinOpen; renderJoin(); } break;
    case 'pdf': phonePdf(m.pdf); break;
    case 'pdf-gone': pdfGone(m.id); break;
    case 'watch': setWatchState(m.watch); break;
    case 'viewers': if (S.watch.on) { S.watch.n = m.n; renderWatch(); if (m.id) caster.joined(m.id); } break;
    case 'expires': if (m.expiresAt) { S.expiresAt = m.expiresAt; tick(); } break;
    case 'ended': ended('The session has ended.'); break;
  }
}

function addReel(p) {
  S.photos.push(p);
  S.host.photo(p.id, true).catch(() => {});   // prefetch
}

/* a new teacher photo: show it unless annotating, comparing or blanked */
function arrived(id) {
  const i = posOf(id);
  if (pdfHold && S.photos[i] && S.photos[i].from === 'host') return pulse(id);   // later PDF pages: stay where we are
  if (S.mode === 'single' && !marking() && !S.blank && !S.grid) { S.add = false; showIdx(i); }
  else S.unseen.add(id);
  pulse(id);
}
/* "Show now" from the inbox: put it on screen whatever mode we're in */
function showNow(id) {
  if (S.mode !== 'single') exitCompare();
  S.blank = false; S.add = false; S.panel = S.panel === 'inbox' && S.inbox.length ? 'inbox' : null;
  showIdx(posOf(id));
}
function pulse(id) { requestAnimationFrame(() => { const t = S.thumbs.get(id); if (t) { t.classList.remove('fresh'); void t.offsetWidth; t.classList.add('fresh'); } }); }

function removePhoto(id) {
  const n = S.inbox.length; S.inbox = S.inbox.filter(p => p.id !== id);
  if (S.inbox.length !== n) { S.host.forget(id); return; }
  const i = posOf(id); if (i < 0) return;
  const curId = S.photos[S.idx] && S.photos[S.idx].id;
  const wasBoard = S.photos[i].board;
  S.photos.splice(i, 1); S.unseen.delete(id);
  if (wasBoard) saveMyBoards();
  S.store.drop(id); S.host.forget(id); forgetGridImage(id); S.sel.delete(id); saveOrder();
  const t = S.thumbs.get(id); if (t) { t.remove(); S.thumbs.delete(id); }
  if (S.mode !== 'single' && S.pick.includes(id)) exitCompare();
  if (curId === id) { S.idx = Math.min(Math.max(0, i - 1), S.photos.length - 1); if (S.idx >= 0) showIdx(S.idx); else S.panes[0].clear(); }
  else S.idx = posOf(curId);
}

/* connected again: small pictures that could not be loaded get another try */
function retryPics() {
  for (const m of [S.thumbs, S.inboxCards]) for (const t of m.values()) if (t.classList.contains('broken')) t.fill();
  for (const t of S.tiles.values()) if (t.querySelector('canvas').classList.contains('broken')) t.dataset.sig = '';
}

/* ---------- showing photos ---------- */
async function load(pane, id) {
  const item = itemOf(id);
  try { const {url} = await (item && item.board ? bgImage(item.bg) : S.host.photo(id)); if (S.host && pane.wanted === id) await pane.show(id, url);
    const t = S.thumbs.get(id); if (t && t.classList.contains('broken')) t.fill(); }
  catch { if (pane.wanted === id) { await pane.show(id, null); pane.message('Could not load this photo'); } }
  if (S.host && S.panes.includes(pane) && pane.id === id) renderButtons();   // pane.id changes only now: Undo, Redo and Hide marks belong to this slide
}
function setPane(pane, id) { const it = itemOf(id); pane.setDark(!!(it && it.board && bgInfo(it.bg).dark)); pane.wanted = id; load(pane, id); }

function showIdx(i) {
  if (!S.photos.length || i < 0) return;
  S.idx = Math.max(0, Math.min(S.photos.length - 1, i));
  const id = S.photos[S.idx].id;
  S.unseen.delete(id); keepCur(id);
  const pane = S.mode === 'compare' ? S.active : S.panes[0];
  if (pane.wanted !== id) toolFor(id);
  if (S.mode === 'compare') { const k = S.panes.indexOf(S.active); S.pick[k] = id; setPane(S.active, id); }
  else setPane(S.panes[0], id);
  renderAll();
}

const itemOf = id => S.photos.find(p => p.id === id), posOf = id => S.photos.findIndex(p => p.id === id);
const saveMyBoards = () => saveBoards(S.host.sid, S.photos.filter(x => x.board));

function makePane(el) {
  const v = new Viewer(el, {store:S.store, views:S.views, onView:() => { document.body.classList.toggle('mm-on', S.panes.some(p => !p.mini.hidden)); caster.moved(); }, onLaser:(id, p) => caster.laser(id, p), wheelMode:() => S.wheel, paintMini:(c, id) => { const it = itemOf(id); if (it) paintItem(c, it, S.host, S.store, true); }, onFocus:p => { S.active = p; markActive(); }, onTap:toggleChrome, onInk:() => { renderStrip(); renderButtons(); }});
  v.setTool(inkOn() ? S.tool : null);
  return v;
}
function markActive() { for (const p of S.panes) p.el.classList.toggle('active', S.mode === 'compare' && p === S.active); }

/* ---------- rendering ---------- */
const liveDevices = () => [...S.devices.values()].filter(d => d.role === 'student' || d.role === 'teacher');
const addVisible = () => !S.second && (S.add || (!S.addDismissed && !liveDevices().length));

function renderAll() { if (S.sync) S.sync.flush(); numberDevices(); renderStrip(); renderGridView(); renderInfo(); renderPanels(); renderButtons(); }

const put = (el, t) => { t = String(t); if (el.textContent !== t) el.textContent = t; };   // an unchanged label costs no layout
function renderStrip() {
  const strip = $('strip'), want = new Set(S.photos.map(p => p.id));
  for (const [id, el] of S.thumbs) if (!want.has(id)) { el.remove(); S.thumbs.delete(id); }
  const cur = S.mode === 'compare' ? S.active && S.active.wanted : S.photos[S.idx] && S.photos[S.idx].id;
  S.photos.forEach((p, i) => {
    let el = S.thumbs.get(p.id);
    if (!el) {
      el = document.createElement('button'); el.type = 'button'; el.className = 'thumb'; el.setAttribute('role', 'option'); el.dataset.id = p.id;
      const n = document.createElement('span'); n.className = 'num';
      const nm = document.createElement('span'); nm.className = 'tname';
      if (p.board) { el.classList.add('board'); el.append(document.createElement('canvas'), n, nm); }
      else {
        const img = document.createElement('img'); img.alt = ''; img.decoding = 'async'; img.draggable = false;
        el.append(img, n, nm);
        const host = S.host, t = el;
        t.fill = () => host.thumb(p.id).then(x => { img.src = x.url; t.classList.remove('broken'); }, () => t.classList.add('broken')); t.fill();
      }
      el.onclick = () => thumbClick(p.id);
      S.thumbs.set(p.id, el);
    }
    if (strip.children[i] !== el) strip.insertBefore(el, strip.children[i] || null);
    put(el.querySelector('.num'), i + 1);
    const label = p.board ? 'Board' : photoName(p);
    put(el.querySelector('.tname'), label);
    el.setAttribute('aria-label', p.board ? `Board, item ${i + 1}` : label ? `Photo ${i + 1}, ${label}` : `Photo ${i + 1}`);
    el.title = label;
    if (p.board) {   // drawn again only when something on it changed: marks are replaced, never edited in place, except the one being drawn
      const l = S.store.shown(p.id), was = el.painted, live = l.some(m => S.panes.some(q => q.cur === m));
      if (live || !was || was.bg !== p.bg || !S.store.alike(was.l, l)) { paintThumb(el.querySelector('canvas'), p, l); el.painted = live ? null : {bg:p.bg, l:l.slice()}; }
    }
    el.classList.toggle('cur', p.id === cur);
    el.setAttribute('aria-selected', p.id === cur);
    el.classList.toggle('picked', S.mode !== 'single' && S.pick.includes(p.id));
    el.classList.toggle('unseen', S.unseen.has(p.id));
    el.classList.toggle('inked', S.store.has(p.id));
  });
  const c = S.thumbs.get(cur), at = c && c.offsetParent ? `${cur} ${posOf(cur)}` : '';   // only when the slide changed or moved, or the strip came back: never while the teacher scrolls it
  if (at !== S.stripAt) { S.stripAt = at; if (at && !c.matches(':hover')) c.scrollIntoView({block:'nearest', inline:'nearest'}); }
}

function renderInfo() {
  const n = S.photos.length, cur = S.photos[S.idx];
  $('counter').textContent = n ? (S.mode === 'compare' ? `Comparing · ${n} items` : `${S.idx + 1} / ${n}`) : 'No photos yet';
  $('curName').textContent = S.mode === 'single' && cur ? (cur.board ? 'Board' : photoName(cur)) : '';
  const on = liveDevices().filter(d => d.online).length;
  $('camsTop').textContent = plural(on, 'device'); $('camsTop').title = `${plural(on, 'device')} online`;
  $('camsLine').textContent = on ? `${plural(on, 'device')} connected` : 'No devices yet';
  $('camsLine').classList.toggle('ok', on > 0);
  $('joinCode').textContent = fmtCode(S.code);
  $('joinUrl').textContent = joinUrlText(S.code); $('joinUrlPlain').textContent = joinUrlText();
  $('joinCode').setAttribute('aria-label', `Join code ${S.code.split('').join(' ')}`);
  const u = S.unseen.size, pill = $('newPill');
  pill.hidden = !u || S.blank; pill.textContent = u === 1 ? 'New photo ›' : `${u} new photos ›`;
  const k = S.inbox.length, badge = $('inboxBadge');
  badge.hidden = !k; badge.textContent = k > 99 ? '99+' : k;
  $('inboxBtn').setAttribute('aria-label', k ? `Inbox, ${k} waiting` : 'Inbox');
  const w = k + [...S.devices.values()].filter(d => d.role === 'pending').length;
  document.title = w ? `(${w}) Cast` : 'Cast';
}

function renderJoin() {
  for (const b of document.querySelectorAll('.join-toggle')) {
    b.setAttribute('aria-checked', S.joinOpen); b.textContent = S.joinOpen ? 'Joining open' : 'Joining closed';
  }
  $('add').classList.toggle('closed', !S.joinOpen);
}

function renderPanels() {
  const live = liveDevices().length;
  if (S.prevLive === 0 && live > 0 && S.addShown) {   // first device approved: the Add device panel closes itself
    S.add = false; S.addDismissed = true; toast('Phone connected — take a photo');
  }
  S.prevLive = live;
  const add = S.addShown = addVisible();
  $('add').hidden = !add;
  $('empty').hidden = add || S.photos.length > 0;
  const ready = liveDevices().length > 0;
  $('emptyReady').hidden = !ready || !!S.second; $('emptyIdle').hidden = ready || !!S.second; $('emptyPen').hidden = !S.second;
  renderJoin();
  renderRequests($('requests'), S.devices, reqActs, devName, ![...S.devices.values()].some(d => d.role === 'teacher'));
  $('inboxTray').hidden = S.panel !== 'inbox';
  $('drawer').hidden = S.panel !== 'drawer';
  $('menu').hidden = S.panel !== 'menu';
  $('moreMenu').hidden = S.panel !== 'more'; $('moreBtn').setAttribute('aria-expanded', S.panel === 'more');
  if (S.panel === 'more') {
    const n = S.photos.length;
    $('mGrid').disabled = $('mZip').disabled = !n; $('mCompare').disabled = n < 2;
    const b = $('moreBtn').getBoundingClientRect(), m = $('moreMenu'), w = m.offsetWidth || 300;
    m.style.left = Math.max(12, Math.min(innerWidth - w - 12, b.left + b.width / 2 - w / 2)) + 'px'; m.style.right = 'auto';
  }
  for (const b of document.querySelectorAll('[data-ui]')) b.setAttribute('aria-pressed', b.dataset.ui === S.ui);
  $('wheelBox').hidden = simple() && S.wheel === 'auto';   // Simple: only when it was changed
  $('hideNamesBtn').setAttribute('aria-checked', S.hideNames); $('soundBtn').setAttribute('aria-checked', S.sound); $('keepToolBtn').setAttribute('aria-checked', S.keepTool);
  renderExtend();
  if (S.panel === 'inbox') {
    renderInbox($('inboxList'), S.inbox, S.host, inboxActs, S.inboxCards, photoName);
    $('inboxTitle').textContent = S.inbox.length ? `Inbox (${S.inbox.length})` : 'Inbox';
    $('inboxEmpty').hidden = S.inbox.length > 0; $('inboxAll').hidden = S.inbox.length < 2;
  }
  if (S.panel === 'menu' && !S.host) renderTrusted($('menuTrust'), S.trusted, devActs);   // Start screen: remembered phones
  $('gateSettings').setAttribute('aria-expanded', S.panel === 'menu' && !S.host);
  if (S.panel === 'drawer') { renderDevices($('devList'), S.devices, devActs); renderTrusted($('trustList'), S.trusted, devActs); }
}

function renderButtons() {
  const n = S.photos.length;
  /* calm toolbar: what can't be used yet is hidden, not greyed */
  for (const b of ['prevBtn', 'nextBtn', 'navSep', 'cmpBtn']) $(b).hidden = n < 2;
  for (const b of ['penBtn', 'gridBtn', 'viewBtn', 'rotBtn']) $(b).hidden = !n;
  /* Simple mode: Add device only while no device is online; Inbox only with items waiting or a student online */
  const online = liveDevices().some(d => d.online), stud = [...S.devices.values()].some(d => d.role === 'student' && d.online);
  $('addBtn').hidden = simple() && online && !S.add;
  $('inboxBtn').hidden = simple() && !S.inbox.length && !stud && S.panel !== 'inbox';
  $('ctxSep').hidden = $('addBtn').hidden && $('inboxBtn').hidden;
  $('prevBtn').disabled = S.idx <= 0 && S.mode === 'single';
  $('nextBtn').disabled = S.idx >= n - 1 && S.mode === 'single';
  if (!n) S.viewOpen = false;
  $('saveChip').hidden = !notSaved();
  $('addBtn').setAttribute('aria-pressed', addVisible());
  $('inboxBtn').setAttribute('aria-pressed', S.panel === 'inbox');
  $('blankBtn').setAttribute('aria-pressed', S.blank);
  $('penBtn').setAttribute('aria-pressed', inkOn());
  $('toolHand').setAttribute('aria-pressed', !inkOn());
  $('viewBtn').setAttribute('aria-expanded', S.viewOpen); $('viewPop').hidden = !S.viewOpen;
  $('cmpBtn').setAttribute('aria-pressed', S.mode !== 'single');
  const mid = S.active && S.active.id, off = !!mid && S.store.hidden(mid), mb = $('marksBtn'), ml = off ? 'Show marks' : 'Hide marks';
  mb.hidden = !mid || S.grid || !S.store.has(mid); mb.setAttribute('aria-pressed', off); mb.querySelector('span').textContent = ml; mb.setAttribute('aria-label', ml);
  mb.title = off ? 'Show your drawings and notes on this page' : 'Hide your drawings and notes on this page';
  $('gridBtn').setAttribute('aria-pressed', S.grid);
  document.body.classList.toggle('grid-on', S.grid);
  $('blank').hidden = !S.blank;
  document.body.classList.toggle('fs', !!fsEl());
  const fsl = fsEl() ? 'Minimise' : 'Maximise';
  $('fsBtn').hidden = !canFs;
  for (const b of [$('fsBtn'), $('viewPop').querySelector('[data-view=fs]')]) { b.title = fsl + ' (F)'; b.setAttribute('aria-label', fsl); b.querySelector('span').textContent = fsl; }
  document.body.classList.toggle('strip-off', S.stripOff);
  const st = $('stripToggle'), lbl = S.stripOff ? 'Show thumbnails' : 'Hide thumbnails';
  st.hidden = !n || S.grid; st.setAttribute('aria-label', lbl); st.title = lbl; st.setAttribute('aria-expanded', !S.stripOff);
  $('penbar').hidden = !S.pen;
  $('pickbar').hidden = S.mode !== 'pick';
  $('toolPen').setAttribute('aria-pressed', S.tool.mode === 'pen');
  document.body.classList.toggle('ink-on', inkOn());
  $('toolHl').setAttribute('aria-pressed', S.tool.mode === 'hl');
  $('toolLaser').setAttribute('aria-pressed', S.tool.mode === 'laser');
  $('toolText').setAttribute('aria-pressed', S.tool.mode === 'text');
  const shp = SHAPES.includes(S.tool.mode);
  $('shapesBtn').setAttribute('aria-pressed', shp); $('shapesBtn').setAttribute('aria-expanded', !!S.shapeOpen);
  const shIco = $('shapesBtn').querySelector('.sh-ico'), want = shp ? S.tool.mode : S.lastShape || '';
  if (shIco.dataset.m !== want && want) { shIco.dataset.m = want; shIco.textContent = ''; shIco.append(document.querySelector(`#shapeMenu [data-shape=${want}] svg`).cloneNode(true)); }
  for (const b of document.querySelectorAll('#shapeMenu [data-shape]')) b.setAttribute('aria-pressed', S.tool.mode === b.dataset.shape);
  $('shapeMenu').hidden = !S.shapeOpen || !S.pen || collOf() || simple(); $('shapeMenu').dataset.dock = dockOf();
  const sz = $('sizeBtn'), szn = {S:'thin', M:'medium', L:'thick'}[S.tool.size] || 'medium';   // the line on the button is as thick as the pen draws
  sz.querySelector('path').style.strokeWidth = (SIZES[S.tool.size] || SIZES.M).pen; sz.disabled = ['hl', 'text', 'laser'].includes(S.tool.mode);
  sz.setAttribute('aria-label', `Pen size: ${szn}`); sz.title = sz.disabled ? 'Pen size: only for the pen and shapes' : `Pen size: ${szn}. Tap to change`;
  document.body.classList.toggle('laser-tool', S.tool.mode === 'laser');
  renderPalette();
  for (const s of $('swatches').children) s.setAttribute('aria-pressed', inkOn() && s.dataset.c === S.tool.color);
  document.body.classList.toggle('pen-on', S.pen);
  renderPenbar();
  document.body.classList.toggle('blank-on', S.blank); document.body.classList.toggle('add-on', addVisible());
  document.body.classList.toggle('picking', S.mode === 'pick');
  caster.soon();   // every change on screen ends here
}

/* ---------- expiry countdown: hidden until 15 min remain, then an amber chip ---------- */
function tick() {
  const chip = $('timeChip');
  if (!S.host || !S.expiresAt) { chip.hidden = true; return; }
  const ms = S.expiresAt - Date.now(), el = $('timeLeft');
  if (ms <= 0) { chip.hidden = false; el.textContent = 'Session ended'; checkAlive(); return; }
  const m = Math.ceil(ms / 60e3);
  chip.hidden = m > 15;
  el.textContent = `Ends in ${m} min`;
  if (m > 5) S.warned5 = false;
  else if (!S.warned5) { S.warned5 = true; toast(S.second ? 'Session ends in 5 min. Save on the main screen to keep your slides.' : 'Session ends in 5 min. Save to keep your slides.'); }
  $('chipZip').hidden = !S.photos.length;
  renderExtend();
}
const MAX_MS = 12 * 3600e3;
function renderExtend() {
  const max = S.maxed || (S.createdAt && S.expiresAt >= S.createdAt + MAX_MS - 60e3);
  for (const b of [$('chipExtend'), $('extendBtn')]) { b.disabled = !!max || !!S.extending; }
  $('chipExtend').textContent = max ? 'Maximum 12 h' : '+1 hour';
  $('extendBtn').textContent = max ? 'Maximum 12 h' : 'Extend +1 hour';
}
const hhmm = t => new Date(t).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
async function extend() {
  if (!S.host || S.extending) return;
  S.extending = true; renderExtend();
  try {
    const r = await S.host.post('/extend', {});
    if (r && r.expiresAt) S.expiresAt = r.expiresAt;
    toast(`Session extended — ends at ${hhmm(S.expiresAt)}`);
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) {   // capped: the server still extended up to 12 h
      S.maxed = true; if (e.body && e.body.expiresAt) S.expiresAt = e.body.expiresAt;
      toast(`Maximum 12 h — ends at ${hhmm(S.expiresAt)}`);
    } else toast('Couldn’t extend the session. Try again.');
  } finally { S.extending = false; tick(); }
}
$('chipExtend').onclick = extend;
$('extendBtn').onclick = () => { S.panel = null; renderAll(); extend(); };
$('chipZip').onclick = () => openSave();

/* ---------- alerts: soft WebAudio chime (opt-in) + 2 s badge pulse ---------- */
let actx = null;
function chime() {
  if (!S.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    const t = actx.currentTime;
    for (const [f, d] of [[880, 0], [1320, .12]]) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.12, t + d + .02); g.gain.exponentialRampToValueAtTime(.0001, t + d + .7);
      o.connect(g).connect(actx.destination); o.start(t + d); o.stop(t + d + .75);
    }
  } catch {}
}
function alertNew(btnId) {
  chime();
  const b = $(btnId); b.classList.remove('ping'); void b.offsetWidth; b.classList.add('ping');
  clearTimeout(b.pingT); b.pingT = setTimeout(() => b.classList.remove('ping'), 2000);
}

/* ---------- hide names: "Student N" by join order (stable for the session), own phone = "Teacher" ---------- */
function loadAlias(sid) {
  S.alias = new Map();
  try { for (const [k, v] of JSON.parse(localStorage.getItem(LS_ALIAS(sid)) || '[]')) S.alias.set(k, v); } catch {}
}
function numberDevices() {
  let changed = false;
  for (const d of [...S.devices.values()].sort((a, b) => (a.at || 0) - (b.at || 0)))
    if (d.role === 'student' && !S.alias.has(d.id)) { S.alias.set(d.id, S.alias.size + 1); changed = true; }
  if (changed && S.host) lsSet(LS_ALIAS(S.host.sid), JSON.stringify([...S.alias]));
}
function aliasOf(id) {
  if (!S.alias.has(id)) { S.alias.set(id, S.alias.size + 1); if (S.host) lsSet(LS_ALIAS(S.host.sid), JSON.stringify([...S.alias])); }
  return S.alias.get(id);
}
function photoName(p) {
  if (p.from === 'host' && !p.name) return 'Laptop';
  if (!S.hideNames) return p.name || '';
  if (p.board) return 'Board';
  return isTeacherPhoto(p) ? 'Teacher' : `Student ${aliasOf(p.from)}`;
}
function devName(d) {
  if (!S.hideNames) return d.name;
  return d.role === 'teacher' ? 'Teacher' : d.role === 'pending' ? 'New device' : `Student ${aliasOf(d.id)}`;
}
function setHideNames(v) {
  S.hideNames = v; lsSet(LS_HIDE, v ? '1' : '0');
  $('inboxList').textContent = ''; S.inboxCards.clear();   // cards are cached with their names
  renderAll();
}
$('hideNamesBtn').onclick = () => setHideNames(!S.hideNames);
$('keepToolBtn').onclick = () => { S.keepTool = !S.keepTool; lsSet(LS_KEEP, S.keepTool ? '1' : '0'); renderPanels(); };
$('soundBtn').onclick = () => { S.sound = !S.sound; lsSet(LS_SOUND, S.sound ? '1' : '0'); renderPanels(); if (S.sound) chime(); };
setInterval(tick, 15e3);

/* ---------- chrome auto-hide ---------- */
let idleT;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleT); idleT = setTimeout(sleep, 3000);
}
function sleep() {
  if (S.mode === 'pick' || S.grid || S.panel || document.querySelector('dialog[open]') || !S.photos.length || addVisible()) return wake();
  if (document.querySelector('.chrome:hover, .penbar:hover, .requests:hover')) return wake();
  document.body.classList.add('idle');
}
function toggleChrome() { if (S.panel) { S.panel = null; renderAll(); return wake(); } document.body.classList.contains('idle') ? wake() : (clearTimeout(idleT), document.body.classList.add('idle')); }
document.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && !e.buttons) wake(); });
document.addEventListener('pointerdown', e => {
  if (e.target.closest('.chrome, .penbar, .pickbar, .new-pill, .add, .requests, .tray, .drawer, .menu')) wake();
  if ((S.panel === 'menu' || S.panel === 'more') && !e.target.closest('.menu, #moreBtn, #gateSettings, dialog')) { S.panel = null; renderAll(); }   // click outside closes the menu
});

/* ---------- actions: devices ---------- */
const reqActs = {
  async role(d, role, remember) {
    try {
      await S.host.setRole(d.id, role, remember);
      const cur = S.devices.get(d.id); if (cur && cur.role === 'pending') S.devices.set(d.id, {...cur, role});
      if (role === 'teacher' && remember) S.trusted = null;
      renderAll();
    } catch { toast(`Couldn’t update ${devName(d)}. Try again.`); }
  },
  async allStudents(list) { for (const d of list) await reqActs.role(d, 'student'); },
};
const devActs = {
  async kick(d) {
    if (!await ask(`Remove ${d.name}?`, 'The device is disconnected from this session. Its photos stay.' + (d.role === 'teacher' ? ' If it is remembered, it joins your next session again. To stop that too, tap Forget in Devices.' : ''), 'Remove')) return;
    try { await S.host.kick(d.id); S.devices.delete(d.id); renderAll(); } catch { toast('Couldn’t remove the device.'); }
  },
  async forget(d) {
    if (!await ask(`Forget ${d.name}?`, 'This phone will need to scan and be approved again next time.', 'Forget')) return;
    try { await forgetDevice(d.deviceId); S.trusted = (S.trusted || []).filter(x => x.deviceId !== d.deviceId); renderAll(); }
    catch { toast('Couldn’t forget the phone.'); }
  },
};
async function loadTrusted() {
  S.trusted = null; renderPanels();
  try { const r = await myDevices(); S.trusted = Array.isArray(r) ? r : (r && r.devices) || []; }
  catch { S.trusted = false; }
  if (S.panel === 'drawer' || S.panel === 'menu') renderPanels();
}
async function setJoinOpen(v) {
  const was = S.joinOpen; S.joinOpen = v; renderJoin();
  try { await S.host.settings({joinOpen:v}); } catch { S.joinOpen = was; renderJoin(); toast('Couldn’t change joining.'); }
}
for (const b of document.querySelectorAll('.join-toggle')) b.onclick = () => setJoinOpen(!S.joinOpen);

/* ---------- actions: inbox ---------- */
const inboxActs = {
  async show(p) { await inboxAct(p, 'show'); },
  async reel(p) { await inboxAct(p, 'reel'); },
  async discard(p) {
    try { await S.host.remove(p.id); removePhoto(p.id); renderAll(); } catch { toast('Couldn’t discard the photo.'); }
  },
};
async function inboxAct(p, action) {
  try {
    await S.host.photoAction(p.id, action);
    // the server also sends {t:'photo', photo, show}; apply now so the UI feels instant
    onMsg({t:'photo', photo:{...p, state:'reel', seq:p.seq || Math.max(0, ...S.photos.map(x => x.seq)) + 1}, show:action === 'show'});
  } catch { toast('Couldn’t move the photo. Try again.'); }
}
$('inboxAll').onclick = async () => { for (const p of S.inbox.slice()) await inboxAct(p, 'reel'); };

/* ---------- actions: stage ---------- */
function step(d) {
  if (!S.photos.length) return;
  if (S.mode === 'compare') { const i = posOf(S.active.wanted); showIdx(i + d); }
  else showIdx(S.idx + d);
}

function thumbClick(id) {
  const i = posOf(id);
  if (S.mode === 'pick') {
    const j = S.pick.indexOf(id);
    if (j >= 0) S.pick.splice(j, 1); else S.pick.push(id);
    if (S.pick.length >= 2) enterCompare(); else { $('pickText').textContent = S.pick.length ? 'Pick a second photo to compare' : 'Pick two photos to compare'; renderStrip(); }
    return;
  }
  S.add = false; showIdx(i);
}

function setPanel(p) { S.panel = S.panel === p ? null : p; if (S.panel === 'drawer') loadTrusted(); renderAll(); wake(); }
function toggleAdd() {
  const v = addVisible();
  S.add = !v; if (v) S.addDismissed = true;
  if (S.add) S.panel = null;
  renderAll(); wake();
}

function toggleBlank() {
  S.blank = !S.blank;
  renderAll();
}

const canFs = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);   // not on iPhone
function fsEl() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
function exitFullscreen() { if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
function toggleFullscreen() {
  if (fsEl()) return exitFullscreen();
  const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return toast('No full screen here — add Cast to the Home Screen');
  try { const r = req.call(el); if (r && r.catch) r.catch(() => toast('Full screen was blocked.')); } catch { toast('Full screen was blocked.'); }
}
for (const t of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(t, () => renderButtons());

function rotate() {
  const p = S.active; if (!p || !p.id) return;
  S.store.setRotation(p.id, S.store.rotation(p.id) + 90);
  for (const q of S.panes) if (q.id === p.id) q.setRotation(q.r + 90);   // unwrapped, so 270 → 360 animates forward
  renderButtons();
}

/* the View bar stays open while sizes are tried; a click elsewhere closes it */
function resetZoom() { for (const p of S.panes) p.fit('fit'); renderButtons(); }
function fitTo(how) { if (how === 'fit') return resetZoom(); if (S.active) S.active.fit(how); renderButtons(); }
for (const b of document.querySelectorAll('#viewPop [data-fit]')) b.onclick = () => fitTo(b.dataset.fit);
$('viewPop').querySelector('[data-view=rotate]').onclick = () => rotate();   // stays open: rotate again
$('viewPop').querySelector('[data-view=fs]').onclick = () => { S.viewOpen = false; toggleFullscreen(); renderButtons(); };

/* Tools: 'hand' (default: pan / zoom / tap, never ink), 'pen', 'hl'. S.pen = pen bar open. */
const inkOn = () => S.tool.mode !== 'hand';
const marking = () => inkOn() && S.tool.mode !== 'laser';   // the laser never blocks auto-show or resets on item change
function applyTool() { for (const p of S.panes) p.setTool(inkOn() ? S.tool : null); }
function setPen(on) {   // Pen button: toggles between Hand and the last ink tool
  if (!on) S.autoPen = false;
  S.pen = on; S.tool.mode = on ? S.lastInk : 'hand';
  S.tool.color = S.lastInk === 'hl' ? S.hlColor : S.penColor || S.tool.color;
  applyTool();
  if (!on) for (const id of S.unseen) pulse(id);
  renderAll(); wake();
}
function setTool(t) {
  if (t.mode) S.shapeOpen = false;
  if (t.mode === 'hand') S.autoPen = false;
  if (t.mode) { S.tool.mode = t.mode; if (t.mode !== 'hand') S.lastInk = t.mode; }
  if (t.color) { if (S.lastInk === 'hl') S.hlColor = t.color; else S.penColor = t.color; savePen(); }
  S.tool.color = S.lastInk === 'hl' ? S.hlColor : S.penColor || S.tool.color;
  applyTool(); renderButtons();
  if (t.color && S.active) S.active.notes.recolour(S.tool.color, S.tool.slot);   // the selected note follows
}
/* switching item: photos open with Hand, boards with the last ink tool.
   Settings → Keep tool when changing slides: the tool stays. A pen that came on by itself on a board (autoPen) still goes back to Hand on a photo */
function toolFor(id) {
  const it = itemOf(id); if (!it) return;
  if (it.board && S.quiet) return;   // put here from another screen: no pen bar
  if (it.board) { if (!inkOn()) { S.pen = S.autoPen = true; S.tool.mode = S.lastInk; applyTool(); } }
  else { if (marking() && (!S.keepTool || S.autoPen)) { S.tool.mode = 'hand'; applyTool(); } S.autoPen = false; }
}

function repaint(id) { for (const p of S.panes) if (p.id === id) { p.paint(); p.refreshMini(true); } renderStrip(); }
/* the whole annotation layer of the item on screen */
function toggleMarks() {
  const p = S.active, id = p && p.id; if (!id || !S.store.has(id)) return;
  p.notes.close(); S.store.setHidden(id, !S.store.hidden(id)); repaint(id); renderButtons();
}
/* undo and friends work on what you can see: finish typing, show the layer */
const markedItem = () => { const p = S.active, id = p && p.id; if (id) { p.notes.finish(); if (!S.second && S.store.setHidden(id, false)) { repaint(id); renderButtons(); } } return id; };
const undoable = can => { const p = S.active; if (!p || !p.id) return null; p.notes.finish(); return S.store[can](p.id) ? markedItem() : null; };   // nothing to undo: hidden marks stay hidden
function undo() { const id = undoable('canUndo'); if (id && S.store.undoLast(id)) { repaint(id); renderButtons(); } }
function redo() { const id = undoable('canRedo'); if (id && S.store.redoLast(id)) { repaint(id); renderButtons(); } }
function clearInk() { const id = markedItem(); if (id && S.store.clear(id)) { repaint(id); renderButtons(); } }   // one undo step restores it all

function startCompare() {
  if (S.photos.length < 2) return toast('Compare needs at least 2 photos.');
  if (S.mode !== 'single') return exitCompare();
  S.mode = 'pick'; S.add = false; S.panel = null;
  S.pick = S.photos[S.idx] ? [S.photos[S.idx].id] : [];
  $('pickText').textContent = 'Pick a second photo to compare';
  renderAll(); wake();
  const th = [...$('strip').querySelectorAll('.thumb')].find(e => e.dataset.id === S.pick[0]);   // the strip may have just appeared
  if (th) th.scrollIntoView({block:'nearest', inline:'center'});
}
function enterCompare() {
  S.mode = 'compare';
  const stage = $('stage'); stage.classList.add('compare');
  const b = document.createElement('div'); b.id = 'paneB'; stage.append(b);
  S.panes.push(makePane(b));
  S.active = S.panes[0]; S.panes[0].reset();
  setPane(S.panes[0], S.pick[0]); setPane(S.panes[1], S.pick[1]);
  markActive(); renderAll();
}
function exitCompare() {
  const was = S.mode; S.mode = 'single';
  if (was === 'compare') {
    const keep = S.active && S.active.wanted;
    while (S.panes.length > 1) S.panes.pop().destroy();
    $('stage').classList.remove('compare'); S.active = S.panes[0]; markActive();
    const i = posOf(keep);
    S.pick = []; if (i >= 0) { showIdx(i); return; }
    if (S.photos.length) showIdx(S.photos.length - 1);
  }
  S.pick = []; renderAll();
}

async function saveZip() {
  if (!S.photos.length) { toast('No photos in the reel yet.'); return false; }
  if (S.zipping) return false;
  S.zipping = true;
  try {
    toast('Preparing ZIP…', 0);
    const z = await buildZip(S.photos.slice(), S.host, S.store, (d, n) => toast(`Preparing ZIP… ${d} / ${n}`, 0));
    download(z); toast('ZIP saved.'); return true;
  } catch { toast('Couldn’t make the ZIP. Try again.'); return false; }
  finally { S.zipping = false; }
}

/* Save asks: a lesson (opens again in Cast) or pictures (ZIP). → true when something was saved */
const notSaved = () => !!S.host && !S.second && S.photos.length > 0 && S.store.unsaved && (!!S.store.lesson || S.store.hasNotes());   // quiet in an ordinary snap-and-show session
async function saveLesson(name) {
  const store = S.store, ver = store.ver;
  if (S.zipping) return false; S.zipping = true;
  try {
    toast('Saving lesson…', 0);
    download(await buildLesson(name, S.photos.slice(), S.host, store, (d, n) => toast(`Saving lesson… ${d} / ${n}`, 0)));
    store.savedAs(name, ver); toast('Lesson saved to your downloads.'); if (S.host) renderButtons(); return true;
  } catch { toast('Couldn’t save the lesson. Try again.'); return false; }
  finally { S.zipping = false; }
}
function openSave() {
  if (S.second) { toast('Save on the main screen: it has everything.'); return Promise.resolve(false); }
  if (!S.photos.length) { toast('Nothing to save yet.'); return Promise.resolve(false); }
  if (S.active) S.active.notes.finish();
  const d = $('saveDlg'), inp = $('saveName'), btns = [$('saveGo'), $('savePics')];
  if (d.open || adding) { if (adding) toast('Wait until everything is added, then save.'); return Promise.resolve(false); }
  inp.value = S.store.lesson || ''; inp.placeholder = `Lesson ${new Date().toLocaleDateString('en-CA')}`;
  return new Promise(res => {
    let ok = false;
    const run = async fn => { for (const b of btns) b.disabled = true; ok = await fn(); for (const b of btns) b.disabled = false; if (ok && d.open) d.close(); };
    $('saveForm').onsubmit = e => { e.preventDefault(); if (!btns[0].disabled) run(() => saveLesson(cleanName(inp.value) || inp.placeholder)); };
    $('savePics').onclick = () => run(saveZip); $('saveNo').onclick = () => d.close();
    d.onclose = () => res(ok);
    d.showModal(); if (!TOUCH) inp.select(); else $('saveGo').focus();
  });
}

function openEnd() {
  S.panel = null; renderPanels();
  const d = $('endDlg'), sv = $('endSave');
  sv.hidden = !S.photos.length || S.second; sv.disabled = false; sv.textContent = 'Save first…'; $('endWarn').hidden = !notSaved() && !(S.second && S.photos.length);
  $('endWarn').textContent = S.second ? 'To keep the slides, save them on the main screen first.' : 'Your latest changes are not saved.';
  d.showModal(); (!sv.hidden ? sv : $('endCancel')).focus();
}
$('endSave').onclick = async () => {
  const b = $('endSave'), ok = await openSave();
  b.textContent = ok ? 'Saved ✓' : 'Save first…'; b.disabled = ok; $('endWarn').hidden = !notSaved();
  if (ok) $('endGo').focus();
};
$('endCancel').onclick = () => $('endDlg').close();
$('endGo').onclick = async () => {
  const b = $('endGo'); b.disabled = true;
  try { await S.host.end(); $('endDlg').close(); ended('Session ended. Photos deleted.'); }
  catch { toast('Couldn’t end the session. Check the connection'); }
  finally { b.disabled = false; }
};

const penOnly = its => S.dev && its.some(x => x && !x.board) && (toast('Photos can only be deleted on the main screen.'), true);
async function deleteCurrent() {
  const p = S.active, id = p && p.id; if (!id) return;
  const it = itemOf(id); if (penOnly([it])) return;
  if (it && it.board) {
    if (!await ask('Delete this board?', 'Its drawing is lost.', 'Delete')) return;
    removePhoto(id); renderAll(); return;
  }
  if (!await ask('Delete this photo?', 'It is removed from the session for everyone.', 'Delete')) return;
  try { await S.host.remove(id); removePhoto(id); renderAll(); } catch { toast('Couldn’t delete the photo.'); }
}

/* ---------- boards ---------- */
const activeItem = () => S.active && S.active.wanted ? itemOf(S.active.wanted) : S.photos[S.idx];
function palette() { const it = activeItem(); return it && it.board ? (bgInfo(it.bg).dark ? DARK_PENS : LIGHT_PENS) : PEN_COLORS; }
let lastPal = null;
const PEN_NAMES = {'#e5322d':'red', '#1f6fe0':'blue', '#14a050':'green', '#111111':'black', '#f4f1e6':'chalk white', '#ffd84a':'yellow', '#ff7a6b':'coral', '#7fb6ff':'light blue', '#1c3f94':'dark blue', '#d7261e':'red', '#11884a':'green'};
function renderPalette() {
  const penPal = palette(), hl = S.lastInk === 'hl', pal = hl ? HL_COLORS : penPal, box = $('swatches');
  if (!penPal.includes(S.penColor)) S.penColor = penPal[0];   // default pen follows the background
  S.tool.color = hl ? S.hlColor : S.penColor;
  { const k = penPal.indexOf(S.penColor); S.tool.slot = hl ? HL_NAMES[S.hlColor] : k >= 0 ? k : undefined; }
  if (pal !== lastPal) {
    lastPal = pal; box.textContent = '';
    for (const c of pal) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'swatch' + (hl ? ' hl' : ''); b.dataset.c = c;
      const name = hl ? `Highlighter colour ${HL_NAMES[c]}` : `Pen colour ${PEN_NAMES[c] || c}`;
      b.title = name; b.setAttribute('aria-label', name);
      const dot = document.createElement('i'); dot.style.background = c; b.append(dot);
      b.onclick = () => setTool({mode:S.tool.mode === 'laser' || S.tool.mode === 'hand' ? (hl ? 'hl' : 'pen') : S.tool.mode, color:c});
      box.append(b);
    }
  }
  const it = activeItem(), isBoard = !!(it && it.board);
  $('bgBtn').hidden = !isBoard; if (!isBoard) S.bgOpen = false;
  $('bgPicker').hidden = !S.bgOpen || !S.pen;
  $('bgBtn').setAttribute('aria-expanded', S.bgOpen);
  for (const o of $('bgPicker').children) o.setAttribute('aria-pressed', isBoard && o.dataset.id === it.bg);
}
function newBoard() {
  if (!S.host) return;
  if (S.mode !== 'single') exitCompare();
  if (S.grid) closeGrid();
  const maxSeq = S.photos.reduce((m, p) => Math.max(m, p.seq || 0), 0);
  const b = {id:newBoardId(), bg:defaultBg(S.host.sid), at:Date.now(), seq:maxSeq + 1, board:true};
  S.photos.splice(S.idx + 1, 0, b); saveOrder();   // right after the current item
  saveMyBoards(); S.sync.reordered();
  S.add = false; S.addDismissed = true; S.blank = false;   // a board needs no phone: uncover it
  showIdx(S.photos.indexOf(b));
  setPen(true);
}
function setBoardBg(id) {
  const it = activeItem(); if (!it || !it.board) return;
  const was = bgInfo(it.bg).dark, now = bgInfo(id).dark;
  if (was !== now) {   // dark ↔ light: same slot, other palette (ink, undo and redo)
    const from = was ? DARK_PENS : LIGHT_PENS, to = now ? DARK_PENS : LIGHT_PENS;
    S.store.remap(it.id, from, to);
    const k = from.indexOf(S.penColor); if (k >= 0) { S.penColor = to[k]; savePen(); }
  }
  it.bg = id; S.store.touch(); S.sync.flush(); S.bgOpen = false; rememberBg(S.host.sid, id); saveMyBoards();
  for (const p of S.panes) if (p.wanted === it.id) setPane(p, it.id);
  renderAll();
}

/* ---------- pen bar: dock edge + collapse ---------- */
const phoneMQ = matchMedia('(max-width:600px)'); phoneMQ.addEventListener('change', () => { if (S.host) renderAll(); });   // held upright
const dockOf = () => phoneMQ.matches ? (!simple() && S.dock === 'bottom' ? 'bottom' : 'top') : simple() ? 'left' : S.dock, collOf = () => !simple() && S.collapsed;   // Simple: fixed left, never collapsed
function renderPenbar() {
  const bar = $('penbar'), id = S.active && S.active.id;
  bar.dataset.dock = dockOf(); bar.classList.toggle('collapsed', collOf());
  for (const d of ['left', 'right', 'top', 'bottom']) document.body.classList.toggle('dock-' + d, S.pen && dockOf() === d);
  document.body.classList.toggle('pen-collapsed', S.pen && collOf());
  const pc = $('penCollapse');
  pc.setAttribute('aria-label', collOf() ? 'Expand pen bar' : 'Collapse pen bar'); pc.setAttribute('aria-expanded', !collOf());
  pc.title = collOf() ? 'Expand' : 'Collapse';
  const src = (SHAPES.includes(S.tool.mode) ? document.querySelector(`#shapeMenu [data-shape=${S.tool.mode}]`) : $({hand:'toolHand', pen:'toolPen', hl:'toolHl', laser:'toolLaser', text:'toolText'}[S.tool.mode])).querySelector('svg');
  const slot = pc.querySelector('.pc-tool'); if (slot.dataset.mode !== S.tool.mode) { slot.dataset.mode = S.tool.mode; slot.textContent = ''; slot.append(src.cloneNode(true)); }
  const dot = pc.querySelector('.pc-dot'); dot.hidden = !inkOn(); dot.style.background = S.tool.color;
  $('dockBtn').setAttribute('aria-expanded', S.dockOpen); $('dockMenu').hidden = !S.dockOpen || !S.pen || collOf();
  $('dockMenu').dataset.dock = dockOf();
  for (const b of document.querySelectorAll('#dockMenu [data-dock]')) b.setAttribute('aria-pressed', b.dataset.dock === dockOf());
  $('undoBtn').disabled = !(id && S.store.canUndo(id)); $('redoBtn').disabled = !(id && S.store.canRedo(id));
  fitPenbar();
}

/* ---------- scroll wheel preference (Settings) ---------- */
const LS_WHEEL = 'cast.wheel';
S.wheel = (() => { try { const v = localStorage.getItem(LS_WHEEL); return ['auto', 'zoom', 'pan'].includes(v) ? v : 'auto'; } catch { return 'auto'; } })();
function renderWheel() { for (const b of document.querySelectorAll('#wheelOpts [data-wheel]')) b.setAttribute('aria-pressed', b.dataset.wheel === S.wheel); }
for (const b of document.querySelectorAll('#wheelOpts [data-wheel]')) b.onclick = () => { S.wheel = b.dataset.wheel; try { localStorage.setItem(LS_WHEEL, S.wheel); } catch {} renderWheel(); };
renderWheel();

/* Space held = temporary Hand while a pen tool is active */
addEventListener('keydown', e => {
  if (e.code !== 'Space' || e.repeat || !S.host || activityOpen() || (e.target.closest && e.target.closest('input, textarea, select, button'))) return;
  e.preventDefault(); input.space = true; document.body.classList.add('space-hand');
});
addEventListener('keyup', e => { if (e.code === 'Space') { input.space = false; document.body.classList.remove('space-hand'); } });
addEventListener('blur', () => { input.space = false; document.body.classList.remove('space-hand'); });

/* ---------- grid view ---------- */
const gridActs = {
  open(id) {
    closeGrid();
    if (S.mode !== 'single') exitCompare();
    showIdx(posOf(id));
  },
  toggle(id) { S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); renderAll(); },
  del(id) { deleteItems([id]); },
};
function renderGridView() {
  $('grid').hidden = !S.grid;
  if (!S.grid) { if (S.tiles.size) { $('gridList').textContent = ''; S.tiles.clear(); } return; }   // closed: give the memory of its canvases back
  const cur = S.mode === 'compare' ? S.active && S.active.wanted : S.photos[S.idx] && S.photos[S.idx].id;
  renderGrid($('gridList'), {items:S.photos, cur, sel:S.sel, selMode:S.selMode, host:S.host, store:S.store, nameOf:photoName}, gridActs, S.tiles);
  const n = S.sel.size;
  $('gridTitle').textContent = n ? `${n} selected` : `All items (${S.photos.length})`;
  $('gridSelect').setAttribute('aria-pressed', S.selMode);
  $('gridCompare').hidden = n !== 2;
  $('gridDelete').hidden = !n; $('gridDelete').textContent = n > 1 ? `Delete ${n}` : 'Delete';
  $('gridHint').textContent = S.selMode ? 'Tap items to select them.' : 'Drag to reorder. Shift- or ⌘-click to select.';
}
function openGrid() {
  if (!S.photos.length) return;
  if (S.mode === 'pick') exitCompare();
  if (S.pen) { S.gridTool = S.keepTool ? S.tool.mode : null; S.pen = false; S.tool.mode = 'hand'; applyTool(); }
  S.grid = true; S.panel = null; S.add = false; S.sel.clear(); S.selMode = false;
  renderAll(); wake();
  const c = S.tiles.get(S.photos[S.idx] && S.photos[S.idx].id); if (c) { c.scrollIntoView({block:'nearest'}); c.focus({preventScroll:true}); }
}
function closeGrid() {
  if (S.gridTool) { S.pen = true; S.tool.mode = S.gridTool; S.gridTool = null; applyTool(); }   // kept while the grid was open
  S.grid = false; S.sel.clear(); S.selMode = false; renderAll(); }
function toggleGrid() { S.grid ? closeGrid() : openGrid(); }
async function deleteItems(ids) {
  ids = ids.filter(id => itemOf(id)); if (!ids.length || penOnly(ids.map(itemOf))) return;
  const one = ids.length === 1, it = itemOf(ids[0]);
  const title = one ? (it.board ? 'Delete this board?' : 'Delete this photo?') : `Delete ${ids.length} items?`;
  if (!await ask(title, 'Photos are removed from the session for everyone. Drawings on them are lost.', 'Delete')) return;
  let failed = 0;
  for (const id of ids) {
    const x = itemOf(id); if (!x) continue;
    if (x.board) { removePhoto(id); continue; }
    try { await S.host.remove(id); removePhoto(id); } catch { failed++; }
  }
  if (failed) toast(`Couldn’t delete ${plural(failed, 'photo')}.`);
  renderAll();
}
function compareSelected() {
  const [a, b] = [...S.sel]; if (!b) return;
  closeGrid();
  if (S.mode !== 'single') exitCompare();
  S.pick = [a, b]; enterCompare();
}
$('gridBtn').onclick = toggleGrid;
$('gridDone').onclick = closeGrid;
$('gridSelect').onclick = () => { S.selMode = !S.selMode; if (!S.selMode) S.sel.clear(); renderAll(); };
$('gridCompare').onclick = compareSelected;
$('gridDelete').onclick = () => deleteItems([...S.sel]);
reorderable($('gridList'), {item:'.tile', id:el => el.dataset.id, axis:'xy', scroller:$('gridList'), onMove:moveItem});
reorderable($('strip'), {item:'.thumb', id:el => el.dataset.id, axis:'x', enabled:() => S.mode !== 'pick', onMove:moveItem});

/* ---------- guide ---------- */
const LS_GUIDE = 'cast.guide';
let guideBuilt = '';
function setGuide(open) {
  if (open && guideBuilt !== S.ui) { buildGuide($('guideBody'), KEYS, S.ui); guideBuilt = S.ui; }
  $('guide').hidden = !open;
  $('guideBtn').setAttribute('aria-pressed', open);
  document.body.classList.toggle('guide-on', open);
  try { localStorage.setItem(LS_GUIDE, open ? 'open' : 'closed'); } catch {}
  for (const p of S.panes) p.layout();
}
const toggleGuide = () => setGuide($('guide').hidden);
$('guideBtn').onclick = toggleGuide;
$('guideClose').onclick = () => setGuide(false);
function initGuide() {   // never opens by itself: only reopens if the teacher left it open
  let v = null; try { v = localStorage.getItem(LS_GUIDE); } catch {}
  if (v === 'open') setGuide(true); else { $('guide').hidden = true; document.body.classList.remove('guide-on'); $('guideBtn').setAttribute('aria-pressed', false); }
}

/* ---------- v1.1 layout: header and bottom area are reserved rows; the stage fills the space between ---------- */
const LS_STRIP = 'cast.strip';
S.stripOff = (() => { try { return localStorage.getItem(LS_STRIP) === 'hidden'; } catch { return false; } })();
$('stripToggle').onclick = () => { S.stripOff = !S.stripOff; lsSet(LS_STRIP, S.stripOff ? 'hidden' : 'shown'); renderButtons(); };
function measureBars() {
  const app = $('app'), th = $('top').offsetHeight, bh = $('bottom').offsetHeight;
  app.style.setProperty('--top-h', th + 'px'); app.style.setProperty('--bot-h', bh + 'px'); document.documentElement.style.setProperty('--bot-h', bh + 'px');   // the toast is outside #app
  fitPenbar();
}
new ResizeObserver(measureBars).observe($('top'));
new ResizeObserver(measureBars).observe($('bottom'));
/* pen bar: two columns (left / right) or two rows (top / bottom) when one doesn't fit the stage */
let fitRaf = 0;
function fitPenbar() {
  if (fitRaf) return;
  fitRaf = requestAnimationFrame(() => {
    fitRaf = 0;
    const bar = $('penbar'), app = $('app'); if (bar.hidden) return;
    bar.classList.remove('wrap2');
    const side = bar.dataset.dock === 'left' || bar.dataset.dock === 'right';
    if (!bar.classList.contains('collapsed') && (side ? bar.scrollHeight > bar.clientHeight + 1 : bar.scrollWidth > bar.clientWidth + 1)) bar.classList.add('wrap2');
    app.style.setProperty('--pb-w', bar.offsetWidth + 'px'); app.style.setProperty('--pb-h', bar.offsetHeight + 'px');
  });
}
new ResizeObserver(fitPenbar).observe($('penbar'));
addEventListener('resize', fitPenbar);

/* ---------- Simple / Advanced ---------- */
function setUi(m) {
  S.ui = m === 'advanced' ? 'advanced' : 'simple'; lsSet(LS_MODE, S.ui);
  document.body.classList.toggle('mode-simple', simple());
  if (simple()) S.dockOpen = S.shapeOpen = false;
  if (!$('guide').hidden) setGuide(true);   // rebuild for this mode
  renderAll(); for (const p of S.panes) p.layout();
}
for (const b of document.querySelectorAll('[data-ui]')) b.onclick = () => setUi(b.dataset.ui);
const fromMore = fn => () => { S.panel = null; renderAll(); fn(); };
$('moreBtn').onclick = () => setPanel('more');
$('mAdd').onclick = fromMore(() => { if (!addVisible()) toggleAdd(); });
$('mImage').onclick = fromMore(() => $('imgInput').click());
$('mDevices').onclick = () => setPanel('drawer');
$('mGrid').onclick = fromMore(openGrid);
$('mCompare').onclick = fromMore(startCompare);
$('mZip').onclick = fromMore(openSave);
$('mLesson').onclick = fromMore(() => $('lessonInput').click());
$('lessonInput').onchange = e => { addImages(e.target.files); e.target.value = ''; };
$('showBtn').onclick = showOnMain;
$('penChip').onclick = aboutPen;
$('mMain').onclick = fromMore(claimMain);
$('modeUpload').onclick = () => { if (S.active) S.active.notes.finish(); if (adding) toast('Wait until everything is added.'); else location.href = '/c'; };
$('saveChip').onclick = () => openSave();
$('mGuide').onclick = fromMore(() => setGuide(true));
$('mWatch').onclick = fromMore(openWatch);
$('mSettings').onclick = () => setPanel('menu');
$('mEnd').onclick = fromMore(openEnd);

/* ---------- let class watch (v1.7): students see this screen on their own devices, /v ---------- */
const driving = () => S.watch.on && S.watch.by === SCREEN_ID;
function setWatchState(w) {
  S.watch = w && w.on ? {...w} : {on:false, n:0};
  caster.set(driving()); renderWatch();
}
function renderWatch() {
  const w = S.watch, mine = driving();
  $('watchChip').hidden = !w.on; $('watchN').textContent = `${w.n || 0} watching`;
  $('mWatch').textContent = w.on ? 'Class is watching…' : 'Let class watch…';
  if (!w.on) { $('watchQr').textContent = ''; $('watchQr').dataset.k = ''; if ($('watchDlg').open) $('watchDlg').close(); return; }
  if ($('watchQr').dataset.k !== w.key) { $('watchQr').dataset.k = w.key; $('watchQr').textContent = ''; $('watchQr').append(qrSvg(watchUrl(S.host.sid, w.key), 'QR code to watch this screen')); }
  $('watchCode').textContent = fmtCode(w.code); $('watchCode').setAttribute('aria-label', `Watch code ${w.code.split('').join(' ')}`);
  $('watchUrl').textContent = `${location.host}/v`;
  $('watchCount').textContent = `${w.n || 0} watching`;
  $('watchOther').hidden = $('watchTake').hidden = mine;
}
async function postWatch(body) {
  const host = S.host; if (!host) return false;
  try { const w = await host.post('/watch', body); if (S.host === host) setWatchState(w); return true; }
  catch { toast('Couldn’t change watching. Check the connection.'); return false; }
}
async function openWatch() {
  if (!S.watch.on && !await postWatch({on:true, by:SCREEN_ID})) return;
  if (S.watch.on && !$('watchDlg').open && !document.querySelector('dialog[open]')) $('watchDlg').showModal();
}
$('watchChip').onclick = openWatch;
$('watchDone').onclick = () => $('watchDlg').close();
$('watchTake').onclick = () => postWatch({on:true, by:SCREEN_ID});
$('watchStop').onclick = async () => { if (await postWatch({on:false})) toast('Watching stopped'); };

/* ---------- images from the computer: drop, paste, file picker ---------- */
const uploading = new Map();   // capture id → blob on its way up; the server's echo can arrive before the answer
const seedPhoto = (id, cid) => { const b = uploading.get(cid); if (b && S.host) S.host.seed(id, b); };
const hostUpload = async j => { uploading.set(j.cid, j.blob); try { const p = await hostSend(j); if (p) seedPhoto(p.id, j.cid); return p; } finally { uploading.delete(j.cid); } };
const UP_GAP = 320; let lastUp = 0;   // the server takes one picture per 300 ms from here: waiting costs less than sending it twice
const hostSend = async (j) => {
  for (let tries = 0; ; tries++) {
    const early = lastUp + UP_GAP - Date.now(); if (early > 0) await pause(early);
    const r = await timed(sendTime(j.blob.size), signal => fetch(api(S.host.sid) + '/photos', {signal, method:'POST', body:j.blob, headers:{...S.host.hdr, 'Content-Type':'image/jpeg', 'X-Capture-Id':j.cid, 'X-Width':String(j.w), 'X-Height':String(j.h), ...(j.quiet ? {'X-Quiet':'1'} : {})}}));
    if (r.status === 429 && tries < 24) { await pause(UP_GAP); continue; }
    lastUp = Date.now();
    let body = null; try { body = await r.json(); } catch {}
    if (!r.ok) throw new HttpError(r.status, body);
    return body && body.photo;
  }
};
/* same capture id on a retry: the server never stores a picture twice */
const uploadRetry = async j => {
  const host = S.host;
  for (let tries = 0; ; tries++) {
    if (!host || S.host !== host) throw new Error('left');
    try { return await hostUpload(j); }
    catch (e) { if (S.host !== host || tries >= 2 || (e instanceof HttpError && e.status < 500)) throw e; await pause(1500); }
  }
};
const pause = ms => new Promise(ok => setTimeout(ok, ms));
const short = n => { n = String(n || 'file'); return n.length > 32 ? n.slice(0, 29) + '…' : n; };
let adding = false; const addQueue = [];
/* Adding from the computer needs no phone: don't leave "Add a device" over the picture. */
const uncover = () => { S.add = false; S.addDismissed = true; renderAll(); };
let pdfHold = false, pdfStop = false;   // hold: page 1 is up, later pages must not take over the screen

const roomLeft = () => MAX_PHOTOS - S.photos.filter(p => !p.board).length - S.inbox.length;
/* Which pages? Only asked when the PDF is over the page limit or the session's free space. */
function askPages(name, total, max) {
  const d = $('pdfDlg'), inp = $('pdfPages'), err = $('pdfErr');
  $('pdfText').textContent = `${short(name)} has ${total} pages. You can add up to ${max} now.`;
  inp.value = max > 1 ? `1-${max}` : '1'; err.hidden = true;
  return new Promise(res => {
    const done = v => { $('pdfForm').onsubmit = $('pdfNo').onclick = d.onclose = null; if (d.open) d.close(); res(v); };
    $('pdfForm').onsubmit = e => {
      e.preventDefault();
      const list = parsePages(inp.value, total);
      if (list && list.length <= max) return done(list);
      err.textContent = list ? `That’s ${list.length} pages. Up to ${max}.` : `Use page numbers from 1 to ${total}, e.g. 1-5, 8`;
      err.hidden = false;
    };
    $('pdfNo').onclick = () => done(null); d.onclose = () => done(null);
    d.showModal(); inp.select();
  });
}
/* A PDF from the teacher's phone: claim it (only one screen converts), fetch it, add its pages like any PDF.
   Page ids come from the PDF's id, so starting over after a reload never adds a page twice. */
/* Which screen converts? The first to claim, so each waits its turn: computers before tablets and phones (often slower, and not
   where the teacher is looking), a visible window before a hidden one, the computer used last before an idle one. */
const TOUCH = /iPad|iPhone|Android/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);   // an iPad says it is a Mac
const TOUCH_WAIT = 5000;
let lastUse = Date.now();
for (const t of ['pointerdown', 'keydown', 'wheel']) addEventListener(t, () => { lastUse = Date.now(); used(); if (t !== 'wheel') stayAwake(); }, {capture:true, passive:true});
function claimWait() {
  if (TOUCH) return TOUCH_WAIT;
  const idle = Math.max(0, Date.now() - lastUse) / 60e3;   // minutes
  return Math.min(800, 100 * Math.log2(1 + idle)) + (document.hidden ? 1000 : 0);   // a lone idle computer loses under a second
}
const phoneJobs = new Map();   // id → {pdf, state:'wait' | 'work', gone, t}
function phonePdf(pdf) {
  const j = phoneJobs.get(pdf.id); if (j) return;
  phoneJobs.set(pdf.id, {pdf, state:'wait', gone:false, at:performance.now(), t:setTimeout(() => queuePhonePdf(pdf.id), claimWait())});
}
function queuePhonePdf(id) { const j = phoneJobs.get(id); if (j && S.host) addImages([{phone:j}]); }
function pdfGone(id) { const j = phoneJobs.get(id); if (!j) return; j.gone = true; clearTimeout(j.t); if (j.state === 'wait') phoneJobs.delete(id); else if ($('pdfDlg').open) $('pdfDlg').close(); }
function dropPhoneJobs() { for (const j of phoneJobs.values()) { j.gone = true; clearTimeout(j.t); } phoneJobs.clear(); }
async function addPhonePdf(j) {
  const host = S.host, id = j.pdf.id, path = `/pdfs/${id}`;
  if (j.gone || !host || phoneJobs.get(id) !== j) return;
  const again = ms => { if (S.host === host && !j.gone) { j.state = 'wait'; j.t = setTimeout(() => queuePhonePdf(id), ms); } };
  try { await host.post(path, {action:'claim', by:SCREEN_ID, v:APP_VERSION}); }
  catch (e) {
    if (e instanceof HttpError && [404, 410].includes(e.status)) return void phoneJobs.delete(id);
    if (e.status !== 409) return again(3000);
    if (!j.told && !j.gone) { j.told = true; toast('PDF is being added on another screen', 4000); }
    return again(22e3 + (TOUCH ? TOUCH_WAIT : 0));   // taken: look again in case that screen closes
  }
  j.state = 'work';
  const beat = () => { if (S.host === host && S.conn) S.conn.send({t:'pdf-beat', by:SCREEN_ID, id}); };
  const bt = setInterval(beat, 5000);
  let end = null;
  try {
    let blob = null;
    for (let n = 0; !blob && n < 4 && !j.gone; n++) {
      const r = await fetch(api(host.sid) + path, {headers:host.hdr, cache:'no-store'}).catch(() => null);
      if (r && r.ok) blob = await r.blob().catch(() => null); else if (r && [404, 410].includes(r.status)) return;
      if (!blob) await pause(1000 * (n + 1));
    }
    end = !blob ? 'failed' : await addPdf(new File([blob], j.pdf.name), {id, at:j.at, gone:() => j.gone});
    if (!blob) toast(`Couldn’t get ${short(j.pdf.name)} from the phone. Send it again.`, 5000);
  } finally {
    clearInterval(bt); phoneJobs.delete(id);
    if (end && !j.gone && S.host === host) for (let n = 0; n < 4; n++) {
      try { await host.post(path, {action:'end', by:SCREEN_ID, state:end}); break; } catch (e) { if (e instanceof HttpError && e.status < 500) break; await pause(1000 * (n + 1)); }
    }
  }
}
/* → 'done' | 'failed' | 'cancelled', or null when this screen left the session */
async function addPdf(file, from = null) {
  const host = S.host, name = short(file.name), gone = () => !!from && from.gone();
  const say = async msg => { toast(msg, 4000); await pause(1200); };
  let t0 = from ? from.at : performance.now();
  toast(`Opening ${name}…`, 0);
  if (TOUCH) pdfTip(host.sid);
  let pdf;
  try { pdf = await openPdf(file); }
  catch (e) { await say(e && e.name === 'PasswordException' ? `${name} is password-protected` : `Can’t open ${name}`); return 'failed'; }
  let done = 0;
  try {
    $('toast').hidden = true;
    const room = roomLeft(), max = Math.min(PDF_MAX_PAGES, room);
    if (max < 1) { await say(`The session is full (${MAX_PHOTOS} photos)`); return 'failed'; }
    let list = Array.from({length:pdf.pages}, (_, i) => i + 1);
    if (pdf.pages > max) { list = await askPages(file.name, pdf.pages, max); t0 = performance.now(); }
    if (!list || gone()) return S.host === host ? 'cancelled' : null;
    pdfStop = false; $('pdfBar').hidden = false;
    const draw = n => { const p = pdf.render(n); p.catch(() => {}); return p; };
    let next = draw(list[0]);
    for (let i = 0; i < list.length; i++) {
      if (pdfStop || gone() || S.host !== host) break;
      const n = list[i];
      $('pdfBarText').textContent = `Adding PDF… page ${done + 1} of ${list.length}`;
      let photo;
      try {
        const j = {...await next, cid:from ? `${from.id}-p${n}` : uuid(), quiet:done > 0};
        if (i + 1 < list.length) next = draw(list[i + 1]);   // draw the next page while this one uploads
        if (pdfStop || gone() || S.host !== host) break;
        photo = await uploadRetry(j);
      } catch (e) {
        if (S.host !== host) break;
        const err = e && e.body && e.body.error;
        await say(err === 'full' ? `The session is full (${MAX_PHOTOS} photos). Stopped at page ${n}.` : `Stopped at page ${n}: couldn’t add it`);
        return 'failed';
      }
      if (S.host !== host) break;
      if (photo) { if (!done) uncover(); onMsg({t:'photo', photo, mine:true}); }
      pdfHold = true; done++;
    }
    if (S.host !== host) return null;
    const cut = pdfStop || (gone() && done < list.length);
    toast(cut ? `Stopped. ${plural(done, 'page')} added.` : `Added ${plural(done, 'page')} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    return cut ? 'cancelled' : 'done';
  } finally { pdfHold = false; $('pdfBar').hidden = true; pdf.close(); }
}
/* A lesson file: its pages go after what is already here, marks and hidden states included */
async function openLesson(file) {
  const host = S.host, store = S.store, empty = !S.photos.length, name = short(file.name);
  const say = async msg => { toast(msg, 5000); await pause(1200); };
  if (S.second) return say('Open lessons on the main screen.');
  toast(`Opening ${name}…`, 0);
  let l;
  try { l = await readLesson(file); }
  catch (e) { return say({'not-lesson':`${name} is not a Cast lesson`, newer:`${name} was made with a newer Cast. Reload this page and try again.`}[e.message] || `${name} is damaged and can’t be opened`); }
  const need = l.items.filter(i => i.blob).length, room = roomLeft();
  if (need > room) return say(`This lesson has ${plural(need, 'photo')}, but there is room for ${Math.max(0, room)}. Nothing was added.`);
  $('toast').hidden = true; pdfStop = false; $('pdfBar').hidden = false; pdfHold = true;
  let done = 0, bad = 0, failed = false;
  try {
    for (const it of l.items) {
      if (pdfStop || S.host !== host) break;
      $('pdfBarText').textContent = `Opening lesson… ${done + bad + 1} of ${l.items.length}`;
      let id;
      if (it.bg) {
        id = newBoardId(); store.put(id, it);
        S.photos.push({id, bg:it.bg, at:Date.now(), seq:S.photos.reduce((m, p) => Math.max(m, p.seq || 0), 0) + 1, board:true});
        saveOrder(); saveMyBoards(); S.sync.reordered();
      } else {
        let size; try { size = await measure(it.blob); } catch { bad++; continue; }
        const j = {blob:it.blob, ...size, cid:uuid(), quiet:true}; let photo;
        try { photo = await uploadRetry(j); } catch { failed = true; break; }
        if (S.host !== host) return;
        id = photo.id; store.put(id, it); onMsg({t:'photo', photo, mine:true}); repaint(id);
        for (const p of S.panes) if (p.id === id && p.r !== store.rotation(id)) p.setRotation(store.rotation(id));   // already on screen: the echo was faster
      }
      if (!done++) { uncover(); if (S.mode === 'single' && !marking() && !S.blank && !S.grid) showIdx(posOf(id)); }
      renderAll();
    }
    if (S.host !== host) return;
    const all = done === l.items.length;
    if (all && empty && S.photos.length === done) store.savedAs(l.name || cleanName(file.name.replace(/\.[^.]+$/, '')), store.ver);   // just what the file holds
    else if (empty && l.name) store.savedAs(l.name, -1);
    renderButtons();
    toast(failed ? `Stopped after ${plural(done, 'slide')}: check the connection` : pdfStop ? `Stopped. ${plural(done, 'slide')} added.` : `Opened ${plural(done, 'slide')}` + (bad ? `. ${bad} could not be read.` : ''), failed || bad ? 5000 : undefined);
  } finally { pdfHold = false; $('pdfBar').hidden = true; }
}
/* An iPad or phone is turning a PDF into pictures: say once per session that complex ones may not work here */
let tipDone = '';
function pdfTip(sid) {
  let seen = null; try { seen = localStorage.getItem(LS_PDFTIP); } catch {}
  if (seen === sid || tipDone === sid) return;
  $('pdfTip').hidden = false;
  $('pdfTipOk').onclick = () => { $('pdfTip').hidden = true; tipDone = sid; lsSet(LS_PDFTIP, sid); };
}
$('updGo').onclick = () => location.reload();
$('updNo').onclick = () => { $('updBar').hidden = true; };
$('pdfStop').onclick = () => { pdfStop = true; $('pdfBarText').textContent = 'Stopping…'; };
async function addImages(files) {
  files = [...files]; if (!S.host || !files.length) return;
  addQueue.push(...files); if (adding) return;
  adding = true;
  let done = 0;
  try {
    while (addQueue.length) {
      const f = addQueue.shift();
      if (f.phone) { await addPhonePdf(f.phone); continue; }
      if (isPdfFile(f)) { await addPdf(f); continue; }
      if (isLessonFile(f)) { await openLesson(f); continue; }
      const total = done + addQueue.length + 1;
      if (total > 1) toast(`Adding ${total} images… ${done + 1} / ${total}`, 0);
      if (!isImageFile(f)) { toast(`Can’t open ${short(f.name)}`); await pause(1200); continue; }
      let j; try { j = await fileToJpeg(f); } catch { toast(`Can’t open ${short(f.name)}`); await pause(1200); continue; }
      j.cid = uuid();
      try {
        const photo = await uploadRetry(j);
        if (photo && S.host) { uncover(); onMsg({t:'photo', photo, mine:true}); }   // shows now, like a teacher-phone photo (the WS echo is deduped)
        done++;
      } catch (e) {
        if (!S.host) { addQueue.length = 0; break; }
        const err = e && e.body && e.body.error;
        toast(err === 'full' ? 'The session is full (120 photos)' : err === 'too-large' ? `${short(f.name)} is too large` : `Couldn’t add ${short(f.name)}`);
        if (err === 'full') { addQueue.length = 0; break; }
        await pause(1200);
      }
    }
    if (done > 1) toast(`Added ${done} images`);
    else if (done === 1 && $('toast').textContent.startsWith('Adding')) $('toast').hidden = true;
  } finally { adding = false; }
}
if (/Mac/.test(navigator.platform)) $('imgBtn').title = $('imgBtn').title.replace('Ctrl+V', '⌘V');
$('imgBtn').onclick = () => $('imgInput').click();
$('imgInput').onchange = e => { addImages(e.target.files); e.target.value = ''; };
let dragN = 0;
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
const canAdd = () => S.host && !$('app').hidden && !activityOpen() && !document.querySelector('dialog[open]');
addEventListener('dragenter', e => { if (!hasFiles(e) || !canAdd()) return; e.preventDefault(); dragN++; $('dropZone').hidden = false; });
addEventListener('dragover', e => { if (!hasFiles(e) || !canAdd()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragN <= 0) { dragN = 0; $('dropZone').hidden = true; } });
addEventListener('drop', e => {
  dragN = 0; $('dropZone').hidden = true;
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (canAdd()) addImages(e.dataTransfer.files);
});
addEventListener('paste', e => {
  if (!canAdd() || (e.target.closest && e.target.closest('input, textarea'))) return;
  const files = [...(e.clipboardData ? e.clipboardData.items : [])].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault(); addImages(files);
});

/* ---------- wiring ---------- */
$('prevBtn').onclick = () => step(-1);
$('nextBtn').onclick = () => step(1);
$('addBtn').onclick = toggleAdd;
$('addClose').onclick = toggleAdd;
for (const b of document.querySelectorAll('[data-act=add]')) b.onclick = toggleAdd;
$('inboxBtn').onclick = () => setPanel('inbox');
$('inboxClose').onclick = () => setPanel('inbox');
$('drawerClose').onclick = () => setPanel('drawer');
$('signoutMenu').onclick = doSignOut;
$('activityBtn').onclick = () => { openActivity(); S.panel = null; try { renderAll(); } catch (e) { console.warn('renderAll', e); } $('menu').hidden = true; };   // also used on the Start screen (no session)
$('activityLink').onclick = () => { setAcct(false); openActivity(); };
/* Start screen: Settings (same panel, session-only items hidden) and Guide */
$('gateSettings').onclick = () => { setAcct(false); S.panel = S.panel === 'menu' ? null : 'menu'; if (S.panel) loadTrusted(); renderAll(); };
$('gateGuide').onclick = () => { setAcct(false); setGuide($('guide').hidden); };
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !$('app').hidden || activityOpen() || document.querySelector('dialog[open]')) return;
  if (S.panel) { S.panel = null; renderAll(); } else if (!$('guide').hidden) setGuide(false);
});
initActivity();
$('blankBtn').onclick = toggleBlank;
$('blank').onclick = () => wake();
$('rotBtn').onclick = () => rotate();
$('fsBtn').onclick = () => toggleFullscreen();
$('viewBtn').onclick = () => { S.viewOpen = !S.viewOpen; renderButtons(); };
$('toolHand').onclick = () => setTool({mode:'hand'});
$('penBtn').onclick = () => setPen(!inkOn());
$('penDone').onclick = () => setPen(false);
document.addEventListener('pointerdown', e => { if (S.viewOpen && !e.target.closest('#viewPop, #viewBtn')) { S.viewOpen = false; renderButtons(); } });
$('cmpBtn').onclick = startCompare;
$('pickCancel').onclick = exitCompare;
$('endBtn').onclick = openEnd;
$('boardBtn').onclick = newBoard;
$('bgBtn').onclick = () => { S.bgOpen = !S.bgOpen; renderButtons(); };
for (const b of BOARD_BGS) {
  const o = document.createElement('button'); o.type = 'button'; o.className = 'bg-opt'; o.dataset.id = b.id;
  o.setAttribute('aria-label', `Board background: ${b.label}`);
  const sw = document.createElement('canvas'); sw.width = 48; sw.height = 27; drawBg(sw.getContext('2d'), b.id, 48, 27);
  o.append(sw, document.createTextNode(b.label));
  o.onclick = () => setBoardBg(b.id);
  $('bgPicker').append(o);
}
$('toolPen').onclick = () => setTool({mode:'pen'});
$('toolHl').onclick = () => setTool({mode:'hl'});
$('toolText').onclick = () => setTool({mode:'text'});
$('marksBtn').onclick = toggleMarks;
$('penbar').addEventListener('mousedown', e => { if (S.active && S.active.notes.editing) e.preventDefault(); });   // a colour or Undo must not take the caret away first
$('toolLaser').onclick = () => setTool({mode:'laser'});
$('shapesBtn').onclick = () => { S.shapeOpen = !S.shapeOpen; renderButtons(); };
for (const b of document.querySelectorAll('#shapeMenu [data-shape]')) b.onclick = () => { S.lastShape = b.dataset.shape; setTool({mode:b.dataset.shape}); };
$('sizeBtn').onclick = () => { S.tool.size = {S:'M', M:'L', L:'S'}[S.tool.size]; savePen(); applyTool(); renderButtons(); };
document.addEventListener('pointerdown', e => { if (S.shapeOpen && !e.target.closest('#shapeMenu, #shapesBtn')) { S.shapeOpen = false; renderButtons(); } });
/* a tool key: opens the pen bar with that tool (photos and boards) */
function pickTool(mode) {
  if (!S.photos.length || S.grid) return;
  if (SHAPES.includes(mode)) S.lastShape = mode;
  if (S.pen) return setTool({mode});
  S.lastInk = mode; setPen(true);
}
$('undoBtn').onclick = undo;
$('redoBtn').onclick = redo;
$('penCollapse').onclick = () => { S.collapsed = !S.collapsed; S.dockOpen = false; savePenbar(); renderButtons(); };
$('dockBtn').onclick = () => { S.dockOpen = !S.dockOpen; renderButtons(); };
for (const b of document.querySelectorAll('#dockMenu [data-dock]')) b.onclick = () => { S.dock = b.dataset.dock; S.dockOpen = false; savePenbar(); renderButtons(); };
document.addEventListener('pointerdown', e => { if (S.dockOpen && !e.target.closest('#dockMenu, #dockBtn')) { S.dockOpen = false; renderButtons(); } });
$('clearBtn').onclick = clearInk;
$('newPill').onclick = () => {
  const ids = S.photos.filter(p => S.unseen.has(p.id)); S.unseen.clear();
  if (S.mode === 'pick') exitCompare();
  if (ids.length) { S.add = false; showIdx(S.photos.indexOf(ids[ids.length - 1])); } else renderAll();
};

/* Key bindings — also the source of the Guide's shortcut table. */
const curId = () => (S.mode === 'compare' ? S.active && S.active.wanted : S.photos[S.idx] && S.photos[S.idx].id);
function nudge(d) { const id = curId(), i = posOf(id); if (i >= 0) moveItem(id, i + d); }
function escape() {   // top-most first: popovers → panels → Guide → full-screen views → tools
  if (S.viewOpen || S.dockOpen || S.shapeOpen || S.bgOpen) { S.viewOpen = S.dockOpen = S.shapeOpen = S.bgOpen = false; renderButtons(); }
  else if (S.panel) { S.panel = null; renderAll(); }
  else if (!$('guide').hidden) setGuide(false);
  else if (S.grid) closeGrid();
  else if (S.mode !== 'single') exitCompare();
  else if (S.add && addVisible()) toggleAdd();
  else if (S.active && S.active.notes.sel) S.active.notes.close();
  else if (inkOn()) setTool({mode:'hand'});
  else if (S.pen) setPen(false);
  else if (addVisible() && S.photos.length) toggleAdd();
  else if (S.blank) toggleBlank();
}
const KEYS = [
  {keys:['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'], show:'← → PgUp PgDn', what:'Previous / next item (a presentation clicker works too)', fn:k => step(k === 'ArrowLeft' || k === 'PageUp' ? -1 : 1)},
  {keys:['Alt+ArrowLeft', 'Alt+ArrowRight'], show:'Alt+← Alt+→', what:'Move the current item earlier / later', fn:k => nudge(k.endsWith('Left') ? -1 : 1)},
  {keys:['g'], show:'G', what:'Grid view (G or Esc to go back)', fn:toggleGrid},
  {keys:['v'], show:'V', what:'Hand: move and zoom, no ink', fn:() => setTool({mode:'hand'})},
  {keys:['p'], show:'P', what:'Pen ↔ Hand', fn:() => S.photos.length && !S.grid && (inkOn() && S.tool.mode === 'pen' ? setPen(false) : (S.pen ? setTool({mode:'pen'}) : (S.lastInk = 'pen', setPen(true))))},
  {keys:['h'], show:'H', what:'Highlighter', fn:() => { if (!S.photos.length || S.grid) return; S.lastInk = 'hl'; if (!S.pen) setPen(true); else setTool({mode:'hl'}); }},
  {keys:['l'], show:'L', what:'Line (Shift: 15° steps)', fn:() => pickTool('line')},
  {keys:['a'], show:'A', what:'Arrow (Shift: 15° steps)', fn:() => pickTool('arrow')},
  {keys:['Shift+r'], show:'Shift+R', what:'Rectangle (Shift while dragging: square)', fn:() => pickTool('rect')},
  {keys:['e'], show:'E', what:'Ellipse (Shift while dragging: circle)', fn:() => pickTool('ellipse')},
  {keys:['t'], show:'T', what:'Text note (click outside or Esc finishes)', fn:() => pickTool('text')},
  {keys:['k'], show:'K', what:'Laser pointer (nothing is saved)', fn:() => pickTool('laser')},
  {keys:['Mod+z'], show:'Ctrl/⌘+Z', what:'Undo (also undoes Clear)', fn:() => undo()},
  {keys:['Mod+Shift+z', 'Mod+y'], show:'Ctrl/⌘+Shift+Z Ctrl+Y', what:'Redo', fn:() => redo()},
  {keys:['n'], show:'N', what:'New board', fn:newBoard},
  {keys:['c'], show:'C', what:'Compare two items', fn:startCompare},
  {keys:['r'], show:'R', what:'Rotate', fn:rotate},
  {keys:['0'], show:'0', what:'Fit (whole item)', fn:resetZoom},
  {keys:['w'], show:'W', what:'Fit width (top of the page)', fn:() => fitTo('width')},
  {keys:['Shift+h'], show:'Shift+H', what:'Fit height (left edge)', fn:() => fitTo('height')},
  {keys:['1'], show:'1', what:'Actual size (100%)', fn:() => fitTo('actual')},
  {keys:['+', '='], show:'+', what:'Zoom in', fn:() => S.active && S.active.zoomBy(1.25)},
  {keys:['-', '_'], show:'−', what:'Zoom out', fn:() => S.active && S.active.zoomBy(.8)},
  {keys:['Shift+ArrowLeft', 'Shift+ArrowRight', 'Shift+ArrowUp', 'Shift+ArrowDown'], show:'Shift+←→↑↓', what:'Pan when zoomed', fn:k => { const p = S.active; if (!p) return; const d = {Left:[1, 0], Right:[-1, 0], Up:[0, 1], Down:[0, -1]}[k.slice(11)]; p.panBy(d[0] * p.W * .15, d[1] * p.H * .15); }},
  {keys:['Space'], show:'Space', what:'Hold for Hand while drawing (drag to move)', fn:() => {}},
  {keys:['b', '.'], show:'B', what:'Blank screen', fn:toggleBlank},
  {keys:['f'], show:'F', what:'Full screen', fn:toggleFullscreen},
  {keys:['q'], show:'Q', what:'Add device (QR + code)', fn:toggleAdd},
  {keys:['i'], show:'I', what:'Inbox', fn:() => setPanel('inbox')},
  {keys:['d'], show:'D', what:'Devices', fn:() => setPanel('drawer')},
  {keys:['s'], show:'S', what:'Save: a lesson to open again, or pictures', fn:openSave},
  {keys:['Delete', 'Backspace'], show:'Delete', what:'Delete the selected note, or the current item (or the selection in Grid view)', fn:() => S.grid && S.sel.size ? deleteItems([...S.sel]) : !S.grid && S.active && S.active.notes.sel ? S.active.notes.remove() : deleteCurrent()},
  {keys:['?'], show:'?', what:'Guide', fn:toggleGuide},
  {keys:['Escape'], show:'Esc', what:'Close / go back', fn:escape},
];
const KEYMAP = new Map(KEYS.flatMap(b => b.keys.map(k => [k, b.fn])));

document.addEventListener('keydown', e => {
  if (!S.host || $('app').hidden || activityOpen() || document.querySelector('dialog[open]')) return;
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let name = e.shiftKey && (k === 'h' || k === 'r') ? 'Shift+' + k : e.shiftKey && k.startsWith('Arrow') ? 'Shift+' + k : k;
  if (e.metaKey || e.ctrlKey) { if (k === 'z') name = e.shiftKey ? 'Mod+Shift+z' : 'Mod+z'; else if (k === 'y') name = 'Mod+y'; else return; if (!S.pen) return; }
  else if (e.altKey) { if (k !== 'ArrowLeft' && k !== 'ArrowRight') return; name = 'Alt+' + k; }
  if (k.startsWith('Page') && (S.grid || e.target.closest('#guide, #drawer, #inboxTray, #menu, #moreMenu'))) return;   // there these keys scroll
  const fn = KEYMAP.get(name);
  if (!fn || (S.second && ['q', 'i', 'd', 'b', '.', 's', 'c'].includes(name))) return;   // for the main screen
  if (S.grid && (k === 'ArrowLeft' || k === 'ArrowRight') && !e.altKey) {   // in the grid, arrows move the outline
    e.preventDefault(); step(k === 'ArrowLeft' ? -1 : 1);
    const t = S.tiles.get(curId()); if (t) { t.focus({preventScroll:true}); t.scrollIntoView({block:'nearest'}); }
    return;
  }
  e.preventDefault(); wake(); fn(name);
});

addEventListener('resize', () => { for (const p of S.panes) p.layout(); });
addEventListener('pageshow', e => { if (e.persisted && S.host) checkAlive(); });

/* #signin=… comes back from the OAuth redirect; the v0.1 #h= host link is gone (just cleared) */
let bootMsg = '';
if (location.hash.startsWith('#signin=')) bootMsg = SIGNIN_MSG[location.hash.slice(8)] || '';
if (location.hash && !PEN_PAGE) history.replaceState(null, '', location.pathname + location.search);
boot(bootMsg);
