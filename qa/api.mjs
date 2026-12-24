// HTTP contract (README.md HTTP API): create/existing, my/session, status, host GET, upload (device/host) + dedupe, seq, photo bytes, delete, /j, end.
import { ok, req, api, login, createSession, upload, endSession, jpeg, uuid, wait, device, CODE_RE } from './lib.mjs';

const cookie = await login();
const t0 = Date.now();
const s = await createSession(cookie);
ok(/^[0-9A-HJKMNP-TV-Z]{26}$/.test(s.sid), 'sid is 26 Crockford base32 chars: ' + s.sid);
ok(/^[A-Za-z0-9_-]{43}$/.test(s.hostKey), 'hostKey is 43 base64url chars');
const ttl = s.expiresAt - t0;
ok(typeof s.expiresAt === 'number' && ttl > 0 && ttl <= 4 * 3600e3 + 60e3, 'expiresAt is in the future and <= 4 h (ttl ' + Math.round(ttl / 1000) + ' s)');

ok(s.created === 201, 'first POST /api/sessions -> 201');
ok(typeof s.code === 'string' && CODE_RE.test(s.code), 'session has a 6-digit string join code: ' + s.code);
// same teacher again -> the existing live session
const cr = await req('/api/sessions', { method: 'POST', cookie, json: {} });
ok(cr.status === 200 && cr.json?.sid === s.sid && cr.json.hostKey === s.hostKey && cr.json.code === s.code, 'same teacher POST /api/sessions again -> 200 with the existing session');
ok(/no-store/.test(cr.headers.get('cache-control') || ''), 'create response has Cache-Control: no-store');
let r = await req('/api/my/session', { cookie });
ok(r.status === 200 && r.json?.sid === s.sid && r.json.hostKey === s.hostKey && r.json.code === s.code && r.json.expiresAt === s.expiresAt, 'GET /api/my/session -> {sid, hostKey, expiresAt, code}');
r = await req('/api/join/' + s.code);
ok(r.status === 200 && r.json?.sid === s.sid, 'GET /api/join/:code -> {sid}');
r = await req('/api/join/' + s.code.slice(0, 5));
ok(r.status === 404 || r.status === 400, '5-digit code -> 404/400 (' + r.status + ')');

// status
r = await req(api(s.sid, '/status'));
ok(r.status === 200 && r.json?.ok === true && r.json.expiresAt === s.expiresAt, 'GET status -> {ok:true, expiresAt}');
ok(/no-store/.test(r.headers.get('cache-control') || ''), 'status has Cache-Control: no-store');

// host GET, empty
r = await req(api(s.sid), { key: s.hostKey });
ok(r.status === 200 && r.json?.sid === s.sid && Array.isArray(r.json.photos) && r.json.photos.length === 0 && r.json.expiresAt === s.expiresAt,
  'host GET session -> {sid, expiresAt, photos:[]}');
if (r.json && !Array.isArray(r.json.devices)) console.log('NOTE host GET has no devices[] (only ws state is required to)');

// upload from an approved teacher device
const ph = await device(s.sid, s.hostKey, 'teacher', 'My phone');
const b1 = jpeg(5000, 'one'), cid1 = uuid();
const u1 = await upload(s.sid, b1, { dev: ph, cid: cid1, w: 1600, h: 1200 });
const m1 = u1.json?.photo;
ok(u1.status === 201 && m1, 'teacher-device upload -> 201 {photo}');
ok(m1 && m1.state === 'reel' && m1.from === ph.deviceId && m1.name === 'My phone', 'Meta state reel, from = deviceId, name = device name');
ok(m1 && /^[A-Za-z0-9_-]{12}$/.test(m1.id), 'photo id is 12 chars: ' + m1?.id);
ok(m1 && m1.seq === 1, 'first photo seq = 1');
ok(m1 && m1.w === 1600 && m1.h === 1200, 'Meta w/h come from X-Width / X-Height');
ok(m1 && m1.bytes === b1.length, 'Meta bytes = upload size (' + m1?.bytes + ')');
ok(m1 && Math.abs(m1.at - Date.now()) < 60e3, 'Meta at = server ms');
ok(m1 && Object.keys(m1).sort().join() === 'at,bytes,from,h,id,name,seq,state,w', 'Meta has exactly {id,seq,w,h,bytes,at,from,name,state}: ' + Object.keys(m1 || {}).join());

// dedupe by X-Capture-Id
const d = await upload(s.sid, b1, { dev: ph, cid: cid1, w: 1600, h: 1200 });
ok(d.status === 200 && JSON.stringify(d.json?.photo) === JSON.stringify(m1), 'same X-Capture-Id again -> 200 with the same Meta');

// upload as host, seq increments
const b2 = jpeg(9000, 'two');
const u2 = await upload(s.sid, b2, { key: s.hostKey, w: 800, h: 600 });
ok(u2.status === 201 && u2.json?.photo?.seq === 2 && u2.json.photo.from === 'host' && u2.json.photo.state === 'reel', 'host upload -> 201, seq = 2, from host, reel (dedupe did not use a seq)');
const b3 = jpeg(0, 'three');
const u3 = await upload(s.sid, b3, { dev: ph });
ok(u3.status === 201 && u3.json?.photo?.seq === 3 && u3.json.photo.id !== u2.json?.photo?.id, 'third upload seq = 3, new id');

