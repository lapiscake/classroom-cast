/* One classroom session = one Durable Object (SQLite storage). Holds devices and photo bytes until the session ends or expires.
   Limits mirror app/js/shared/proto.js. HTTP + WebSocket contract: README.md. */
import { VERSION } from './version.js';
import { DurableObject } from 'cloudflare:workers';
import { sha256, sameStr, json, randomKey, newId, ID_RE, KEY_RE, readJson } from './util.js';
import { audit, shortSid } from './audit.js';

const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;
const MAX_PHOTOS = 120;              // reel + inbox
const MAX_INBOX_PER_DEVICE = 10;
const STUDENT_UPLOAD_GAP_MS = 3000;
const UPLOAD_GAP_MS = 300;
const UNSEND_MS = 10e3;              // a device may unsend its own photo for 10 s
const EXTEND_MS = 3600e3;            // +1 h per extend
const MAX_SESSION_MS = 12 * 3600e3;  // never more than 12 h after creation (QA_MAX_MS overrides)           // at most 1 upload per 300 ms per session
const JOIN_GAP_MS = 500;             // at most 1 join per 500 ms per session
const MAX_DEVICES = 80, MAX_PENDING = 40;
const NAME_MAX = 30;
const HELLO_MS = 5000;               // first WS message must be hello within 5 s
const PDF_MAX = 5 * 1024 * 1024, PDF_PART = 512 * 1024, PDF_WAITING = 3;   // v1.10 PDFs from the teacher's phone, waiting for a computer to convert them
const PDF_OLD_WAIT_MS = 60e3;
const PDF_STALE_MS = 20e3;           // a computer that stopped reporting for this long loses the job
const MAX_SOCKETS = 200;
const MAX_VIEWERS = 100;             // v1.7 class viewers; leaves sockets for the teacher and phones
const MAX_INK_MSG = 900e3;
const SESSION_TTL_FALLBACK = 4 * 3600e3;
const CAPTURE_RE = /^[A-Za-z0-9-]{8,64}$/;
const BOARD_RE = /^b[0-9a-z]{8}$/, BG_RE = /^[a-z]{1,12}$/, SCREEN_RE = /^[A-Za-z0-9-]{8,40}$/;
const MAIN_GRACE_MS = 15e3;           // v1.14: a main screen that lost its connection keeps its place this long
const ROLES = ['student', 'teacher', 'denied'];

const ended = () => json({ error: 'ended' }, 404);
const noContent = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
const dim = v => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 && n <= 20000 ? n : 0; };
const cleanName = v => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, '').trim().slice(0, NAME_MAX).trim() : '';
const PHOTO_COLS = 'id, seq, w, h, bytes, at, fromId, name, state';
const toMeta = r => r && ({ id: r.id, seq: r.seq, w: r.w, h: r.h, bytes: r.bytes, at: r.at, from: r.fromId, name: r.name, state: r.state });

