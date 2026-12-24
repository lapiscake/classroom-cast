/* Ink: per-item list of marks, extended in v0.6.
   Coordinates are image-normalised 0..1 (x / width, y / height of the unrotated photo); widths and text sizes are
   fractions of the image's long edge. Every mark is plain JSON with a stable id, so it can be synced later:
     {id, item, t:'pen'|'hl'|'line'|'arrow'|'rect'|'ellipse'|'text', c:'#rrggbb', s?:slot, w, p:[[x,y],…], at}
     text: {id, item, t:'text', c, s?, x, y, text, size, r}   (r = view rotation when placed, so it reads upright)
   pen/hl: p = the polyline; shapes: p = [start, end]. s = palette slot 0–3 (boards remap colours by slot; see remap).
   Store: localStorage LS_INK(sid) = {itemId: [mark…]}. Rotation per photo lives in `cast.rot.<sid>`. */
import {LS_INK} from '../shared/proto.js';

export const PEN_COLORS = ['#e5322d', '#1f6fe0', '#14a050', '#111111'];
export const HL_COLORS = ['#ffe14d', '#6ee36e', '#ff7ac8'];
export const HL_NAMES = {'#ffe14d':'yellow', '#6ee36e':'green', '#ff7ac8':'pink'};
export const SIZES = {S:{pen:2.5, text:22}, M:{pen:4, text:34}, L:{pen:7, text:54}};   // on-screen px when drawn
export const PEN_PX = 4, HL_PX = 16;   // on-screen width when the stroke is drawn (highlighter ≈ 4× pen)
export const SHAPES = ['line', 'arrow', 'rect', 'ellipse'];
export const HL_ALPHA_LIGHT = .35, HL_ALPHA_DARK = .45;
export const LS_ROT = sid => `cast.rot.${sid}`;
export const isHl = s => s.t ? s.t === 'hl' : !!(s.h || (s.a && s.a < 1));   // v0.2 highlighter strokes had a:.38 and no h flag
export const inkId = () => 'k' + Array.from(crypto.getRandomValues(new Uint8Array(9)), x => (x % 36).toString(36)).join('');
export const TEXT_FONT = '600 {px}px system-ui, -apple-system, "Segoe UI", sans-serif';

/* Draws marks onto ctx in a box of W×H device px whose origin is the image's top-left.
   Highlighter strokes go first (beneath the pen): flat square cap, semi-transparent; multiply on light backgrounds.
   o.only = 'hl' | 'pen' draws one layer (the viewer has a canvas per layer); o.dark = dark background. */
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
      if (s.t === 'text') {
        if (!s.text) continue;
        ctx.save(); ctx.translate(s.x * W, s.y * H); ctx.rotate(-(s.r || 0) * Math.PI / 180);
        ctx.font = TEXT_FONT.replace('{px}', Math.max(1, s.size * L).toFixed(1)); ctx.textBaseline = 'top';
        ctx.fillText(s.text, 0, 0); ctx.restore(); continue;
      }
      if (!s.p || !s.p.length) continue;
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
/* older marks (v0.1–v0.5) get an id, item and type */
function normalise(id, list) {
  for (const s of list) { if (!s.id) s.id = inkId(); s.item = id; if (!s.t) { s.t = isHl(s) ? 'hl' : 'pen'; delete s.h; } }
  return list;
}

function readJSON(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } }

export class InkStore {
  constructor(sid) { this.sid = sid; this.ink = readJSON(LS_INK(sid)); for (const k of Object.keys(this.ink)) if (Array.isArray(this.ink[k])) normalise(k, this.ink[k]); else delete this.ink[k]; this.rot = readJSON(LS_ROT(sid)); this.undo = {}; }
  get(id) { return this.ink[id] || (this.ink[id] = []); }
  has(id) { return !!(this.ink[id] && this.ink[id].length); }
  rotation(id) { return this.rot[id] || 0; }
  setRotation(id, r) { this.rot[id] = ((r % 360) + 360) % 360; this.saveRot(); }
  save() {
    for (const k of Object.keys(this.ink)) if (!this.ink[k].length) delete this.ink[k];
    try { localStorage.setItem(LS_INK(this.sid), JSON.stringify(this.ink)); } catch { /* quota: ink stays in memory */ }
  }
  saveRot() { try { localStorage.setItem(LS_ROT(this.sid), JSON.stringify(this.rot)); } catch {} }
  /* undo / redo history per item (in memory): entries are snapshots of the whole stroke list */
  snapshot(id) {   // call before a change (new stroke, clear); a new change drops the redo stack
    (this.undo[id] || (this.undo[id] = [])).push(this.get(id).slice()); if (this.undo[id].length > 50) this.undo[id].shift();
    if (this.redo) delete this.redo[id];
  }
  canUndo(id) { return !!((this.undo[id] && this.undo[id].length) || (this.ink[id] && this.ink[id].length)); }
  canRedo(id) { return !!(this.redo && this.redo[id] && this.redo[id].length); }
  undoLast(id) {
    if (!this.canUndo(id)) return false;
    this.redo = this.redo || {};
    (this.redo[id] || (this.redo[id] = [])).push(this.get(id).slice());
    const h = this.undo[id];
    if (h && h.length) this.ink[id] = h.pop();
    else this.ink[id].pop();   // strokes loaded from storage have no history: take them back one by one
    this.save(); return true;
  }
  redoLast(id) {
    if (!this.canRedo(id)) return false;
    (this.undo[id] || (this.undo[id] = [])).push(this.get(id).slice());
    this.ink[id] = this.redo[id].pop();
    this.save(); return true;
  }
  /* board background switched dark ↔ light: pen marks keep their slot, take the other palette's colour.
     Applies to the live list and every undo / redo snapshot, so undo never brings back the old colours. */
  remap(id, from, to) {
    const seen = new Set(), lists = [this.get(id), ...(this.undo[id] || []), ...((this.redo && this.redo[id]) || [])];
    for (const l of lists) for (const s of l) {
      if (seen.has(s) || isHl(s)) continue; seen.add(s);
      const k = typeof s.s === 'number' && s.s >= 0 && s.s < to.length ? s.s : nearest(s.c, from);
      s.s = k; s.c = to[k];
    }
    this.save();
  }
  clear(id) { if (!this.has(id)) return false; this.snapshot(id); this.ink[id] = []; this.save(); return true; }
  drop(id) { delete this.ink[id]; delete this.rot[id]; delete this.undo[id]; if (this.redo) delete this.redo[id]; this.save(); this.saveRot(); }
  static wipe(sid) { for (const k of [LS_INK(sid), LS_ROT(sid), `cast.boards.${sid}`, `cast.order.${sid}`]) localStorage.removeItem(k); }   // boards too (see boards.js)
}
