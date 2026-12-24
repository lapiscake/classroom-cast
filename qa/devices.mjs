// v0.2 devices: join -> pending, approve/deny, student inbox flow (reel/show/discard + photo-state), student limits,
// teacher phone + remember -> trusted -> /api/phone, forget, kick, joinOpen, join code lookup + rate limit,
// per-teacher /api/my/session, existing-session reuse.
import { ok, req, api, login, newTeacher, createSession, upload, endSession, jpeg, wait, sock, join, setRole, photoAction, devHello, hostGet,
  MAX_INBOX_PER_DEVICE, STUDENT_GAP_MS } from './lib.mjs';

const DENIED = [401, 403];
const T = await newTeacher('devt' + Date.now() % 1e6);
const host = sock(T.sid, { role: 'host', key: T.hostKey }); await host.ready; await host.next('state', 3000);
const st = (m) => m.t === 'status';

// ---- join -> pending, name rules ----
let j = await join(T.sid, '  Ana  ');
ok(j.status === 201 && j.json?.status === 'pending' && /^[A-Za-z0-9_-]{12}$/.test(j.json.deviceId || '') && /^[A-Za-z0-9_-]{43}$/.test(j.json.token || ''),
  'POST join -> 201 {deviceId(12), token(43), status:pending}');
const ana = j.dev;
const hd = await host.next(m => m.t === 'device' && m.device?.id === ana?.deviceId, 3000);
ok(hd?.device?.name === 'Ana' && hd.device.role === 'pending', 'host sees join request, name trimmed to "Ana"');
{ const r = await join(T.sid, 'x'.repeat(31)); const dv = r.status === 201 && await host.next(m => m.t === 'device' && m.device?.id === r.dev?.deviceId, 3000);
  ok(r.status === 400 || (dv && dv.device.name.length === 30), `31-char name -> 400 or cut to 30 chars (${r.status})`); }
for (const [label, name] of [['empty name', ''], ['blank name', '    '], ['non-string name', 42]]) {
  const r = await join(T.sid, name); ok(r.status === 400, `join with ${label} -> 400 (${r.status})`);
}
j = await join(T.sid, 'y'.repeat(30)); ok(j.status === 201, '30-char name accepted');
const xss = await join(T.sid, '<img src=x onerror=alert(1)>');
ok(xss.status === 201, 'name with markup is accepted as text (escaped on display)');
const q1 = await join(T.sid, 'Fast1', { fast: true }), q2 = await join(T.sid, 'Fast2', { fast: true });
ok(q2.status === 429, `two joins < 500 ms apart: second -> 429 (${q1.status}, ${q2.status})`);

// ---- unapproved / denied ----
const anaSock = sock(T.sid, devHello(ana)); await anaSock.ready;
ok((await anaSock.next('state', 3000))?.status === 'pending', 'pending device socket state: pending');
let r = await upload(T.sid, jpeg(0, 'pend'), { dev: ana });
ok(r.status === 403 && r.json?.error === 'not-approved', 'pending device upload -> 403 {error:not-approved} (' + r.status + ' ' + JSON.stringify(r.json) + ')');
const den = (await join(T.sid, 'Mallory')).dev;
const denSock = sock(T.sid, devHello(den)); await denSock.ready; await denSock.next('state', 3000);
r = await setRole(T.sid, T.hostKey, den.deviceId, 'denied');
ok(r.status < 300, 'deny -> ok (' + r.status + ')');
ok((await denSock.next(st, 3000))?.status === 'denied', 'denied device gets {t:status, status:denied}');
r = await upload(T.sid, jpeg(0, 'den'), { dev: den }); ok(DENIED.includes(r.status), 'denied device upload refused (' + r.status + ')');
r = await setRole(T.sid, T.hostKey, den.deviceId, 'admin'); ok(r.status === 400, 'unknown role -> 400 (' + r.status + ')');

