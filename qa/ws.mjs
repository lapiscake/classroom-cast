// WebSocket contract (v0.2): host state (devices, code, joinOpen), device state/status, device events, photo/inbox broadcast,
// shown -> photo-state relay, ping/pong, deleted, settings, ended.
import { ok, req, api, newTeacher, upload, endSession, jpeg, wait, sock, join, setRole, photoAction, devHello } from './lib.mjs';

const s = await newTeacher();
const h1 = sock(s.sid, { role: 'host', key: s.hostKey }); ok(await h1.ready, 'host socket opens');
const st = await h1.next('state', 3000);
ok(st && st.expiresAt === s.expiresAt && Array.isArray(st.photos) && Array.isArray(st.devices), 'host hello -> {t:state, expiresAt, photos, devices}');
ok(st && st.code === s.code && st.joinOpen === true, 'host state has code and joinOpen:true');
ok(st && !('cams' in st), 'host state has no v0.1 cams field');

// a device joins -> host gets {t:device}; device socket gets state pending
const j = await join(s.sid, 'Ana');
const dev = j.dev;
ok(j.status === 201 && j.json?.status === 'pending', 'POST join -> 201 pending');
const dv = await h1.next(m => m.t === 'device' && m.device?.id === dev?.deviceId, 3000);
ok(dv && dv.device.name === 'Ana' && dv.device.role === 'pending', 'host gets {t:device} with role pending, name');
ok(dv && Object.keys(dv.device).sort().join() === 'at,id,name,online,role', 'Device = {id,name,role,at,online}: ' + Object.keys(dv?.device || {}).join());
const d1 = sock(s.sid, devHello(dev)); await d1.ready;
const ds = await d1.next('state', 3000);
ok(ds && ds.status === 'pending' && ds.name === 'Ana', 'device hello -> {t:state, status:pending, name}');
ok(!!(await h1.next(m => m.t === 'device' && m.device?.id === dev.deviceId && m.device.online === true, 3000)), 'host gets device online:true when its socket connects');

// approve as student -> device {t:status}
await setRole(s.sid, s.hostKey, dev.deviceId, 'student');
ok((await d1.next('status', 3000))?.status === 'student', 'device gets {t:status, status:student}');
ok(!!(await h1.next(m => m.t === 'device' && m.device?.id === dev.deviceId && m.device.role === 'student', 3000)), 'host gets {t:device} role student');

// second host sees devices
const h2 = sock(s.sid, { role: 'host', key: s.hostKey }); await h2.ready;
const st2 = await h2.next('state', 3000);
ok(st2 && st2.devices.some(d => d.id === dev.deviceId && d.role === 'student' && d.online), 'second host state lists the online student');

// student upload -> inbox to hosts, photo-state inbox to device
const u = await upload(s.sid, jpeg(2500, 'stu'), { dev });
const p = u.json?.photo;
ok(u.status === 201 && p?.state === 'inbox' && p.seq === 0, 'student upload -> state inbox, seq 0');
const ib1 = await h1.next(m => m.t === 'inbox' && m.photo?.id === p?.id, 3000), ib2 = await h2.next(m => m.t === 'inbox' && m.photo?.id === p?.id, 3000);
ok(ib1 && ib2, 'both hosts get {t:inbox, photo}');
await wait(300); ok(!h1.msgs.some(m => m.t === 'photo' && m.photo?.id === p?.id), 'inbox photo is NOT sent as {t:photo}');
ok((await d1.next(m => m.t === 'photo-state' && m.id === p?.id, 3000))?.state === 'inbox', 'device gets photo-state inbox');
// show -> photo with show:true, seq assigned
let r = await photoAction(s.sid, s.hostKey, p?.id, 'show');
ok(r.status < 300, 'POST photos/:id {action:show} ok (' + r.status + ')');
const sh = await h1.next(m => m.t === 'photo' && m.photo?.id === p?.id, 3000);
ok(sh && sh.show === true && sh.photo.state === 'reel' && sh.photo.seq >= 1, 'hosts get {t:photo, show:true} with state reel, seq assigned');
ok((await d1.next(m => m.t === 'photo-state' && m.id === p?.id, 3000))?.state === 'reel', 'device gets photo-state reel');
h1.send({ t: 'shown', id: p?.id });
ok((await d1.next(m => m.t === 'photo-state' && m.id === p?.id, 3000))?.state === 'shown', 'host {t:shown} -> device photo-state shown');

// ping/pong
h1.send({ t: 'ping' });
ok(!!(await h1.next('pong', 2000)), 'host {t:ping} -> {t:pong}');

// discard -> deleted to hosts, photo-state discarded to device
await wait(3100);
const u2 = await upload(s.sid, jpeg(2500, 'stu2'), { dev });
const p2 = u2.json?.photo; await h1.next('inbox', 3000); await d1.next(m => m.t === 'photo-state' && m.id === p2?.id, 2000);
r = await req(api(s.sid, '/photos/' + p2?.id), { method: 'DELETE', key: s.hostKey });
ok(r.status === 204, 'discard (DELETE) inbox photo -> 204');
ok((await h2.next(m => m.t === 'deleted' && m.id === p2?.id, 3000)), 'hosts get {t:deleted, id}');
ok((await d1.next(m => m.t === 'photo-state' && m.id === p2?.id, 3000))?.state === 'discarded', 'device gets photo-state discarded');

// settings
r = await req(api(s.sid, '/settings'), { method: 'POST', key: s.hostKey, json: { joinOpen: false } });
ok(r.status < 300, 'POST settings joinOpen:false ok');
ok((await h2.next('settings', 3000))?.joinOpen === false, 'hosts get {t:settings, joinOpen:false}');
await req(api(s.sid, '/settings'), { method: 'POST', key: s.hostKey, json: { joinOpen: true } });

// device leaves -> online false
d1.close();
ok(!!(await h1.next(m => m.t === 'device' && m.device?.id === dev.deviceId && m.device.online === false, 4000)), 'host gets device online:false when its socket closes');
const d2 = sock(s.sid, devHello(dev)); await d2.ready;
const ds2 = await d2.next('state', 3000);
ok(ds2 && ds2.status === 'student' && ds2.role === 'student', 'device reconnect -> state status/role student');

// ended
r = await endSession(s.sid, s.hostKey); ok(r.status === 204, 'end session 204');
const e = await Promise.all([h1, h2, d2].map(x => x.next('ended', 3000)));
ok(e.every(Boolean), 'every socket (2 hosts, 1 device) gets {t:ended}');
await Promise.race([Promise.all([h1, h2, d2].map(x => x.closed)), wait(4000)]);
ok([h1, h2, d2].every(x => x.isClosed()), 'every socket is closed after ended');
process.exit();
