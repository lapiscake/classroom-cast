/* Shared helpers for Cast QA. Tests print PASS/FAIL lines; run.sh counts them.
   Env: U (server base URL), QA_TOKEN (server secret, enables POST /auth/qa sign-in). argv[2] = output dir. */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const U = (process.env.U || 'http://127.0.0.1:8787/').replace(/\/$/, '');
export const WSU = U.replace(/^http/, 'ws');
export const OUT = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
fs.mkdirSync(OUT, { recursive: true });
export const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024, MAX_PHOTOS = 120, RATE_MS = 300;
export const MAX_INBOX_PER_DEVICE = 10, STUDENT_GAP_MS = 3000, JOIN_GAP_MS = 500;
export const CODE_RE = /^\d{6}$/;   // v0.3: 6 digits, may start with 0 (always a string)
export const THEMES = { charcoal: 'rgb(31, 33, 36)', chalk: 'rgb(37, 56, 46)', slate: 'rgb(30, 39, 51)', black: 'rgb(0, 0, 0)' };

export const wait = ms => new Promise(r => setTimeout(r, ms));
export const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; return !!c; };
export const skip = m => console.log('SKIP ' + m);
export const uuid = () => crypto.randomUUID();
export const randomSid = () => { const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; let s = ''; for (const b of crypto.getRandomValues(new Uint8Array(26))) s += A[b & 31]; return s; };
export const randomKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

/* ---------- sign-in ---------- */
export async function login(user = 'cast' + Math.random().toString(36).slice(2, 8)) {
  if (!process.env.QA_TOKEN) throw new Error('QA_TOKEN not set (run via qa/run.sh, or export QA_TOKEN)');
  const r = await fetch(U + '/auth/qa', { method: 'POST', headers: { 'x-qa-token': process.env.QA_TOKEN, 'x-qa-user': user, origin: U } });
  const m = (r.headers.get('set-cookie') || '').match(/^([^=;]+)=([^;]*)/);
  if (!m) throw new Error('QA sign-in failed (' + r.status + '): check QA_TOKEN');
  if (m[1] !== 'cast_session') console.log('NOTE QA cookie is named ' + m[1] + ', expected cast_session');
  return { name: m[1], value: m[2], header: `${m[1]}=${m[2]}` };
}
/* The same cookie as a puppeteer cookie object. */
export const pptrCookie = c => ({ name: c.name, value: c.value, domain: new URL(U).hostname, path: '/', httpOnly: true, secure: U.startsWith('https') });

/* ---------- HTTP ---------- */
/* key = hostKey (Bearer); dev = {deviceId, token} (Authorization: Device id.token); json = object body. */
export async function req(p, { method = 'GET', key, dev, cookie, headers = {}, body, json, follow = false } = {}) {
  const h = { origin: U, ...headers };
  if (json !== undefined) { body = JSON.stringify(json); h['content-type'] = 'application/json'; if (method === 'GET') method = 'POST'; }
  if (key) h.authorization = 'Bearer ' + key;
  if (dev) h.authorization = `Device ${dev.deviceId}.${dev.token}`;
  if (cookie) h.cookie = cookie.header || cookie;
  const r = await fetch(U + p, { method, headers: h, body, redirect: follow ? 'follow' : 'manual' });
  const buf = Buffer.from(await r.arrayBuffer());
  let out = null; try { out = JSON.parse(buf.toString('utf8')); } catch {}
  return { status: r.status, headers: r.headers, buf, json: out };
}
export const api = (sid, rest = '') => `/api/sessions/${sid}${rest}`;

/* v0.2: one live session per teacher; POST returns 201 (new) or 200 (the existing one). Use a fresh login() per session. */
export async function createSession(cookie) {
  const r = await req('/api/sessions', { method: 'POST', cookie, json: {} });
  if (![200, 201].includes(r.status) || !r.json?.sid || !r.json?.hostKey) throw new Error('create session failed: ' + r.status + ' ' + r.buf.toString().slice(0, 200));
  return { ...r.json, created: r.status };   // {sid, hostKey, expiresAt, code, created}
}
/* A new teacher (own QA account) with a new session. */
export async function newTeacher(user) { const cookie = await login(user); return { cookie, ...(await createSession(cookie)) }; }

