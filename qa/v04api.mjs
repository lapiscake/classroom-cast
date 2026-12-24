// v0.4 API/ws: device unsend (own photo, within 10 s) + photo-state unsent, host delete still works;
// extend session (+1 h, {t:'expires'} to hosts and devices, cap 12 h after create -> 409 max), extend needs the host key.
import { ok, req, api, newTeacher, upload, endSession, jpeg, wait, sock, device, devHello, randomKey } from './lib.mjs';

const T = await newTeacher();
const host = sock(T.sid, { role: 'host', key: T.hostKey }); await host.ready; await host.next('state', 3000);
const tp = await device(T.sid, T.hostKey, 'teacher', 'My phone');
const st = await device(T.sid, T.hostKey, 'student', 'Stu');
const tpS = sock(T.sid, devHello(tp)), stS = sock(T.sid, devHello(st));
await tpS.ready; await stS.ready; await tpS.next('state', 3000); await stS.next('state', 3000);
const del = (id, o) => req(api(T.sid, '/photos/' + id), { method: 'DELETE', ...o });

// ---- unsend ----
let p = (await upload(T.sid, jpeg(0, 'u1'), { dev: tp })).json?.photo;
await host.next(m => m.t === 'photo' && m.photo?.id === p?.id, 3000);
let r = await del(p?.id, { dev: tp });
ok(r.status === 204, 'teacher device unsends its own photo within 10 s -> 204 (' + r.status + ')');
ok(!!(await host.next(m => m.t === 'deleted' && m.id === p?.id, 3000)), 'hosts get {t:deleted, id}');
ok(!!(await tpS.next(m => m.t === 'photo-state' && m.id === p?.id && m.state === 'unsent', 3000)), 'device gets photo-state unsent');
ok(!((await req(api(T.sid), { key: T.hostKey })).json?.photos || []).some(x => x.id === p?.id), 'unsent photo gone from the list');
r = await req(api(T.sid, '/photos/' + p?.id), { key: T.hostKey }); ok(r.status === 404, 'unsent photo bytes gone (404)');

const sp = (await upload(T.sid, jpeg(0, 's1'), { dev: st })).json?.photo;
await host.next(m => m.t === 'inbox' && m.photo?.id === sp?.id, 3000);
r = await del(sp?.id, { dev: tp });
ok(r.status === 403 && r.json?.error === 'forbidden', "a device cannot unsend another device's photo -> 403 forbidden (" + r.status + ' ' + JSON.stringify(r.json) + ')');
r = await del(sp?.id, { dev: { deviceId: st.deviceId, token: randomKey() } });
ok(r.status === 403, 'unsend with a wrong token -> 403 (' + r.status + ')');
r = await del(sp?.id, { dev: st });
ok(r.status === 204, 'student unsends its own inbox photo -> 204 (' + r.status + ')');
ok(!!(await stS.next(m => m.t === 'photo-state' && m.id === sp?.id && m.state === 'unsent', 3000)), 'student gets photo-state unsent');

p = (await upload(T.sid, jpeg(0, 'late'), { dev: tp })).json?.photo;
await wait(10500);
r = await del(p?.id, { dev: tp });
ok(r.status === 403 && r.json?.error === 'too-late', 'unsend after 10 s -> 403 {error:too-late} (' + r.status + ' ' + JSON.stringify(r.json) + ')');
r = await del(p?.id, { key: T.hostKey });
ok(r.status === 204, 'host can still delete it (' + r.status + ')');
ok(!!(await tpS.next(m => m.t === 'photo-state' && m.id === p?.id, 3000)), 'device told about the host delete');

// ---- extend ----
for (const [label, o] of [['no host key', {}], ['wrong host key', { key: randomKey() }], ['device token', { dev: tp }]]) {
  r = await req(api(T.sid, '/extend'), { method: 'POST', ...o });
  ok(r.status === 401 || r.status === 403, `extend with ${label} refused (${r.status})`);
}
const e0 = (await req(api(T.sid, '/status'))).json?.expiresAt;
r = await req(api(T.sid, '/extend'), { method: 'POST', key: T.hostKey });
const e1 = r.json?.expiresAt, want = Math.max(e0, Date.now()) + 3600e3;
ok(r.status === 200 && Math.abs(e1 - want) < 15e3, `extend -> 200 {expiresAt} = max(expiresAt, now) + 1 h (${r.status}, off by ${Math.round((e1 - want) / 1000)} s)`);
ok((await host.next(m => m.t === 'expires', 3000))?.expiresAt === e1, 'host socket gets {t:expires, expiresAt}');
ok((await tpS.next(m => m.t === 'expires', 3000))?.expiresAt === e1, 'device socket gets {t:expires, expiresAt}');
ok((await stS.next(m => m.t === 'expires', 3000))?.expiresAt === e1, 'student socket gets {t:expires}');
ok((await req(api(T.sid, '/status'))).json?.expiresAt === e1, 'status shows the new expiresAt');
ok((await req('/api/my/session', { cookie: T.cookie })).json?.expiresAt === e1, '/api/my/session shows the new expiresAt (Owner DO updated)');
// cap: 12 h after create (QA_MAX_MS may lower it)
let last = r, n = 0;
for (; n < 16; n++) { last = await req(api(T.sid, '/extend'), { method: 'POST', key: T.hostKey }); if (last.status !== 200) break; }
ok(last.status === 409 && last.json?.error === 'max' && typeof last.json.expiresAt === 'number', `extending past the cap -> 409 {error:max, expiresAt} after ${n} more (${last.status})`);
const capped = last.json?.expiresAt;
ok(capped && capped - Date.now() <= 12 * 3600e3 + 60e3, 'capped expiresAt is at most 12 h away (' + Math.round((capped - Date.now()) / 60e3) + ' min)');
if (n >= 7) ok(Math.abs((capped - Date.now()) - 12 * 3600e3) < 5 * 60e3, 'without QA_MAX_MS the cap is ~12 h after create');
else console.log('  cap reached after ' + n + ' extends (QA_MAX_MS set?)');
r = await req(api(T.sid, '/extend'), { method: 'POST', key: T.hostKey });
ok(r.status === 409 && r.json?.expiresAt === capped, 'still 409 at the cap, expiresAt unchanged');

await endSession(T.sid, T.hostKey);
r = await req(api(T.sid, '/extend'), { method: 'POST', key: T.hostKey }); ok(r.status === 404, 'extend after end -> 404 (' + r.status + ')');
for (const s of [host, tpS, stS]) s.close();
process.exit();
