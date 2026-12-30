/* v1.5 /l#<lid>: a signed-in phone approves a computer's sign-in by tapping the number the computer shows.
   The lid is kept in sessionStorage so it survives a Google sign-in round trip (/auth/login?next=link → back to /l). */
const $ = id => document.getElementById(id);
const app = $('app');
const KEY = 'cast.link';
const set = st => { app.dataset.state = st; };
const LID_RE = /^[A-Za-z0-9_-]{16}$/;

function lidNow() {
  const h = location.hash.replace(/^#/, '');
  if (h.startsWith('signin=')) return { lid: sessionStorage.getItem(KEY) || '', err: h.slice(7) };
  if (LID_RE.test(h)) { sessionStorage.setItem(KEY, h); history.replaceState(null, '', '/l'); return { lid: h }; }
  return { lid: sessionStorage.getItem(KEY) || '' };
}

async function go() {
  set('busy');
  const { lid, err } = lidNow();
  if (err === 'denied') return set('denied');
  if (!LID_RE.test(lid)) return set('nolid');
  let r;
  try { r = await fetch('/auth/link/info?lid=' + encodeURIComponent(lid), { credentials: 'same-origin', cache: 'no-store' }); } catch { return set('error'); }
  if (r.status === 401) return set('signin');
  fetch('/auth/touch', { method: 'POST', credentials: 'same-origin' }).catch(() => {});   // this phone is in use: 30 more days
  const s = await r.json().catch(() => ({}));
  if (s.status !== 'scanned') { sessionStorage.removeItem(KEY); return set(s.status === 'approved' ? 'done' : s.status === 'denied' ? 'cancelled' : 'expired'); }
  $('dev').textContent = s.dev || 'A computer';
  $('place').textContent = s.place || '';
  $('email').textContent = s.email || '';
  const box = $('choices'); box.textContent = '';
  for (const n of s.choices) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = n; b.setAttribute('aria-label', 'Number ' + n);
    b.onclick = () => answer(lid, { num: n });
    box.append(b);
  }
  set('ask');
  clearTimeout(go.t); go.t = setTimeout(() => { if (app.dataset.state === 'ask') { sessionStorage.removeItem(KEY); set('expired'); } }, Math.max(0, s.left || 0));
}

async function answer(lid, body) {
  for (const b of document.querySelectorAll('#choices button, #cancel')) b.disabled = true;
  let s;
  try { s = await (await fetch('/auth/link/approve', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lid, ...body }) })).json(); }
  catch { for (const b of document.querySelectorAll('#choices button, #cancel')) b.disabled = false; return set('error'); }
  sessionStorage.removeItem(KEY);
  set(s.status === 'approved' ? 'done' : s.wrong ? 'wrong' : s.status === 'denied' ? 'cancelled' : 'expired');
}

$('cancel').onclick = () => answer(sessionStorage.getItem(KEY) || '', { cancel: true });
$('retry').onclick = go;
addEventListener('hashchange', go);
go();