// list
r = await req(api(s.sid), { key: s.hostKey });
ok(r.json?.photos?.length === 3 && r.json.photos.map(p => p.seq).join() === '1,2,3', 'host GET lists 3 photos in seq order');

// bytes round-trip
for (const [m, b, n] of [[m1, b1, 1], [u2.json?.photo, b2, 2], [u3.json?.photo, b3, 3]]) {
  if (!m) { ok(false, 'photo ' + n + ' missing'); continue; }
  const g = await req(api(s.sid, '/photos/' + m.id), { key: s.hostKey });
  ok(g.status === 200 && Buffer.compare(g.buf, b) === 0, `GET photo ${n} returns the exact uploaded bytes (${g.buf.length}/${b.length})`);
  if (n === 1) {
    ok(/image\/jpeg/.test(g.headers.get('content-type') || ''), 'photo Content-Type image/jpeg');
    const cc = g.headers.get('cache-control') || '';
    ok(/private/.test(cc) && /no-store/.test(cc), 'photo Cache-Control: private, no-store (' + cc + ')');
  }
}
r = await req(api(s.sid, '/photos/AAAAAAAAAAAA'), { key: s.hostKey });
ok(r.status === 404, 'GET unknown photo id -> 404');

// delete photo
r = await req(api(s.sid, '/photos/' + m1.id), { method: 'DELETE', key: s.hostKey });
ok(r.status === 204, 'DELETE photo -> 204');
r = await req(api(s.sid, '/photos/' + m1.id), { key: s.hostKey });
ok(r.status === 404, 'deleted photo -> 404');
r = await req(api(s.sid), { key: s.hostKey });
ok(r.json?.photos?.length === 2 && !r.json.photos.some(p => p.id === m1.id), 'deleted photo gone from list');
const u4 = await upload(s.sid, jpeg(0, 'four'), { dev: ph });
ok(u4.json?.photo?.seq === 4, 'seq keeps going up after a delete (4)');

// response headers on the pages
r = await req('/', { follow: true });
ok(r.status === 200, 'GET / -> 200');
const csp = r.headers.get('content-security-policy') || '';
ok(/default-src|script-src/.test(csp), 'presenter has a CSP header');
r = await req('/c', { follow: true });
ok(r.status === 200, 'GET /c -> 200');
const cHtml = r.buf.toString();
ok(/camera=\(\)/.test(r.headers.get('permissions-policy') || ''), 'capture page Permissions-Policy camera=(): ' + r.headers.get('permissions-policy'));
{ const h = (await req('/', { follow: true })).buf.toString();
  for (const [k, re] of [['description', /<meta name="description" content="[^"]{60,160}"/], ['og:title', /property="og:title"/], ['og:description', /property="og:description"/], ['og:image', /property="og:image" content="https:\/\/cast\.example\.com\/og\.png"/], ['twitter:card', /name="twitter:card" content="summary_large_image"/]]) ok(re.test(h), 'home page has ' + k);
  ok(/id="gateAbout"/.test(h), 'home page has the feature description');
  const og = await req('/og.png'); const b = og.buf;
  ok(og.status === 200 && /image\/png/.test(og.headers.get('content-type') || '') && b[0] === 0x89 && ((b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) === 1200) && ((b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) === 630), 'og.png is a 1200×630 PNG'); }
r = await req('/j', { follow: true });
ok(r.status === 200 && (r.buf.toString() === cHtml || /capture[.\w-]*\.js/.test(r.buf.toString())), '/j serves the capture page (same HTML as /c)');
r = await req('/j/' + s.code, { follow: true });
ok(r.status === 200 && (r.buf.toString() === cHtml || /capture[.\w-]*\.js/.test(r.buf.toString())), '/j/<code> serves the capture page');

// end session
r = await endSession(s.sid, s.hostKey);
ok(r.status === 204, 'DELETE session -> 204');
r = await req(api(s.sid, '/status'));
ok(r.status === 404 && r.json?.error === 'ended', 'status after end -> 404 {error:"ended"}');
r = await req(api(s.sid), { key: s.hostKey });
ok(r.status === 404, 'host GET after end -> 404');
await wait(400);
r = await upload(s.sid, jpeg(0, 'late'), { dev: ph });
ok(r.status === 404, 'device upload after end -> 404');
r = await req('/api/my/session', { cookie });
ok(r.status === 404, 'GET /api/my/session after end -> 404');
r = await req('/api/join/' + s.code);
ok(r.status === 404, 'join code released after end -> 404');
const s2 = await createSession(cookie);
ok(s2.created === 201 && s2.sid !== s.sid && s2.hostKey !== s.hostKey, 'after end, POST /api/sessions -> 201 with a new sid + hostKey');
await endSession(s2.sid, s2.hostKey);
