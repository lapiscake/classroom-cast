/* Teacher sign-in with Google (OpenID Connect, code flow run by this Worker).
   Only accounts in ALLOWED_DOMAINS (Google Workspace domains, checked with Google's `hd` claim)
   or listed in ALLOWED_EMAILS may sign in. Phones never sign in.
   Settings: GOOGLE_CLIENT_ID, ALLOWED_DOMAINS, ALLOWED_EMAILS (wrangler.jsonc vars);
             GOOGLE_CLIENT_SECRET, SESSION_SECRET, QA_TOKEN (secrets; QA_TOKEN only for automated tests). */

import { audit, where } from './audit.js';
import { readJson } from './util.js';

const COOKIE = 'cast_session', STATE = 'cast_state';
const IDLE = 6 * 3600e3;   // signed out after 6 hours without activity; POST /auth/touch restarts the clock
const PHONE_IDLE = 30 * 864e5;   // v1.5: a phone signed in via /l stays signed in 30 days (it approves computer sign-ins)
const LINK_CAP = 12 * 3600e3, LINK_TTL = 120e3;   // a computer signed in by phone: at most 12 h; a QR request lives 2 min
const NEXT = 'cast_next';
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const list = v => String(v || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
const sameStr = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

const configured = env => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET && list(env.ALLOWED_DOMAINS).length + list(env.ALLOWED_EMAILS).length);
const hmacKey = env => crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET || env.QA_TOKEN || ''), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const sign = async (env, body) => b64u(await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body)));

