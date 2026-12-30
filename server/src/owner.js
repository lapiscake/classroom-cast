/* OWNER DO (one per teacher, idFromName(ownerKey)): the teacher's live session and trusted phones. */
import { DurableObject } from 'cloudflare:workers';
import { sha256, sameStr, randomKey, ttl } from './util.js';

const MAX_TRUSTED = 30;
const CROCK = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function newSid() {   // 26-char Crockford base32 of 128 random bits
  let n = 0n;
  for (const b of crypto.getRandomValues(new Uint8Array(16))) n = (n << 8n) | BigInt(b);
  let s = '';
  for (let i = 0; i < 26; i++) { s = CROCK[Number(n & 31n)] + s; n >>= 5n; }
  return s;
}

export class Owner extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.lock = null; }

  session(sid) { return this.env.SESSION.get(this.env.SESSION.idFromName(sid)); }

  /* Live session {sid, hostKey, expiresAt, code} or null (checked with the Session DO). */
  async getActive() {
    const a = await this.ctx.storage.get('active');
    if (!a) return null;
    let live = a.expiresAt > Date.now();
    if (live) { try { live = await this.session(a.sid).isLive(); } catch { live = true; } }   // on a transient error, keep it
    if (!live) { await this.clearActive(a.sid); return null; }
    return a;
  }

  async clearActive(sid) {
    const a = await this.ctx.storage.get('active');
    if (a && a.sid === sid) await this.ctx.storage.delete('active');
  }

  /* True the first time a host screen with a different browser/OS than the creator's opens this session (for the activity log). */
  async markScreen(sid, dev) {
    const a = await this.ctx.storage.get('active');
    if (!a || a.sid !== sid || !dev || dev === a.dev) return false;
    a.screens = a.screens || [];
    if (a.screens.includes(dev) || a.screens.length >= 10) return false;
    a.screens.push(dev); await this.ctx.storage.put('active', a);
    return true;
  }

  async setExpires(sid, expiresAt) {
    const a = await this.ctx.storage.get('active');
    if (a && a.sid === sid) { a.expiresAt = expiresAt; await this.ctx.storage.put('active', a); }
  }

  /* Returns the live session, or creates one. Serialised so two screens can't create two sessions. */
  ensure(args) {
    if (!this.lock) this.lock = this._ensure(args).finally(() => { this.lock = null; });
    return this.lock;
  }
  async _ensure({ email, ownerKey, dev }) {
    const a = await this.getActive();
    if (a) return { ...a, created: false };
    const sid = newSid(), hostKey = randomKey(), expiresAt = Date.now() + ttl(this.env);
    const codes = this.env.CODES.get(this.env.CODES.idFromName('codes'));
    const code = await codes.allocate(sid, expiresAt);
    try {
      await this.session(sid).init({ sid, hostHash: await sha256(hostKey), owner: email, ownerKey, code, expiresAt });
    } catch (e) { await codes.release(code, sid); throw e; }
    const active = { sid, hostKey, expiresAt, code, dev: dev || '', screens: [] };
    await this.ctx.storage.put('active', active);
    return { ...active, created: true };
  }

  /* ---- trusted phones ---- */
  async trusted() { return (await this.ctx.storage.get('trusted')) || {}; }

  async addTrusted({ ownerKey, deviceId, name }) {
    const t = await this.trusted(), secret = randomKey(), now = Date.now();
    t[deviceId] = { tokenHash: await sha256(secret), name: String(name || '').slice(0, 30), addedAt: now, lastSeen: now };
    const ids = Object.keys(t);
    if (ids.length > MAX_TRUSTED) ids.sort((x, y) => t[x].lastSeen - t[y].lastSeen).slice(0, ids.length - MAX_TRUSTED).forEach(id => delete t[id]);
    await this.ctx.storage.put('trusted', t);
    return `${ownerKey}.${deviceId}.${secret}`;
  }

  async listTrusted() {
    const t = await this.trusted();
    return Object.entries(t).map(([deviceId, d]) => ({ deviceId, name: d.name, addedAt: d.addedAt, lastSeen: d.lastSeen })).sort((a, b) => b.lastSeen - a.lastSeen);
  }

  async forget(deviceId) {
    const t = await this.trusted();
    if (t[deviceId]) { delete t[deviceId]; await this.ctx.storage.put('trusted', t); }
  }

  /* Trusted phone asks to join the live session. {error:'forbidden'|'no-session'|'removed'} or {sid, deviceId, token, role, name}. */
  async phone({ deviceId, secret }) {
    const t = await this.trusted(), d = t[deviceId];
    if (!d || !sameStr(await sha256(secret), d.tokenHash)) return { error: 'forbidden' };
    d.lastSeen = Date.now();
    await this.ctx.storage.put('trusted', t);
    const a = await this.getActive();
    if (!a) return { error: 'no-session' };
    const r = await this.session(a.sid).admitTrusted({ deviceId, name: d.name });
    return r || { error: 'no-session' };
  }
}
