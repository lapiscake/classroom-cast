/* Cast — phone / student capture page (/c#<sid>, /j, /j/<code>). See README.md (photo library only, no camera). */
import {
  api, LS_DEV, LS_PDFTIP, LS_TRUST, LS_NAME, CODE_ALPHABET, CODE_LEN, NAME_MAX,
  STUDENT_UPLOAD_GAP_MS, timed, sendTime, PHONE_PDF_MAX, PDF_PART, uuid, deviceAuth, LS_HOST, wipeDrawings,
} from '../shared/proto.js';
import { canvasToJpeg, fileToCanvas, thumbUrl } from '../shared/image.js';
import { UploadQueue } from './queue.js';
import { DeviceSocket } from './socket.js';
import { store } from './store.js';

const $ = id => document.getElementById(id);
const el = {
  app: $('app'), dot: $('dot'), who: $('who'), count: $('count'),
  strip: $('strip'), choose: $('choose'), undo: $('undo'), debug: $('debug'),
  pickGal: $('pick-gallery'), choosePdf: $('choose-pdf'), annotate: $('annotate'), pickPdf: $('pick-pdf'), hint: $('ready-hint'), prep: $('prep'),
  pdfBox: $('pdf-box'), pdfText: $('pdf-text'), pdfFill: $('pdf-fill'), pdfStop: $('pdf-stop'), pdfNote: $('pdf-note'), pdfTip: $('pdf-tip'), toast: $('toast'),
  codeForm: $('code-form'), boxes: [...document.querySelectorAll('#code-boxes .cb')], codeErr: $('code-err'), codeGo: $('code-go'),
  nameForm: $('name-form'), name: $('name'), nameErr: $('name-err'), join: $('join'),
  waitText: $('wait-text'), waitName: $('wait-name'),
  msgTitle: $('msg-title'), msgText: $('msg-text'), msgBtn: $('msg-btn'), msgLeave: $('msg-leave'),
};
const SECTIONS = { code: 's-code', name: 's-name', wait: 's-wait', msg: 's-msg', ready: 's-cam' };

const SID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
const CODE_SET = new Set(CODE_ALPHABET);
const STRIP_MAX = 12;
const GALLERY_MAX = 10;
const NO_SESSION_RETRY_MS = 5000;
const DEBUG = new URLSearchParams(location.search).has('debug');
/* v1.2: the phone only reports sending / sent / failed. Server photo-states all read as "Sent ✓". */
const UI = { queued: 'sending', sending: 'sending', sent: 'sent', inbox: 'sent', added: 'sent', discarded: 'sent', failed: 'failed' };
const LABEL = { sending: 'Sending…', sent: 'Sent ✓', failed: 'Failed — tap to retry' };
const CHIP = { sending: '', sent: '✓', failed: '!' };

let phase = 'boot';
let dev = null;              // {sid, deviceId, token}
let role = null;             // 'student' | 'teacher'
let myName = '';
let queue = null, socket = null, proc = Promise.resolve();
let retryTimer = 0, retryFn = null;
const dbg = { warmMs: null, procMs: null };