function cookies(req) {
  const out = {};
  for (const part of (req.headers.get('Cookie') || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}
const cookieAttrs = (req, maxAge) => `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${new URL(req.url).protocol === 'https:' ? '; Secure' : ''}`;

/* May this account sign in (checked again on every request, so removing a domain signs its teachers out)? */
function allowed(env, s) {
  if (s.qa) return !!env.QA_TOKEN;
  const email = String(s.e || '').toLowerCase(), dom = email.split('@')[1] || '';
  return list(env.ALLOWED_EMAILS).includes(email) || (!!s.hd && s.hd === dom && list(env.ALLOWED_DOMAINS).includes(dom));
}

/* 'all' for superusers (SUPERUSERS var), 'qa' for QA admins (x-qa-user 'admin…' or 'qa-admin…'; they see only test accounts), else null. */
function adminLevel(env, s) {
  if (!s) return null;
  if (s.qa) return /^qa-(qa)?admin/.test(s.e) ? 'qa' : null;
  return list(env.SUPERUSERS).includes(String(s.e).toLowerCase()) ? 'all' : null;
}

/* who = {e, n, hd, qa?, ph? (phone: 30-day idle), cap? (absolute end, ms)} */
async function makeSession(env, req, who) {
  const keep = { e: who.e, n: who.n, hd: who.hd, ...(who.qa ? { qa: 1 } : {}), ...(who.ph ? { ph: 1 } : {}), ...(who.cap ? { cap: who.cap } : {}) };
  const x = Math.min(Date.now() + (keep.ph ? PHONE_IDLE : IDLE), keep.cap || Infinity);
  const body = b64u(enc.encode(JSON.stringify({ ...keep, x })));
  return `${COOKIE}=${body}.${await sign(env, body)}; ${cookieAttrs(req, Math.max(0, Math.round((x - Date.now()) / 1000)))}`;
}

/* The signed-in teacher ({e, n, hd, x}) or null. */
async function session(req, env) {
  if (!env.SESSION_SECRET && !env.QA_TOKEN) return null;
  const [body, sig] = (cookies(req)[COOKIE] || '').split('.');
  if (!body || !sig || !sameStr(sig, await sign(env, body))) return null;
  let s; try { s = JSON.parse(new TextDecoder().decode(unb64u(body))); } catch { return null; }
  return s && s.x > Date.now() && allowed(env, s) ? s : null;
}

const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const back = (req, hash, headers = {}) => new Response(null, { status: 302, headers: { Location: new URL((cookies(req)[NEXT] === 'link' ? '/l' : '/') + hash, req.url).href, 'Cache-Control': 'no-store', ...headers } });
const crossSite = req => { const o = req.headers.get('Origin'); return !!o && o !== new URL(req.url).origin; };
const clearState = req => `${STATE}=; ${cookieAttrs(req, 0)}`;

/* Handles /auth/* (returns null for other paths). */
async function handleAuth(req, env, ctx) {
  const url = new URL(req.url), p = url.pathname;
  if (!p.startsWith('/auth/')) return null;
  const domains = list(env.ALLOWED_DOMAINS);

  if (p === '/auth/me') {
    const s = await session(req, env);
    if (!s) return json({ signedIn: false, configured: configured(env), domains }, 401);
    return json({ signedIn: true, email: s.e, name: s.n || '', left: s.x - Date.now(), ...(adminLevel(env, s) ? { superuser: true } : {}) });
  }

  if (p === '/auth/touch' && req.method === 'POST') {   // the teacher is using Cast: 6 more hours
    const s = await session(req, env);
    if (!s) return json({ signedIn: false }, 401);
    audit(env, { e: s.e, n: s.n, type: 'active' }, ctx);
    return new Response(null, { status: 204, headers: { 'Set-Cookie': await makeSession(env, req, s), 'Cache-Control': 'no-store' } });
  }

  if (p === '/auth/login') {
    if (!configured(env)) return back(req, '#signin=notset');
    const state = b64u(crypto.getRandomValues(new Uint8Array(24)));
    const q = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: url.origin + '/auth/callback', response_type: 'code',
      scope: 'openid email profile', state, prompt: 'select_account'
    });
    if (!list(env.ALLOWED_EMAILS).length) q.set('hd', domains.length === 1 ? domains[0] : '*');   // Google shows only school accounts
    const h = new Headers({ Location: 'https://accounts.google.com/o/oauth2/v2/auth?' + q, 'Cache-Control': 'no-store' });
    h.append('Set-Cookie', `${STATE}=${state}; ${cookieAttrs(req, 600)}`);
    h.append('Set-Cookie', url.searchParams.get('next') === 'link' ? `${NEXT}=link; ${cookieAttrs(req, 600)}` : `${NEXT}=; ${cookieAttrs(req, 0)}`);
    return new Response(null, { status: 302, headers: h });
  }

  if (p === '/auth/callback') {
    const st = cookies(req)[STATE], code = url.searchParams.get('code');
    if (!configured(env) || !code || !st || !sameStr(st, url.searchParams.get('state') || '')) return back(req, '#signin=failed', { 'Set-Cookie': clearState(req) });
    let claims;
    try {   // the ID token comes straight from Google over HTTPS, so its contents can be trusted without checking its signature
      const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: url.origin + '/auth/callback', grant_type: 'authorization_code' }) });
      const t = await r.json();
      if (!t.id_token) console.error('google token error', r.status, t.error, t.error_description);   // e.g. invalid_client = wrong GOOGLE_CLIENT_SECRET
      claims = JSON.parse(new TextDecoder().decode(unb64u(String(t.id_token).split('.')[1])));
    } catch { return back(req, '#signin=failed', { 'Set-Cookie': clearState(req) }); }
    const ok = claims && claims.aud === env.GOOGLE_CLIENT_ID && ['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)
      && claims.exp * 1000 > Date.now() && claims.email_verified === true;
    const who = ok ? { e: String(claims.email).toLowerCase(), n: String(claims.name || '').slice(0, 80), hd: String(claims.hd || '').toLowerCase() } : null;
    if (!who || !allowed(env, who)) {
      if (who) audit(env, { e: who.e, type: 'denied', ...where(req) }, ctx);
      return back(req, '#signin=denied', { 'Set-Cookie': clearState(req) });
    }
    const viaLink = cookies(req)[NEXT] === 'link';
    audit(env, { e: who.e, n: who.n, type: 'signin', ...(viaLink ? { d: { phone: 1 } } : {}), ...where(req) }, ctx);
    const h = new Headers({ Location: new URL(viaLink ? '/l' : '/', req.url).href, 'Cache-Control': 'no-store' });
    h.append('Set-Cookie', clearState(req)); h.append('Set-Cookie', `${NEXT}=; ${cookieAttrs(req, 0)}`);
    h.append('Set-Cookie', await makeSession(env, req, viaLink ? { ...who, ph: 1 } : who));
    return new Response(null, { status: 302, headers: h });
  }

  /* ---- v1.5 sign in on a computer by scanning a QR code with a signed-in phone ----
     computer: start → {lid, secret}; QR = /l#lid; poll {lid, secret} → pending | scanned (+num) | approved (cookie, 12 h cap) | denied | expired
     phone (signed in): info?lid → marks scanned, {dev, place, choices[3]}; approve {lid, num} (one try; a wrong number cancels) */
  if (p.startsWith('/auth/link/')) {
    const codes = env.CODES.get(env.CODES.idFromName('codes'));
    const body = (req.method === 'POST' ? await readJson(req, 1024) : null) || {};
    const lid = String(body.lid || url.searchParams.get('lid') || '');
    if (p === '/auth/link/start' && req.method === 'POST') {
      if (crossSite(req) || !configured(env) && !env.QA_TOKEN) return json({ error: 'forbidden' }, 403);
      const id = b64u(crypto.getRandomValues(new Uint8Array(12))), secret = b64u(crypto.getRandomValues(new Uint8Array(32)));
      const num = 10 + crypto.getRandomValues(new Uint32Array(1))[0] % 90, exp = Date.now() + LINK_TTL;
      const r = await codes.linkCreate(req.headers.get('CF-Connecting-IP') || 'local', { lid: id, h: await sign(env, 'link:' + secret), num, exp, ...where(req) });
      if (r.error) return json({ error: 'rate' }, 429);
      return json({ lid: id, secret, exp, ttl: LINK_TTL });
    }
    if (!/^[A-Za-z0-9_-]{16}$/.test(lid)) return json({ status: 'expired' }, 404);
    if (p === '/auth/link/poll' && req.method === 'POST') {
      if (crossSite(req)) return json({ error: 'forbidden' }, 403);
      const r = await codes.linkGet(lid);
      if (!r || !sameStr(r.h, await sign(env, 'link:' + String(body.secret || '')))) return json({ status: 'expired' }, 404);
      if (r.st === 'approved') {
        await codes.linkDel(lid);
        const who = { e: r.who.e, n: r.who.n, hd: r.who.hd, ...(r.who.qa ? { qa: 1 } : {}), cap: Date.now() + LINK_CAP };
        if (!allowed(env, who)) return json({ status: 'denied' });
        audit(env, { e: who.e, n: who.n, type: 'signin', d: { via: 'phone' }, ...where(req) }, ctx);
        return json({ status: 'approved' }, 200, { 'Set-Cookie': await makeSession(env, req, who) });
      }
      if (r.st === 'denied' || r.st === 'expired') { if (r.st === 'denied') await codes.linkDel(lid); return json({ status: r.st }); }
      return json(r.st === 'scanned' ? { status: 'scanned', num: r.num, left: r.exp - Date.now() } : { status: 'pending', left: r.exp - Date.now() });
    }
    const s = await session(req, env);
    if (!s) return json({ error: 'signed-out' }, 401);
    if (p === '/auth/link/info' && req.method === 'GET') {
      const r = await codes.linkGet(lid);
      if (!r || r.st === 'expired') return json({ status: 'expired' });
      if (r.st !== 'pending' && r.st !== 'scanned') return json({ status: r.st });
      if (r.st === 'pending') {   // choices are fixed at the first scan: re-opening the page must not reveal the number by elimination
        const pick = new Set([r.num]); while (pick.size < 3) pick.add(10 + crypto.getRandomValues(new Uint32Array(1))[0] % 90);
        const a = [...pick]; for (let i = a.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
        r.st = 'scanned'; r.choices = a; await codes.linkPut(lid, r);
      }
      return json({ status: 'scanned', dev: r.dev, place: r.place, choices: r.choices, left: r.exp - Date.now(), email: s.e });
    }
    if (p === '/auth/link/approve' && req.method === 'POST') {
      if (crossSite(req)) return json({ error: 'forbidden' }, 403);
      const r = await codes.linkGet(lid);
      if (!r || r.st !== 'scanned') return json({ status: r ? r.st : 'expired' });
      const ok = !body.cancel && Number(body.num) === r.num;
      r.st = ok ? 'approved' : 'denied';
      if (ok) r.who = { e: s.e, n: s.n, hd: s.hd, ...(s.qa ? { qa: 1 } : {}) };
      await codes.linkPut(lid, r);
      return json({ status: r.st, wrong: !ok && !body.cancel });
    }
    return json({ error: 'not found' }, 404);
  }

  if (p === '/auth/logout' && req.method === 'POST') {
    const s = await session(req, env);
    if (s) audit(env, { e: s.e, n: s.n, type: 'signout', ...where(req) }, ctx);
    return new Response(null, { status: 204, headers: { 'Set-Cookie': `${COOKIE}=; ${cookieAttrs(req, 0)}`, 'Cache-Control': 'no-store' } });
  }

  if (p === '/auth/qa' && req.method === 'POST') {             // automated tests only: works only while the QA_TOKEN secret is set (no body; optional x-qa-user header)
    if (!env.QA_TOKEN || env.QA_TOKEN.length < 16 || !sameStr(req.headers.get('x-qa-token') || '', env.QA_TOKEN)) return new Response('Not found', { status: 404 });
    const u = (req.headers.get('x-qa-user') || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
    const e = u ? `qa-${u}@cast.test` : 'qa@cast.test';
    audit(env, { e, n: 'QA', type: 'signin', ...where(req) }, ctx);
    return new Response(null, { status: 204, headers: { 'Set-Cookie': await makeSession(env, req, { e, n: 'QA', qa: 1 }), 'Cache-Control': 'no-store' } });
  }
  return new Response('Not found', { status: 404 });
}

export { handleAuth, session, adminLevel };
