import { DurableObject } from 'cloudflare:workers';

/* Activity log for superusers (SUPERUSERS): sign-ins, sessions run, extends, second screens.
   One 'audit' object (SQLite). Events kept 90 days; QA test-account events 1 day; pruned by a daily alarm.
   Never logged: names (teacher or device), join codes, full sids, IP addresses. Location = browser + city only. */

const DAY = 864e5, KEEP = 90 * DAY, QA_KEEP = DAY, IDLE = 6 * 3600e3;
const QA = "email LIKE 'qa%@cast.test'";

/* 'Chrome / Mac' from the browser's user-agent text. */
function device(ua = '') {
  const b = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Other browser';
  const o = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'Chromebook'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'other';
  return `${b} / ${o}`;
}
const place = cf => [cf?.city, cf?.country].filter(Boolean).join(', ');
const where = req => ({ dev: device(req.headers.get('user-agent') || ''), place: place(req.cf) });
const shortSid = sid => String(sid || '').slice(0, 6);   // enough to pair start/end, not a credential

/* Records an event (never throws, never blocks: runs in waitUntil when a ctx is given). ev = {e, n?, type, d?, dev?, place?} */
function audit(env, ev, ctx) {
  if (!env.AUDIT || !ev || !ev.e) return;
  const p = (async () => { try { await env.AUDIT.get(env.AUDIT.idFromName('audit')).log(ev); } catch (e) { console.error('audit', e); } })();
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
  return p;
}

export class Audit extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ev(id INTEGER PRIMARY KEY, ts INTEGER, email TEXT, type TEXT, d TEXT, dev TEXT, place TEXT);
      CREATE INDEX IF NOT EXISTS ev_ts ON ev(ts);
      CREATE INDEX IF NOT EXISTS ev_em ON ev(email, ts);
      CREATE TABLE IF NOT EXISTS users(email TEXT PRIMARY KEY, name TEXT, sin INTEGER, sout INTEGER, seen INTEGER, dev TEXT, place TEXT)`);
  }

  prune(now = Date.now(), force = false) {
    if (!force && now - (this.pruned || 0) < 3600e3) return;   // hourly on writes
    this.pruned = now;
    this.sql.exec('DELETE FROM ev WHERE ts < ?', now - KEEP);
    this.sql.exec(`DELETE FROM ev WHERE ${QA} AND ts < ?`, now - QA_KEEP);
    this.sql.exec(`DELETE FROM users WHERE ${QA} AND seen < ?`, now - QA_KEEP);
    this.sql.exec('DELETE FROM users WHERE seen < ?', now - KEEP);
  }
  async alarm() { this.prune(Date.now(), true); await this.ctx.storage.setAlarm(Date.now() + DAY); }
  add(ts, e, type, d, dev, pl) { this.sql.exec('INSERT INTO ev(ts, email, type, d, dev, place) VALUES (?, ?, ?, ?, ?, ?)', ts, e, type, d ? JSON.stringify(d) : null, dev || '', pl || ''); }

  async log(v) {
    const now = Date.now(), e = String(v.e || '').toLowerCase().slice(0, 120), type = String(v.type || '').slice(0, 20);
    if (!e || !type) return;
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + DAY);
    this.prune(now);
    const n = String(v.n || '').slice(0, 80);   // teacher's Google display name only
    const dev = String(v.dev || '').slice(0, 60), pl = String(v.place || '').slice(0, 80);
    const u = this.sql.exec('SELECT * FROM users WHERE email = ?', e).toArray()[0];
    if (type === 'active') {                                     // only "last active" changes, no event row
      if (u) this.sql.exec('UPDATE users SET seen = ? WHERE email = ?', now, e);
      else this.sql.exec('INSERT INTO users(email, name, seen) VALUES (?, ?, ?)', e, n, now);
      return;
    }
    if (type === 'signin') {
      // the last sign-in ran out without Sign out (6 h idle or browser closed): record when it ran out
      if (u && u.sin && !(u.sout >= u.sin) && u.seen && u.seen + IDLE < now) this.add(u.seen + IDLE, e, 'timeout', null, u.dev, u.place);
      this.sql.exec(`INSERT INTO users(email, name, sin, seen, dev, place) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET name = excluded.name, sin = excluded.sin, seen = excluded.seen, dev = excluded.dev, place = excluded.place`, e, n, now, now, dev, pl);
    } else if (type === 'signout') this.sql.exec('UPDATE users SET sout = ?, seen = ? WHERE email = ?', now, now, e);
    else if (type !== 'denied') {
      if (u) this.sql.exec('UPDATE users SET seen = MAX(COALESCE(seen, 0), ?) WHERE email = ?', now, e);
      else this.sql.exec('INSERT INTO users(email, name, seen) VALUES (?, ?, ?)', e, n, now);
    }
    this.add(now, e, type, v.d && typeof v.d === 'object' ? v.d : null, dev, pl);
  }

  /* GET /api/admin/activity. scope 'qa' = test accounts only (QA admin); otherwise test accounts are hidden. */
  read({ scope, days, email, type, limit } = {}) {
    const now = Date.now();
    const sc = scope === 'qa' ? ` AND ${QA}` : ` AND NOT ${QA}`;
    const since = now - ([7, 30, 90].includes(+days) ? +days : 30) * DAY;
    const users = this.sql.exec(`SELECT u.email, COALESCE(u.name, '') AS name, u.seen AS lastSeen, COALESCE(u.dev, '') AS dev, COALESCE(u.place, '') AS place,
        COALESCE(SUM(e.type = 'signin'), 0) AS signins, COALESCE(SUM(e.type = 'session-start'), 0) AS sessions,
        COALESCE(SUM(CASE WHEN e.type = 'session-end' THEN COALESCE(json_extract(e.d, '$.reel'), 0) + COALESCE(json_extract(e.d, '$.inbox'), 0) ELSE 0 END), 0) AS photos
      FROM users u LEFT JOIN ev e ON e.email = u.email AND e.ts >= ?
      WHERE 1${sc.replace(/email/g, 'u.email')} GROUP BY u.email ORDER BY u.seen DESC`, since).toArray();
    const totals = { signins: 0, sessions: 0, photos: 0, teachers: 0 };
    for (const u of users) { totals.signins += u.signins; totals.sessions += u.sessions; totals.photos += u.photos; if (u.lastSeen >= since) totals.teachers++; }
    const args = [since];
    let q = `SELECT ts, email, type, d, dev, place FROM ev WHERE ts >= ?${sc}`;
    if (email) { q += ' AND email = ?'; args.push(String(email).toLowerCase()); }
    if (type === 'signins') q += " AND type IN ('signin', 'signout', 'timeout', 'denied')";
    else if (type === 'sessions') q += " AND type IN ('session-start', 'session-end', 'extend', 'second-screen')";
    else if (type) { q += ' AND type = ?'; args.push(String(type).slice(0, 20)); }
    limit = Math.min(Math.max(+limit || 2000, 1), 5000);
    q += ' ORDER BY ts DESC, id DESC LIMIT ?'; args.push(limit);
    const events = this.sql.exec(q, ...args).toArray().map(r => ({ ...r, d: r.d ? JSON.parse(r.d) : null }));
    return { now, since, events, users, totals, more: events.length === limit };
  }

  wipeQa() { this.sql.exec(`DELETE FROM ev WHERE ${QA}`); this.sql.exec(`DELETE FROM users WHERE ${QA}`); }
}

export { audit, where, shortSid };
