/* /v: a read-only viewer of the teacher's screen. In: QR (#sid.key) or the 6-digit watch code. No name, no login, no uploads.
   The server serves only the photo on screen right now; the view follows the teacher's zoom until
   the student pinches or scrolls (looking around); Follow teacher or the next page goes back. */
import {api, wsUrl} from '../shared/proto.js';
import {Alive} from '../shared/alive.js';
import {Viewer} from '../present/viewer.js';
import {bgImage, bgInfo} from '../present/boards.js';
import {drawInk} from '../present/ink.js';

const $ = id => document.getElementById(id);
const HASH_RE = /^([0-9A-HJKMNP-TV-Z]{26})\.([A-Za-z0-9_-]{43})$/;
const KEEP = 6;                    // recent pictures kept in memory, so going back a page is instant
let sess = null, ws = null, delay = 500, fails = 0, retryT = 0, alive = null, view = null, waitT = 0;
const show = s => { document.body.dataset.state = s; if (s !== 'live') document.title = 'Cast — Watch'; };
const say = (title, text) => { $('msgTitle').textContent = title; $('msgText').textContent = text; show('msg'); };

/* ---------- ink + rotation, as the Viewer expects them ---------- */
const ink = new Map(), rot = new Map();
const marks = id => [...(ink.get(id) || new Map()).values()];
const store = { get:marks, shown:marks, has:id => !!(ink.get(id) || {}).size, rotation:id => rot.get(id) || 0 };

/* ---------- pictures ---------- */
const pics = new Map();            // id → Promise<{url}>
async function fetchPic(id) {
  for (let n = 0; ; n++) {
    const s = sess, r = await fetch(`${api(s.sid)}/photos/${id}`, {headers:{Authorization:`Watch ${s.key}`}, cache:'no-store'}).catch(() => null);
    if (r && r.ok) return {url:URL.createObjectURL(await r.blob())};
    if (n >= 4 || !(view && view.items.some(i => i.id === id)) || sess !== s) throw new Error('no picture');
    await new Promise(ok => setTimeout(ok, 500 * (n + 1)));
  }
}
function pic(it) {
  if (it.bg) return bgImage(it.bg);
  let p = pics.get(it.id);
  if (p) pics.delete(it.id);       // re-insert: newest last
  else { p = fetchPic(it.id); p.catch(() => { if (pics.get(it.id) === p) pics.delete(it.id); }); }
  pics.set(it.id, p);
  for (const [id, q] of pics) { if (pics.size <= KEEP) break; if (view && view.items.some(i => i.id === id)) continue; pics.delete(id); q.then(x => URL.revokeObjectURL(x.url), () => {}); }
  return p;
}
function forgetAll() { for (const q of pics.values()) q.then(x => URL.revokeObjectURL(x.url), () => {}); pics.clear(); ink.clear(); rot.clear(); cams.clear(); setFree(false); view = null; setPanes(0); }

/* ---------- follow the teacher's zoom, or look around ---------- */
const cams = new Map();            // id → [x0, y0, x1, y1] | null (all)
let free = false, touched = 0, laserT = 0;
function setFree(on) {
  free = on; document.body.classList.toggle('free', on); $('follow').hidden = !on;
  for (const p of panes) if (on) spot(p); else follow(p, true);
}
const at = p => [p.z.toFixed(3), Math.round(p.tx), Math.round(p.ty)].join();
function follow(p, anim) { if (!p.iw) return; p.auto = true; p.showRegion(cams.get(p.id) || null, anim); p.auto = false; p.home = at(p); spot(p); }
/* This screen has another shape, so it may show much more than the teacher's part: dim the rest, so nobody loses the place. */
function spot(p) {
  const v = cams.get(p.id), now = p.view();
  if (!p.spot) { p.spot = document.createElement('div'); p.spot.className = 'spot'; p.frame.append(p.spot); }
  const area = r => (r[2] - r[0]) * (r[3] - r[1]);
  p.spot.hidden = !(v && now && !free && area([now.x0, now.y0, now.x1, now.y1]) > area(v) * 1.25);
  if (p.spot.hidden) return;
  const [a, b, c, d] = v, r = ((p.r % 360) + 360) % 360;   // rotated box → image
  const [l, t, w, h] = r === 90 ? [b, 1 - c, d - b, c - a] : r === 180 ? [1 - c, 1 - d, c - a, d - b] : r === 270 ? [1 - d, a, d - b, c - a] : [a, b, c - a, d - b];
  Object.assign(p.spot.style, {left:l * 100 + '%', top:t * 100 + '%', width:w * 100 + '%', height:h * 100 + '%'});
}
/* every change of a pane's view lands here: ours, the student's fingers, or a resize / new picture */
function onView(p) {
  if (p.auto || free) return;
  if (Date.now() - touched > 400) return follow(p);
  if (at(p) !== p.home) setFree(true);
}
for (const t of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'dblclick', 'gesturechange'])
  $('stage').addEventListener(t, e => { if (t !== 'pointermove' || e.buttons) touched = Date.now(); }, {capture:true, passive:true});