// ---- student: inbox flow ----
r = await setRole(T.sid, T.hostKey, ana.deviceId, 'student'); ok(r.status < 300, 'approve as student -> ok');
ok((await anaSock.next(st, 3000))?.status === 'student', 'student device gets {t:status, status:student}');
await host.next(m => m.t === 'device' && m.device?.role === 'student', 2000);
const u1 = await upload(T.sid, jpeg(2000, 'ana1'), { dev: ana });
const p1 = u1.json?.photo;
ok(u1.status === 201 && p1?.state === 'inbox' && p1.seq === 0 && p1.from === ana.deviceId && p1.name === 'Ana', 'student upload -> inbox, seq 0, from/name set');
ok(!!(await host.next(m => m.t === 'inbox' && m.photo?.id === p1?.id, 3000)), 'host gets {t:inbox, photo}');
await wait(200); ok(!host.msgs.some(m => m.t === 'photo' && m.photo?.id === p1?.id), 'host does NOT get {t:photo} for an inbox photo');
ok((await anaSock.next(m => m.t === 'photo-state' && m.id === p1?.id, 3000))?.state === 'inbox', 'device gets photo-state inbox');
r = await req(api(T.sid, '/photos/' + p1?.id), { key: T.hostKey });
ok(r.status === 200 && r.buf[0] === 0xff, 'host can GET an inbox photo (to show the thumbnail)');
r = await req(api(T.sid, '/photos/' + p1?.id), { dev: ana }); ok(DENIED.includes(r.status) || r.status === 404, 'device cannot download photos (' + r.status + ')');
// reel
r = await photoAction(T.sid, T.hostKey, p1?.id, 'reel'); ok(r.status < 300, 'action reel -> ok (' + r.status + ')');
const ph1 = await host.next(m => m.t === 'photo' && m.photo?.id === p1?.id, 3000);
ok(ph1 && ph1.photo.state === 'reel' && ph1.photo.seq >= 1 && !ph1.show, 'reel -> host {t:photo} (no show), state reel, seq assigned');
ok((await anaSock.next(m => m.t === 'photo-state' && m.id === p1?.id, 3000))?.state === 'reel', 'device gets photo-state reel');
r = await photoAction(T.sid, T.hostKey, p1?.id, 'bogus'); ok(r.status === 400, 'unknown action -> 400 (' + r.status + ')');
// student upload gap 3 s
const g = await upload(T.sid, jpeg(0, 'ana-gap'), { dev: ana });
ok(g.status === 429, `student upload < 3 s after the last -> 429 (${g.status})`);
// show
await wait(STUDENT_GAP_MS + 100);
const p2 = (await upload(T.sid, jpeg(0, 'ana2'), { dev: ana })).json?.photo;
await host.next('inbox', 3000);
r = await photoAction(T.sid, T.hostKey, p2?.id, 'show'); ok(r.status < 300, 'action show -> ok');
const ph2 = await host.next(m => m.t === 'photo' && m.photo?.id === p2?.id, 3000);
ok(ph2 && ph2.show === true && ph2.photo.state === 'reel', 'show -> host {t:photo, show:true}');
ok((await anaSock.next(m => m.t === 'photo-state' && m.id === p2?.id && m.state === 'reel', 3000)), 'device gets photo-state reel for show');
host.send({ t: 'shown', id: p2?.id });
ok((await anaSock.next(m => m.t === 'photo-state' && m.id === p2?.id && m.state === 'shown', 3000)), 'host shown -> device photo-state shown');
// discard
await wait(STUDENT_GAP_MS + 100);
const p3 = (await upload(T.sid, jpeg(0, 'ana3'), { dev: ana })).json?.photo;
await host.next('inbox', 3000);
r = await req(api(T.sid, '/photos/' + p3?.id), { method: 'DELETE', key: T.hostKey }); ok(r.status === 204, 'discard -> 204');
ok(!!(await anaSock.next(m => m.t === 'photo-state' && m.id === p3?.id && m.state === 'discarded', 3000)), 'device gets photo-state discarded');
ok(!!(await host.next(m => m.t === 'deleted' && m.id === p3?.id, 3000)), 'host gets {t:deleted}');

