/* v1.14: keeps the teacher's screens (main screen and pen screens) the same: marks, notes, boards, rotation, hidden layers, order.
   Every screen has everything. A change goes out as soon as it is saved; the server only passes it on.
   Each mark carries u, the time of its last change, and the newest one wins. Deletions are remembered (gone), so nothing comes back.
   After every (re)connect the screens compare a digest per page and exchange only the pages that differ, so what was drawn
   offline arrives later. State: `cast.sync.<sid>`. Messages: {t:'sync', by, to?, k:'hi' | 'ops' | 'show', …}.
   What comes in was made by one of the teacher's screens, but is checked like a file (cleanMark). */
import {cleanMark} from './lesson.js';
import {BOARD_BGS} from './boards.js';

const LS = sid => `cast.sync.${sid}`, CHUNK = 150e3;
const ITEM = /^(b[0-9a-z]{8}|[0-9a-z]{12})$/, BOARD = /^b[0-9a-z]{8}$/, MARK = /^[a-z0-9][\w-]{0,39}$/i;
const uOf = m => m.u || m.at || 0;
const entries = o => o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o) : [];
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

export class Sync {
  /* items() → the reel; send(msg) → false when offline; busy(mark) = still being drawn; second() = this is a pen screen;
     order() → ids; cur() → id on screen.
     on: {board(b, isNew, live), boardGone(id), order(ids), items(Set of changed ids), show(id), cur(id)} */
  constructor(sid, store, by, o) {
    Object.assign(this, o, {sid, store, by, clock:0, known:new Map()});
    let s = null; try { s = JSON.parse(localStorage.getItem(LS(sid))); } catch {}
    this.s = {gone:{}, rot:{}, off:{}, bg:{}, bgone:{}, ou:0, ...s};
    for (const it of this.items()) this.learn(it);
    store.parts.sync = [LS(sid), () => this.s];   // written together with the marks, so the two always fit
    store.onSave = () => this.flush();
  }
  learn(it) { const st = this.store, k = {marks:new Map((st.ink[it.id] || []).map(m => [m.id, m])), r:st.rotation(it.id), off:st.hidden(it.id), bg:it.board ? it.bg : null}; this.known.set(it.id, k); return k; }
  stamp() { return this.clock = Math.max(Date.now(), this.clock + 1); }
  seen(u) { u = typeof u === 'number' && u >= 0 ? Math.min(u, Date.now() + 60e3) : 0; this.clock = Math.max(this.clock, u); return u; }
  keep() { this.store.mark('sync'); }
  post(m, to) { return this.send({t:'sync', by:this.by, ...(to ? {to} : {}), ...m}); }