$('follow').onclick = () => { touched = 0; setFree(false); };
function onLaser(m) {
  clearTimeout(laserT);
  for (const p of panes) p.laserRemote(p.id === m.id ? m.pts : []);
  if (m.pts.length) laserT = setTimeout(() => { for (const p of panes) p.laserRemote([]); }, 5000);
}

/* ---------- panes (two while the teacher compares) ---------- */
const panes = [];
function paintMini(c, id) {
  const p = panes.find(q => q.id === id); if (!p || !p.iw) return;
  const ctx = c.getContext('2d'), odd = p.r % 180 !== 0, s = Math.min(c.width / (odd ? p.ih : p.iw), c.height / (odd ? p.iw : p.ih));
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2); ctx.rotate(p.r * Math.PI / 180); ctx.scale(s, s); ctx.translate(-p.iw / 2, -p.ih / 2);
  ctx.drawImage(p.img, 0, 0, p.iw, p.ih); drawInk(ctx, store.get(id), p.iw, p.ih, {dark:p.dark});
}
function setPanes(n) {
  while (panes.length > n) panes.pop().destroy();
  while (panes.length < n) { const el = document.createElement('div'); $('stage').append(el); panes.push(new Viewer(el, {store, paintMini, onView})); }
  $('stage').classList.toggle('compare', n > 1);
}
function showView(v) {
  clearTimeout(waitT);
  const same = !!view && !view.blank && view.items.map(i => i.id).join() === v.items.map(i => i.id).join();
  view = v;
  if (!same) { touched = 0; setFree(false); onLaser({pts:[]}); }   // a new page: everyone follows again
  if (v.blank) return show('blank');
  if (!v.items.length) return waiting();
  for (const it of v.items) rot.set(it.id, it.r);
  for (const id of ink.keys()) if (!v.items.some(i => i.id === id)) ink.delete(id);   // the teacher re-sends ink with each page
  show('live'); setPanes(v.items.length);
  v.items.forEach((it, k) => {
    const p = panes[k];
    if (p.want === it.id + '|' + (it.bg || '')) { if (p.id === it.id && p.r !== it.r) p.setRotation(it.r); return; }
    p.want = it.id + '|' + (it.bg || ''); const w = p.want;
    p.setDark(!!(it.bg && bgInfo(it.bg).dark));
    pic(it).then(x => { if (p.want === w) { p.show(it.id, x.url); if (p.r !== store.rotation(it.id)) p.setRotation(store.rotation(it.id)); } },
      () => { if (p.want === w) { p.want = ''; p.show(it.id, null); p.message('Could not load this page'); } });
  });

}
function onInk(m) {
  if (m.reset || !ink.has(m.id)) ink.set(m.id, new Map());
  const l = ink.get(m.id);
  for (const k of m.del || []) l.delete(k);
  for (const s of m.put || []) if (s && s.id) l.set(s.id, s);
  for (const p of panes) if (p.id === m.id) { p.paint(); p.refreshMini(true); }
}
const waiting = () => { setPanes(0); say('Waiting for the teacher', 'The page appears here as soon as something is on screen.'); };