// inbox cap 10 per device (a second student so the clock is fresh)
const ben = (await join(T.sid, 'Ben')).dev; await setRole(T.sid, T.hostKey, ben.deviceId, 'student');
let inb = 0; const benIds = [];
for (let i = 0; i < MAX_INBOX_PER_DEVICE; i++) { const u = await upload(T.sid, jpeg(0, 'ben' + i), { dev: ben }); if (u.status === 201) { inb++; benIds.push(u.json.photo.id); } else console.log('  ben upload ' + (i + 1) + ' -> ' + u.status); await wait(STUDENT_GAP_MS + 100); }
ok(inb === MAX_INBOX_PER_DEVICE, `student uploads ${MAX_INBOX_PER_DEVICE} to the inbox (${inb})`);
r = await upload(T.sid, jpeg(0, 'ben-over'), { dev: ben });
ok(r.status === 409 && r.json?.error === 'inbox-full', `11th inbox photo for one device -> 409 {error:inbox-full} (${r.status} ${JSON.stringify(r.json)})`);
await photoAction(T.sid, T.hostKey, benIds[0], 'reel'); await wait(STUDENT_GAP_MS + 100);
r = await upload(T.sid, jpeg(0, 'ben-after'), { dev: ben });
ok(r.status === 201, 'after one moves to the reel, the student can upload again (' + r.status + ')');

// ---- kick ----
const benSock = sock(T.sid, devHello(ben)); await benSock.ready; await benSock.next('state', 3000);
r = await req(api(T.sid, '/devices/' + ben.deviceId), { method: 'DELETE', key: T.hostKey }); ok(r.status < 300, 'kick -> ok (' + r.status + ')');
ok((await benSock.next(st, 3000))?.status === 'removed', 'kicked device gets {t:status, status:removed}');
ok(!!(await host.next(m => m.t === 'device' && m.device?.id === ben.deviceId && m.device.role === 'removed' && m.device.online === false, 3000)), 'host gets {t:device} role removed, online false');
await wait(STUDENT_GAP_MS);
r = await upload(T.sid, jpeg(0, 'ben-kicked'), { dev: ben }); ok(DENIED.includes(r.status), 'kicked device token revoked: upload refused (' + r.status + ')');
const benAgain = sock(T.sid, devHello(ben)); await benAgain.ready;
const ba = await benAgain.next(m => m.t === 'state' || m.t === 'status', 2500);
ok(!ba || ba.status === 'removed', 'kicked device cannot reconnect to a live state (' + JSON.stringify(ba) + ')'); benAgain.close();

// ---- joinOpen ----
r = await req(api(T.sid, '/settings'), { method: 'POST', key: T.hostKey, json: { joinOpen: false } }); ok(r.status < 300, 'settings joinOpen:false ok');
r = await join(T.sid, 'Late'); ok(r.status === 403 && r.json?.error === 'closed', 'join while closed -> 403 {error:"closed"} (' + r.status + ')');
ok((await hostGet(T.sid, T.hostKey)) !== null, 'session still fine');
await req(api(T.sid, '/settings'), { method: 'POST', key: T.hostKey, json: { joinOpen: true } });
r = await join(T.sid, 'Late'); ok(r.status === 201, 'join after reopening -> 201');

