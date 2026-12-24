// Expiry: only meaningful when the server runs with a small QA_TTL_MS (e.g. 4000) in server/.dev.vars.
import { ok, skip, req, api, newTeacher, createSession, upload, jpeg, wait, sock, device, devHello } from './lib.mjs';

const s = await newTeacher();
const ttl = s.expiresAt - Date.now();
if (ttl > 60e3) { skip('expiry (set QA_TTL_MS, e.g. 4000, in server/.dev.vars; TTL now ' + Math.round(ttl / 1000) + ' s)'); process.exit(0); }
console.log('TTL ' + ttl + ' ms');
const dev = await device(s.sid, s.hostKey, 'teacher', 'Exp phone');
const p = (await upload(s.sid, jpeg(2000, 'exp'), { dev })).json?.photo;
ok(!!p, 'upload before expiry');
const ds = sock(s.sid, devHello(dev)), host = sock(s.sid, { role: 'host', key: s.hostKey });
await ds.ready; await host.ready; await ds.next('state', 3000); await host.next('state', 3000);
await wait(Math.max(0, s.expiresAt - Date.now()) + 2500);
const ce = await ds.next('ended', 1000), he = await host.next('ended', 1000);
ok(ce || ds.isClosed(), 'device socket gets ended / is closed at expiry (alarm)');
ok(he || host.isClosed(), 'host socket gets ended / is closed at expiry (alarm)');
let r = await req(api(s.sid, '/status')); ok(r.status === 404 && r.json?.error === 'ended', 'expired: status -> 404 ended (' + r.status + ')');
r = await req(api(s.sid), { key: s.hostKey }); ok(r.status === 404, 'expired: host GET -> 404 (' + r.status + ')');
r = await req(api(s.sid, '/photos/' + p?.id), { key: s.hostKey }); ok(r.status === 404, 'expired: GET photo -> 404 (' + r.status + ')');
r = await req(api(s.sid, '/photos/' + p?.id), { method: 'DELETE', key: s.hostKey }); ok(r.status === 404, 'expired: DELETE photo -> 404 (' + r.status + ')');
r = await upload(s.sid, jpeg(0, 'late'), { dev }); ok(r.status === 404, 'expired: device upload -> 404 (' + r.status + ')');
r = await req(api(s.sid, '/join'), { method: 'POST', json: { name: 'late' } }); ok(r.status === 404, 'expired: join -> 404 (' + r.status + ')');
r = await req(api(s.sid), { method: 'DELETE', key: s.hostKey }); ok(r.status === 404, 'expired: end -> 404 (' + r.status + ')');
r = await req('/api/my/session', { cookie: s.cookie }); ok(r.status === 404, 'expired: /api/my/session -> 404 (owner active cleared) (' + r.status + ')');
r = await req('/api/join/' + s.code); ok(r.status === 404, 'expired: join code released -> 404 (' + r.status + ')');
const h2 = sock(s.sid, { role: 'host', key: s.hostKey }); await h2.ready;
const m = await h2.next(x => x.t === 'state' || x.t === 'ended', 2500);
ok(!m || m.t === 'ended', 'expired: new host socket gets no state (' + (m ? m.t : 'nothing') + ')');
// the teacher can start again; request-time expiry check (no alarm needed)
const s2 = await createSession(s.cookie);
ok(s2.created === 201 && s2.sid !== s.sid, 'after expiry the same teacher gets a new session (201)');
await wait(Math.max(0, s2.expiresAt - Date.now()) + 50);
r = await req(api(s2.sid, '/status')); ok(r.status === 404, 'request just after expiresAt -> 404 (request-time check)');

// v0.4 extend: the session survives past its original expiry and then expires at the new time (alarm re-armed)
const s3 = await createSession(s.cookie);
const orig = s3.expiresAt;
const host3 = sock(s3.sid, { role: 'host', key: s3.hostKey }); await host3.ready; await host3.next('state', 3000);
r = await req(api(s3.sid, '/extend'), { method: 'POST', key: s3.hostKey });
const newExp = r.json?.expiresAt;
ok((r.status === 200 || (r.status === 409 && r.json?.error === 'max')) && newExp > orig, `extend moves expiresAt later (${r.status}, +${Math.round((newExp - orig) / 1000)} s)`);
await wait(Math.max(0, orig - Date.now()) + 2500);
r = await req(api(s3.sid, '/status')); ok(r.status === 200 && r.json?.expiresAt === newExp, 'extended session still alive past its original expiry');
r = await req('/api/join/' + s3.code); ok(r.status === 200 && r.json?.sid === s3.sid, 'join code still resolves past the original expiry');
ok(!host3.isClosed() && !host3.all.some(m => m.t === 'ended'), 'host socket not ended at the original expiry');
if (newExp - Date.now() < 60e3) {   // QA_MAX_MS small enough to watch the new expiry
  await wait(Math.max(0, newExp - Date.now()) + 2500);
  ok(!!(await host3.next('ended', 1000)) || host3.isClosed(), 'host socket ended at the new expiry (alarm re-armed)');
  r = await req(api(s3.sid, '/status')); ok(r.status === 404, 'status 404 after the new expiry');
  r = await req('/api/join/' + s3.code); ok(r.status === 404, 'join code released after the new expiry');
} else {
  console.log('SKIP expiry at the extended time (set QA_MAX_MS small, e.g. QA_TTL_MS:6000 QA_MAX_MS:14000)');
  await req(api(s3.sid), { method: 'DELETE', key: s3.hostKey });
}
host3.close();
process.exit();