/* ---------- storage ---------- */
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
function loadDev() {
  try { const d = JSON.parse(ls.get(LS_DEV)); return d && SID_RE.test(d.sid) && d.deviceId && d.token ? d : null; }
  catch { return null; }
}
const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LEN}}$`);
/** /j/<code> → code string (leading zeros kept), else null. */
function pathCode() {
  const m = location.pathname.match(/^\/j\/([^/]+)\/?$/);
  const c = m ? decodeURIComponent(m[1]).replace(/\s+/g, '') : '';
  return CODE_RE.test(c) ? c : (m ? '' : null);
}
function hashSid() {
  const h = decodeURIComponent(location.hash.replace(/^#/, '')).trim();
  return SID_RE.test(h) ? h : null;
}

/* ---------- phases ---------- */
function show(p) {
  phase = p;
  el.app.dataset.phase = p;
  const id = SECTIONS[p];
  for (const s of new Set(Object.values(SECTIONS))) $(s).hidden = s !== id;
  if (p !== 'msg') { clearTimeout(retryTimer); retryFn = null; }
}

function message(title, text, { btn, onBtn, leave = false, retry } = {}) {
  teardownSocket();
  show('msg');
  el.msgTitle.textContent = title;
  el.msgText.textContent = text;
  el.msgBtn.hidden = !btn;
  if (btn) { el.msgBtn.textContent = btn; el.msgBtn.onclick = onBtn; }
  el.msgLeave.hidden = !leave;
  if (retry) { retryFn = retry; scheduleRetry(); }
}
function scheduleRetry() {
  clearTimeout(retryTimer);
  if (retryFn && !document.hidden) retryTimer = setTimeout(() => retryFn?.(), NO_SESSION_RETRY_MS);
}

function teardownSocket() {
  socket?.close(); socket = null;
  queue?.stop(); queue = null;
}

function toJoinPage() { location.replace('/j'); }

/** Session over / denied / removed: clear cast.dev. Trusted phones go back to waiting for a live session. */
/* drawings made here as a pen screen: only for the session this phone is in (or is signed in to) */
function tidy() { let h = null; try { h = JSON.parse(ls.get(LS_HOST)); } catch { /* ignore */ } wipeDrawings([dev?.sid, h?.sid].filter(Boolean)); }
function finish(title, text, removed = false) {
  ls.del(LS_DEV); dev = null; tidy();
  store.clear();
  if (removed && ls.get(LS_TRUST)) return removedHere();
  if (ls.get(LS_TRUST)) {
    message(title, 'Waiting for your next session…', { leave: true, retry: phoneEntry });
    return;
  }
  message(title, text, { btn: 'Enter a code', onBtn: toJoinPage });
}
/* a remembered phone that the teacher removed: out for this session, back in the next one */
const removedHere = () => message('Removed', 'Your teacher removed this phone from this session. It joins the next one by itself. To join this one again, scan the code.', { btn: 'Enter a code', onBtn: toJoinPage, leave: true, retry: phoneEntry });
const ended = () => finish('Session ended', 'Scan a new code.');

function leave() {
  if (!confirm('Leave this class on this device?')) return;
  teardownSocket();
  ls.del(LS_DEV); ls.del(LS_TRUST); dev = null; tidy();
  store.clear().finally(toJoinPage);
}

/* ---------- toast ---------- */
let toastTimer = 0;
function toast(text, ms = 2500) {
  el.toast.textContent = text;
  el.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.hidden = true; }, ms);
}

/* ---------- entry 1: trusted phone ---------- */
async function phoneEntry(boot = false) {
  const trust = ls.get(LS_TRUST);
  if (!trust) return route();
  let r;
  try {
    r = await fetch('/api/phone', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trust }) });
  } catch {
    return message("Can't reach Cast", 'Retrying…', { leave: true, retry: phoneEntry });
  }
  if (r.status === 403) { ls.del(LS_TRUST); return route(); }
  if (r.status === 404 && (await r.json().catch(() => null))?.error === 'removed')
    return boot === true && (hashSid() || loadDev() || location.pathname.startsWith('/j')) ? route() : removedHere();   // a scanned or typed code: ask to join like any phone
  if (r.status === 404) return message('No live session', 'Start one on your laptop.', { leave: true, retry: phoneEntry });
  if (!r.ok) return message("Can't reach Cast", `Error ${r.status}. Retrying…`, { leave: true, retry: phoneEntry });
  const j = await r.json();
  dev = { sid: j.sid, deviceId: j.deviceId, token: j.token };
  ls.set(LS_DEV, JSON.stringify(dev));
  if (j.name) myName = j.name;
  startDevice(j.role || 'teacher');
}

/* ---------- entry 2/3: hash sid, saved device, or code ---------- */
function route() {
  const h = hashSid();
  const saved = loadDev();
  if (saved && (!h || saved.sid === h) && !pathCode()) { dev = saved; return startDevice(null); }
  if (h) return nameEntry(h);
  const pc = pathCode();
  if (pc === '') return codeEntry('Bad link. Enter the code.');
  if (pc) return joinByPathCode(pc);
  codeEntry();
}

/** /j/<code>: look it up right away; resume if we already belong to that session. */
async function joinByPathCode(code) {
  show('wait');
  el.waitText.textContent = 'Finding your class…';
  el.waitName.textContent = '';
  const r = await lookupCode(code);
  if (!r.sid) return codeEntry(r.err);
  history.replaceState(null, '', `/c#${r.sid}`);
  const saved = loadDev();
  if (saved && saved.sid === r.sid) { dev = saved; return startDevice(null); }
  nameEntry(r.sid);
}

