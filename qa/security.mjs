// Security checklist (README.md): host-only actions, device-only uploads (sid alone no longer uploads), random sid,
// sign-in for create, size/type limits, 120-photo cap, rate limit, cross-teacher isolation, everything 404 after end,
// host socket needs the key, device sockets need their token and never see photo data or other devices.
import { ok, req, api, login, newTeacher, createSession, upload, endSession, jpeg, wait, sock, randomSid, randomKey, device, join, setRole, photoAction, devHello,
  MAX_PHOTO_BYTES, MAX_PHOTOS } from './lib.mjs';

const DENY = [400, 401, 403, 404];
const A = await newTeacher(), B = await newTeacher();
ok(A.sid !== B.sid, 'two teachers get two sessions');
const pa = (await upload(A.sid, jpeg(3000, 'A1'), { key: A.hostKey })).json?.photo;
const pb = (await upload(B.sid, jpeg(3000, 'B1'), { key: B.hostKey })).json?.photo;
ok(pa && pb, 'setup: one photo in each session (host uploads)');
const aStu = await device(A.sid, A.hostKey, 'student', 'Stu A');
const aTea = await device(A.sid, A.hostKey, 'teacher', 'Phone A');
const bTea = await device(B.sid, B.hostKey, 'teacher', 'Phone B');

// 1. no / wrong hostKey, and device credentials are not host credentials
const wrong = randomKey();
const creds = [['no hostKey', {}], ['wrong hostKey', { key: wrong }], ['malformed Bearer', { key: 'x' }], ['teacher device token', { dev: aTea }], ['student device token', { dev: aStu }]];
for (const [label, c] of creds) {
  let r = await req(api(A.sid), c);
  if (c.dev === aTea) ok(r.status === 200 && !['code', 'joinOpen', 'watch', 'pdfs', 'sid', 'hostKey'].some(k => k in r.json) && r.json.photos.every(p => p.state === 'reel') && r.json.devices.every(d => d.role === 'teacher') && !/Stu A/.test(r.buf.toString()), `${label}: GET session gives the reel only, no code, Inbox, students or class viewing`);
  else ok(DENY.includes(r.status) && !/"photos"/.test(r.buf.toString()), `${label}: GET session refused, no photo list (${r.status})`);
  r = await req(api(A.sid, '/photos/' + pa.id), c);
  if (c.dev === aTea) ok(r.status === 200 && r.buf[0] === 0xff, `${label}: GET reel photo allowed (${r.status})`);
  else ok(DENY.includes(r.status) && r.buf[0] !== 0xff, `${label}: GET photo refused (${r.status})`);
  r = await req(api(A.sid, '/photos/' + pa.id), { ...c, method: 'POST', json: { action: 'show' } });
  ok(DENY.includes(r.status), `${label}: POST photo action refused (${r.status})`);
  r = await req(api(A.sid, '/devices/' + aStu.deviceId), { ...c, method: 'POST', json: { role: 'teacher', remember: true } });
  ok(DENY.includes(r.status), `${label}: approve/change device refused (${r.status})`);
  r = await req(api(A.sid, '/devices/' + aTea.deviceId), { ...c, method: 'DELETE' });
  ok(DENY.includes(r.status), `${label}: kick device refused (${r.status})`);
  r = await req(api(A.sid, '/settings'), { ...c, method: 'POST', json: { joinOpen: false } });
  ok(DENY.includes(r.status), `${label}: settings refused (${r.status})`);
  r = await req(api(A.sid, '/photos/' + pa.id), { ...c, method: 'DELETE' });
  ok(DENY.includes(r.status), `${label}: DELETE photo refused (${r.status})`);
  r = await req(api(A.sid), { ...c, method: 'DELETE' });
  ok(DENY.includes(r.status), `${label}: end session refused (${r.status})`);
}
{ // v1.14: your own device reads the reel; not the Inbox, and not another teacher's session
  const inbox = (await upload(A.sid, jpeg(3000, 'stu'), { dev: aStu })).json?.photo;
  let q = await req(api(A.sid, '/photos/' + inbox?.id), { dev: aTea }); ok(inbox?.state === 'inbox' && DENY.includes(q.status) && q.buf[0] !== 0xff, `teacher device token: Inbox photo refused (${q.status})`);
  q = await req(api(A.sid), { dev: aTea }); ok(q.status === 200 && !q.json.photos.some(p => p.id === inbox?.id), 'teacher device token: Inbox photo not listed');
  q = await req(api(A.sid), { dev: bTea }); const q2 = await req(api(A.sid, '/photos/' + pa.id), { dev: bTea }); ok(DENY.includes(q.status) && DENY.includes(q2.status), `another teacher's device: session and photo refused (${q.status}, ${q2.status})`);
  await req(api(A.sid, '/photos/' + inbox?.id), { key: A.hostKey, method: 'DELETE' });
}
let r = await req(api(A.sid, '/photos/' + pa.id), { key: A.hostKey });
ok(r.status === 200, 'after all that, photo A still there');
r = await req(api(A.sid, '/status')); ok(r.status === 200, 'session A still alive');
r = await req(api(A.sid, '/photos/' + pa.id), { cookie: A.cookie });
ok(DENY.includes(r.status), 'signed-in cookie without hostKey cannot GET a photo (' + r.status + ')');