/* ---------- devices ---------- */
const lastJoin = new Map();
export async function join(sid, name = 'QA phone', { fast = false } = {}) {
  if (!fast) { const gap = Date.now() - (lastJoin.get(sid) || 0); if (gap < JOIN_GAP_MS + 100) await wait(JOIN_GAP_MS + 100 - gap); }
  lastJoin.set(sid, Date.now());
  const r = await req(api(sid, '/join'), { method: 'POST', json: { name } });
  if (!fast) lastJoin.set(sid, Date.now());   // same as upload
  r.dev = r.json?.deviceId ? { deviceId: r.json.deviceId, token: r.json.token } : null;
  return r;
}
export const setRole = (sid, key, deviceId, role, remember) => req(api(sid, '/devices/' + deviceId), { method: 'POST', key, json: remember === undefined ? { role } : { role, remember } });
/* join + approve: returns {deviceId, token} or throws. */
export async function device(sid, key, role = 'teacher', name = 'QA ' + role, remember = false) {
  const j = await join(sid, name);
  if (j.status !== 201 || !j.dev) throw new Error('join failed: ' + j.status + ' ' + j.buf.toString().slice(0, 200));
  const a = await setRole(sid, key, j.dev.deviceId, role, role === 'teacher' ? remember : undefined);
  if (a.status >= 300) throw new Error('approve failed: ' + a.status + ' ' + a.buf.toString().slice(0, 200));
  return j.dev;
}

/* Uploads are throttled per sid so the 300 ms server rate limit isn't hit by accident (pass {fast:true} to skip). */
const lastUp = new Map();
export async function upload(sid, bytes, { key, dev, cid = uuid(), w = 64, h = 48, fast = false, type = 'image/jpeg' } = {}) {
  if (!fast) { const gap = Date.now() - (lastUp.get(sid) || 0); if (gap < RATE_MS + 80) await wait(RATE_MS + 80 - gap); }
  lastUp.set(sid, Date.now());
  const headers = { 'content-type': type, 'x-capture-id': cid, 'x-width': String(w), 'x-height': String(h) };
  const r = await req(api(sid, '/photos'), { method: 'POST', key, dev, headers, body: bytes });
  if (!fast) lastUp.set(sid, Date.now());   // the server counts from arrival, which is late on a busy computer
  r.cid = cid; return r;
}
/* Minimal ZIP reader (stored or deflated entries): [{name, data}] in central-directory order. */
import zlib from 'zlib';
export function readZip(buf) {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) return [];
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = [];
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
    const ds = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(ds, ds + csize);
    out.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw) });
    p += 46 + nl + xl + cl;
  }
  return out;
}
export const endSession = (sid, key) => req(api(sid), { method: 'DELETE', key });
export const photoAction = (sid, key, id, action) => req(api(sid, '/photos/' + id), { method: 'POST', key, json: { action } });
export const hostGet = async (sid, key) => (await req(api(sid), { key })).json;

/* ---------- JPEG bytes ---------- */
// A real 64x48 JPEG (Chrome canvas.toBlob). Decodes in any browser.
export const TINY_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAwAEADASIAAhEBAxEB/8QAGAABAQEBAQAAAAAAAAAAAAAAAAYHBQP/xAAmEAEAAAMGBgMAAAAAAAAAAAAAAQQRBhMWZKPiAwUUNYKyIjFh/8QAGQEAAwADAAAAAAAAAAAAAAAAAAIEAQMF/8QAJBEAAQMDAgcBAAAAAAAAAAAAAAECEQMEEhNRFBUhQWKhseH/2gAMAwEAAhEDEQA/APMGpNSJJxLe31p6xBlo1INgU8v8vX6ZaL603YJnw9oIEqpBJXo6LsZkAMGkNSZaqcYZDW2maqIW2dZlPLJdipEtjDIa20xhkNbabJC3i6O/06tpuwTPh7QQLv8AM7SdfIcWV6O7vKfK8rSkYR+qfjgEcsqc+7qNqPRWr2ADBKAAAAAAAAAAB//Z', 'base64');