/** → {sid} or {err} */
async function lookupCode(code) {
  try {
    const r = await fetch(`/api/join/${encodeURIComponent(code)}`, { cache: 'no-store' });
    if (r.ok) {
      const { sid } = await r.json();
      return SID_RE.test(sid || '') ? { sid } : { err: 'Server error.' };
    }
    return { err: r.status === 404 ? 'Code not found. Check the screen.'
      : r.status === 429 ? 'Too many tries. Wait a minute.' : `Server error ${r.status}.`, notFound: r.status === 404 };
  } catch { return { err: 'No connection. Try again.' }; }
}

/* ---------- code entry ---------- */
function codeEntry(err = '') {
  show('code');
  el.codeErr.textContent = err;
  el.boxes.forEach(b => { b.value = ''; });
  setTimeout(() => { if (!el.boxes.includes(document.activeElement)) el.boxes[0].focus(); }, 50);   // don't steal focus once typing started
}
const codeValue = () => el.boxes.map(b => b.value).join('');

/** Spread digits from box i onward; non-digits ignored. Returns index after the last filled box. */
function fillFrom(i, text) {
  const chars = [...String(text)].filter(c => CODE_SET.has(c));
  let k = i;
  for (const c of chars) { if (k >= CODE_LEN) break; el.boxes[k++].value = c; }
  return { k };
}

function maybeSubmit() { if (codeValue().length === CODE_LEN) submitCode(); }

function setupCodeBoxes() {
  el.boxes.forEach((b, i) => {
    b.addEventListener('input', () => {
      const v = b.value;
      b.value = '';
      const { k } = fillFrom(i, v);
      if (k > i) el.codeErr.textContent = '';
      el.boxes[Math.min(k, CODE_LEN - 1)].focus();
      maybeSubmit();
    });
    b.addEventListener('keydown', e => {
      if (e.key === 'Backspace' && !b.value && i > 0) { el.boxes[i - 1].value = ''; el.boxes[i - 1].focus(); e.preventDefault(); }
      else if (e.key === 'ArrowLeft' && i > 0) el.boxes[i - 1].focus();
      else if (e.key === 'ArrowRight' && i < CODE_LEN - 1) el.boxes[i + 1].focus();
    });
    b.addEventListener('paste', e => {
      const t = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      e.preventDefault();
      const digits = t.replace(/\D/g, '');
      const { k } = fillFrom(digits.length >= CODE_LEN ? 0 : i, digits);
      el.boxes[Math.min(k, CODE_LEN - 1)].focus();
      maybeSubmit();
    });
    b.addEventListener('focus', () => b.select());
  });
  el.codeForm.addEventListener('submit', e => { e.preventDefault(); submitCode(); });
}

let codeBusy = false;
async function submitCode() {
  const code = codeValue();
  if (code.length !== CODE_LEN) { el.codeErr.textContent = `Enter all ${CODE_LEN} digits.`; return; }
  if (codeBusy) return;
  codeBusy = true; el.codeGo.disabled = true; el.codeErr.textContent = '';
  try {
    const r = await lookupCode(code);
    if (r.sid) {
      history.replaceState(null, '', `/c#${r.sid}`);
      document.activeElement?.blur();
      return nameEntry(r.sid);
    }
    el.codeErr.textContent = r.err;
    if (r.notFound) { el.boxes.forEach(b => { b.value = ''; }); el.boxes[0].focus(); }
  } finally { codeBusy = false; el.codeGo.disabled = false; }
}

