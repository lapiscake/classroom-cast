/* Cast Worker: /auth/* (Google sign-in), /api/sessions + /api/my/* (teacher cookie), /api/join + /api/phone (public),
   /api/sessions/:sid/* (-> Session DO), /j -> c.html, everything else -> static assets. See README.md. */
import { handleAuth, session, adminLevel } from './auth.js';
import { audit, where, shortSid } from './audit.js';
import { json, readJson, ownerKeyOf, ID_RE, KEY_RE, OWNER_RE } from './util.js';
export { Session } from './session.js';
export { Owner } from './owner.js';
export { Codes } from './codes.js';
export { Audit } from './audit.js';

const SID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const API_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Cross-Origin-Resource-Policy': 'same-origin'
};

function secure(r) {
  if (r.status === 101 || r.webSocket) return r;
  const out = new Response(r.body, r);
  for (const [k, v] of Object.entries(API_HEADERS)) out.headers.set(k, v);
  if (!out.headers.has('Cache-Control')) out.headers.set('Cache-Control', 'no-store');
  return out;
}

const owner = (env, key) => env.OWNER.get(env.OWNER.idFromName(key));
const pub = a => ({ sid: a.sid, hostKey: a.hostKey, expiresAt: a.expiresAt, code: a.code });

async function api(req, env, url, ctx) {
  const p = url.pathname.replace(/\/$/, ''), meth = req.method;
  const origin = req.headers.get('Origin');
  const crossSite = !!origin && origin !== url.origin;

  // ---- teacher (cookie) ----
  if (p === '/api/sessions' || p.startsWith('/api/my/')) {
    if (crossSite) return json({ error: 'forbidden' }, 403);
    const me = await session(req, env);
    if (!me) return json({ error: 'signed-out' }, 401);
    const ok = await ownerKeyOf(me.e), o = owner(env, ok);
    if (p === '/api/sessions') {
      if (meth !== 'POST') return json({ error: 'method' }, 405);
      const w = where(req);
      const r = await o.ensure({ email: me.e, ownerKey: ok, dev: w.dev });
      if (r.created) audit(env, { e: me.e, n: me.n, type: 'session-start', d: { s: shortSid(r.sid) }, ...w }, ctx);
      else if (await o.markScreen(r.sid, w.dev)) audit(env, { e: me.e, n: me.n, type: 'second-screen', d: { s: shortSid(r.sid) }, ...w }, ctx);
      return json(pub(r), r.created ? 201 : 200);
    }
    if (p === '/api/my/session' && meth === 'GET') {
      const a = await o.getActive();
      if (!a) return json({ error: 'none' }, 404);
      const w = where(req);
      if (await o.markScreen(a.sid, w.dev)) audit(env, { e: me.e, n: me.n, type: 'second-screen', d: { s: shortSid(a.sid) }, ...w }, ctx);
      return json(pub(a));
    }
    if (p === '/api/my/devices' && meth === 'GET') return json(await o.listTrusted());
    const dm = p.match(/^\/api\/my\/devices\/([^/]+)$/);
    if (dm && meth === 'DELETE') {
      if (!ID_RE.test(dm[1])) return json({ error: 'not found' }, 404);
      await o.forget(dm[1]);
      return new Response(null, { status: 204 });
    }
    return json({ error: 'not found' }, 404);
  }

  // ---- activity log: superusers only; everyone else gets a plain 404 ----
  if (p === '/api/admin/activity' || p === '/api/admin/activity.csv') {
    const me = await session(req, env), lvl = adminLevel(env, me);
    if (!lvl || meth !== 'GET' || crossSite) return json({ error: 'not found' }, 404);
    const q = url.searchParams;
    const r = await env.AUDIT.get(env.AUDIT.idFromName('audit')).read({ scope: lvl === 'qa' ? 'qa' : 'all', days: q.get('days'), email: q.get('email'), type: q.get('type'), limit: q.get('limit') });
    if (p.endsWith('.csv')) {
      const cell = v => { v = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      const lines = [['time', 'email', 'type', 'details', 'device', 'place'].join(',')];
      for (const e of r.events) lines.push([new Date(e.ts).toISOString(), e.email, e.type, e.d ? JSON.stringify(e.d) : '', e.dev, e.place].map(cell).join(','));
      return new Response(lines.join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="cast-activity-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
    }
    return json({ events: r.events, users: r.users, totals: r.totals, since: r.since, more: r.more });
  }

  // ---- public ----
  const jm = p.match(/^\/api\/join\/([^/]+)$/);
  if (jm && meth === 'GET') {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    const r = await env.CODES.get(env.CODES.idFromName('codes')).lookup(decodeURIComponent(jm[1]).slice(0, 32), ip);
    if (r && r.error === 'rate') return json({ error: 'rate' }, 429);
    return r ? json({ sid: r.sid }) : json({ error: 'not found' }, 404);
  }
  const wm = p.match(/^\/api\/watch\/([0-9]{6})$/);   // v1.7: 6-digit watch code -> read-only viewer key
  if (wm && meth === 'GET') {
    if (crossSite) return json({ error: 'forbidden' }, 403);
    const r = await env.CODES.get(env.CODES.idFromName('codes')).lookupWatch(wm[1], req.headers.get('CF-Connecting-IP') || 'local');
    if (r && r.error) return json(r, 429);
    return r ? json(r) : json({ error: 'not found' }, 404);
  }
  if (p === '/api/phone') {
    if (meth !== 'POST') return json({ error: 'method' }, 405);
    if (crossSite) return json({ error: 'forbidden' }, 403);
    const b = await readJson(req);
    const parts = String(b && b.trust || '').split('.');
    if (parts.length !== 3 || !OWNER_RE.test(parts[0]) || !ID_RE.test(parts[1]) || !KEY_RE.test(parts[2])) return json({ error: 'forbidden' }, 403);
    const r = await owner(env, parts[0]).phone({ deviceId: parts[1], secret: parts[2] });
    if (r.error === 'forbidden') return json(r, 403);
    if (r.error) return json(r, 404);
    return json(r);
  }

  // ---- session DO ----
  const m = p.match(/^\/api\/sessions\/([^/]+)(\/.*)?$/);
  if (m) {
    if (!SID_RE.test(m[1])) return json({ error: 'ended' }, 404);
    return env.SESSION.get(env.SESSION.idFromName(m[1])).fetch(req);
  }
  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/auth/')) return secure(await handleAuth(req, env, ctx));
    if (url.pathname.startsWith('/api/')) {
      try { return secure(await api(req, env, url, ctx)); }
      catch (e) { console.error('api error', e && e.stack || e); return secure(json({ error: 'server' }, 500)); }
    }
    if (/^\/j(\/[^/]*)?$/.test(url.pathname)) {   // /j and /j/<code>: same page as /c
      const r = await env.ASSETS.fetch(new Request(new URL('/c', url), { headers: req.headers }));
      return new Response(r.body, r);
    }
    return env.ASSETS.fetch(req);
  }
};