// 2. who can upload
r = await upload(A.sid, jpeg(0, 'sidonly'), {});
ok(r.status === 401 || r.status === 403, 'sid alone (no credential) cannot upload (' + r.status + ')');
r = await upload(A.sid, jpeg(0, 'fakedev'), { dev: { deviceId: aTea.deviceId, token: randomKey() } });
ok(r.status === 403 && r.json?.error === 'forbidden', 'right deviceId + wrong token -> 403 {error:forbidden} (' + r.status + ')');
r = await upload(A.sid, jpeg(0, 'otherdev'), { dev: bTea });
ok(r.status === 401 || r.status === 403, "B's teacher device cannot upload into A (" + r.status + ')');
const pend = (await join(A.sid, 'Pending P')).dev;
r = await upload(A.sid, jpeg(0, 'pend'), { dev: pend });
ok(r.status === 403 && r.json?.error === 'not-approved', 'pending device upload -> 403 {error:not-approved} (' + r.status + ' ' + JSON.stringify(r.json) + ')');
await setRole(A.sid, A.hostKey, pend.deviceId, 'denied');
r = await upload(A.sid, jpeg(0, 'denied'), { dev: pend });
ok(r.status === 403 || r.status === 401, 'denied device upload refused (' + r.status + ')');
r = await upload(A.sid, jpeg(0, 'tea'), { dev: aTea });
ok(r.status === 201 && r.json?.photo?.state === 'reel', 'approved teacher device can upload (reel)');

// 3. random sid
const rs = randomSid();
for (const [label, p, opt] of [['status', '/status', {}], ['GET', '', { key: A.hostKey }], ['photo', '/photos/' + pa.id, { key: A.hostKey }], ['join', '/join', { method: 'POST', json: { name: 'x' } }]]) {
  r = await req(api(rs, p), opt); ok(r.status === 404, `random sid: ${label} -> 404 (${r.status})`);
}
r = await upload(rs, jpeg(0, 'rs'), { key: A.hostKey }); ok(r.status === 404, 'random sid: upload -> 404 (' + r.status + ')');
r = await req(api('not-a-sid!', '/status')); ok(r.status === 404 || r.status === 400, 'garbage sid -> 404/400 (' + r.status + ')');

// 4. teacher endpoints need sign-in; cross-origin refused
for (const [m, p] of [['POST', '/api/sessions'], ['GET', '/api/my/session'], ['GET', '/api/my/devices'], ['DELETE', '/api/my/devices/abcdefghijkl']]) {
  r = await req(p, { method: m, ...(m === 'POST' ? { json: {} } : {}) });
  ok(r.status === 401 || r.status === 403, `unsigned ${m} ${p} refused (${r.status})`);
  r = await req(p, { method: m, cookie: 'cast_session=eyJlIjoieEB4In0.forged', ...(m === 'POST' ? { json: {} } : {}) });
  ok(r.status === 401 || r.status === 403, `forged cookie ${m} ${p} refused (${r.status})`);
}
r = await req('/api/sessions', { method: 'POST', cookie: A.cookie, json: {}, headers: { origin: 'https://evil.example' } });
ok(r.status !== 200 && r.status !== 201 && !r.json?.hostKey, 'cross-origin POST /api/sessions with cookie refused, no hostKey leaked (' + r.status + ')');

