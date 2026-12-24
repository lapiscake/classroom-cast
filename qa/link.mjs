// v1.5 QR sign-in: a computer shows a QR (/l#lid), a signed-in phone taps the number the computer shows → computer signed in (12 h cap).
// API: start/poll/info/approve, wrong number cancels, cancel, expiry shape, secret required, cross-site refused, decoys fixed, one-time use,
// signed-out phone → 401. UI: computer QR box (desktop only), phone page states, end-to-end puppeteer sign-in.
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { U, CHROME, OUT, ok, wait, login, req, pptrCookie } from './lib.mjs';

const start = async () => (await req('/auth/link/start', { method: 'POST', json: {} })).json;
const poll = async r => (await req('/auth/link/poll', { json: { lid: r.lid, secret: r.secret } }));
const info = (lid, cookie) => req('/auth/link/info?lid=' + lid, { cookie });
const approve = (lid, cookie, body) => req('/auth/link/approve', { cookie, json: { lid, ...body } });
const cookieOf = r => { const m = (r.headers.get('set-cookie') || '').match(/cast_session=([^;]+)/); return m ? 'cast_session=' + m[1] : null; };

try {
  const phone = await login('linkphone');
  // ---- happy path
  let r = await start();
  ok(r && /^[A-Za-z0-9_-]{16}$/.test(r.lid) && r.secret?.length === 43 && r.ttl === 120000, 'start → lid (16), secret (43), 2-min ttl');
  ok((await poll(r)).json?.status === 'pending' && !('num' in (await poll(r)).json), 'poll before scan: pending, no number');
  ok((await info(r.lid)).status === 401, 'info without a phone sign-in → 401');
  let i = (await info(r.lid, phone)).json;
  ok(i?.status === 'scanned' && i.choices?.length === 3 && new Set(i.choices).size === 3 && /\//.test(i.dev || ''), 'phone info: 3 different choices + computer type ' + JSON.stringify(i));
  const again = (await info(r.lid, phone)).json;
  ok(JSON.stringify(again.choices) === JSON.stringify(i.choices), 're-opening shows the same 3 choices (no elimination)');
  let p = (await poll(r)).json;
  ok(p.status === 'scanned' && i.choices.includes(p.num), 'poll after scan: computer gets the number, which is one of the choices');
  ok((await req('/auth/link/poll', { json: { lid: r.lid, secret: 'x'.repeat(43) } })).json?.status === 'expired', 'wrong secret → treated as expired');
  ok((await req('/auth/link/approve', { cookie: phone, json: { lid: r.lid, num: p.num }, headers: { origin: 'https://evil.example' } })).status === 403, 'cross-site approve → 403');
  const a = (await approve(r.lid, phone, { num: p.num })).json;
  ok(a.status === 'approved', 'right number → approved');
  const done = await poll(r), ck = cookieOf(done);
  ok(done.json?.status === 'approved' && !!ck, 'computer poll → approved + session cookie');
  const me = (await req('/auth/me', { cookie: ck })).json;
  ok(me?.signedIn && me.email === 'qa-linkphone@cast.test', 'computer is signed in as the phone\'s account');
  const body = c => JSON.parse(Buffer.from(c.split('=')[1].split('.')[0], 'base64url').toString());
  const cap = body(ck).cap - Date.now();
  ok(cap <= 12 * 3600e3 && cap > 11.9 * 3600e3 && me.left <= 6 * 3600e3 + 5000, 'computer sign-in: 6 h idle as usual, hard stop at 12 h (cap in ' + Math.round(cap / 60000) + ' min)');
  const t = await req('/auth/touch', { method: 'POST', cookie: ck }), ck2 = cookieOf(t);
  ok(!!ck2 && body(ck2).cap === body(ck).cap, 'activity keeps the same 12 h hard stop');
  ok((await poll(r)).json?.status === 'expired', 'request is one-time: polling again → expired');

  // ---- wrong number cancels, cancel button, info after use
  r = await start(); i = (await info(r.lid, phone)).json; p = (await poll(r)).json;
  const wrong = i.choices.find(n => n !== p.num);
  const w = (await approve(r.lid, phone, { num: wrong })).json;
  ok(w.status === 'denied' && w.wrong === true, 'wrong number → denied (wrong:true)');
  ok((await approve(r.lid, phone, { num: p.num })).json?.status !== 'approved', 'no second try after a wrong number');
  ok((await poll(r)).json?.status === 'denied' && !cookieOf(await poll(r)), 'computer sees denied, gets no cookie');
  r = await start(); await info(r.lid, phone);
  ok((await approve(r.lid, phone, { cancel: true })).json?.status === 'denied', '"Not me, cancel" → denied');
  r = await start();
  ok((await approve(r.lid, phone, { num: 50 })).json?.status === 'pending', 'approve before the phone scanned does nothing');
  ok((await req('/auth/link/start', { method: 'POST', json: {}, headers: { origin: 'https://evil.example' } })).status === 403, 'cross-site start → 403');
  ok((await info('short', phone)).status === 404, 'malformed lid → 404');

  // ---- UI
  const br = await puppeteer.launch({ executablePath: CHROME, headless: true });
  try {
    const c = await br.newPage(); await c.setViewport({ width: 1366, height: 768 });
    await c.goto(U + '/'); await c.waitForSelector('#linkQr svg', { timeout: 8000 });
    const url = await c.$eval('#linkBox', e => e.dataset.url);
    ok(/\/l#[A-Za-z0-9_-]{16}$/.test(url), 'computer sign-in screen shows a QR for ' + url);
    ok(await c.$eval('#signinBtn', e => !e.hidden) && /sign in with your phone/i.test(await c.$eval('#linkBox', e => e.innerText)), 'QR sits next to "Sign in with Google" with "or sign in with your phone"');
    const rows = await c.evaluate(() => { const a = document.getElementById('signinBtn').getBoundingClientRect(), b = document.getElementById('linkBox').getBoundingClientRect(); return { side: b.left >= a.right, fits: b.bottom <= innerHeight }; });
    ok(rows.side && rows.fits, 'desktop: QR beside the button, on screen ' + JSON.stringify(rows));
    await c.screenshot({ path: path.join(OUT, 'link-computer.png') });
    // phone page
    const ph = await (await br.createBrowserContext()).newPage(); await ph.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await ph.goto(U + '/l'); await wait(600);
    ok(await ph.$eval('#app', e => e.dataset.state) === 'nolid', 'phone /l without a code → "Scan the computer\'s code"');
    await ph.goto(url); await wait(800);
    ok(await ph.$eval('#app', e => e.dataset.state) === 'signin' && /next=link/.test(await ph.$eval('#signin', e => e.href)), 'signed-out phone → "Sign in on this phone first" (Google, back to /l)');
    ok(!/#/.test(ph.url()), 'phone removes the code from the address bar');
    await ph.setCookie(pptrCookie({ name: 'cast_session', value: phone.value }));
    await ph.goto(U + '/l'); await ph.waitForFunction(() => document.getElementById('app').dataset.state === 'ask', { timeout: 6000 });
    ok(true, 'after sign-in the phone resumes the same request (kept across the Google round trip)');
    await c.waitForFunction(() => !document.getElementById('linkNumWrap').hidden, { timeout: 5000 });
    const num = await c.$eval('#linkNum', e => e.textContent.trim());
    ok(/^\d{2}$/.test(num) && await c.$eval('#linkQr', e => e.hidden), 'computer swaps the QR for the number ' + num);
    await ph.screenshot({ path: path.join(OUT, 'link-phone.png') });
    await c.screenshot({ path: path.join(OUT, 'link-computer-num.png') });
    await ph.click(`#choices button[aria-label="Number ${num}"]`);
    await ph.waitForFunction(() => document.getElementById('app').dataset.state === 'done', { timeout: 5000 });
    ok(true, 'phone: tapping the right number → "Computer signed in"');
    const signed = await c.waitForSelector('#startBtn:not([hidden])', { timeout: 8000 }).then(() => true, () => false);
    ok(signed, 'computer moves on to "Start session" by itself');
    // narrow screens: no QR
    const n = await (await br.createBrowserContext()).newPage(); await n.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await n.goto(U + '/'); await n.waitForSelector('#signinBtn:not([hidden])', { timeout: 8000 }); await wait(500);
    ok(await n.$eval('#linkBox', e => getComputedStyle(e).display === 'none'), 'phone-sized sign-in screen hides the QR');
  } finally { await br.close(); }
} catch (e) { ok(false, 'link crashed: ' + e.message); }