/* A valid JPEG of exactly `size` bytes (>= base + 20): TINY_JPEG with COM (FF FE) segments inserted after SOI.
   `tag` makes each photo's bytes unique. */
export function jpeg(size = 0, tag = uuid()) {
  const t = Buffer.from('cast-qa ' + tag);
  const seg = (payload) => { const b = Buffer.alloc(4 + payload.length); b[0] = 0xff; b[1] = 0xfe; b.writeUInt16BE(payload.length + 2, 2); payload.copy(b, 4); return b; };
  const parts = [TINY_JPEG.subarray(0, 2), seg(t)];
  let len = TINY_JPEG.length + 4 + t.length;
  while (size && len < size) {
    const need = size - len;                    // each COM segment adds 4 header bytes + payload (payload <= 65533)
    if (need < 5) { parts[1] = seg(Buffer.concat([t, Buffer.alloc(need, 0x20)])); len += need; break; }
    const pl = Math.min(65533, need - 4);
    parts.push(seg(Buffer.alloc(pl, 0x41))); len += 4 + pl;
  }
  return Buffer.concat([...parts, TINY_JPEG.subarray(2)]);
}
/* Write a JPEG to OUT and return its path (for <input type=file> uploads). */
export function jpegFile(name, size = 0) { const p = path.join(OUT, name); fs.writeFileSync(p, jpeg(size, name)); return p; }

/* ---------- WebSocket ---------- */
/* Opens /api/sessions/:sid/ws. hello = {role:'host', key} | {role:'device', id, token} | null (send nothing). devHello(dev) builds the device one.
   Returns {ws, msgs, next(pred, ms), send, closed (promise of close code), isClosed()}. */
export function sock(sid, hello) {
  const ws = new WebSocket(`${WSU}/api/sessions/${sid}/ws`);
  const msgs = [], waiters = [], all = [];   // all = every message ever received (next() consumes from msgs only)
  let closedCode = null, resolveClosed; const closed = new Promise(r => resolveClosed = r);
  ws.onmessage = e => {
    let m; try { m = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString()); } catch { m = { t: '_raw', raw: e.data }; }
    all.push(m); msgs.push(m); for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
  };
  ws.onclose = e => { closedCode = e.code; resolveClosed(e.code); for (const w of waiters.splice(0)) w.res(null); };
  ws.onerror = () => {};
  const opened = new Promise(r => { ws.onopen = () => r(true); setTimeout(() => r(false), 5000); });
  const send = m => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const next = (pred, ms = 3000) => {
    const p = typeof pred === 'string' ? (m => m.t === pred) : pred;
    const had = msgs.find(p); if (had) { msgs.splice(msgs.indexOf(had), 1); return Promise.resolve(had); }
    if (closedCode !== null) return Promise.resolve(null);
    return new Promise(res => { const w = { pred: p, res: m => { clearTimeout(tm); if (m) { const i = msgs.indexOf(m); if (i >= 0) msgs.splice(i, 1); } res(m); } }; const tm = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); res(null); }, ms); waiters.push(w); });
  };
  const ready = opened.then(o => { if (o && hello) send({ t: 'hello', ...hello }); return o; });
  return { ws, msgs, all, next, send, closed, ready, isClosed: () => closedCode !== null, close: () => { try { ws.close(); } catch {} } };
}

export const devHello = d => ({ role: 'device', id: d.deviceId, token: d.token });
