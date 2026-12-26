/* HTTP helpers + in-memory photo cache (blob URLs, revoked on delete/end). */
import {api, deviceAuth, LS_DEV} from '../shared/proto.js';

export class HttpError extends Error { constructor(status, body) { super(`HTTP ${status}`); this.status = status; this.body = body; } }

export async function getJSON(url, opts = {}) {
  const r = await fetch(url, {cache:'no-store', credentials:'same-origin', ...opts});
  let body = null; try { body = await r.json(); } catch {}
  if (!r.ok) throw new HttpError(r.status, body);
  return body;
}

export const authMe = () => getJSON('/auth/me').catch(e => { if (e instanceof HttpError) return {signedIn:false}; throw e; });
export const createSession = () => getJSON('/api/sessions', {method:'POST'});
export const signOut = () => fetch('/auth/logout', {method:'POST', credentials:'same-origin'});
/* the teacher's live session ({sid, hostKey, expiresAt, code}) or null */
export const mySession = () => getJSON('/api/my/session').catch(e => { if (e instanceof HttpError && e.status === 404) return null; throw e; });
export const myDevices = () => getJSON('/api/my/devices');
export async function forgetDevice(id) { const r = await fetch(`/api/my/devices/${encodeURIComponent(id)}`, {method:'DELETE', credentials:'same-origin'}); if (!r.ok && r.status !== 404) throw new HttpError(r.status); }

const SMALL = 480;   // long edge, px: sharp in the grid and on a Retina strip
async function shrink({blob, url}) {
  try {
    const b = await createImageBitmap(blob), w = b.width, h = b.height, s = Math.min(1, SMALL / Math.max(w, h));
    if (s === 1) { b.close(); return {url, w, h}; }
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, c.width, c.height); b.close();
    const out = await new Promise(res => c.toBlob(res, 'image/jpeg', .85)); c.width = c.height = 0;
    return out ? {url:URL.createObjectURL(out), w, h, own:true} : {url, w, h};
  } catch { return {url}; }   // cannot be read this way: the picture itself
}

export class Host {
  constructor(sid, key) { this.sid = sid; this.key = key; this.cache = new Map(); this.small = new Map(); this.todo = []; }
  get hdr() { return {Authorization:`Bearer ${this.key}`}; }
  info() { return getJSON(api(this.sid), {headers:this.hdr}); }
  async end() { const r = await fetch(api(this.sid), {method:'DELETE', headers:this.hdr}); if (!r.ok && r.status !== 404) throw new HttpError(r.status); }
  post(path, body) { return getJSON(api(this.sid) + path, {method:'POST', headers:{...this.hdr, 'Content-Type':'application/json'}, body:JSON.stringify(body)}); }   // 204 → null
  setRole(id, role, remember) { return this.post(`/devices/${encodeURIComponent(id)}`, role === 'teacher' ? {role, remember:!!remember} : {role}); }
  async kick(id) { const r = await fetch(`${api(this.sid)}/devices/${encodeURIComponent(id)}`, {method:'DELETE', headers:this.hdr}); if (!r.ok && r.status !== 404) throw new HttpError(r.status); }
  photoAction(id, action) { return this.post(`/photos/${id}`, {action}); }
  settings(o) { return this.post('/settings', o); }
  async remove(id) { const r = await fetch(`${api(this.sid)}/photos/${id}`, {method:'DELETE', headers:this.hdr}); if (!r.ok && r.status !== 404) throw new HttpError(r.status); this.forget(id); }
  /* → Promise<{blob, url}> (cached; a failed fetch is not cached) */
  photo(id) {
    let p = this.cache.get(id);
    if (!p) {
      p = (async () => {
        const r = await fetch(`${api(this.sid)}/photos/${id}`, {headers:this.hdr, cache:'no-store'});
        if (!r.ok) throw new HttpError(r.status);
        const blob = await r.blob();
        return {blob, url:URL.createObjectURL(blob)};
      })();
      p.catch(() => { if (this.cache.get(id) === p) this.cache.delete(id); });
      this.cache.set(id, p);
    }
    return p;
  }
  /* → Promise<{url, w, h}>: a small copy for thumbnails, grid, inbox and minimap (w × h = the original's size). A full picture takes
     about 12 MB of memory once decoded, so 60 full-size thumbnails fill a small laptop. Made one at a time; soon = next in line */
  thumb(id, soon) {
    let t = this.small.get(id);
    if (!t) {   // downloads run side by side as before; only the shrinking takes turns
      t = {}; t.p = this.photo(id).then(x => new Promise(res => { t.go = () => res(shrink(x)); t.soon ? this.todo.unshift(t) : this.todo.push(t); this.work(); }));
      t.p.catch(() => { if (this.small.get(id) === t) this.small.delete(id); });
      this.small.set(id, t);
    }
    if (soon) { t.soon = true; const i = this.todo.indexOf(t); if (i > 0) this.todo.unshift(this.todo.splice(i, 1)[0]); }
    return t.p;
  }
  async work() {
    if (this.working) return; this.working = true;
    for (let t; (t = this.todo.shift());) { t.go(); await t.p.catch(() => {}); }
    this.working = false;
  }
  /** The picture of a photo this screen made itself: no need to download it again. */
  seed(id, blob) { if (!this.cache.has(id)) this.cache.set(id, Promise.resolve({blob, url:URL.createObjectURL(blob)})); }
  forget(id) { const t = this.small.get(id); if (t) { this.small.delete(id); t.p.then(x => { if (x.own) URL.revokeObjectURL(x.url); }, () => {}); } const p = this.cache.get(id); if (!p) return; this.cache.delete(id); p.then(x => URL.revokeObjectURL(x.url), () => {}); }
  forgetAll() { for (const id of new Set([...this.cache.keys(), ...this.small.keys()])) this.forget(id); }
}

/* v1.14: the teacher's own phone or iPad, joined by QR code and approved (see capture/main.js), used as a pen screen. No host key here. */
export function savedDevice() { try { const d = JSON.parse(localStorage.getItem(LS_DEV)); return d && d.sid && d.deviceId && d.token ? d : null; } catch { return null; } }
export class DeviceHost extends Host {
  constructor(dev) { super(dev.sid, null); this.dev = dev; }
  get hdr() { const d = savedDevice(); if (d && d.sid === this.sid) this.dev = d; return {Authorization:deviceAuth(this.dev.deviceId, this.dev.token)}; }   // a remembered phone gets a new token now and then
}
