/* v1.5 sign-in screen: "or scan with your phone" QR. The phone (signed in to Cast) opens /l#lid and taps the number shown here;
   then poll returns 'approved' with the session cookie and onSignedIn() runs. Codes last 2 min and refresh while the page is visible
   (at most 15 times; then a "Show QR code" button). */
import {qrSvg} from './qr.js';

const $ = id => document.getElementById(id);
const post = (url, body) => fetch(url, {method:'POST', credentials:'same-origin', headers:{'content-type':'application/json'}, body:JSON.stringify(body || {})});
let req = null, timer = 0, gen = 0, refreshes = 0, onDone = null;

function show(state, num) {
  const box = $('linkBox');
  box.dataset.state = state;
  $('linkQr').hidden = state !== 'qr';
  $('linkNumWrap').hidden = state !== 'num';
  $('linkAgain').hidden = state !== 'again';
  $('linkHint').textContent = state === 'qr' ? 'Scan with your phone camera. You need to be signed in to Cast on the phone.'
    : state === 'num' ? 'On your phone, tap this number.'
    : state === 'denied' ? 'Sign-in cancelled on the phone.' : state === 'ok' ? 'Signed in.' : state === 'again' ? '' : 'Getting a code…';
  if (state === 'num') $('linkNum').textContent = String(num);
}

async function fresh(my) {
  clearTimeout(timer);
  if (document.hidden || refreshes >= 15) { req = null; return show('again'); }
  refreshes++;
  let r; try { r = await post('/auth/link/start'); } catch { r = null; }
  if (my !== gen) return;
  if (!r || !r.ok) { req = null; return show('again'); }
  req = await r.json();
  const url = `${location.origin}/l#${req.lid}`;
  $('linkBox').dataset.url = url;
  $('linkQr').textContent = ''; $('linkQr').append(qrSvg(url, 'QR code: sign in with your phone'));
  show('qr'); poll(my);
}

async function poll(my) {
  timer = setTimeout(async () => {
    if (my !== gen || !req) return;
    let s; try { s = await (await post('/auth/link/poll', {lid:req.lid, secret:req.secret})).json(); } catch { s = {status:'pending'}; }
    if (my !== gen) return;
    if (s.status === 'approved') { show('ok'); stopLink(); return onDone && onDone(); }
    if (s.status === 'expired') return fresh(my);
    if (s.status === 'denied') { show('denied'); timer = setTimeout(() => my === gen && fresh(my), 2500); return; }
    if (s.status === 'scanned') show('num', s.num);
    poll(my);
  }, 1500);
}

const NARROW = matchMedia('(max-width:620px), (pointer:coarse) and (max-width:900px)');   // same as the CSS: phones get no QR
export function startLink(onSignedIn) {
  onDone = onSignedIn; refreshes = 0;
  if (NARROW.matches) { stopLink(); $('linkBox').hidden = true; return; }
  $('linkBox').hidden = false;
  const my = ++gen; show('wait'); fresh(my);
}
export function stopLink() { gen++; clearTimeout(timer); req = null; }

document.addEventListener('visibilitychange', () => {   // a hidden tab stops asking for codes; coming back gets a fresh one
  if (!document.hidden && !$('linkBox').hidden && $('linkBox').dataset.state === 'again' && refreshes < 15) { const my = ++gen; fresh(my); }
});
$('linkAgain').addEventListener('click', () => { refreshes = 0; const my = ++gen; show('wait'); fresh(my); });