// ---- teacher phone + remember -> trusted ----
const tp = (await join(T.sid, 'My phone')).dev;
const tpSock = sock(T.sid, devHello(tp)); await tpSock.ready; await tpSock.next('state', 3000);
r = await setRole(T.sid, T.hostKey, tp.deviceId, 'teacher', true); ok(r.status < 300, 'approve as teacher + remember -> ok');
ok((await tpSock.next(st, 3000))?.status === 'teacher', 'teacher phone gets {t:status, status:teacher}');
const tr = await tpSock.next('trusted', 3000);
const trust = tr?.trust;
ok(/^[0-9a-f]{32}\.[A-Za-z0-9_-]{12}\.[A-Za-z0-9_-]{16,}$/.test(trust || ''), 'teacher phone gets {t:trusted, trust:"<ownerKey>.<deviceId>.<secret>"}');
const tu = await upload(T.sid, jpeg(0, 'tp1'), { dev: tp });
ok(tu.status === 201 && tu.json?.photo?.state === 'reel' && tu.json.photo.seq >= 1, 'teacher phone upload -> straight to reel');
ok(!!(await host.next(m => m.t === 'photo' && m.photo?.id === tu.json?.photo?.id, 3000)), 'host gets {t:photo} for teacher phone upload');
r = await req('/api/my/devices', { cookie: T.cookie });
const listed = Array.isArray(r.json) && r.json.find(d => d.deviceId === trust?.split('.')[1]);
ok(r.status === 200 && listed && listed.name === 'My phone' && listed.addedAt > 0, 'GET /api/my/devices lists the remembered phone');
ok(Array.isArray(r.json) && !JSON.stringify(r.json).includes(trust?.split('.')[2] || '@@'), '/api/my/devices does not leak the trust secret');
// a student never gets trusted, a teacher without remember never gets trusted
const tp2 = (await join(T.sid, 'Spare phone')).dev;
const tp2Sock = sock(T.sid, devHello(tp2)); await tp2Sock.ready; await tp2Sock.next('state', 3000);
await setRole(T.sid, T.hostKey, tp2.deviceId, 'teacher', false); await tp2Sock.next(st, 3000); await wait(800);
ok(!tp2Sock.all.some(m => m.t === 'trusted'), 'teacher without remember gets no trust token');
ok(!anaSock.all.some(m => m.t === 'trusted'), 'student never gets a trust token');

// /api/phone while live -> admitted to the same session
r = await req('/api/phone', { method: 'POST', json: { trust } });
ok(r.status === 200 && r.json?.sid === T.sid && r.json.role === 'teacher' && r.json.name === 'My phone' && r.json.deviceId && r.json.token, '/api/phone (live) -> {sid, deviceId, token, role:teacher, name}');
ok(r.json?.deviceId === tp.deviceId && r.json.token !== tp.token, '/api/phone keeps the deviceId and rotates the token');
const rot = { deviceId: r.json?.deviceId, token: r.json?.token };
await wait(400);
r = await upload(T.sid, jpeg(0, 'oldtok'), { dev: tp }); ok(r.status === 403, 'old token fails after rotation (' + r.status + ')');
r = await upload(T.sid, jpeg(0, 'newtok'), { dev: rot }); ok(r.status === 201, 'rotated token uploads (' + r.status + ')');
// end -> no-session; new session -> admitted with no approval
await endSession(T.sid, T.hostKey); host.close();
r = await req('/api/phone', { method: 'POST', json: { trust } });
ok(r.status === 404 && r.json?.error === 'no-session', '/api/phone with no live session -> 404 {error:"no-session"} (' + r.status + ')');
const T2 = await createSession(T.cookie);
ok(T2.created === 201 && T2.sid !== T.sid, 'teacher starts a new session');
const h2 = sock(T2.sid, { role: 'host', key: T2.hostKey }); await h2.ready; await h2.next('state', 3000);
r = await req('/api/phone', { method: 'POST', json: { trust } });
const adm = r.json?.deviceId ? { deviceId: r.json.deviceId, token: r.json.token } : null;
ok(r.status === 200 && r.json?.sid === T2.sid && r.json.role === 'teacher' && adm, '/api/phone admits the remembered phone into the next session');
ok(adm?.deviceId === tp.deviceId, 'remembered phone keeps the same deviceId across sessions');
ok(!!(await h2.next(m => m.t === 'device' && m.device?.role === 'teacher' && m.device.name === 'My phone', 3000)), 'host sees the remembered phone as teacher (no approval step)');
const au = adm && await upload(T2.sid, jpeg(0, 'adm'), { dev: adm });
ok(au?.status === 201 && au.json?.photo?.state === 'reel', 'admitted phone uploads straight to the reel');
const lastSeen0 = listed?.lastSeen || 0;
r = await req('/api/my/devices', { cookie: T.cookie });
ok((r.json || []).some(d => d.name === 'My phone' && d.lastSeen >= lastSeen0), '/api/phone updates lastSeen');
for (const [label, bad] of [['tampered secret', trust.replace(/.$/, c => c === 'A' ? 'B' : 'A')], ['garbage', 'x.y.z'], ['empty', '']]) {
  r = await req('/api/phone', { method: 'POST', json: { trust: bad } }); ok(r.status === 403 || r.status === 400, `/api/phone with ${label} trust -> 403/400 (${r.status})`);
}
// another teacher's trust can't get into this teacher's session (ownerKey is bound to the token)
const O = await newTeacher('devo' + Date.now() % 1e6);
r = await req('/api/phone', { method: 'POST', json: { trust } });
ok(r.json?.sid !== O.sid, "a trust token never admits into another teacher's session");

