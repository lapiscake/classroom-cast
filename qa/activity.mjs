// v0.5 Activity log (superusers only): hidden (404) from everyone else; a QA teacher's sign-in, session start, extend and end are logged
// with counts; never logged: device names, join codes, full sids, IP addresses. /auth/me superuser flag; presenter Activity view.
import { ok, wait, req, api, login, createSession, upload, jpeg, device, endSession, pptrCookie, U } from './lib.mjs';
import { launch, newPage, find, click, bodyHas, until, advanced } from './ui.mjs';

const id = Math.random().toString(36).slice(2, 8);
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/, IPV6 = /(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}|[0-9a-f]{0,4}::[0-9a-f]{1,4}/i;
const me = async ck => (await req('/auth/me', { cookie: ck })).json || {};

// ---- hidden from everyone but superusers ----
const tck = await login('t' + id);
for (const p of ['/api/admin/activity', '/api/admin/activity.csv', '/api/admin/activity?days=90']) {
  let r = await req(p); ok(r.status === 404, `signed out: ${p} -> 404 (${r.status})`);
  r = await req(p, { cookie: tck }); ok(r.status === 404, `normal teacher: ${p} -> 404 (${r.status})`);
}
ok(!(await me(tck)).superuser, '/auth/me: no superuser flag for a normal teacher');
const ack = await login('admin' + id);   // email qa-admin<id>@… = QA admin
ok((await me(ack)).superuser === true, '/auth/me: superuser:true for the QA admin');

// ---- the teacher works: session, student device, photo, extend, end ----
const s = await createSession(tck);
const stu = await device(s.sid, s.hostKey, 'student', 'Zed Secret');
const tp = await device(s.sid, s.hostKey, 'teacher', 'Phone Secret');
await upload(s.sid, jpeg(3000, 'act1'), { dev: stu });
await upload(s.sid, jpeg(3000, 'act2'), { dev: tp });
let r = await req(api(s.sid, '/extend'), { method: 'POST', key: s.hostKey });
ok(r.status === 200 || r.status === 409, 'extend (' + r.status + ')');
await wait(1500);
r = await endSession(s.sid, s.hostKey); ok(r.status === 204, 'session ended');

