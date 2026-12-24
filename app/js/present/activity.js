/* Activity view (superusers only): GET /api/admin/activity → totals, per-teacher table, event list, CSV link.
   Every value from the server is shown with textContent only. Missing fields are tolerated. */
import {getJSON} from './api.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const TYPES = ['signin', 'signout', 'denied', 'session-start', 'session-end', 'extend', 'second-screen'];
const A = {days:30, email:'', type:'', data:null, sort:'lastSeen', dir:-1, seq:0, back:null};

const when = t => { const n = typeof t === 'string' && /^\d+$/.test(t) ? +t : t; const d = new Date(n); return t && !isNaN(d) ? d.toLocaleString([], {dateStyle:'medium', timeStyle:'short'}) : '—'; };
const num = v => (typeof v === 'number' && isFinite(v) ? v.toLocaleString() : '—');
function detail(d) {
  if (d == null || d === '') return '';
  if (typeof d !== 'object') return String(d);
  return Object.entries(d).map(([k, v]) => `${k}: ${v && typeof v === 'object' ? Object.entries(v).map(([a, b]) => `${a} ${b}`).join(', ') : v}`).join(' · ');
}
function query() {
  const q = new URLSearchParams({days:A.days});
  if (A.email) q.set('email', A.email);
  if (A.type) q.set('type', A.type);
  return q.toString();
}

export function initActivity() {
  const sel = $('actType');
  for (const t of ['', ...TYPES]) { const o = el('option', null, t || 'All types'); o.value = t; sel.append(o); }
  sel.onchange = () => { A.type = sel.value; load(); };
  let t; $('actEmail').oninput = e => { clearTimeout(t); t = setTimeout(() => { A.email = e.target.value.trim(); load(); }, 400); };
  for (const b of document.querySelectorAll('#actRange [data-days]')) b.onclick = () => { A.days = +b.dataset.days; load(); };
  $('actClose').onclick = closeActivity;
  $('actRetry').onclick = () => load();
  for (const th of document.querySelectorAll('#actUsers th[data-k] button')) th.onclick = () => {
    const k = th.parentNode.dataset.k;
    if (A.sort === k) A.dir = -A.dir; else { A.sort = k; A.dir = k === 'email' || k === 'name' || k === 'dev' || k === 'place' ? 1 : -1; }
    renderUsers();
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('activity').hidden) { e.preventDefault(); e.stopImmediatePropagation(); closeActivity(); } }, true);
}

export function openActivity() {
  A.back = document.activeElement;
  $('activity').hidden = false; document.body.classList.add('act-on');
  $('actClose').focus();
  load();
}
export function closeActivity() {
  $('activity').hidden = true; document.body.classList.remove('act-on');
  if (A.back && A.back.isConnected && !A.back.closest('[hidden]')) A.back.focus();
}
export const activityOpen = () => !$('activity').hidden;

async function load() {
  const my = ++A.seq;
  for (const b of document.querySelectorAll('#actRange [data-days]')) b.setAttribute('aria-pressed', +b.dataset.days === A.days);
  $('actCsv').href = '/api/admin/activity.csv?' + query();
  $('activity').setAttribute('aria-busy', 'true'); $('actErr').hidden = true;
  try {
    const r = await getJSON('/api/admin/activity?' + query());
    if (my !== A.seq) return;
    A.data = r || {};
  } catch {
    if (my !== A.seq) return;
    A.data = null; $('actErr').hidden = false;
  } finally { if (my === A.seq) $('activity').removeAttribute('aria-busy'); }
  render();
}

function render() {
  const d = A.data || {}, tot = d.totals || {};
  const box = $('actTotals'); box.textContent = '';
  for (const [k, label] of [['signins', 'Sign-ins'], ['sessions', 'Sessions'], ['photos', 'Photos'], ['teachers', 'Active teachers']]) {
    const c = el('div', 'act-card'); c.append(el('b', null, A.data ? num(tot[k]) : '—'), el('span', null, label)); box.append(c);
  }
  renderUsers(); renderEvents();
}

function renderUsers() {
  const users = Array.isArray(A.data && A.data.users) ? A.data.users.slice() : [], k = A.sort;
  const v = u => { const x = u[k]; return typeof x === 'number' ? x : x == null ? '' : k === 'lastSeen' ? +new Date(x) || 0 : String(x).toLowerCase(); };
  users.sort((a, b) => { const x = v(a), y = v(b); return (x < y ? -1 : x > y ? 1 : 0) * A.dir; });
  for (const th of document.querySelectorAll('#actUsers th[data-k]')) th.setAttribute('aria-sort', th.dataset.k === k ? (A.dir > 0 ? 'ascending' : 'descending') : 'none');
  const body = $('actUserRows'); body.textContent = '';
  for (const u of users) {
    const tr = el('tr');
    tr.append(el('td', 'mono', u.email || '—'), el('td', null, u.name || ''), el('td', 'n', num(u.sessions)), el('td', 'n', num(u.photos)),
      el('td', null, when(u.lastSeen)), el('td', null, u.dev || ''), el('td', null, u.place || ''));
    body.append(tr);
  }
  $('actUsersEmpty').hidden = users.length > 0;
}

function renderEvents() {
  const ev = Array.isArray(A.data && A.data.events) ? A.data.events.slice() : [];
  ev.sort((a, b) => (+new Date(b.ts) || 0) - (+new Date(a.ts) || 0));
  const body = $('actEventRows'); body.textContent = '';
  for (const e of ev.slice(0, 1000)) {
    const tr = el('tr');
    tr.append(el('td', 'nowrap', when(e.ts)), el('td', 'mono', e.email || '—'), el('td', null, ''), el('td', null, detail(e.d)), el('td', null, e.dev || ''), el('td', null, e.place || ''));
    tr.children[2].append(el('span', 'act-type t-' + String(e.type || '').replace(/[^a-z-]/g, ''), e.type || '?'));
    body.append(tr);
  }
  $('actEventsEmpty').hidden = ev.length > 0;
  $('actCount').textContent = ev.length > 1000 ? `Newest 1,000 of ${ev.length.toLocaleString()}` : `${ev.length.toLocaleString()} event${ev.length === 1 ? '' : 's'}`;
}