export class Session extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.meta = undefined;       // cached meta row; null = not initialised / wiped
    this.watch = undefined;      // v1.7 class viewing: null = off, else {code, key, by, cur:[photo ids on screen]}
    this.main = undefined;       // v1.14 main screen: null = none yet, else {by, gone, clean}; the other screens of the teacher are pen screens
    this.watchQ = Promise.resolve();
    this.lastUpload = 0;
    this.lastJoin = 0;
    this.lastByDevice = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  /* ---- storage ---- */
  loadMeta() {
    if (this.meta !== undefined) return this.meta;
    // Read-only probe: an uninitialised DO never gets tables or rows from a GET.
    const has = this.sql.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'").toArray().length > 0;
    this.meta = has ? (this.sql.exec('SELECT * FROM meta LIMIT 1').toArray()[0] || null) : null;
    if (this.meta) this.meta.joinOpen = !!this.meta.joinOpen;
    return this.meta;
  }

  /* Live session meta, or null (also wipes an expired or pre-v0.2 one). */
  async live() {
    const m = this.loadMeta();
    if (!m) return null;
    if (Date.now() >= m.expiresAt || !m.ownerKey) { await this.wipe(m.ownerKey ? 'expiry' : 'wipe'); return null; }
    await this.loadWatch(); await this.loadMain();
    return m;
  }

  async loadWatch() {
    if (this.watch === undefined) { const w = (await this.ctx.storage.get('watch')) || null; if (this.watch === undefined) this.watch = w; }
    return this.watch;
  }

  async loadMain() {
    if (this.main === undefined) { const v = (await this.ctx.storage.get('main')) || null; if (this.main === undefined) this.main = v; }
    return this.main;
  }

  async isLive() { return !!(await this.live()); }

  /* reason: 'end' (teacher), 'expiry' (alarm / late request) or 'wipe' (legacy cleanup). Logs session-end with counts only. */
  async wipe(reason = 'wipe') {
    const m = this.loadMeta();
    if (m && m.ownerKey) {
      try {
        const photos = this.sql.exec('SELECT state, COUNT(*) AS n FROM photos GROUP BY state').toArray();
        const devices = {};
        for (const r of this.sql.exec('SELECT role, COUNT(*) AS n FROM devices GROUP BY role').toArray()) devices[r.role] = r.n;
        const created = m.createdAt || (m.expiresAt - SESSION_TTL_FALLBACK);
        const d = { s: shortSid(m.sid), why: reason, mins: Math.max(0, Math.round((Date.now() - created) / 60e3)),
          reel: photos.find(r => r.state === 'reel')?.n || 0, inbox: photos.find(r => r.state === 'inbox')?.n || 0,
          devices, peak: (await this.ctx.storage.get('peak')) || 0, extends: (await this.ctx.storage.get('extends')) || 0 };
        audit(this.env, { e: m.owner, type: 'session-end', d }, this.ctx);
      } catch (e) { console.error('session-end log', e); }
    }
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send('{"t":"ended"}'); } catch {}
      try { ws.close(4000, 'ended'); } catch {}
    }
    const w = await this.loadWatch();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.meta = null; this.watch = null; this.main = null; this.pdfOk = false;
    if (m && m.ownerKey) {
      try { await this.env.OWNER.get(this.env.OWNER.idFromName(m.ownerKey)).clearActive(m.sid); } catch (e) { console.error('owner clear', e); }
      try { await this.env.CODES.get(this.env.CODES.idFromName('codes')).release(m.code, m.sid); } catch (e) { console.error('code release', e); }
      if (w) try { await this.env.CODES.get(this.env.CODES.idFromName('codes')).release(w.code, m.sid, 'w:'); } catch (e) { console.error('watch code release', e); }
    }
  }

  /* RPC from the Owner DO. */
  async init({ sid, hostHash, owner, ownerKey, code, expiresAt }) {
    if (this.loadMeta()) throw new Error('session exists');
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (sid TEXT PRIMARY KEY, hostHash TEXT NOT NULL, owner TEXT, ownerKey TEXT, code TEXT, joinOpen INTEGER NOT NULL DEFAULT 1, createdAt INTEGER, expiresAt INTEGER NOT NULL, seq INTEGER NOT NULL DEFAULT 0)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT, role TEXT NOT NULL, tokenHash TEXT NOT NULL, at INTEGER, trust TEXT)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, w INTEGER, h INTEGER, bytes INTEGER, at INTEGER, fromId TEXT, name TEXT, state TEXT NOT NULL, captureId TEXT UNIQUE, data BLOB)');
    this.sql.exec('INSERT INTO meta (sid, hostHash, owner, ownerKey, code, joinOpen, createdAt, expiresAt, seq) VALUES (?, ?, ?, ?, ?, 1, ?, ?, 0)', sid, hostHash, owner || '', ownerKey, code, Date.now(), expiresAt);
    this.meta = { sid, hostHash, owner: owner || '', ownerKey, code, joinOpen: true, createdAt: Date.now(), expiresAt, seq: 0 };
    await this.ctx.storage.setAlarm(expiresAt);
    return { expiresAt };
  }

  /* RPC from the Owner DO: a remembered phone joins as role teacher (new per-session token). */
  async admitTrusted({ deviceId, name }) {
    const m = await this.live();
    if (!m || !ID_RE.test(deviceId)) return null;
    const token = randomKey(), tokenHash = await sha256(token);
    const cur = this.deviceRow(deviceId);
    name = cleanName(name) || (cur && cur.name) || 'Teacher phone';
    if (cur) this.sql.exec("UPDATE devices SET role = 'teacher', tokenHash = ?, name = ? WHERE id = ?", tokenHash, name, deviceId);
    else {
      if (this.sql.exec('SELECT COUNT(*) AS n FROM devices').one().n >= MAX_DEVICES) return null;
      this.sql.exec("INSERT INTO devices (id, name, role, tokenHash, at) VALUES (?, ?, 'teacher', ?, ?)", deviceId, name, tokenHash, Date.now());
    }
    for (const ws of this.deviceSockets(deviceId)) { try { ws.close(4002, 'replaced'); } catch {} }   // old token is gone
    this.send('host', { t: 'device', device: this.device(deviceId) });
    return { sid: m.sid, deviceId, token, role: 'teacher', name };
  }

  /* ---- auth ---- */
  async isHost(m, key) {
    return typeof key === 'string' && KEY_RE.test(key) && sameStr(await sha256(key), m.hostHash);
  }
  async hostReq(m, req) {
    const a = req.headers.get('Authorization') || '';
    return a.startsWith('Bearer ') && this.isHost(m, a.slice(7).trim());
  }
  async deviceAuth(id, token) {
    if (typeof id !== 'string' || !ID_RE.test(id) || typeof token !== 'string' || !KEY_RE.test(token)) return null;
    const row = this.deviceRow(id);
    return row && sameStr(await sha256(token), row.tokenHash) ? row : null;
  }
  async deviceReq(req) {
    const mt = (req.headers.get('Authorization') || '').match(/^Device ([0-9a-z]{12})\.([A-Za-z0-9_-]{43})$/);
    return mt ? this.deviceAuth(mt[1], mt[2]) : null;
  }

  /* ---- helpers ---- */
  deviceRow(id) { return this.sql.exec('SELECT * FROM devices WHERE id = ?', id).toArray()[0] || null; }
  device(id, except) {
    const r = typeof id === 'string' ? this.deviceRow(id) : id;
    return r && { id: r.id, name: r.name, role: r.role, at: r.at, online: this.deviceSockets(r.id).some(ws => ws !== except) };
  }
  deviceList() { return this.sql.exec('SELECT * FROM devices ORDER BY at').toArray().map(r => this.device(r)); }
  photo(id) { return toMeta(this.sql.exec(`SELECT ${PHOTO_COLS} FROM photos WHERE id = ?`, id).toArray()[0]); }
  photoList() { return this.sql.exec(`SELECT ${PHOTO_COLS} FROM photos ORDER BY state = 'inbox', seq, at`).toArray().map(toMeta); }
  attached(ws) { try { return ws.deserializeAttachment() || {}; } catch { return {}; } }
  sockets(role) { return this.ctx.getWebSockets().filter(ws => { const a = this.attached(ws); return a.authed && a.role === role; }); }
  deviceSockets(id) { return this.ctx.getWebSockets().filter(ws => { const a = this.attached(ws); return a.authed && (a.role === 'device' || a.role === 'pen') && a.id === id; }); }
  sendTo(list, msg) { const s = JSON.stringify(msg); for (const ws of list) { try { ws.send(s); } catch {} } }
  send(role, msg) { this.sendTo(this.sockets(role), msg); }
  /* v1.14: every screen that shows the reel = host screens + pen screens (the teacher's own approved devices) */
  screens() { return [...this.sockets('host'), ...this.sockets('pen')]; }
  sendScreens(msg) { this.sendTo(this.screens(), msg); }
  closePens(id, code, why) { for (const ws of this.sockets('pen')) if (this.attached(ws).id === id) { try { ws.close(code, why); } catch {} } }
  sendDevice(id, msg) { if (id && id !== 'host') this.sendTo(this.deviceSockets(id), msg); }
  hostState(m) { return { t: 'state', v: VERSION, expiresAt: m.expiresAt, code: m.code, joinOpen: m.joinOpen, devices: this.deviceList(), photos: this.photoList(), watch: this.watchState(), pdfs: this.pdfList(), main: this.mainState() }; }
  /* what the teacher's own device may know: the reel and the teacher's devices; no code, students, Inbox or class viewing */
  penState(m) { return { t: 'state', v: VERSION, expiresAt: m.expiresAt, photos: this.photoList().filter(p => p.state === 'reel'), devices: this.deviceList().filter(d => d.role === 'teacher'), main: this.mainState() }; }

  /* ---- v1.14 main screen / pen screens. Marks, notes and boards pass between them ('sync'); nothing of that is stored or read here ---- */
  mainOn(except) { const by = this.main && this.main.by; return !!by && this.sockets('host').some(ws => ws !== except && this.attached(ws).by === by); }
  mainState(except) { return this.main ? { by: this.main.by, on: this.mainOn(except) } : null; }
  async setMain(v) { this.main = v; await this.ctx.storage.put('main', v); }
  /* A screen says hello: the first one is the main screen and stays it. Another one takes over by itself only when it was just opened
     and the main screen was closed (or has been gone for a while); a pen screen that reconnects never does. */
  async pickMain(by, want) {
    const M = this.main;
    if (M && M.by === by) { if (M.gone) await this.setMain({ by }); return; }
    if (!M || (want !== 'pen' && !this.mainOn() && (M.clean || Date.now() - (M.gone || 0) > MAIN_GRACE_MS))) await this.setMain({ by });
  }

  /* v1.10 PDF from the teacher's phone: the phone sends the file in parts, a host screen claims it, converts it, uploads the pages
     as photos and ends the job. The bytes are deleted as soon as the job ends; the row stays so the phone can ask how it went.
     state: up (arriving) → ready → work (claimed by a screen) → done | failed | cancelled */
  pdfTables() {
    if (this.pdfOk) return; this.pdfOk = true;
    this.sql.exec('CREATE TABLE IF NOT EXISTS pdfs (id TEXT PRIMARY KEY, fromId TEXT, name TEXT, size INTEGER, state TEXT, screen TEXT, seen INTEGER, at INTEGER)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS pdfparts (id TEXT, i INTEGER, data BLOB, PRIMARY KEY (id, i))');
  }
  pdfRow(id) { this.pdfTables(); return this.sql.exec('SELECT * FROM pdfs WHERE id = ?', id).toArray()[0] || null; }
  pdfList() { this.pdfTables(); return this.sql.exec("SELECT id, name, size FROM pdfs WHERE state IN ('ready', 'work') ORDER BY at").toArray(); }
  pdfState(r) { return { id: r.id, state: r.state, screen: this.sockets('host').length ? (this.current() ? 'new' : 'old') : '' }; }   // screen: is Cast open on a computer, and up to date?
  current() { return this.sockets('host').some(ws => this.attached(ws).v === VERSION); }
  pdfEnd(r, state) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM pdfparts WHERE id = ?', r.id);
      this.sql.exec('UPDATE pdfs SET state = ? WHERE id = ?', state, r.id);
    });
    this.send('host', { t: 'pdf-gone', id: r.id });
  }
  async pdfReq(m, req, rest) {
    const mt = rest.match(/^\/pdfs(?:\/([A-Za-z0-9-]{8,48})(?:\/(\d{1,2}))?)?$/), meth = req.method;
    if (!mt) return json({ error: 'not found' }, 404);
    const host = await this.hostReq(m, req), d = host ? null : await this.deviceReq(req);
    if (!host && (!d || d.role !== 'teacher')) return json({ error: 'forbidden' }, 403);
    const [, id, part] = mt;
    if (!id) {   // announce
      if (meth !== 'POST' || !d) return json({ error: 'method' }, 405);
      const b = await readJson(req);
      if (!b || !/^[A-Za-z0-9-]{8,48}$/.test(b.id || '') || !Number.isInteger(b.size) || b.size < 8) return json({ error: 'bad request' }, 400);
      if (b.size > PDF_MAX) return json({ error: 'too-large' }, 413);
      const cur = this.pdfRow(b.id);
      if (cur) return cur.fromId === d.id ? json(this.pdfState(cur)) : json({ error: 'forbidden' }, 403);
      for (const old of this.sql.exec("SELECT * FROM pdfs WHERE fromId = ? AND state = 'up'", d.id).toArray()) this.pdfEnd(old, 'cancelled');   // left over from a reload
      if (this.sql.exec("SELECT COUNT(*) AS n FROM pdfs WHERE state IN ('up', 'ready', 'work')").one().n >= PDF_WAITING) return json({ error: 'busy' }, 409);
      const name = typeof b.name === 'string' ? b.name.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, '').trim().slice(0, 120) : '';
      this.sql.exec("INSERT INTO pdfs (id, fromId, name, size, state, at) VALUES (?, ?, ?, ?, 'up', ?)", b.id, d.id, name || 'PDF', b.size, Date.now());
      return json(this.pdfState(this.pdfRow(b.id)), 201);
    }
    const data = meth === 'PUT' ? await this.readCapped(req) : null;   // before any refusal: answering with the body unread can cut the connection, and the phone would retry forever
    let r = this.pdfRow(id);
    if (!r || (d && r.fromId !== d.id)) return json({ error: 'not found' }, 404);
    if (part !== undefined) {   // one part; sending it again is harmless
      const i = Number(part), n = Math.ceil(r.size / PDF_PART);
      if (meth !== 'PUT' || !d || !(i < n)) return json({ error: 'bad request' }, 400);
      if (r.state !== 'up') return json(this.pdfState(r));
      if (!data || data.byteLength !== (i === n - 1 ? r.size - i * PDF_PART : PDF_PART)) return json({ error: 'bad part' }, 400);
      if (i === 0 && !new TextDecoder('latin1').decode(data.subarray(0, 1024)).includes('%PDF-')) { this.pdfEnd(r, 'failed'); return json({ error: 'not-pdf' }, 415); }
      if (!(await this.live())) return ended();
      r = this.pdfRow(id); if (!r || r.state !== 'up') return r ? json(this.pdfState(r)) : json({ error: 'not found' }, 404);   // stopped meanwhile
      this.sql.exec('INSERT OR REPLACE INTO pdfparts (id, i, data) VALUES (?, ?, ?)', id, i, data.buffer);
      if (this.sql.exec('SELECT COUNT(*) AS n FROM pdfparts WHERE id = ?', id).one().n === n) {
        this.sql.exec("UPDATE pdfs SET state = 'ready' WHERE id = ?", id); r.state = 'ready';
        this.send('host', { t: 'pdf', pdf: { id, name: r.name, size: r.size } });
      }
      return json(this.pdfState(r));
    }
    const open = ['up', 'ready', 'work'].includes(r.state);
    if (meth === 'DELETE') { if (open) this.pdfEnd(r, 'cancelled'); return noContent(); }
    if (!host) return json({ error: 'forbidden' }, 403);
    if (meth === 'GET') {
      if (r.state !== 'work') return json({ error: 'gone' }, 410);
      const out = new Uint8Array(r.size); let o = 0;
      for (const p of this.sql.exec('SELECT data FROM pdfparts WHERE id = ? ORDER BY i', id)) { out.set(new Uint8Array(p.data), o); o += p.data.byteLength; }
      return new Response(out, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Cache-Control': 'private, no-store' } });
    }
    if (meth !== 'POST') return json({ error: 'method' }, 405);
    const b = await readJson(req);
    if (!b || typeof b.by !== 'string' || !SCREEN_RE.test(b.by)) return json({ error: 'bad request' }, 400);
    r = this.pdfRow(id);
    if (b.action === 'claim') {   // two screens may be open: only one converts
      if (!['ready', 'work'].includes(r.state)) return json({ error: 'gone' }, 410);
      if (r.state === 'work' && r.screen !== b.by && Date.now() - r.seen < PDF_STALE_MS) return json({ error: 'taken' }, 409);
      // a page left open since before an update may convert far slower: it only gets the job when no up-to-date screen takes it
      if (r.state === 'ready' && b.v !== VERSION && this.current() && Date.now() - r.at < PDF_OLD_WAIT_MS) return json({ error: 'taken' }, 409);
      this.sql.exec("UPDATE pdfs SET state = 'work', screen = ?, seen = ? WHERE id = ?", b.by, Date.now(), id);
      return json({ ok: true });
    }
    if (b.action === 'end' && ['done', 'failed', 'cancelled'].includes(b.state)) {
      if (r.state !== 'work' || r.screen !== b.by) return json({ error: 'gone' }, 410);
      this.pdfEnd(r, b.state);
      return json({ ok: true });
    }
    return json({ error: 'bad request' }, 400);
  }
  /* still converting (every page, and every 5 s) */
  pdfBeat(ws, msg) {
    const r = typeof msg.id === 'string' ? this.pdfRow(msg.id) : null;
    if (!r || r.state !== 'work' || r.screen !== msg.by) { ws.send(JSON.stringify({ t: 'pdf-gone', id: String(msg.id).slice(0, 48) })); return; }
    this.sql.exec('UPDATE pdfs SET seen = ? WHERE id = ?', Date.now(), r.id);
  }

  watchState() { const w = this.watch; return w ? { on: true, code: w.code, key: w.key, by: w.by, n: this.sockets('viewer').length } : { on: false }; }

  /* v1.7 class viewing. Host turns it on (new code + key each time) or off; `by` = the host screen being shown.
     Viewers hold only the key: they can read what is on screen now, nothing else. Ink is relayed, never stored. */
  setWatch(m, b) {   // one at a time: two quick requests must not allocate two codes
    const run = this.watchQ.then(async () => {
      if (!(await this.live())) return ended();
      const codes = this.env.CODES.get(this.env.CODES.idFromName('codes'));
      if (b.on) {
        if (this.watch) this.watch = { ...this.watch, by: b.by, cur: [] };
        else { const key = randomKey(); this.watch = { code: await codes.allocate(m.sid, m.expiresAt, key), key, by: b.by, cur: [] }; }
        await this.ctx.storage.put('watch', this.watch);
      } else if (this.watch) {
        const old = this.watch; this.watch = null;
        await this.ctx.storage.delete('watch');
        for (const ws of this.sockets('viewer')) { try { ws.send('{"t":"watch-off"}'); ws.close(4004, 'watch off'); } catch {} }
        try { await codes.release(old.code, m.sid, 'w:'); } catch (e) { console.error('watch code release', e); }
      }
      const s = this.watchState();
      this.send('host', { t: 'watch', watch: s });
      return json(s);
    });
    this.watchQ = run.catch(() => {});
    return run;
  }
  /* The shown screen: which items (photos in the reel, or local boards), rotation, blank. */
  async relayView(msg) {
    const items = [];
    for (const it of (Array.isArray(msg.items) && !msg.blank ? msg.items : []).slice(0, 2)) {
      if (!it || typeof it.id !== 'string') continue;
      const r = [0, 90, 180, 270].includes(it.r) ? it.r : 0;
      if (BOARD_RE.test(it.id) && BG_RE.test(it.bg)) items.push({ id: it.id, r, bg: it.bg });
      else if (ID_RE.test(it.id)) { const p = this.photo(it.id); if (p && p.state === 'reel') items.push({ id: it.id, r }); }
    }
    const w = this.watch, cur = items.filter(i => !i.bg).map(i => i.id);
    const changed = cur.join() !== w.cur.join();
    w.cur = cur;
    this.sendTo(this.viewersFor(msg.to), { t: 'view', blank: !!msg.blank, items });
    if (changed) await this.ctx.storage.put('watch', w);
  }
  viewersFor(to) { const all = this.sockets('viewer'); return Array.isArray(to) ? all.filter(ws => to.includes(this.attached(ws).id)) : all; }
  /* Photo bytes for a viewer: only what is on screen right now. */
  viewerPhoto(req, id) {
    const w = this.watch, key = (req.headers.get('Authorization') || '').slice(6);
    if (!w || !sameStr(key, w.key) || !w.cur.includes(id)) return json({ error: 'forbidden' }, 403);
    const row = this.sql.exec("SELECT data FROM photos WHERE id = ? AND state = 'reel'", id).toArray()[0];
    return row ? new Response(row.data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' } }) : json({ error: 'not found' }, 404);
  }

  /* ---- HTTP ---- */
  async fetch(req) {
    const url = new URL(req.url);
    const rest = url.pathname.replace(/^\/api\/sessions\/[^/]+/, '').replace(/\/$/, '') || '/';
    const meth = req.method;
    const m = await this.live();
    if (!m) return ended();

    if (rest === '/status' && meth === 'GET') return json({ ok: true, expiresAt: m.expiresAt });
    if (rest === '/join' && meth === 'POST') return this.join(m, req);
    if (rest === '/photos' && meth === 'POST') return this.upload(m, req);
    if (rest === '/ws') return this.upgrade(req, url);
    if (rest === '/pdfs' || rest.startsWith('/pdfs/')) return this.pdfReq(m, req, rest);

    // Everything below is host only.
    const host = await this.hostReq(m, req);
    if (rest === '/') {
      if (!host && meth === 'GET') { const d = await this.deviceReq(req); if (d && d.role === 'teacher') return json(this.penState(m)); }
      if (!host) return json({ error: 'forbidden' }, 403);
      if (meth === 'GET') return json({ sid: m.sid, expiresAt: m.expiresAt, code: m.code, joinOpen: m.joinOpen, devices: this.deviceList(), photos: this.photoList(), watch: this.watchState() });
      if (meth === 'DELETE') { await this.wipe('end'); return noContent(); }
      return json({ error: 'method' }, 405);
    }
    if (rest === '/extend' && meth === 'POST') {
      if (!host) return json({ error: 'forbidden' }, 403);
      return this.extend(m);
    }
    if (rest === '/settings' && meth === 'POST') {
      if (!host) return json({ error: 'forbidden' }, 403);
      const b = await readJson(req);
      if (!b || typeof b.joinOpen !== 'boolean') return json({ error: 'bad request' }, 400);
      this.sql.exec('UPDATE meta SET joinOpen = ?', b.joinOpen ? 1 : 0);
      m.joinOpen = b.joinOpen;
      this.send('host', { t: 'settings', joinOpen: m.joinOpen });
      return json({ joinOpen: m.joinOpen });
    }
    if (rest === '/watch' && meth === 'POST') {
      if (!host) return json({ error: 'forbidden' }, 403);
      const b = await readJson(req);
      if (!b || typeof b.on !== 'boolean' || (b.on && !(typeof b.by === 'string' && SCREEN_RE.test(b.by)))) return json({ error: 'bad request' }, 400);
      return this.setWatch(m, b);
    }
    const pm = rest.match(/^\/photos\/([^/]+)$/);
    if (pm) {
      if (!ID_RE.test(pm[1])) return json({ error: 'not found' }, 404);
      if (!host) {
        if (meth === 'DELETE' && (req.headers.get('Authorization') || '').startsWith('Device ')) return this.unsend(req, pm[1]);
        if (meth === 'GET' && (req.headers.get('Authorization') || '').startsWith('Watch ')) return this.viewerPhoto(req, pm[1]);
        if (meth === 'GET') { const d = await this.deviceReq(req), p = d && d.role === 'teacher' && this.photo(pm[1]); if (p && p.state === 'reel') return this.photoAction(m, req, pm[1]); }
        return json({ error: 'forbidden' }, 403);
      }
      return this.photoAction(m, req, pm[1]);
    }
    const dm = rest.match(/^\/devices\/([^/]+)$/);
    if (dm) {
      if (!ID_RE.test(dm[1])) return json({ error: 'not found' }, 404);
      if (!host) return json({ error: 'forbidden' }, 403);
      return this.deviceAction(m, req, dm[1]);
    }
    return json({ error: 'not found' }, 404);
  }

  async join(m, req) {
    if (!m.joinOpen) return json({ error: 'closed' }, 403);
    const b = await readJson(req);
    const name = cleanName(b && b.name);
    if (!name) return json({ error: 'name' }, 400);
    const now = Date.now();
    if (now - this.lastJoin < JOIN_GAP_MS) return json({ error: 'slow down' }, 429);
    const c = this.sql.exec("SELECT COUNT(*) AS n, SUM(role = 'pending') AS p FROM devices").one();
    if (c.n >= MAX_DEVICES || (c.p || 0) >= MAX_PENDING) return json({ error: 'full' }, 409);
    this.lastJoin = now;
    const id = newId(), token = randomKey();
    this.sql.exec("INSERT INTO devices (id, name, role, tokenHash, at) VALUES (?, ?, 'pending', ?, ?)", id, name, await sha256(token), now);
    this.send('host', { t: 'device', device: this.device(id) });
    return json({ deviceId: id, token, status: 'pending' }, 201);
  }

  /* Device takes back its own photo within 10 s of upload. */
  async unsend(req, id) {
    const d = await this.deviceReq(req);
    const p = this.photo(id);
    if (!d || !p || p.from !== d.id) return json({ error: 'forbidden' }, 403);
    if (Date.now() - p.at > UNSEND_MS) return json({ error: 'too-late' }, 403);
    this.sql.exec('DELETE FROM photos WHERE id = ?', id);
    this.sendScreens({ t: 'deleted', id });
    this.sendDevice(d.id, { t: 'photo-state', id, state: 'unsent' });
    return noContent();
  }

  /* +1 h from max(expiresAt, now), capped at createdAt + 12 h. Capped -> 409 {error:'max', expiresAt} (still applied up to the cap). */
  async extend(m) {
    const maxMs = Number(this.env.QA_MAX_MS) > 0 ? Number(this.env.QA_MAX_MS) : MAX_SESSION_MS;
    const created = m.createdAt || (m.expiresAt - SESSION_TTL_FALLBACK);   // pre-v0.4 sessions have no createdAt
    const cap = created + maxMs, want = Math.max(m.expiresAt, Date.now()) + EXTEND_MS;
    const next = Math.min(want, cap);
    if (next > m.expiresAt) {
      this.sql.exec('UPDATE meta SET expiresAt = ?', next);
      m.expiresAt = next;
      await this.ctx.storage.setAlarm(next);
      for (const ws of this.ctx.getWebSockets()) { const a = this.attached(ws); if (!a.authed) await this.scheduleAlarm((a.at || 0) + HELLO_MS); }   // keep pending hello deadlines
      try { await this.env.OWNER.get(this.env.OWNER.idFromName(m.ownerKey)).setExpires(m.sid, next); } catch (e) { console.error('owner extend', e); }
      try { await this.env.CODES.get(this.env.CODES.idFromName('codes')).extend(m.code, m.sid, next); } catch (e) { console.error('code extend', e); }
      if (this.watch) try { await this.env.CODES.get(this.env.CODES.idFromName('codes')).extend(this.watch.code, m.sid, next, 'w:'); } catch (e) { console.error('watch code extend', e); }
      this.sendTo(this.ctx.getWebSockets().filter(ws => this.attached(ws).authed), { t: 'expires', expiresAt: next });
      await this.ctx.storage.put('extends', ((await this.ctx.storage.get('extends')) || 0) + 1);
      audit(this.env, { e: m.owner, type: 'extend', d: { s: shortSid(m.sid) } }, this.ctx);
    }
    return want > cap ? json({ error: 'max', expiresAt: m.expiresAt }, 409) : json({ expiresAt: m.expiresAt });
  }

  async deviceAction(m, req, id) {
    const row = this.deviceRow(id);
    if (!row) return json({ error: 'not found' }, 404);
    if (req.method === 'DELETE') {   // kick: token revoked
      this.sendDevice(id, { t: 'status', status: 'removed' });
      for (const ws of this.deviceSockets(id)) { try { ws.close(4003, 'removed'); } catch {} }
      this.sql.exec('DELETE FROM devices WHERE id = ?', id);
      this.lastByDevice.delete(id);
      this.send('host', { t: 'device', device: { id, name: row.name, role: 'removed', at: row.at, online: false } });
      return noContent();
    }
    if (req.method !== 'POST') return json({ error: 'method' }, 405);
    const b = await readJson(req);
    if (!b || !ROLES.includes(b.role)) return json({ error: 'bad request' }, 400);
    this.sql.exec('UPDATE devices SET role = ? WHERE id = ?', b.role, id);
    this.sendDevice(id, { t: 'status', status: b.role });
    if (b.role !== 'teacher') this.closePens(id, 4003, 'role');
    let trusted = false;
    if (b.role === 'teacher' && b.remember) {
      try {
        const trust = await this.env.OWNER.get(this.env.OWNER.idFromName(m.ownerKey)).addTrusted({ ownerKey: m.ownerKey, deviceId: id, name: row.name });
        if (this.deviceSockets(id).length) this.sendDevice(id, { t: 'trusted', trust });
        else this.sql.exec('UPDATE devices SET trust = ? WHERE id = ?', trust, id);   // delivered on its next hello
        trusted = true;
      } catch (e) { console.error('addTrusted', e); }
    }
    if (b.role === 'denied') for (const ws of this.deviceSockets(id)) { try { ws.close(4003, 'denied'); } catch {} }
    const device = this.device(id);
    this.send('host', { t: 'device', device });
    return json({ device, trusted });
  }

  async photoAction(m, req, id) {
    const p = this.photo(id);
    if (!p) return json({ error: 'not found' }, 404);
    if (req.method === 'GET') {
      const row = this.sql.exec('SELECT data FROM photos WHERE id = ?', id).toArray()[0];
      return new Response(row.data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' } });
    }
    if (req.method === 'DELETE') {
      this.sql.exec('DELETE FROM photos WHERE id = ?', id);
      this.sendScreens({ t: 'deleted', id });
      this.sendDevice(p.from, { t: 'photo-state', id, state: 'discarded' });
      return noContent();
    }
    if (req.method === 'POST') {
      const b = await readJson(req);
      if (!b || (b.action !== 'reel' && b.action !== 'show')) return json({ error: 'bad request' }, 400);
      if (p.state === 'inbox') {
        const seq = m.seq + 1;
        this.ctx.storage.transactionSync(() => {
          this.sql.exec("UPDATE photos SET state = 'reel', seq = ? WHERE id = ?", seq, id);
          this.sql.exec('UPDATE meta SET seq = ?', seq);
        });
        m.seq = seq; p.state = 'reel'; p.seq = seq;
        this.sendDevice(p.from, { t: 'photo-state', id, state: 'reel' });
      }
      this.sendScreens(b.action === 'show' ? { t: 'photo', photo: p, show: true } : { t: 'photo', photo: p });
      return json({ photo: p });
    }
    return json({ error: 'method' }, 405);
  }

  async readCapped(req) {
    const cl = req.headers.get('Content-Length');
    if (cl !== null && Number(cl) > MAX_PHOTO_BYTES) return null;
    if (!req.body) return new Uint8Array(0);
    const reader = req.body.getReader(), parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PHOTO_BYTES) { try { await reader.cancel(); } catch {} return null; }
      parts.push(value);
    }
    const out = new Uint8Array(total);
    let o = 0; for (const p of parts) { out.set(p, o); o += p.byteLength; }
    return out;
  }

  async upload(m, req) {
    // Who: host (Bearer) or an approved device (Device id.token). The sid alone is not enough (v0.2).
    let from = null, name = '', role = null;
    if (await this.hostReq(m, req)) { from = 'host'; role = 'host'; }
    else {
      const d = await this.deviceReq(req);
      if (!d) return json({ error: 'forbidden' }, 403);
      if (d.role !== 'student' && d.role !== 'teacher') return json({ error: 'not-approved', status: d.role }, 403);
      from = d.id; name = d.name; role = d.role;
    }
    const captureId = req.headers.get('X-Capture-Id') || '';
    if (!CAPTURE_RE.test(captureId)) return json({ error: 'bad capture id' }, 400);
    const ckey = `${from}:${captureId}`;
    const dupOf = () => toMeta(this.sql.exec(`SELECT ${PHOTO_COLS} FROM photos WHERE captureId = ?`, ckey).toArray()[0]);
    const dup = dupOf();
    if (dup) return json({ photo: dup }, 200);
    const data = await this.readCapped(req);
    if (!data) return json({ error: 'too-large' }, 413);
    if (data.byteLength < 4 || data[0] !== 0xFF || data[1] !== 0xD8 || data[2] !== 0xFF) return json({ error: 'not-jpeg' }, 415);
    const dup2 = dupOf();   // another upload with this id may have landed meanwhile
    if (dup2) return json({ photo: dup2 }, 200);
    if (!(await this.live())) return ended();
    if (role !== 'host') {   // role may have changed while the body arrived
      const d = this.deviceRow(from);
      if (!d || (d.role !== 'student' && d.role !== 'teacher')) return json({ error: 'not-approved', status: d ? d.role : 'removed' }, 403);
      role = d.role;
    }
    if (this.sql.exec('SELECT COUNT(*) AS n FROM photos').one().n >= MAX_PHOTOS) return json({ error: 'full' }, 409);
    const student = role === 'student', now = Date.now();
    if (student && this.sql.exec("SELECT COUNT(*) AS n FROM photos WHERE fromId = ? AND state = 'inbox'", from).one().n >= MAX_INBOX_PER_DEVICE) return json({ error: 'inbox-full' }, 409);
    if (now - this.lastUpload < UPLOAD_GAP_MS) return json({ error: 'slow down' }, 429);
    if (student && now - (this.lastByDevice.get(from) || 0) < STUDENT_UPLOAD_GAP_MS) return json({ error: 'slow down' }, 429);
    this.lastUpload = now;
    if (student) this.lastByDevice.set(from, now);
    const seq = student ? 0 : m.seq + 1;
    const photo = { id: newId(), seq, w: dim(req.headers.get('X-Width')), h: dim(req.headers.get('X-Height')), bytes: data.byteLength, at: now, from, name, state: student ? 'inbox' : 'reel' };
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO photos (id, seq, w, h, bytes, at, fromId, name, state, captureId, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        photo.id, photo.seq, photo.w, photo.h, photo.bytes, photo.at, from, name, photo.state, ckey, data.buffer);
      if (!student) this.sql.exec('UPDATE meta SET seq = ?', seq);
    });
    if (!student) m.seq = seq;
    const quiet = !student && req.headers.get('X-Quiet') === '1';   // v1.9: later pages of a PDF must not take over the screen
    if (student) this.send('host', { t: 'inbox', photo }); else this.sendScreens({ t: 'photo', photo, ...(quiet ? { quiet } : {}), cid: captureId });   // cid: the screen that uploaded it already has the picture
    this.sendDevice(from, { t: 'photo-state', id: photo.id, state: photo.state });
    return json({ photo }, 201);
  }

  /* ---- WebSocket (hibernation API) ---- */
  upgrade(req, url) {
    if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return json({ error: 'expected websocket' }, 426);
    const origin = req.headers.get('Origin');
    if (origin) { try { if (new URL(origin).host !== url.host) return json({ error: 'forbidden' }, 403); } catch { return json({ error: 'forbidden' }, 403); } }
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return json({ error: 'busy' }, 503);
    const pair = new WebSocketPair();
    const now = Date.now();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ authed: false, role: null, at: now });
    this.scheduleAlarm(now + HELLO_MS).catch(e => console.error('alarm', e));
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /* One alarm per DO: fire at the earlier of expiry and the next pending-hello deadline. */
  async scheduleAlarm(deadline) {
    const m = this.loadMeta();
    if (!m) return;
    const want = Math.min(m.expiresAt, deadline);
    const cur = await this.ctx.storage.getAlarm();
    if (cur === null || want < cur) await this.ctx.storage.setAlarm(want);
  }

  async webSocketMessage(ws, raw) {
    const m = await this.live();
    if (!m) { try { ws.send('{"t":"ended"}'); ws.close(4000, 'ended'); } catch {} return; }
    let msg; try { msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)); } catch { msg = null; }
    const a = this.attached(ws);
    if (!a.authed) {
      if (!msg || msg.t !== 'hello') { try { ws.close(4001, 'hello required'); } catch {} return; }
      if (msg.role === 'host') {
        if (!(await this.isHost(m, msg.key))) { try { ws.close(4003, 'forbidden'); } catch {} return; }
        const by = typeof msg.by === 'string' && SCREEN_RE.test(msg.by) ? msg.by : null;
        ws.serializeAttachment({ authed: true, role: 'host', at: a.at, v: typeof msg.v === 'string' ? msg.v.slice(0, 20) : '', ...(by ? { by } : {}) });
        if (by) await this.pickMain(by, msg.want);
        ws.send(JSON.stringify(this.hostState(m)));
        if (by && this.main.by === by) this.sendTo(this.screens().filter(w => w !== ws), { t: 'main', main: this.mainState() });
      } else if (msg.role === 'pen') {
        const d = await this.deviceAuth(msg.id, msg.token);
        if (!d || d.role !== 'teacher' || !SCREEN_RE.test(msg.by || '')) { try { ws.close(4003, 'forbidden'); } catch {} return; }
        const wasOnline = this.deviceSockets(d.id).length > 0;
        ws.serializeAttachment({ authed: true, role: 'pen', id: d.id, by: msg.by, at: a.at });
        ws.send(JSON.stringify(this.penState(m)));
        if (!wasOnline) this.send('host', { t: 'device', device: this.device(d.id) });
      } else if (msg.role === 'device') {
        const d = await this.deviceAuth(msg.id, msg.token);
        if (!d) { try { ws.send('{"t":"status","status":"removed"}'); ws.close(4003, 'removed'); } catch {} return; }
        ws.send(JSON.stringify({ t: 'state', status: d.role, role: d.role, name: d.name }));
        if (d.role === 'denied') { try { ws.close(4003, 'denied'); } catch {} return; }
        const wasOnline = this.deviceSockets(d.id).length > 0;
        ws.serializeAttachment({ authed: true, role: 'device', id: d.id, at: a.at });
        if (d.trust) { ws.send(JSON.stringify({ t: 'trusted', trust: d.trust })); this.sql.exec('UPDATE devices SET trust = NULL WHERE id = ?', d.id); }
        if (!wasOnline) {
          this.send('host', { t: 'device', device: this.device(d.id) });
          const online = new Set(this.sockets('device').map(w => this.attached(w).id)).size;
          if (online > ((await this.ctx.storage.get('peak')) || 0)) await this.ctx.storage.put('peak', online);
        }
      } else if (msg.role === 'viewer') {
        const w = this.watch;
        if (!w || !sameStr(msg.key, w.key)) { try { ws.send('{"t":"watch-off"}'); ws.close(4004, 'watch off'); } catch {} return; }
        if (this.sockets('viewer').length >= MAX_VIEWERS) { try { ws.send('{"t":"full"}'); ws.close(4008, 'full'); } catch {} return; }
        const id = newId();
        ws.serializeAttachment({ authed: true, role: 'viewer', id, at: a.at });
        ws.send('{"t":"watching"}');
        this.send('host', { t: 'viewers', n: this.sockets('viewer').length, id });   // the shown screen answers with the full picture for this id
      } else { try { ws.close(4001, 'bad role'); } catch {} }
      return;
    }
    if (!msg) return;
    if (msg.t === 'ping') { ws.send('{"t":"pong"}'); return; }
    if (msg.t === 'sync' && a.by && (a.role === 'host' || a.role === 'pen')) {   // passed on as it is; screens check what they get
      if (msg.by !== a.by || typeof raw !== 'string' || raw.length > MAX_INK_MSG) return;
      for (const w of this.screens()) if (w !== ws && (!msg.to || this.attached(w).by === msg.to)) { try { w.send(raw); } catch {} }
      return;
    }
    if (msg.t === 'main' && a.role === 'host' && a.by) { await this.setMain({ by: a.by }); this.sendScreens({ t: 'main', main: this.mainState() }); return; }
    if (a.role === 'host' && ['view', 'ink', 'cam', 'laser'].includes(msg.t)) {
      if (!this.watch || msg.by !== this.watch.by) return;   // only the screen that is being shown
      if (msg.t === 'view') return this.relayView(msg);
      if (typeof msg.id !== 'string' || raw.length > MAX_INK_MSG) return;
      const nums = (l, n) => Array.isArray(l) && l.length === n && l.every(Number.isFinite);
      if (msg.t === 'cam') {   // the part of the item the teacher has zoomed to (null = all of it)
        if (msg.v === null || nums(msg.v, 4)) this.sendTo(this.viewersFor(msg.to), { t: 'cam', id: msg.id, v: msg.v });
        return;
      }
      if (msg.t === 'laser') {   // [] = laser off
        if (Array.isArray(msg.pts) && msg.pts.length <= 60 && msg.pts.every(p => nums(p, 2))) this.sendTo(this.sockets('viewer'), { t: 'laser', id: msg.id, pts: msg.pts });
        return;
      }
      this.sendTo(this.viewersFor(msg.to), { t: 'ink', id: msg.id, reset: !!msg.reset, put: Array.isArray(msg.put) ? msg.put : [], del: Array.isArray(msg.del) ? msg.del : [] });
      return;
    }
    if (a.role === 'host' && msg.t === 'pdf-beat') return this.pdfBeat(ws, msg);
    if (a.role === 'host' && msg.t === 'shown' && typeof msg.id === 'string' && ID_RE.test(msg.id)) {
      const p = this.photo(msg.id);
      if (p) this.sendDevice(p.from, { t: 'photo-state', id: p.id, state: 'shown' });
    }
  }

  async webSocketClose(ws, code) {
    const a = this.attached(ws);
    if (a.authed && a.role === 'host' && a.by && this.loadMeta() && (await this.loadMain()) && this.main.by === a.by && !this.mainOn(ws)) {
      await this.setMain({ by: a.by, gone: Date.now(), clean: [1000, 1001, 1005].includes(code) });
      this.sendTo(this.screens().filter(w => w !== ws), { t: 'main', main: this.mainState(ws) });
    }
    try { ws.close(1000); } catch {}
    if (a.authed && (a.role === 'device' || a.role === 'pen') && this.loadMeta() && this.loadMeta().ownerKey) {
      const d = this.device(a.id, ws);
      if (d && !d.online) this.send('host', { t: 'device', device: d });
    }
    if (a.authed && a.role === 'viewer' && this.loadMeta() && (await this.loadWatch())) this.send('host', { t: 'viewers', n: this.sockets('viewer').filter(w => w !== ws).length });
  }

  async webSocketError(ws) { await this.webSocketClose(ws); }

  async alarm() {
    const m = this.loadMeta();
    if (!m) return;
    const now = Date.now();
    if (now >= m.expiresAt || !m.ownerKey) { await this.wipe(m.ownerKey ? 'expiry' : 'wipe'); return; }
    let next = m.expiresAt;
    for (const ws of this.ctx.getWebSockets()) {
      const a = this.attached(ws);
      if (a.authed) continue;
      if (now - (a.at || 0) >= HELLO_MS) { try { ws.send('{"t":"error","error":"hello-timeout"}'); ws.close(4001, 'hello timeout'); } catch {} }
      else next = Math.min(next, a.at + HELLO_MS);
    }
    await this.ctx.storage.setAlarm(next);
  }
}