// forget
const fid = trust.split('.')[1];
r = await req('/api/my/devices/' + fid, { method: 'DELETE', cookie: T.cookie }); ok(r.status === 204, 'DELETE /api/my/devices/:id -> 204');
r = await req('/api/my/devices', { cookie: T.cookie }); ok(Array.isArray(r.json) && !r.json.some(d => d.deviceId === fid), 'forgotten phone no longer listed');
r = await req('/api/phone', { method: 'POST', json: { trust } }); ok(r.status === 403, 'forgotten phone: /api/phone -> 403 (' + r.status + ')');
r = await req('/api/my/devices/' + fid, { method: 'DELETE', cookie: O.cookie });
r = await req('/api/my/devices', { cookie: O.cookie }); ok(r.status === 200 && Array.isArray(r.json) && r.json.length === 0, "another teacher's device list is empty (own list only)");

// ---- per-teacher /api/my/session, existing-session reuse ----
const lonely = await login('devl' + Date.now() % 1e6);
r = await req('/api/my/session', { cookie: lonely });
ok(r.status === 404, 'a second teacher with no session: /api/my/session -> 404, not the first teacher\'s (' + r.status + ')');
r = await req('/api/my/session', { cookie: T.cookie }); ok(r.json?.sid === T2.sid, 'first teacher /api/my/session -> own live session');
r = await req('/api/sessions', { method: 'POST', cookie: T.cookie, json: {} });
ok(r.status === 200 && r.json?.sid === T2.sid && r.json.hostKey === T2.hostKey, 'same teacher POST /api/sessions -> 200 existing session');
r = await req('/api/my/session', { cookie: O.cookie }); ok(r.json?.sid === O.sid && r.json.sid !== T2.sid, "teacher O sees only O's session");

// ---- join code lookup + rate limit (last: it uses up this IP's lookups for a minute) ----
r = await req('/api/join/' + T2.code); ok(r.status === 200 && r.json?.sid === T2.sid, 'GET /api/join/:code -> {sid}');
ok(/^\d{6}$/.test(T2.code), 'code is 6 digits');
r = await req('/api/join/' + (T2.code === '000000' ? '000001' : '000000')); ok(r.status === 404 || r.status === 400, 'unknown code -> 404 (' + r.status + ')');
const ip = { 'cf-connecting-ip': '203.0.113.' + (1 + Math.floor(Math.random() * 250)) };   // used if the server honours it locally; else the real IP is limited
const codes = []; for (let i = 0; i < 25; i++) codes.push((await req('/api/join/' + T2.code, { headers: ip })).status);
ok(codes.includes(429) && codes.indexOf(429) >= 15, 'code lookups: 429 after ~20 per minute (' + codes.join(',') + ')');

await endSession(T2.sid, T2.hostKey); await endSession(O.sid, O.hostKey); h2.close();
for (const s of [anaSock, denSock, benSock, tpSock, tp2Sock]) s.close();
process.exit();
