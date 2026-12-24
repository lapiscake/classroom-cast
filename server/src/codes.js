/* CODES DO (single instance 'codes'): 6-char join code -> sid. Lookups rate-limited per IP (20/min).
   v1.5: also holds phone sign-in requests ('l:'+lid, 2 min, see auth.js /auth/link/*); an alarm deletes expired ones. */
import { DurableObject } from 'cloudflare:workers';

export const CODE_ALPHABET = '0123456789', CODE_LEN = 6;   // v0.3: 6 digits, leading zeros allowed (always a string)
export const CODE_RE = /^(?:[0-9]{6}|[ACDEFHJKMNPRTUVWXY3479]{6})$/;   // legacy letter codes still resolve until those sessions expire
const WATCH_PER_MIN = 300, WATCH_MISS_PER_MIN = 30;   // a class typing the watch code behind one IP; wrong codes are capped tighter
const PER_MIN = 20, LINK_PER_MIN = 60;   // a school behind one IP: many sign-in screens, each asks every 2 min

export class Codes extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.hits = new Map(); }

  /* A new code, free as both a join code ('c:') and a watch code ('w:'). */
  async allocate(sid, expiresAt, watchKey = null) {
    for (let n = 0; n < 50; n++) {
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(CODE_LEN, '0');
      const used = [await this.ctx.storage.get('c:' + code), await this.ctx.storage.get('w:' + code)];
      if (used.some(cur => cur && cur.expiresAt > Date.now())) continue;
      await this.ctx.storage.put((watchKey ? 'w:' : 'c:') + code, watchKey ? { sid, key: watchKey, expiresAt } : { sid, expiresAt });
      return code;
    }
    throw new Error('no free code');
  }

  async release(code, sid, kind = 'c:') {
    if (!code) return;
    const cur = await this.ctx.storage.get(kind + code);
    if (cur && (!sid || cur.sid === sid)) await this.ctx.storage.delete(kind + code);
  }

  async extend(code, sid, expiresAt, kind = 'c:') {
    const cur = code && await this.ctx.storage.get(kind + code);
    if (cur && cur.sid === sid) await this.ctx.storage.put(kind + code, { ...cur, expiresAt });
  }

  /* v1.7 watch code -> {sid, key} | {error:'rate'} | null */
  async lookupWatch(code, ip) {
    ip = ip || 'unknown';
    const miss = 'X' + ip, now = Date.now();
    if ((this.hits.get(miss) || []).filter(t => now - t < 60e3).length >= WATCH_MISS_PER_MIN || !this.rate('W' + ip, WATCH_PER_MIN)) return { error: 'rate' };
    const cur = /^[0-9]{6}$/.test(code) ? await this.ctx.storage.get('w:' + code) : null;
    if (cur && cur.expiresAt > now) return { sid: cur.sid, key: cur.key };
    if (cur) await this.ctx.storage.delete('w:' + code);
    this.rate(miss, WATCH_MISS_PER_MIN);
    return null;
  }

  /* {sid} | {error:'rate'} | null */
  async lookup(code, ip) {
    const now = Date.now(), key = String(ip || 'unknown');
    const h = (this.hits.get(key) || []).filter(t => now - t < 60e3);
    if (h.length >= PER_MIN) { this.hits.set(key, h); return { error: 'rate' }; }
    h.push(now); this.hits.set(key, h);
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.length || now - v[v.length - 1] > 60e3) this.hits.delete(k);
    code = String(code || '').replace(/\s+/g, '').toUpperCase();
    if (!CODE_RE.test(code)) return null;
    const cur = await this.ctx.storage.get('c:' + code);
    if (!cur) return null;
    if (cur.expiresAt <= now) { await this.ctx.storage.delete('c:' + code); return null; }
    return { sid: cur.sid };
  }

  /* ---- phone sign-in requests ---- */
  rate(key, max) {
    const now = Date.now(), h = (this.hits.get(key) || []).filter(t => now - t < 60e3);
    if (h.length >= max) { this.hits.set(key, h); return false; }
    h.push(now); this.hits.set(key, h); return true;
  }
  async linkCreate(ip, rec) {   // rec = {lid, h, num, exp, dev, place}
    if (!this.rate('L' + (ip || 'unknown'), LINK_PER_MIN)) return { error: 'rate' };
    await this.ctx.storage.put('l:' + rec.lid, { ...rec, st: 'pending' });
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(rec.exp + 1000);
    return { ok: true };
  }
  async linkGet(lid) {
    const r = await this.ctx.storage.get('l:' + lid);
    if (r && r.exp <= Date.now()) { await this.ctx.storage.delete('l:' + lid); return { ...r, st: 'expired' }; }
    return r || null;
  }
  async linkPut(lid, r) { await this.ctx.storage.put('l:' + lid, r); }
  async linkDel(lid) { await this.ctx.storage.delete('l:' + lid); }
  async alarm() {
    const now = Date.now(); let next = 0;
    for (const [k, v] of await this.ctx.storage.list({ prefix: 'l:' })) {
      if (!v || v.exp <= now) await this.ctx.storage.delete(k); else next = next ? Math.min(next, v.exp) : v.exp;
    }
    if (next) await this.ctx.storage.setAlarm(next + 1000);
  }
}