  /* what changed here since the last time? Marks are replaced, never edited in place, so comparing objects is enough */
  flush() {
    const st = this.store, s = this.s, ids = new Set(), ink = {}, small = {boards:[], bgone:{}, rot:{}, off:{}}; let any = false, n = 0;
    for (const it of this.items()) {
      const id = it.id; ids.add(id);
      let k = this.known.get(id); if (!k) this.known.set(id, k = {marks:new Map(), r:0, off:false, bg:null});
      if (it.board && k.bg !== it.bg) { k.bg = it.bg; s.bg[id] = this.stamp(); small.boards.push(this.board(it)); any = true; }
      const r = st.rotation(id), off = st.hidden(id);
      if (k.r !== r) { k.r = r; small.rot[id] = [r, s.rot[id] = this.stamp()]; any = true; }
      if (k.off !== off) { k.off = off; small.off[id] = [off ? 1 : 0, s.off[id] = this.stamp()]; any = true; }
      const here = new Set(), put = [], del = {};
      for (const m of st.ink[id] || []) {
        if (this.busy(m)) continue;
        here.add(m.id); if (k.marks.get(m.id) === m) continue;
        m.u = this.stamp(); k.marks.set(m.id, m); put.push(m); if (s.gone[id]) delete s.gone[id][m.id];
      }
      if (k.marks.size > here.size) for (const mid of [...k.marks.keys()]) if (!here.has(mid)) { k.marks.delete(mid); del[mid] = (s.gone[id] || (s.gone[id] = {}))[mid] = this.stamp(); }
      if (put.length || Object.keys(del).length) { ink[id] = {put, del}; n++; }
    }
    for (const [id, k] of [...this.known]) if (!ids.has(id)) {   // a deleted board is news; a deleted photo comes from the server
      this.known.delete(id); for (const t of ['gone', 'rot', 'off', 'bg']) delete s[t][id]; any = true;
      if (k.bg) small.bgone[id] = s.bgone[id] = this.stamp();
    }
    if (!any && !n) return;
    this.keep();
    if (any) this.post({k:'ops', ...small});
    this.sendInk(ink);
  }
  board(it) { return {id:it.id, bg:it.bg, at:it.at, seq:it.seq, u:this.s.bg[it.id] || 0}; }
  sendInk(ink, to) {   // in parts, so one message never gets too big
    let part = {}, size = 0; const go = () => { if (size) this.post({k:'ops', ink:part}, to); part = {}; size = 0; };
    for (const [id, {put, del}] of Object.entries(ink)) {
      const at = () => part[id] || (part[id] = {put:[], del:{}});
      if (del && Object.keys(del).length) { at().del = del; size += JSON.stringify(del).length; }
      for (const m of put) { const l = JSON.stringify(m).length; if (size && size + l > CHUNK) go(); at().put.push(m); size += l; }
    }
    go();
  }
  /* slides moved, or a board put between them */
  reordered() { this.flush(); this.s.ou = this.stamp(); this.keep(); this.post({k:'ops', order:this.order(), ou:this.s.ou}); }
  show(id) { this.flush(); return this.post({k:'show', id}); }

  /* (re)connected: tell the others what is here */
  hi(to) {
    this.flush(); const st = this.store, s = this.s, m = {k:'hi', re:!!to, main:!this.second(), cur:this.cur(), boards:[], bgone:s.bgone, gone:s.gone, rot:{}, off:{}, order:this.order(), ou:s.ou, dig:{}};
    for (const it of this.items()) {
      const id = it.id; if (it.board) m.boards.push(this.board(it));
      if (st.rotation(id) || s.rot[id]) m.rot[id] = [st.rotation(id), s.rot[id] || 0];
      if (st.hidden(id) || s.off[id]) m.off[id] = [st.hidden(id) ? 1 : 0, s.off[id] || 0];
      const d = this.digest(id); if (d) m.dig[id] = d;
    }
    this.post(m, to);
  }
  digest(id) { const k = this.known.get(id); let h = 0; if (k) for (const m of k.marks.values()) h = (h + hash(m.id + ':' + uOf(m))) >>> 0; return h; }