// 5. cross-teacher isolation
r = await req('/api/my/session', { cookie: B.cookie });
ok(r.status === 200 && r.json?.sid === B.sid && r.json.sid !== A.sid, "teacher B's /api/my/session is B's own session, never A's");
r = await req(api(A.sid, '/photos/' + pb.id), { key: A.hostKey });
ok(r.status === 404, "A's hostKey cannot read B's photo via A's sid (" + r.status + ')');
r = await req(api(B.sid, '/photos/' + pb.id), { key: A.hostKey });
ok(DENY.includes(r.status), "A's hostKey cannot read B's photo via B's sid (" + r.status + ')');
r = await req(api(B.sid), { key: A.hostKey }); ok(DENY.includes(r.status), "A's hostKey cannot list B (" + r.status + ')');
r = await req(api(B.sid), { method: 'DELETE', key: A.hostKey }); ok(DENY.includes(r.status), "A's hostKey cannot end B (" + r.status + ')');
r = await req(api(B.sid, '/devices/' + bTea.deviceId), { method: 'DELETE', key: A.hostKey }); ok(DENY.includes(r.status), "A's hostKey cannot kick B's device (" + r.status + ')');
const la = (await req(api(A.sid), { key: A.hostKey })).json, lb = (await req(api(B.sid), { key: B.hostKey })).json;
ok(la && lb && !la.photos.some(p => p.id === pb.id) && !lb.photos.some(p => p.id === pa.id), 'each list holds only its own photos');