// ---- QA admin reads the log ----
const get = async (q = '') => (await req('/api/admin/activity' + q, { cookie: ack })).json;
const mine = e => String(e.email || '').includes('t' + id);
const evs = await until(async () => { const j = await get('?days=7'); const e = (j?.events || []).filter(mine); return e.some(x => x.type === 'session-end') && j; }, 15000);
ok(!!evs, 'QA admin gets JSON with the teacher\'s events (session-end arrived)');
const j = evs || await get('?days=7') || {};
const ev = (j.events || []).filter(mine), types = ev.map(e => e.type);
console.log('  events: ' + types.join(', '));
ok(Array.isArray(j.events) && Array.isArray(j.users) && j.totals && ['signins', 'sessions', 'photos', 'teachers'].every(k => typeof j.totals[k] === 'number'), 'shape {events, users, totals:{signins, sessions, photos, teachers}}');
ok(['signin', 'session-start', 'extend', 'session-end'].every(x => types.includes(x)), 'events: signin, session-start, extend, session-end');
ok(ev.every(e => typeof e.ts === 'number' && e.type && 'dev' in e && 'place' in e), 'each event has ts, email, type, dev, place');
const st = ev.find(e => e.type === 'session-start'), en = ev.find(e => e.type === 'session-end');
ok(st && JSON.stringify(st.d || {}).includes(s.sid.slice(0, 6)), 'session-start has the sid prefix');
const d = en?.d || {}, ds = JSON.stringify(d);
console.log('  session-end d: ' + ds);
ok(/end/.test(ds), 'session-end says why (end)');
ok(/reel"?\s*:\s*1/.test(ds) && /inbox"?\s*:\s*1/.test(ds), 'session-end has photo counts (reel 1, inbox 1)');
ok(/student"?\s*:\s*1/.test(ds) && /teacher"?\s*:\s*1/.test(ds), 'session-end has devices by role (student 1, teacher 1)');
ok(/extend\w*"?\s*:\s*1/.test(ds), 'session-end has extends used = 1');
const row = (j.users || []).find(mine);
ok(row && row.sessions >= 1 && row.signins >= 1 && 'lastSeen' in row, `teacher row: sessions ${row?.sessions}, photos ${row?.photos}, sign-ins ${row?.signins}`);
ok(j.users.every(u => /qa/i.test(u.email)), 'QA admin sees only test accounts');

// ---- nothing private in JSON or CSV ----
const csvR = await req('/api/admin/activity.csv?days=7', { cookie: ack });
const csv = csvR.buf.toString();
ok(csvR.status === 200 && /text\/csv/.test(csvR.headers.get('content-type') || '') && csv.split('\n').length > 2, 'CSV download works');
ok(csv.includes('t' + id), 'CSV has the teacher\'s rows');
const json = JSON.stringify(j);
const codeRe = new RegExp('(?<!\\d)' + s.code + '(?!\\d)');
for (const [label, text] of [['JSON', json], ['CSV', csv]]) {
  ok(!/Zed Secret|Phone Secret/.test(text), `${label}: no device names`);
  ok(!text.includes(s.sid), `${label}: no full sid`);
  ok(!codeRe.test(text.replace(/\d{10,}/g, '')), `${label}: no join code`);
  ok(!IPV4.test(text) && !IPV6.test(text), `${label}: no IPv4/IPv6 address` + ((text.match(IPV4) || text.match(IPV6) || [''])[0] ? ' (found ' + (text.match(IPV4) || text.match(IPV6))[0] + ')' : ''));
}
// filters
const ft = await get('?days=30&type=extend&email=' + encodeURIComponent(row?.email || ''));
ok(ft && ft.events.length >= 1 && ft.events.every(e => e.type === 'extend' && mine(e)), 'type + email filters work');

// ---- presenter UI ----
const br = await launch();
try {
  const t = await newPage(br, 1280, 800); await t.browserContext().setCookie(pptrCookie(tck)); await advanced(t);
  await t.goto(U + '/'); await wait(1200);
  await click(t, 'Settings button', /settings/i, ['[data-act=settings]']); await wait(400);
  ok(!(await find(t, 'none', /^activity$/i, [], { quiet: true, visibleOnly: true })) && !(await t.evaluate(() => /\bActivity\b/.test(document.body.innerText))), 'normal teacher: no "Activity" anywhere');
  const a = await newPage(br, 1280, 800); await a.browserContext().setCookie(pptrCookie(ack)); await advanced(a);
  await a.goto(U + '/'); await wait(1200);
  await click(a, 'Settings button', /settings/i, ['[data-act=settings]']); await wait(400);
  ok(await a.evaluate(() => { const b = document.querySelector('#menu:not([hidden]) #activityBtn, [role=menu] [data-act=activity]'); if (b && b.offsetParent) { b.click(); return true; } return false; }), 'superuser: Settings has "Activity" (Start screen)');   // the Start-screen link sits under the open Settings panel
  ok(await bodyHas(a, /sign-?ins/i, 8000) && await bodyHas(a, /sessions/i, 1000) && await bodyHas(a, /photos/i, 1000), 'Activity view shows totals (sign-ins, sessions, photos)');
  ok(await bodyHas(a, new RegExp('t' + id), 8000), 'Activity view lists the teacher row');
  ok(!!(await find(a, 'Download CSV', /download csv|csv/i, [], { visibleOnly: true })), 'Activity view has "Download CSV"');
  ok(!!(await find(a, 'range picker 90', /^90( days)?$/i, ['[data-days="90"]'], { visibleOnly: true })), 'range picker has 90 days');
  await a.screenshot({ path: process.argv[2] + '/activity.png' }).catch(() => {});
} catch (e) { console.log('Error ' + e.message); }
await br.close();
process.exit();