/* ---------- name + join ---------- */
let joinSid = null;
function nameEntry(sid) {
  joinSid = sid;
  show('name');
  el.nameErr.textContent = '';
  el.name.maxLength = NAME_MAX;
  el.name.value = ls.get(LS_NAME) || '';
  setTimeout(() => el.name.focus(), 50);
  fetch(`${api(sid)}/status`, { cache: 'no-store' })
    .then(r => { if (r.status === 404 && phase === 'name' && joinSid === sid) ended(); }).catch(() => {});
}

let joinBusy = false;
async function submitName(e) {
  e.preventDefault();
  const name = el.name.value.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);
  if (!name) { el.nameErr.textContent = 'Type your name.'; el.name.focus(); return; }
  if (joinBusy) return;
  ls.set(LS_NAME, name);
  joinBusy = true; el.join.disabled = true; el.nameErr.textContent = '';
  try {
    for (let attempt = 0; ; attempt++) {
      let r;
      try {
        r = await fetch(`${api(joinSid)}/join`, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      } catch { el.nameErr.textContent = 'No connection. Try again.'; return; }
      if (r.status === 429 && attempt < 4) { await new Promise(res => setTimeout(res, 700 + attempt * 500)); continue; }
      if (r.ok) {
        const j = await r.json();
        dev = { sid: joinSid, deviceId: j.deviceId, token: j.token };
        ls.set(LS_DEV, JSON.stringify(dev));
        myName = name;
        document.activeElement?.blur();
        return startDevice(j.status === 'student' || j.status === 'teacher' ? j.status : null, j.status);
      }
      if (r.status === 404) return ended();
      let err = null; try { err = (await r.json()).error; } catch { /* ignore */ }
      el.nameErr.textContent = r.status === 403 ? 'Joining is closed.'
        : r.status === 429 ? 'Busy. Try again.'
        : r.status === 400 ? 'Use a shorter name.'
        : r.status === 409 || err === 'full' ? 'This class is full.' : `Server error ${r.status}.`;
      return;
    }
  } finally { joinBusy = false; el.join.disabled = false; }
}

/* ---------- device session ---------- */
function startDevice(knownRole, status) {
  teardownSocket();
  role = knownRole;
  restoredFor = null;
  store.purge(dev.sid); tidy();
  queue = new UploadQueue({
    sid: dev.sid, deviceId: dev.deviceId,
    auth: () => deviceAuth(dev.deviceId, dev.token),
    gap: () => role === 'student' ? STUDENT_UPLOAD_GAP_MS + 150 : 320,
    onChange: onItem,
    onEnded: ended,
    onOnline: ok => { if (!ok && !socket?.open) setConn('down'); },
    onToast: t => toast(t),
  });
  el.strip.replaceChildren();
  renderStatus(); renderPrep();
  socket = new DeviceSocket({
    sid: dev.sid, id: dev.deviceId, token: dev.token,
    onMessage,
    onStatus: s => { setConn(s); if (s === 'ok') queue?.resume(); },
    onFailures: n => { if (n % 3 === 0) checkStatus().then(ok => { if (ok === false) ended(); }); },
  });
  if (role) showReady();
  else showWait(status === 'pending' ? 'Waiting for teacher to let you in…' : 'Connecting…');
  socket.connect();
  checkStatus().then(ok => { if (ok === false && dev) ended(); });
}

function showWait(text) {
  show('wait');
  el.waitText.textContent = text;
  el.waitName.textContent = myName ? `Joining as ${myName}` : '';
}

