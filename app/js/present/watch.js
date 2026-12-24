/* v1.7 class viewing, presenter side: publishes what is on screen (items, rotation, blank, finished ink, zoomed part, laser) to viewers.
   Only the screen that was chosen (watch.by === SCREEN_ID) publishes. A viewer that joins gets the full picture;
   everyone else gets differences. Ink is relayed by the server, never stored there. */
import {uuid} from '../shared/proto.js';

const SS = 'cast.screen', CHUNK = 150e3;
export const SCREEN_ID = (() => {
  let v = null; try { v = sessionStorage.getItem(SS); } catch {}
  if (!v) { v = uuid(); try { sessionStorage.setItem(SS, v); } catch {} }
  return v;
})();

export class Caster {
  /* snapshot() → {blank, items:[{id, r, bg?}]}; marks(id) → finished ink marks; region(id) → [x0,y0,x1,y1] | null = all | undefined = not loaded;
     send(msg) → false when offline */
  constructor({snapshot, marks, region, send}) { Object.assign(this, {snapshot, marks, region, send, on:false, joiners:new Set(), pts:[]}); this.reset(); }
  reset() { this.last = ''; this.ink = new Map(); this.cams = new Map(); }        // forget what viewers have: next flush sends everything
  set(on) { if (on !== this.on) this.reset(); this.on = on; if (!on) { clearTimeout(this.t); this.t = 0; this.joiners.clear(); clearInterval(this.lb); this.lzId = null; this.pts = []; } else this.soon(); }
  resync() { this.reset(); this.soon(); }
  joined(id) { if (this.on) { this.joiners.add(id); this.soon(); } }
  soon() { if (this.on && !this.t) this.t = setTimeout(() => { this.t = 0; this.flush(); }, 80); }
  flush() {
    if (!this.on) return;
    const v = this.snapshot(), sig = JSON.stringify(v);
    if (sig !== this.last) {
      if (!this.send({t:'view', by:SCREEN_ID, ...v})) return this.reset();   // offline: resync() on reconnect
      this.last = sig;
    }
    const keep = new Set(v.items.map(i => i.id));
    for (const id of this.ink.keys()) if (!keep.has(id)) { this.ink.delete(id); this.cams.delete(id); }
    const full = new Map();
    for (const id of keep) {
      const now = new Map(this.marks(id).map(m => [m.id, JSON.stringify(m)])), was = this.ink.get(id);
      full.set(id, now);
      const put = [...now].filter(([k, j]) => !was || was.get(k) !== j).map(([, j]) => j), del = was ? [...was.keys()].filter(k => !now.has(k)) : [];
      if (!was || put.length || del.length) { if (!this.sendInk(id, !was, put, del)) return this.reset(); }
      this.ink.set(id, now);
    }
    this.sendCams();
    if (this.joiners.size) {
      const to = [...this.joiners]; this.joiners.clear();
      this.send({t:'view', by:SCREEN_ID, to, ...v});
      for (const [id, now] of full) this.sendInk(id, true, [...now.values()], [], to);
      for (const id of full.keys()) { const c = this.region(id); if (c !== undefined) this.send({t:'cam', by:SCREEN_ID, id, v:c, to}); }
    }
  }
  /* zoom / scroll: at most 10 a second, and only for items viewers already know */
  moved() { if (this.on && !this.ct) this.ct = setTimeout(() => { this.ct = 0; if (this.on) this.sendCams(); }, 100); }
  sendCams() {
    for (const id of this.ink.keys()) {
      const v = this.region(id); if (v === undefined) continue;
      const sig = JSON.stringify(v);
      if (this.cams.get(id) !== sig && this.send({t:'cam', by:SCREEN_ID, id, v})) this.cams.set(id, sig);
    }
  }
  /* laser: points batched every 80 ms; a resting dot is repeated every 2 s, so a lost teacher never leaves a dot behind */
  laser(id, p) {
    if (!this.on || !this.ink.has(id)) return;
    if (!p) { clearTimeout(this.lt); this.lt = 0; clearInterval(this.lb); this.pts = []; if (this.lzId) this.send({t:'laser', by:SCREEN_ID, id:this.lzId, pts:[]}); this.lzId = null; return; }
    if (this.lzId !== id) { this.pts = []; this.lzId = id; }
    this.pts.push(p); this.lp = p;
    if (!this.lt) this.lt = setTimeout(() => {
      this.lt = 0; if (!this.on || !this.lzId || !this.ink.has(this.lzId)) return;
      this.send({t:'laser', by:SCREEN_ID, id:this.lzId, pts:this.pts.splice(0).slice(-50)});
      clearInterval(this.lb); this.lb = setInterval(() => { if (this.lzId && this.ink.has(this.lzId)) this.send({t:'laser', by:SCREEN_ID, id:this.lzId, pts:[this.lp]}); }, 2000);
    }, 80);
  }
  sendInk(id, reset, put, del, to) {   // in parts, so one message never gets too big
    let part = [], size = 0, first = true, ok = true;
    const go = () => { ok = this.send({t:'ink', by:SCREEN_ID, id, reset:reset && first, put:part, del:first ? del : [], ...(to ? {to} : {})}) && ok; first = false; part = []; size = 0; };
    for (const j of put) { if (size + j.length > CHUNK && part.length) go(); part.push(JSON.parse(j)); size += j.length; }
    if (part.length || first) go();
    return ok;
  }
}