  receive(m) {
    if (!m || typeof m.by !== 'string' || m.by === this.by) return;
    if (m.k === 'show') { if (typeof m.id === 'string') this.on.show(m.id); return; }
    if (m.k !== 'hi' && m.k !== 'ops') return;
    this.flush();   // so that everything here is known and dated
    this.merge(m, m.k === 'ops');
    if (m.k !== 'hi') return;
    const theirs = m.dig && typeof m.dig === 'object' ? m.dig : {}, ink = {};
    for (const it of this.items()) if ((Object.hasOwn(theirs, it.id) ? theirs[it.id] : 0) !== this.digest(it.id)) ink[it.id] = {put:[...this.known.get(it.id).marks.values()]};
    if (!m.re) this.hi(m.by);
    this.sendInk(ink, m.by);
    if (m.main && this.second() && !this.placed) { this.placed = true; if (typeof m.cur === 'string') this.on.cur(m.cur); }   // a pen screen opens on the page the main screen shows
  }
  merge(m, live) {
    const st = this.store, s = this.s, touched = new Set(), has = id => ITEM.test(id) && this.known.has(id); let moved = false;
    const wins = (u, mine) => u > mine || (u === mine && !!m.main && this.second());   // the same age (made before v1.14): the main screen is right
    for (const [id, t] of entries(m.bgone)) {
      if (!BOARD.test(id)) continue; const u = this.seen(t); if (u <= (s.bgone[id] || 0)) continue;
      s.bgone[id] = u; moved = true;
      if (this.known.has(id)) { this.known.delete(id); for (const k of ['gone', 'rot', 'off', 'bg']) delete s[k][id]; this.on.boardGone(id); }
    }
    for (const b of Array.isArray(m.boards) ? m.boards : []) {
      if (!b || !BOARD.test(b.id) || !BOARD_BGS.some(x => x.id === b.bg)) continue;
      const u = this.seen(b.u), k = this.known.get(b.id); if (Object.hasOwn(s.bgone, b.id)) continue;
      if (k ? k.bg === b.bg || !wins(u, s.bg[b.id] || 0) : false) continue;
      const it = {id:b.id, bg:b.bg, at:+b.at || Date.now(), seq:+b.seq || 0, board:true};
      if (k) k.bg = b.bg; else this.known.set(b.id, {marks:new Map(), r:0, off:false, bg:b.bg});
      s.bg[b.id] = u; moved = true; touched.add(b.id); this.on.board(it, !k, live);
    }
    let rot = false, off = false;
    for (const [id, v] of entries(m.rot)) {
      if (!has(id) || !Array.isArray(v) || ![0, 90, 180, 270].includes(v[0])) continue;
      const u = this.seen(v[1]); if (!wins(u, s.rot[id] || 0)) continue;
      s.rot[id] = u; moved = true; const k = this.known.get(id); if (k.r !== v[0]) { k.r = st.rot[id] = v[0]; rot = true; touched.add(id); }
    }
    for (const [id, v] of entries(m.off)) {
      if (!has(id) || !Array.isArray(v)) continue;
      const u = this.seen(v[1]); if (!wins(u, s.off[id] || 0)) continue;
      s.off[id] = u; moved = true; const k = this.known.get(id); if (k.off !== !!v[0]) { k.off = !!v[0]; if (k.off) st.off[id] = 1; else delete st.off[id]; off = true; touched.add(id); }
    }
    let ink = false;
    const drop = (id, mid, t) => {
      if (!MARK.test(mid)) return; const u = this.seen(t), k = this.known.get(id), old = k.marks.get(mid), g = s.gone[id] || (s.gone[id] = {});
      if (old && uOf(old) > u) return;
      if (u > (g[mid] || 0)) { g[mid] = u; moved = true; }
      if (old) { k.marks.delete(mid); st.merge(id, null, mid); ink = true; touched.add(id); }
    };
    for (const [id, l] of entries(m.gone)) if (has(id)) for (const [mid, t] of entries(l)) drop(id, mid, t);
    for (const [id, v] of entries(m.ink)) {
      if (!has(id) || !v) continue;
      for (const [mid, t] of entries(v.del)) drop(id, mid, t);
      const k = this.known.get(id);
      for (const raw of Array.isArray(v.put) ? v.put : []) {
        if (!raw || typeof raw.id !== 'string' || !MARK.test(raw.id)) continue;
        const u = this.seen(uOf(raw)), old = k.marks.get(raw.id), g = s.gone[id];
        if ((old && uOf(old) >= u) || (g && g[raw.id] >= u)) continue;
        const n = cleanMark(raw); if (!n) continue;
        Object.assign(n, {id:raw.id, item:id, u}); if (g) delete g[raw.id];
        k.marks.set(n.id, n); st.merge(id, n, n.id); ink = true; touched.add(id);
      }
    }
    if (moved || ink) this.keep();
    if (rot) st.saveRot(); if (off) st.saveOff(); if (ink) st.save();
    if (Array.isArray(m.order) && m.order.length <= 1000) {
      const u = this.seen(m.ou), ids = m.order.filter(x => typeof x === 'string' && ITEM.test(x));
      if (wins(u, s.ou) && ids.join() !== this.order().join()) { s.ou = u; this.keep(); this.on.order(ids); }
    }
    if (touched.size) this.on.items(touched);
  }
}