function onMessage(m) {
  if (m.t === 'state') { if (m.name) myName = m.name; applyStatus(m.status, m.role); }
  else if (m.t === 'status') applyStatus(m.status);
  else if (m.t === 'photo-state') queue?.setState(m.id, m.state);
  else if (m.t === 'trusted') { if (m.trust) { ls.set(LS_TRUST, m.trust); toast('This phone is remembered'); } }
  else if (m.t === 'expires') { /* phone has no expiry UI; session end arrives as {t:'ended'} */ }
  else if (m.t === 'ended') ended();
}

function applyStatus(status, r) {
  const KNOWN = ['pending', 'student', 'teacher', 'denied', 'removed'];
  if (!KNOWN.includes(status) && (r === 'student' || r === 'teacher')) status = r;
  if (status === 'pending') { role = null; return showWait('Waiting for teacher to let you in…'); }
  if (status === 'student' || status === 'teacher') {
    role = status;
    if (phase !== 'ready') showReady(); else renderTop();
    return;
  }
  if (status === 'denied') { ls.del(LS_DEV); dev = null; return message('Not let in', 'Ask your teacher.', { btn: 'Enter a code', onBtn: toJoinPage }); }
  if (status === 'removed') return finish('Removed', 'Your teacher removed you.', true);
}

/** true = live, false = ended, null = unknown. */
async function checkStatus() {
  if (!dev) return null;
  try {
    const r = await fetch(`${api(dev.sid)}/status`, { cache: 'no-store' });
    if (r.status === 404) return false;
    return r.ok ? true : null;
  } catch { return null; }
}

/* ---------- top bar ---------- */
let conn = 'connecting';
function setConn(s) { conn = s; renderTop(); }
function renderTop() {
  el.dot.className = 'dot ' + (conn === 'ok' ? 'green' : conn === 'connecting' ? 'amber' : 'red');
  const c = conn === 'ok' ? 'Connected' : conn === 'connecting' ? 'Connecting…' : 'Offline';
  el.dot.title = c;
  el.who.textContent = role === 'student' && myName ? myName : role === 'teacher' ? (conn === 'ok' ? 'Your device' : c) : c;
  $('mode').hidden = role !== 'teacher'; el.who.hidden = role === 'teacher' && conn === 'ok'; el.count.hidden = role === 'teacher' && conn !== 'ok';   // room for Offline
  el.app.classList.toggle('student', role === 'student');
  el.app.classList.toggle('teacher', role === 'teacher');
  renderPdf();
}

/* ---------- strip & status ---------- */
const nodes = new WeakMap();
function renderItem(item) {
  let li = nodes.get(item);
  if (!li) {
    li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const img = document.createElement('img');
    img.alt = ''; img.src = item.thumb || '';
    const chip = document.createElement('span');
    chip.className = 'chip';
    b.append(img, chip);
    b.addEventListener('click', () => { if (item.status === 'failed') queue?.retry(item); });
    li.append(b);
    nodes.set(item, li);
    el.strip.append(li);
    while (el.strip.children.length > STRIP_MAX) {
      const old = el.strip.firstElementChild;
      const oi = queue.items.find(i => nodes.get(i) === old);
      if (oi && oi.status === 'failed') break;
      old.remove();
    }
    li.scrollIntoView?.({ inline: 'end', block: 'nearest' });
  }
  if (item.status === 'unsent') { li.remove(); return; }
  const ui = UI[item.status] || 'sending';
  li.className = ui;
  li.querySelector('.chip').textContent = CHIP[ui];
  li.firstChild.setAttribute('aria-label', `Photo ${item.n}: ${LABEL[ui]}`);
}

/** Undo snackbar for the latest photo during its 10 s window, with a shrinking bar. */
let undoItem = null, undoTimer = 0;
function renderUndo() {
  const items = queue ? queue.items : [];
  const last = items[items.length - 1];
  const left = last && queue.canUndo(last) ? last.undoUntil - Date.now() : 0;
  clearTimeout(undoTimer);
  if (left <= 0) { undoItem = null; el.undo.hidden = true; el.undo.dataset.until = ''; return; }
  undoItem = last;
  el.undo.hidden = false;
  if (el.undo.dataset.until !== String(last.undoUntil)) {
    el.undo.dataset.until = String(last.undoUntil);
    const bar = el.undo.querySelector('.bar');
    bar.style.animation = 'none'; void bar.offsetWidth;
    bar.style.animation = `undo-shrink ${left}ms linear forwards`;
  }
  undoTimer = setTimeout(renderUndo, left + 30);
}