// 6. oversized, non-JPEG (host uploads)
r = await upload(A.sid, jpeg(MAX_PHOTO_BYTES + 1, 'big'), { key: A.hostKey }).catch(e => ({ status: 413, note: 'connection cut: ' + e.message }));   // early 413 can cut the socket mid-upload (local dev)
await wait(400);
ok(r.status === 413, 'photo of 1.5 MB + 1 byte -> 413 (' + r.status + ')');
r = await upload(A.sid, jpeg(MAX_PHOTO_BYTES - 1000, 'nearmax'), { key: A.hostKey });
ok(r.status === 201, 'photo just under 1.5 MB -> 201 (' + r.status + ')');
const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
for (const [label, body] of [['PNG bytes', Buffer.concat([png, Buffer.alloc(500)])], ['SVG labelled image/jpeg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
  ['FF D8 00 (bad magic)', Buffer.from([0xff, 0xd8, 0x00, 0x01, 0x02])], ['empty body', Buffer.alloc(0)]]) {
  r = await upload(A.sid, body, { key: A.hostKey });
  ok(r.status >= 400 && r.status < 500 && r.status !== 429, `${label} -> rejected (${r.status})`);
}

// 7. rate limit (per session)
await wait(400);
const q1 = await upload(A.sid, jpeg(0, 'rl1'), { key: A.hostKey, fast: true });
const q2 = await upload(A.sid, jpeg(0, 'rl2'), { key: A.hostKey, fast: true });
ok(q1.status === 201 && q2.status === 429, `two uploads < 300 ms apart: 201 then 429 (${q1.status}, ${q2.status})`);
await wait(400);

// 8. 120-photo cap (fresh teacher)
const C = await newTeacher();
let n = 0, bad = 0;
for (let i = 0; i < MAX_PHOTOS; i++) { const u = await upload(C.sid, jpeg(0, 'cap' + i), { key: C.hostKey }); if (u.status === 201) n++; else if (++bad < 3) console.log('  upload ' + (i + 1) + ' -> ' + u.status); }
ok(n === MAX_PHOTOS, `${MAX_PHOTOS} uploads accepted (${n})`);
r = await upload(C.sid, jpeg(0, 'capX'), { key: C.hostKey });
ok(r.status === 409 && r.json?.error === 'full', `photo ${MAX_PHOTOS + 1} -> 409 {error:"full"} (${r.status} ${JSON.stringify(r.json)})`);
ok((await req(api(C.sid), { key: C.hostKey })).json?.photos?.length === MAX_PHOTOS, `session C holds exactly ${MAX_PHOTOS}`);
await endSession(C.sid, C.hostKey);

// 9. sockets: host needs key, device needs its token, nothing leaks to devices
const hb = sock(A.sid, { role: 'host', key: wrong }); await hb.ready;
ok(!(await hb.next('state', 2500)), 'host hello with wrong key gets no state');
await Promise.race([hb.closed, wait(3000)]);
ok(hb.isClosed() && !hb.all.some(m => m.photos || m.t === 'photo'), 'host socket with wrong key is closed, no photos sent');
const hn = sock(A.sid, { role: 'host' }); await hn.ready;
ok(!(await hn.next('state', 2000)), 'host hello without key gets no state'); await Promise.race([hn.closed, wait(3000)]);
ok(hn.isClosed(), 'host socket without key is closed');
const camOld = sock(A.sid, { role: 'cam' }); await camOld.ready;
ok(!(await camOld.next('state', 2000)), 'v0.1 role cam is gone: no state'); camOld.close();
const dbad = sock(A.sid, { role: 'device', id: aStu.deviceId, token: randomKey() }); await dbad.ready;
ok(!(await dbad.next('state', 2000)), 'device hello with wrong token gets no state'); await Promise.race([dbad.closed, wait(3000)]);
ok(dbad.isClosed(), 'device socket with wrong token is closed');
const dB = sock(A.sid, devHello(bTea)); await dB.ready;
ok(!(await dB.next('state', 2000)), "B's device credential gets no state on A's socket"); dB.close();
const silent = sock(A.sid, null); await silent.ready;
const to = await silent.next(m => m.t === 'error', 7500);
ok(to?.error === 'hello-timeout', 'socket that never says hello gets {t:error, error:"hello-timeout"} within ~5 s (close frame optional locally)');
silent.close();

const stu = sock(A.sid, devHello(aStu)); await stu.ready;
const sst = await stu.next('state', 3000);
ok(sst && sst.status === 'student' && sst.role === 'student', 'student hello -> state student');
ok(sst && !('photos' in sst) && !('devices' in sst) && !('code' in sst), 'device state has no photos, devices or code: ' + JSON.stringify(sst));
const host = sock(A.sid, { role: 'host', key: A.hostKey }); await host.ready; await host.next('state', 3000);
const up = await upload(A.sid, jpeg(2000, 'devwatch'), { dev: aTea });
await host.next('photo', 3000);
await join(A.sid, 'Watcher'); await host.next('device', 3000);
if (up.json?.photo) await req(api(A.sid, '/photos/' + up.json.photo.id), { method: 'DELETE', key: A.hostKey });
await wait(1200);
const raw = JSON.stringify(stu.all);
ok(!stu.all.some(m => ['photo', 'inbox', 'deleted', 'device', 'settings', 'cams'].includes(m.t) || m.photos || m.photo || m.devices),
  'student socket gets no photo/inbox/deleted/device/meta messages: ' + stu.all.map(m => m.t).join(','));
ok(!/Phone A|Watcher/.test(raw) && !(up.json?.photo && raw.includes(up.json.photo.id)), "student never sees other devices' names or other photos' ids");
ok(!stu.all.some(m => m.t === '_raw') && !/\/9j\/|FFD8/i.test(raw), 'device socket never receives image bytes');
stu.send({ t: 'hello', role: 'host', key: wrong }); stu.send({ t: 'shown', id: pa.id });
await wait(800);
ok(!stu.all.some(m => m.photos), 'device re-hello as host with wrong key: still no photo list');
stu.close(); host.close();

// 10. after end, all 404
const late = sock(A.sid, devHello(aTea)); await late.ready; await late.next('state', 3000);
r = await endSession(A.sid, A.hostKey); ok(r.status === 204, 'end session A -> 204');
ok(!!(await late.next('ended', 3000)), 'open device socket gets {t:"ended"}');
await Promise.race([late.closed, wait(3000)]); ok(late.isClosed(), 'open device socket closed after end');
for (const [label, p, opt] of [['status', '/status', {}], ['GET', '', { key: A.hostKey }], ['photo', '/photos/' + pa.id, { key: A.hostKey }],
  ['DELETE photo', '/photos/' + pa.id, { method: 'DELETE', key: A.hostKey }], ['join', '/join', { method: 'POST', json: { name: 'late' } }],
  ['approve', '/devices/' + aStu.deviceId, { method: 'POST', key: A.hostKey, json: { role: 'teacher' } }], ['end again', '', { method: 'DELETE', key: A.hostKey }]]) {
  r = await req(api(A.sid, p), opt); ok(r.status === 404, `after end: ${label} -> 404 (${r.status})`);
}
r = await req('/api/join/' + A.code); ok(r.status === 404, 'after end: join code -> 404 (' + r.status + ')');
await wait(400);
r = await upload(A.sid, jpeg(0, 'after'), { dev: aTea }); ok(r.status === 404, 'after end: device upload -> 404 (' + r.status + ')');
r = await upload(A.sid, jpeg(0, 'after2'), { key: A.hostKey }); ok(r.status === 404, 'after end: host upload -> 404 (' + r.status + ')');
r = await req(api(A.sid), { key: A.hostKey }); ok(r.status === 404, 'after end: an upload did not resurrect the session');
const hs = sock(A.sid, { role: 'host', key: A.hostKey }); await hs.ready;
const hm = await hs.next(m => m.t === 'state' || m.t === 'ended', 2500);
ok(!hm || hm.t === 'ended', 'after end: host socket gets no state (' + (hm ? hm.t : 'nothing') + ')'); hs.close();
r = await req(api(B.sid, '/photos/' + pb.id), { key: B.hostKey }); ok(r.status === 200, 'ending A does not touch B');
await endSession(B.sid, B.hostKey);
process.exit();
