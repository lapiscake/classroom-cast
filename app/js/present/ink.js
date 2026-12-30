/* Ink: per-item list of marks, extended in v0.6.
   Coordinates are image-normalised 0..1 (x / width, y / height of the unrotated photo); widths and text sizes are
   fractions of the image's long edge. Every mark is plain JSON with a stable id, so it can be synced later:
     {id, item, t:'pen'|'hl'|'line'|'arrow'|'rect'|'ellipse'|'text', c:'#rrggbb', s?:slot, w, p:[[x,y],…], at}
     text: see text.js
   pen/hl: p = the polyline; shapes: p = [start, end]. s = palette slot 0–3 (boards remap colours by slot; see remap).
   Store: localStorage LS_INK(sid) = {itemId: [mark…]}. Rotation per photo lives in `cast.rot.<sid>`;
   items whose whole annotation layer is hidden in `cast.inkoff.<sid>`. */
import {LS_INK} from '../shared/proto.js';
import {drawNote} from './text.js';

export const PEN_COLORS = ['#e5322d', '#1f6fe0', '#14a050', '#111111'];
export const HL_COLORS = ['#ffe14d', '#6ee36e', '#ff7ac8'];
export const HL_NAMES = {'#ffe14d':'yellow', '#6ee36e':'green', '#ff7ac8':'pink'};
export const SIZES = {S:{pen:2.5}, M:{pen:4}, L:{pen:7}};   // on-screen px when drawn
export const HL_PX = 16;   // highlighter, the same
export const SHAPES = ['line', 'arrow', 'rect', 'ellipse'];
export const HL_ALPHA_LIGHT = .35, HL_ALPHA_DARK = .45;
export const LS_ROT = sid => `cast.rot.${sid}`, LS_OFF = sid => `cast.inkoff.${sid}`;
const LS_BASE = sid => `cast.base.${sid}`;   // marks not drawn on this screen: from a lesson file or another screen
const LS_UNSAVED = sid => `cast.unsaved.${sid}`, LS_LESSON = sid => `cast.lesson.${sid}`;
export const isHl = s => s.t === 'hl';
export const inkId = () => 'k' + Array.from(crypto.getRandomValues(new Uint8Array(9)), x => (x % 36).toString(36)).join('');

/* Draws marks onto ctx in a box of W×H device px whose origin is the image's top-left.
   Highlighter strokes go first (beneath the pen): flat square cap, semi-transparent; multiply on light backgrounds.
   o.peek = hidden notes are drawn faintly next to their dot (pen screen).
   o.box = [x0, y0, x1, y1] in device px: the caller clips to it, marks wholly outside are skipped; o.live = the mark still being drawn.
   o.only = 'hl' | 'pen' draws one layer (the viewer has a canvas per layer); o.dark = dark background. */
const boxes = new WeakMap();   // finished marks never change, so their box is worked out once
export function markBox(s) {   // the points only, 0..1
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of s.p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
/* how far ink reaches beyond its points, px: half the line, square ends, an arrow's head */
export const reach = (s, L) => Math.max(1, (s.w || .002) * L) * (s.t === 'arrow' ? 4.5 : 1.5) + (s.t === 'arrow' ? L * .012 : 0) + 2;
function outside(s, W, H, L, o) {
  let b = s === o.live ? markBox(s) : boxes.get(s); if (!b) boxes.set(s, b = markBox(s));
  const r = reach(s, L), q = o.box; return b[2] * W + r < q[0] || b[0] * W - r > q[2] || b[3] * H + r < q[1] || b[1] * H - r > q[3];
}
export function drawInk(ctx, strokes, W, H, o = {}) {
  const L = Math.max(W, H);
  ctx.save();
  ctx.lineJoin = 'round';
  for (const hl of [true, false]) {
    if (o.only && o.only !== (hl ? 'hl' : 'pen')) continue;
    ctx.lineCap = hl ? 'square' : 'round';
    ctx.globalAlpha = hl ? (o.dark ? HL_ALPHA_DARK : HL_ALPHA_LIGHT) : 1;
    ctx.globalCompositeOperation = hl && !o.dark && !o.only ? 'multiply' : 'source-over';
    for (const s of strokes || []) {
      if (isHl(s) !== hl) continue;
      ctx.strokeStyle = ctx.fillStyle = s.c; const lw = ctx.lineWidth = Math.max(.5, (s.w || .002) * L);
      if (s.t === 'text') { if (s.text || s.h) drawNote(ctx, s, W, H, o.dark, o.peek); continue; }
      if (!s.p || !s.p.length || (o.box && outside(s, W, H, L, o))) continue;
      if (SHAPES.includes(s.t)) {
        const [a, b] = [s.p[0], s.p[s.p.length - 1]], x0 = a[0] * W, y0 = a[1] * H, x1 = b[0] * W, y1 = b[1] * H;
        ctx.beginPath();
        if (s.t === 'rect') ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
        else if (s.t === 'ellipse') ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
        else {
          ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
          if (s.t === 'arrow') {
            const ang = Math.atan2(y1 - y0, x1 - x0), hd = Math.min(Math.max(lw * 4, L * .012), Math.hypot(x1 - x0, y1 - y0) * .6);
            for (const k of [-1, 1]) { ctx.moveTo(x1, y1); ctx.lineTo(x1 - hd * Math.cos(ang + k * .45), y1 - hd * Math.sin(ang + k * .45)); }
          }
        }
        ctx.stroke(); continue;
      }
      ctx.beginPath(); ctx.moveTo(s.p[0][0] * W, s.p[0][1] * H);
      if (s.p.length === 1) ctx.lineTo(s.p[0][0] * W + .1, s.p[0][1] * H);
      for (let i = 1; i < s.p.length; i++) ctx.lineTo(s.p[i][0] * W, s.p[i][1] * H);
      ctx.stroke();
    }
  }
  ctx.restore();
}

const rgb = h => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16) || 0);
function nearest(c, pal) {
  const [r, g, b] = rgb(c); let best = 0, bd = Infinity;
  pal.forEach((p, i) => { const [R, G, B] = rgb(p), d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2; if (d < bd) { bd = d; best = i; } });
  return best;
}
function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } }

export class InkStore {
  /* Changes are written to this browser together, at most every 0.3 s: writing everything after each stroke made long lessons stutter.
     write() does it at once (page hidden or closed, see main.js); after close() nothing is written any more. */
  mark(...names) { if (this.closed) return; for (const n of names) this.dirty.add(n); if (!this.timer) this.timer = setTimeout(() => this.write(), 300); }
  write() {
    clearTimeout(this.timer); this.timer = 0;
    for (const n of this.dirty) {
      const [key, get] = this.parts[n];
      try { localStorage.setItem(key, JSON.stringify(get())); }
      catch { if (n === 'ink' && !this.full) { this.full = true; this.onFull && this.onFull(); } }   // quota: ink stays in memory only
    }
    this.dirty.clear();
  }
  close() { this.write(); this.closed = true; }
  constructor(sid) { this.sid = sid; this.dirty = new Set(); this.timer = 0;
    this.parts = {ink:[LS_INK(sid), () => this.ink], base:[LS_BASE(sid), () => this.base], rot:[LS_ROT(sid), () => this.rot], off:[LS_OFF(sid), () => this.off]};   // sync.js adds its own
    this.ink = readJSON(LS_INK(sid)); for (const k of Object.keys(this.ink)) if (!Array.isArray(this.ink[k])) delete this.ink[k]; this.rot = readJSON(LS_ROT(sid)); this.off = readJSON(LS_OFF(sid)); this.undo = {}; this.revs = {}; this.ver = 0;
    try { this.unsaved = localStorage.getItem(LS_UNSAVED(sid)) === '1'; this.lesson = localStorage.getItem(LS_LESSON(sid)) || ''; } catch { this.unsaved = false; this.lesson = ''; }
    this.base = readJSON(LS_BASE(sid)); }   // {itemId: {markId: 1}}: undo never takes these away
  notMine(id, markId) { const b = this.base[id] || (this.base[id] = {}); if (!b[markId]) { b[markId] = 1; this.mark('base'); } }
  ownLast(id) { const l = this.ink[id] || [], b = this.base[id] || {}; for (let i = l.length - 1; i >= 0; i--) if (!b[l[i].id]) return i; return -1; }
  /* does the lesson file on disk (if any) still match? lesson = its name */
  touch() { this.ver++; if (this.unsaved) return; this.unsaved = true; try { localStorage.setItem(LS_UNSAVED(this.sid), '1'); } catch {} }
  savedAs(name, ver) {   // ver: this.ver when the file was made
    this.lesson = name; if (ver === this.ver) this.unsaved = false;
    try { localStorage.setItem(LS_LESSON(this.sid), name); if (!this.unsaved) localStorage.removeItem(LS_UNSAVED(this.sid)); } catch {}
  }
  hasNotes() { return Object.values(this.ink).some(l => l.some(m => m.t === 'text')); }
  /* a page from a lesson file */
  put(id, {marks, r, off}) { if (off) this.setHidden(id, true); if (r) this.setRotation(id, r); if (marks.length) { this.ink[id] = marks.map(m => ({...m, item:id})); for (const m of marks) this.notMine(id, m.id); this.bump(id); this.save(); } }
  get(id) { return this.ink[id] || (this.ink[id] = []); }
  has(id) { return !!(this.ink[id] && this.ink[id].length); }
  /* annotation layer: shown() is what may be drawn or sent anywhere; get() is everything */
  hidden(id) { return !!this.off[id]; }
  shown(id) { return this.off[id] && !this.peek ? [] : this.get(id); }   // peek: a pen screen still sees what is hidden, faintly (see viewer.js)
  setHidden(id, on) { if (this.hidden(id) === !!on) return false; if (on) this.off[id] = 1; else delete this.off[id]; this.saveOff(); return true; }
  saveOff() { this.mark('off'); this.touch(); this.onSave && this.onSave(); }
  /* one mark; call snapshot() first */
  add(id, m) { this.get(id).push(m); this.bump(id); }
  replace(id, m) { const l = this.get(id), i = l.findIndex(x => x.id === m.id); if (i >= 0) l[i] = m; this.bump(id); }
  remove(id, markId) { this.ink[id] = this.get(id).filter(x => x.id !== markId); this.bump(id); }
  bump(id) { this.revs[id] = (this.revs[id] || 0) + 1; }   // an edit can leave the size of the list the same: the grid looks at this too
  rotation(id) { return this.rot[id] || 0; }
  setRotation(id, r) { this.rot[id] = ((r % 360) + 360) % 360; this.saveRot(); }
  save() {
    this.onSave && this.onSave();   // sync.js: dates and sends what changed
    for (const k of Object.keys(this.ink)) if (!this.ink[k].length) delete this.ink[k];
    this.mark('ink'); this.touch();
  }
  saveRot() { this.mark('rot'); this.touch(); this.onSave && this.onSave(); }
  /* a mark from another screen (m = null: deleted there). The history here gets it too, so undo here never takes back work done there */
  merge(id, m, markId) {
    const l = this.get(id), i = l.findIndex(x => x.id === markId), hist = [...(this.undo[id] || []), ...((this.redo && this.redo[id]) || [])];
    if (m) { if (i >= 0) l[i] = m; else { l.push(m); if (!hist.some(h => h.some(x => x.id === markId))) this.notMine(id, markId); } } else if (i >= 0) l.splice(i, 1);
    for (const h of hist) { const j = h.findIndex(x => x.id === markId); if (!m) { if (j >= 0) h.splice(j, 1); } else if (j >= 0) h[j] = m; else if (i < 0) h.push(m); }
    this.bump(id);
  }
  /* undo / redo history per item (in memory): entries are snapshots of the whole stroke list */
  snapshot(id) {   // call before a change (new stroke, clear); a new change drops the redo stack
    (this.undo[id] || (this.undo[id] = [])).push(this.get(id).slice()); if (this.undo[id].length > 50) this.undo[id].shift();
    if (this.redo) delete this.redo[id];
  }
  canUndo(id) { const now = this.ink[id] || []; return (this.undo[id] || []).some(h => !this.alike(h, now)) || this.ownLast(id) >= 0; }
  alike(a, b) { return a.length === b.length && a.every((x, i) => x === b[i]); }
  canRedo(id) { return !!(this.redo && this.redo[id] && this.redo[id].length); }
  undoLast(id) {
    if (!this.canUndo(id)) return false;
    this.redo = this.redo || {}; this.bump(id);
    (this.redo[id] || (this.redo[id] = [])).push(this.get(id).slice());
    const h = this.undo[id], now = this.get(id);
    while (h && h.length && this.alike(h[h.length - 1], now)) h.pop();   // its change was taken back on another screen
    if (h && h.length) this.ink[id] = h.pop();
    else this.ink[id].splice(this.ownLast(id), 1);   // after a reload there is no history: your own strokes go one by one, lesson marks stay
    this.save(); return true;
  }
  redoLast(id) {
    if (!this.canRedo(id)) return false;
    this.bump(id);
    (this.undo[id] || (this.undo[id] = [])).push(this.get(id).slice());
    this.ink[id] = this.redo[id].pop();
    this.save(); return true;
  }
  /* board background switched dark ↔ light: pen marks keep their slot, take the other palette's colour.
     Applies to the live list and every undo / redo snapshot, so undo never brings back the old colours. */
  remap(id, from, to) {
    const seen = new Map(), lists = [this.get(id), ...(this.undo[id] || []), ...((this.redo && this.redo[id]) || [])];
    for (const l of lists) l.forEach((s, i) => {
      if (isHl(s)) return;
      if (!seen.has(s)) { const k = typeof s.s === 'number' && s.s >= 0 && s.s < to.length ? s.s : nearest(s.c, from); seen.set(s, {...s, s:k, c:to[k]}); }
      l[i] = seen.get(s);
    });
    this.bump(id);
    this.save();
  }
  clear(id) { if (!this.has(id)) return false; this.snapshot(id); this.ink[id] = []; this.bump(id); this.save(); return true; }
  drop(id) { delete this.off[id]; delete this.ink[id]; delete this.rot[id]; delete this.base[id]; delete this.undo[id]; if (this.redo) delete this.redo[id]; this.mark('off', 'rot', 'base'); this.save(); }
  static wipe(sid) { for (const k of [LS_INK(sid), LS_ROT(sid), LS_OFF(sid), LS_BASE(sid), LS_UNSAVED(sid), LS_LESSON(sid), `cast.boards.${sid}`, `cast.order.${sid}`, `cast.sync.${sid}`, `cast.cur.${sid}`]) localStorage.removeItem(k); }   // boards too (see boards.js)
}