function renderStatus() {
  el.count.textContent = `${queue ? queue.sentCount : 0} sent`;
  renderUndo();
}
const lastStatus = new WeakMap();
function onItem(item) {
  if (DEBUG && item.upMs != null) renderDebug();
  renderItem(item); renderStatus();
  if (item.status === 'failed' && lastStatus.get(item) !== 'failed') toast(item.err && item.blob ? `Failed: ${item.err}` : (item.err || 'Failed'));
  lastStatus.set(item, item.status);
}

/* ---------- ready screen ---------- */
/** Re-queue unconfirmed photos from IndexedDB (once per device session, after approval). */
let restoredFor = null;
async function restorePending() {
  const q = queue;
  if (!q || !dev || restoredFor === q) return;
  restoredFor = q;
  const recs = await store.pending(dev.sid);
  if (queue !== q || q.stopped) return;
  for (const r of recs) q.add({ cid: r.captureId, blob: r.blob, w: r.w, h: r.h, thumb: URL.createObjectURL(r.blob) });
}

function showReady() {
  warmUp();
  restorePending();
  if (phase !== 'ready') show('ready');
  renderTop();
  renderStatus();
}

/* ---------- warm-up: wake radio, TLS connection, Worker/DO and image codecs before the first pick ---------- */
let warmAt = 0, codecWarm = null;
function warmUp() {
  const sid = dev?.sid;
  if (!sid || Date.now() - warmAt < 10000) return;
  warmAt = Date.now();
  const t0 = performance.now();
  fetch(`${api(sid)}/status`, { cache: 'no-store' }).then(() => { dbg.warmMs = Math.round(performance.now() - t0); renderDebug(); }, () => {});
  codecWarm ||= (async () => { try { const c = document.createElement('canvas'); c.width = c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8);
    const { blob } = await canvasToJpeg(c); (await createImageBitmap(blob)).close?.(); } catch { /* ignore */ } })();
}

/* ---------- ?debug panel (phone only, never sent) ---------- */
function renderDebug() {
  if (!DEBUG) return;
  const up = queue && [...queue.items].reverse().find(i => i.upMs != null);
  el.debug.textContent = [
    `warm ${dbg.warmMs != null ? dbg.warmMs + ' ms' : '-'}`,
    `process ${dbg.procMs != null ? dbg.procMs + ' ms/photo' : '-'}`,
    `upload ${up ? `${up.upMs} ms (${Math.round(up.bytes / 1024)} KB)` : '-'}`,
    navigator.userAgent,
  ].join('\n');
}

/* ---------- gallery ---------- */
/* Picked photos that are not saved yet (being read, shrunk and stored): they would be lost if this page closed */
let prep = null;                         // {q, total, done}
const preparing = () => !!prep && prep.q === queue && prep.done < prep.total;
function renderPrep() {
  el.prep.hidden = !preparing();
  if (preparing()) el.prep.textContent = prep.total > 1 ? `Preparing ${prep.done + 1} of ${prep.total}…` : 'Preparing photo…';
}
function enqueueCanvas(make) {
  const q = queue;
  if (!preparing()) prep = { q, total: 0, done: 0 };
  const p = prep, ready = () => { p.done++; renderPrep(); };
  p.total++; renderPrep();
  proc = proc.then(async () => {
    let item = null;
    try {
      const t0 = performance.now();
      const canvas = await make();
      if (!canvas || !q || q.stopped) return;
      const [{ blob, w, h }, thumb] = await Promise.all([canvasToJpeg(canvas), thumbUrl(canvas)]);
      canvas.width = canvas.height = 0;   // free memory early (iOS)
      dbg.procMs = Math.round(performance.now() - t0);
      item = q.add({ blob, w, h, thumb });
      renderDebug();
    } catch (e) {
      toast("Couldn't read that photo");
      console.warn('capture', e);
    } finally { item ? item.saved.then(ready, ready) : ready(); }
  });
}