/* ---------- connection ---------- */
function stop() { clearTimeout(retryT); if (alive) alive.stop(); alive = null; clearTimeout(waitT); const w = ws; ws = null; if (w) try { w.close(); } catch {} }
function finish(title, text) { stop(); sess = null; forgetAll(); history.replaceState(null, '', location.pathname); $('again').hidden = false; say(title, text); }
function connect() {
  if (ws || !sess) return;
  let w; try { w = new WebSocket(wsUrl(sess.sid)); } catch { return retry(); }
  ws = w; alive = new Alive(w, () => { w.onclose(); try { w.close(); } catch {} });
  w.onopen = () => w.send(JSON.stringify({t:'hello', role:'viewer', key:sess.key}));
  w.onmessage = e => {
    if (ws !== w) return;
    alive.heard();
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === 'watching') {
      fails = 0; delay = 500; $('off').hidden = true;
      if (!view) waitT = setTimeout(waiting, 1500);
    } else if (m.t === 'view') showView(m);
    else if (m.t === 'ink') onInk(m);
    else if (m.t === 'cam') { cams.set(m.id, m.v); if (!free) for (const p of panes) if (p.id === m.id) follow(p, true); }
    else if (m.t === 'laser') onLaser(m);
    else if (m.t === 'watch-off') finish('Watching has stopped', 'The teacher turned it off, or this code is old. Ask for the new code.');
    else if (m.t === 'ended') finish('The session has ended', 'Nothing is kept on this device.');
    else if (m.t === 'full') finish('Too many people are watching', 'Try again later.');
  };
  w.onclose = w.onerror = () => { if (ws !== w) return; ws = null; alive.stop(); alive = null; retry(); };
}
async function retry() {
  if (!sess) return;
  fails++; $('off').hidden = false;
  if (fails % 3 === 0) {           // is the session still there?
    const r = await fetch(`${api(sess.sid)}/status`, {cache:'no-store'}).catch(() => null);
    if (r && r.status === 404) return finish('The session has ended', 'Nothing is kept on this device.');
  }
  clearTimeout(retryT);
  retryT = setTimeout(() => { if (document.visibilityState === 'visible') connect(); }, delay * (.7 + Math.random() * .6));   // spread a whole class out
  delay = Math.min(8000, delay * 2);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { awake(); again(); } });
addEventListener('online', again);
function again() { if (!sess) return; if (ws) alive.check(); else { clearTimeout(retryT); connect(); } }

let lock = null;
async function awake() { if (!sess || !navigator.wakeLock) return; try { lock = await navigator.wakeLock.request('screen'); } catch { lock = null; } }

function start(sid, key) { stop(); forgetAll(); sess = {sid, key}; fails = 0; delay = 500; $('again').hidden = true; say('Connecting…', ''); connect(); awake(); }

/* ---------- code entry ---------- */
const err = t => { $('codeErr').textContent = t; $('codeErr').hidden = !t; };
function enterCode() { stop(); sess = null; forgetAll(); show('code'); err(''); $('code').value = ''; $('code').focus(); }
let busy = false;
async function submit() {
  const c = $('code').value.replace(/\D/g, ''); if (busy) return;
  if (c.length !== 6) return err('Type the 6 digits shown on the teacher’s screen.');
  busy = true; $('go').disabled = true; err('');
  try {
    const r = await fetch(`/api/watch/${c}`, {cache:'no-store'});
    if (r.ok) { const {sid, key} = await r.json(); history.replaceState(null, '', `${location.pathname}#${sid}.${key}`); start(sid, key); }
    else err(r.status === 429 ? 'Too many tries. Wait a minute, or scan the QR code.' : 'That code isn’t being shown now. Check the 6 digits.');
  } catch { err('Can’t reach Cast. Check the connection.'); }
  finally { busy = false; $('go').disabled = false; }
}
$('codeForm').onsubmit = e => { e.preventDefault(); submit(); };
$('code').oninput = () => { err(''); if ($('code').value.replace(/\D/g, '').length === 6) submit(); };
$('again').onclick = enterCode;

function boot() { const m = location.hash.slice(1).match(HASH_RE); m ? start(m[1], m[2]) : enterCode(); }
addEventListener('hashchange', boot);   // scanned a new code into the same tab
boot();