function onFiles(input) {
  let files = [...(input.files || [])];
  input.value = '';                       // same photo can be picked again
  if (!files.length || !queue) return;
  if (files.length > GALLERY_MAX) { files = files.slice(0, GALLERY_MAX); toast(`Sent ${GALLERY_MAX} — pick the rest again`); }
  for (const f of files) enqueueCanvas(() => fileToCanvas(f));   // serial: uploads keep pick order
}

/* ---------- PDF (teacher's phone only): the file goes up in small parts; the computer turns it into pictures.
   This phone never opens the PDF (rendering one page hung a real Android phone, v1.9), and once the file is sent it is done:
   everything after that is on the computer's screen. ---------- */
let pdfJob = null;                       // {id, q, stop, text, note, part} while a PDF is being sent
const mb = n => (n / 1048576).toFixed(1).replace(/\.0$/, '') + ' MB';
let tipDone = '';                        // also when storage is off
function renderPdf() {
  const j = pdfJob && pdfJob.q === queue ? pdfJob : null;
  el.choosePdf.hidden = !!j || role !== 'teacher';
  el.hint.hidden = !!j;
  el.pdfBox.hidden = !j;
  el.pdfTip.hidden = !!j || role !== 'teacher' || !dev || ls.get(LS_PDFTIP) === dev.sid || tipDone === dev.sid;   // once per session, until OK
  if (j) { el.pdfText.textContent = j.text; el.pdfNote.textContent = j.note; el.pdfFill.value = j.part; }
}
function pdfStep(j, text, part = j.part, note = 'Keep this page open.') { Object.assign(j, { text, note, part }); if (pdfJob === j) renderPdf(); }
function pdfOver(j, text, ms) { if (pdfJob !== j) return; pdfJob = null; renderPdf(); if (text) toast(text, ms); }
const pdfFetch = (path, opts) => timed(sendTime(opts.body?.byteLength || 0), signal => fetch(`${api(dev.sid)}/pdfs${path}`, { cache: 'no-store', signal, ...opts, headers: { 'Authorization': queue.auth(), ...opts.headers } }));
async function sendPdf(file) {
  const q = queue;
  if (!file || !q || role !== 'teacher' || (pdfJob && pdfJob.q === q)) return;
  if (file.size > PHONE_PDF_MAX) return toast(`This PDF is ${mb(file.size)}. The limit from a phone is ${mb(PHONE_PDF_MAX)}. Add it on the computer.`, 5000);
  if (file.size < 8) return toast('That file is empty.');
  const j = pdfJob = { id: uuid(), q, stop: false, text: '', note: '', part: 0 };
  const n = Math.ceil(file.size / PDF_PART), gone = () => j.stop || q.stopped || queue !== q || pdfJob !== j;
  let lock = null;
  /* sends one request until it gets an answer; null = stopped or refused (already explained) */
  const send = async (path, opts) => {
    for (let t = 0; !gone(); t++) {
      const r = await pdfFetch(path, opts).catch(() => null);
      if (r && r.ok) return r.json().catch(() => ({}));
      if (r && r.status < 500 && r.status !== 429) {
        const b = await r.json().catch(() => null);
        pdfOver(j, r.status === 415 ? 'That file isn’t a PDF.' : r.status === 409 ? 'Other PDFs are still waiting for the computer.' : r.status === 413 ? 'That PDF is too large.' : b?.error === 'ended' ? '' : 'That didn’t work. Try again.');
        return null;
      }
      if (t) pdfStep(j, 'Waiting for the connection…');
      await new Promise(ok => setTimeout(ok, Math.min(5000, 600 * 2 ** t)));
    }
    return null;
  };
  try {
    pdfStep(j, 'Sending PDF…');
    navigator.wakeLock?.request('screen').then(l => { lock = l; if (pdfJob !== j) l.release(); }, () => {});
    let s = await send('', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: j.id, name: file.name, size: file.size }) });
    for (let i = 0; s && i < n; i++) {
      let part; try { part = await file.slice(i * PDF_PART, (i + 1) * PDF_PART).arrayBuffer(); }   // only this part is in memory
      catch { cancelPdf(j); return pdfOver(j, 'Couldn’t read that file. Save it on the phone first, then try again.', 5000); }
      s = await send(`/${j.id}/${i}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: part });
      if (s) pdfStep(j, `Sending PDF… ${Math.round((i + 1) / n * 100)}%`, (i + 1) / n);
    }
    if (!s || gone()) return;
    if (s.state === 'failed') pdfOver(j, 'That file isn’t a PDF.');
    else if (s.screen === 'old') pdfOver(j, 'PDF sent ✓ Cast on the computer is an old version. Reload it there.', 8000);
    else if (s.screen) pdfOver(j, 'PDF sent ✓');
    else pdfOver(j, 'PDF sent ✓ Open Cast on the computer to see it.', 6000);
  } finally { try { lock?.release(); } catch { /* already gone */ } }
}
const cancelPdf = j => pdfFetch(`/${j.id}`, { method: 'DELETE' }).catch(() => null);
function stopPdf() { const j = pdfJob; if (!j) return; j.stop = true; cancelPdf(j); pdfOver(j, 'Stopped'); }   // if the cancel is lost, the half-sent file goes with the next PDF or the session

/* ---------- visibility / orientation ---------- */
function onVisibility() {
  if (document.hidden) { clearTimeout(retryTimer); return; }
  if (phase === 'msg' && retryFn) { retryFn(); return; }
  if (socket) { socket.wake(); queue?.resume(); checkStatus().then(ok => { if (ok === false && dev) ended(); }); }
}

/* ---------- boot ---------- */
function wire() {
  setupCodeBoxes();
  el.nameForm.addEventListener('submit', submitName);
  el.choose.addEventListener('pointerdown', warmUp, { passive: true });
  el.choose.addEventListener('click', () => { if (queue) el.pickGal.click(); });
  el.pickGal.addEventListener('change', () => onFiles(el.pickGal));
  el.choosePdf.addEventListener('click', () => { if (queue && !pdfJob) el.pickPdf.click(); });
  el.pickPdf.addEventListener('change', () => { const f = el.pickPdf.files?.[0]; el.pickPdf.value = ''; sendPdf(f); });
  el.annotate.addEventListener('click', () => { if (pdfJob && pdfJob.q === queue) toast('Wait until the PDF is sent.'); else if (preparing()) toast('Wait until the photos are ready.'); else location.href = '/#pen'; });   // photos still going up continue when this page is open again
  el.pdfStop.addEventListener('click', stopPdf);
  $('pdf-tip-ok').addEventListener('click', () => { if (dev) ls.set(LS_PDFTIP, tipDone = dev.sid); renderPdf(); });
  new ResizeObserver(() => el.app.style.setProperty('--ctl', $('controls').offsetHeight + 'px')).observe($('controls'));   // keeps Undo clear of the buttons
  el.undo.addEventListener('click', () => { if (undoItem) queue?.unsend(undoItem); });
  document.querySelectorAll('.leave').forEach(b => b.addEventListener('click', leave));
  document.addEventListener('visibilitychange', onVisibility);
  addEventListener('pageshow', e => { if (e.persisted) onVisibility(); });
  addEventListener('online', () => { socket?.wake(); queue?.resume(true); });
  addEventListener('hashchange', () => { const h = hashSid(); if (h && (!dev || h !== dev.sid) && phase !== 'name') location.reload(); });
  document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
  document.addEventListener('gesturestart', e => e.preventDefault());
}

wire();
el.debug.hidden = !DEBUG;
renderDebug();
store.purge();
if (ls.get(LS_TRUST)) phoneEntry(true); else route();
