/* One item pane: fit (contain), zoom / pan, rotate, ink drawing, and its own picture-in-picture minimap.
   Several panes can exist (compare mode); each has its own view. z = 1 is "Fit"; views are remembered per item (opts.views).
   Input:
   - Trackpad: pinch (ctrl+wheel, or Safari gesture events) zooms at the pointer; two-finger scroll pans.
   - Mouse: wheel zooms in steps at the pointer; Shift+wheel pans sideways; Ctrl/⌘+wheel always zooms.
     opts.wheelMode() = 'auto' | 'zoom' | 'pan' overrides the trackpad/mouse guess.
   - Drag: left button pans with the Hand tool; middle button pans with any tool; Space held = temporary Hand.
   - Touch: one finger pans (Hand) or draws (pen); two fingers pinch-zoom and pan with any tool.
   - Double-click / double-tap (Hand): 2× at the point, or back to Fit when zoomed. */
import {drawInk, markBox, reach, isHl, HL_PX, SIZES, SHAPES, inkId} from './ink.js';
import {NoteEditor} from './noteedit.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const input = {space:false};   // set by main.js while the Space bar is held

export class Viewer {
  /* opts: {store, views:Map, onShown(id), onFocus(viewer), onTap(), onInk(id), onView(viewer), onLaser(id, [u, v] | null), wheelMode(), paintMini(canvas, id)} */
  constructor(el, opts) {
    Object.assign(this, opts, {el, id:null, iw:0, ih:0, r:0, z:1, tx:0, ty:0, tool:null, penSeen:false, ptrs:new Map(), cur:null, token:0, cw:0, ch:0});
    el.classList.add('pane');
    this.frame = document.createElement('div'); this.frame.className = 'frame';
    this.img = document.createElement('img'); this.img.alt = ''; this.img.draggable = false;
    this.hlc = document.createElement('canvas'); this.hlc.className = 'ink hl mult';   // highlighter layer, beneath the pen
    this.canvas = document.createElement('canvas'); this.canvas.className = 'ink';
    this.msg = document.createElement('div'); this.msg.className = 'pane-msg';
    this.frame.append(this.img, this.hlc, this.canvas);
    this.buildMini();
    this.lz = document.createElement('canvas'); this.lz.className = 'laser'; this.trail = []; this.laserLive = false;
    el.append(this.frame, this.lz, this.msg, this.mini);
    el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !(this.cur && this.cur.laser)) { this.laserLive = false; this.laserKick(); } });
    this.ctx = this.canvas.getContext('2d'); this.hctx = this.hlc.getContext('2d'); this.dark = false;
    el.addEventListener('pointerdown', e => this.down(e));
    el.addEventListener('pointermove', e => this.move(e));
    for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, e => this.up(e, t === 'pointercancel'));
    el.addEventListener('wheel', e => this.wheel(e), {passive:false});
    el.addEventListener('dblclick', e => { if (!this.handMode() || !this.id || e.target.closest('.minimap') || (this.notes && Date.now() - this.notes.at < 600)) return; this.toggleZoomAt(e.clientX, e.clientY); });
    el.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });
    // Safari trackpad pinch
    el.addEventListener('gesturestart', e => { e.preventDefault(); this.gz = this.z; });
    el.addEventListener('gesturechange', e => { e.preventDefault(); if (this.gz && this.iw) this.zoomAt(e.clientX, e.clientY, this.gz * e.scale, false, true); });
    el.addEventListener('gestureend', e => { e.preventDefault(); this.gz = 0; this.spring(); });
    this.notes = this.store.replace ? new NoteEditor(this) : null;   // class viewers only look
    this.ro = new ResizeObserver(() => this.layout()); this.ro.observe(el);
  }

  /* --- showing an item --- */
  async show(id, url) {
    const tk = ++this.token;
    if (id !== this.id) {
      if (this.notes) this.notes.close();
      this.id = id; this.r = this.store.rotation(id);
      const v = this.views && this.views.get(id);   // restore the item's last view, else Fit
      Object.assign(this, v && v.r === this.r ? {z:v.z, tx:v.tx, ty:v.ty} : {z:1, tx:0, ty:0});
      this.miniSig = '';
    }
    if (!url) { this.img.removeAttribute('src'); this.iw = 0; this.message('Loading…'); this.layout(); return; }
    const im = new Image(); im.src = url;
    try { await im.decode(); } catch { if (tk === this.token) this.message('Could not load this photo'); return; }
    if (tk !== this.token) return;
    this.img.src = url; this.iw = im.naturalWidth; this.ih = im.naturalHeight;
    this.message(''); this.layout(); this.paint(); this.refreshMini(true);
    this.onShown && this.onShown(id, this);
  }
  clear() { if (this.notes) this.notes.close(); this.token++; this.id = null; this.img.removeAttribute('src'); this.iw = 0; this.message(''); this.layout(); this.paint(); }
  message(t) { this.msg.textContent = t; this.msg.hidden = !t; }
  setRotation(r) { if (this.notes) this.notes.finish(); this.r = r; this.tx = this.ty = 0; this.z = 1; this.layout(true); this.refreshMini(true); }
  reset(anim) { this.z = 1; this.tx = this.ty = 0; this.apply(anim); this.resInk(); }
  setDark(d) { d = !!d; if (d === this.dark) return; this.dark = d; this.hlc.classList.toggle('mult', !d); this.paint(); }
  setTool(tool) {
    if (this.notes && (!tool || tool.mode !== 'text')) this.notes.close();
    this.tool = tool; this.el.classList.toggle('drawing', !!tool); this.el.classList.toggle('texting', this.textMode()); this.el.classList.remove('over-note', 'over-dot');
    const laser = !!(tool && tool.mode === 'laser'); this.el.classList.toggle('laser-on', laser);
    if (!laser) { this.laserLive = false; this.trail = []; this.laserKick(); }
  }
  textMode() { return !!this.tool && this.tool.mode === 'text'; }
  handMode() { return !this.tool || input.space; }
  destroy() { if (this.notes) this.notes.destroy(); cancelAnimationFrame(this.lzRaf); cancelAnimationFrame(this.lvRaf); this.ro.disconnect(); clearTimeout(this.resT); clearTimeout(this.tapT); this.el.remove(); }

  /* --- geometry --- */
  layout(anim) {
    const W = this.W = this.el.clientWidth, H = this.H = this.el.clientHeight;
    this.frame.hidden = !this.iw;
    if (!this.iw || !W || !H) { this.renderMini(); return; }
    const odd = this.r % 180 !== 0, bw = odd ? this.ih : this.iw, bh = odd ? this.iw : this.ih;
    this.s0 = Math.min(W / bw, H / bh);
    this.fw = this.iw * this.s0; this.fh = this.ih * this.s0;
    this.bw = bw * this.s0; this.bh = bh * this.s0;
    Object.assign(this.frame.style, {width:this.fw + 'px', height:this.fh + 'px', left:(W - this.fw) / 2 + 'px', top:(H - this.fh) / 2 + 'px'});
    this.apply(anim); this.resInk(true);
  }
  zmax() { return Math.max(8, 4 / this.s0); }   // 8× Fit or 4× actual pixels, whichever is larger
  clampPan() {   // never show empty space beyond an edge; centred while smaller than the pane
    const mx = Math.max(0, (this.bw * this.z - this.W) / 2), my = Math.max(0, (this.bh * this.z - this.H) / 2);
    this.tx = clamp(this.tx, -mx, mx); this.ty = clamp(this.ty, -my, my);
  }
  apply(anim) {
    if (!this.iw) return;
    this.clampPan();
    this.frame.classList.toggle('anim', !!anim);
    this.frame.style.transform = `translate(${this.tx}px,${this.ty}px) rotate(${this.r}deg) scale(${this.z})`;
    this.el.classList.toggle('zoomed', this.z > 1.01);
    if (this.views && this.id) this.views.set(this.id, {z:this.z, tx:this.tx, ty:this.ty, r:this.r});
    this.renderMini(); if (this.notes) this.notes.render();
    if (this.laserLive) this.laserKick();   // a resting dot is not redrawn by itself
    this.onView && this.onView(this);
  }
  /* visible region in the rotated item's box, 0..1 ({x0,y0,x1,y1}); full = nothing hidden */
  view() {
    if (!this.iw || !this.W) return null;
    const dw = this.bw * this.z, dh = this.bh * this.z, L = this.W / 2 + this.tx - dw / 2, T = this.H / 2 + this.ty - dh / 2;
    const c = v => clamp(v, 0, 1);
    const v = {x0:c(-L / dw), y0:c(-T / dh), x1:c((this.W - L) / dw), y1:c((this.H - T) / dh), bw:this.bw, bh:this.bh, r:this.r};
    v.full = v.x0 < .002 && v.y0 < .002 && v.x1 > .998 && v.y1 > .998;
    return v;
  }
  /* zoom relative to actual image pixels, e.g. 150 */
  percent() { return this.iw ? Math.round(this.z * this.s0 * 100) : 100; }
  panTo(u, v) {   // centre the view on box point (u, v)
    if (!this.iw) return;
    this.tx = this.bw * this.z * (.5 - u); this.ty = this.bh * this.z * (.5 - v);
    this.apply();
  }
  /* fit a region of the rotated item's box (as view() reports it; null = everything) into this pane */
  showRegion(v, anim) {
    if (!this.iw || !this.W) return;
    if (!v) { this.z = 1; this.tx = this.ty = 0; }
    else {
      const [x0, y0, x1, y1] = v;
      this.z = clamp(Math.min(this.W / Math.max(1, (x1 - x0) * this.bw), this.H / Math.max(1, (y1 - y0) * this.bh)), 1, this.zmax());
      this.tx = this.bw * this.z * (.5 - (x0 + x1) / 2); this.ty = this.bh * this.z * (.5 - (y0 + y1) / 2);
    }
    this.apply(anim); this.resInk();
  }
  panBy(dx, dy) { if (!this.iw) return; this.tx += dx; this.ty += dy; this.apply(); }
  /* 'fit' (contain) · 'width' (top aligned) · 'height' (left aligned) · 'actual' (1 image px = 1 CSS px) */
  fit(how) {
    if (!this.iw) return;
    let z = 1;
    if (how === 'width') z = this.W / this.bw;
    else if (how === 'height') z = this.H / this.bh;
    else if (how === 'actual') z = 1 / this.s0;
    this.z = clamp(z, 1, this.zmax());
    this.tx = how === 'height' ? (this.bw * this.z - this.W) / 2 : 0;    // show the left edge
    this.ty = how === 'width' ? (this.bh * this.z - this.H) / 2 : 0;     // show the top edge
    this.apply(true); this.resInk();
  }
  rel(cx, cy) { const b = this.el.getBoundingClientRect(); return [cx - b.left - this.W / 2, cy - b.top - this.H / 2]; }
  /* elastic: while pinching, down to half of Fit; spring() snaps back */
  zoomAt(cx, cy, z, anim, elastic) {
    if (!this.iw) return;
    const [px, py] = this.rel(cx, cy), nz = clamp(z, elastic ? .5 : 1, this.zmax()), k = nz / this.z;
    this.tx = px - (px - this.tx) * k; this.ty = py - (py - this.ty) * k; this.z = nz;
    this.apply(anim); this.resInk();
  }
  zoomBy(f) { const b = this.el.getBoundingClientRect(); this.zoomAt(b.left + this.W / 2, b.top + this.H / 2, this.z * f, true); }
  spring() { if (this.iw && this.z < 1) { this.z = 1; this.tx = this.ty = 0; this.apply(true); this.resInk(); } }
  toggleZoomAt(cx, cy) { this.z > 1.05 ? this.reset(true) : this.zoomAt(cx, cy, 2, true); }
  toImage(cx, cy) {   // client px → image 0..1
    let [dx, dy] = this.rel(cx, cy); dx -= this.tx; dy -= this.ty;
    const a = -this.r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const lx = (dx * c - dy * s) / this.z + this.fw / 2, ly = (dx * s + dy * c) / this.z + this.fh / 2;
    return [+(lx / this.fw).toFixed(4), +(ly / this.fh).toFixed(4)];
  }

  toPane(u, v) {   // image 0..1 → px in the pane (inverse of toImage)
    const a = this.r * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), x = (u - .5) * this.fw * this.z, y = (v - .5) * this.fh * this.z;
    return [x * c - y * s + this.tx + this.W / 2, x * s + y * c + this.ty + this.H / 2];
  }

  /* --- ink canvas --- */
  resInk(now) {
    clearTimeout(this.resT);
    const go = () => {
      if (!this.iw) return;
      const k = (window.devicePixelRatio || 1) * clamp(this.z, 1, 3);
      let cw = this.fw * k, ch = this.fh * k; const m = Math.max(cw, ch); if (m > 4096) { cw *= 4096 / m; ch *= 4096 / m; }
      cw = Math.round(cw); ch = Math.round(ch);
      if (cw !== this.cw || ch !== this.ch) { this.cw = cw; this.ch = ch; this.paint(); }
    };
    now ? go() : (this.resT = setTimeout(go, 160));
  }
  paint() {
    cancelAnimationFrame(this.lvRaf); this.lvRaf = 0; this.lvBox = null;
    if (!this.id) { this.layer(this.canvas, false); this.layer(this.hlc, false); return; }
    const n = this.notes, all = this.store.shown(this.id), st = n && n.editing ? all.filter(m => m.id !== n.sel) : all;   // the note being typed is a text field
    this.frame.classList.toggle('marks-off', !!this.store.peek && this.store.hidden(this.id));   // pen screen: hidden from the class, faint here
    if (this.layer(this.hlc, st.some(isHl))) drawInk(this.hctx, st, this.cw, this.ch, {only:'hl', dark:this.dark});
    if (this.layer(this.canvas, st.some(m => !isHl(m)))) drawInk(this.ctx, st, this.cw, this.ch, {only:'pen', dark:this.dark, peek:this.store.peek});
    this.lvN = this.cur && this.cur.p ? this.cur.p.length : 0;
    if (n) n.render();
  }
  /* clears a canvas and sets its size. One with nothing on it takes no memory (up to 50 MB each) and no work for the graphics card */
  layer(c, used) {
    used = used && this.cw > 0 && this.ch > 0; c.hidden = !used;
    const w = used ? this.cw : 0, h = used ? this.ch : 0;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } else if (used) c.getContext('2d').clearRect(0, 0, w, h);
    return used;
  }
  /* the stroke being drawn: once per frame, and only the part that changed. paint() draws everything again when it is finished */
  liveKick() { if (!this.lvRaf) this.lvRaf = requestAnimationFrame(() => { this.lvRaf = 0; this.live(); }); }
  live() {
    const s = this.cur, W = this.cw, H = this.ch; if (!s || !s.p || s.item !== this.id) return;
    const hl = isHl(s), c = hl ? this.hlc : this.canvas; if (c.hidden || c.width !== W) return this.paint();
    if (s.t === 'pen') {   // opaque: add the new piece on top
      const from = Math.max(0, this.lvN - 1); if (s.p.length === this.lvN) return;
      drawInk(this.ctx, [{...s, p:s.p.slice(from)}], W, H, {only:'pen', dark:this.dark}); this.lvN = s.p.length; return;
    }
    // see-through or changing shape: draw its surroundings again
    const r = reach(s, Math.max(W, H)), b = markBox(s), now = [b[0] * W - r, b[1] * H - r, b[2] * W + r, b[3] * H + r], was = this.lvBox || now; this.lvBox = now;
    const box = [Math.floor(Math.min(now[0], was[0])), Math.floor(Math.min(now[1], was[1])), Math.ceil(Math.max(now[2], was[2])), Math.ceil(Math.max(now[3], was[3]))];
    const ctx = hl ? this.hctx : this.ctx; ctx.save(); ctx.beginPath(); ctx.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]); ctx.clip(); ctx.clearRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    drawInk(ctx, this.store.shown(this.id), W, H, {only:hl ? 'hl' : 'pen', dark:this.dark, peek:this.store.peek, box, live:s}); ctx.restore();
  }

  /* --- minimap (picture-in-picture) + zoom chip --- */
  buildMini() {
    const m = this.mini = document.createElement('div'); m.className = 'minimap'; m.hidden = true;
    m.setAttribute('aria-label', 'Minimap: drag to move around');
    this.mcan = document.createElement('canvas'); this.mrect = document.createElement('div'); this.mrect.className = 'mm-rect';
    this.chip = document.createElement('button'); this.chip.type = 'button'; this.chip.className = 'zoom-chip';
    this.chip.setAttribute('aria-label', 'Back to fit'); this.chip.title = 'Back to Fit';
    this.chip.onclick = e => { e.stopPropagation(); this.fit('fit'); };
    const box = document.createElement('div'); box.className = 'mm-box'; box.append(this.mcan, this.mrect);
    m.append(box, this.chip);
    let drag = false;
    const go = e => { const r = this.mcan.getBoundingClientRect(); this.panTo((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
    box.addEventListener('pointerdown', e => { e.stopPropagation(); drag = true; try { box.setPointerCapture(e.pointerId); } catch {} go(e); this.onFocus && this.onFocus(this); });
    box.addEventListener('pointermove', e => { if (drag) { e.stopPropagation(); go(e); } });
    for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => { drag = false; });
    m.addEventListener('wheel', e => e.stopPropagation(), {passive:true});
  }
  refreshMini(force) { if (force) this.miniSig = ''; this.renderMini(); }
  renderMini() {
    const v = this.id ? this.view() : null, zoomed = !!v && this.z > 1.01;
    this.mini.hidden = !(v && (!v.full || zoomed));
    if (this.mini.hidden) return;
    const L = this.el.closest('.compare') ? 110 : 160;
    const cw = v.bw >= v.bh ? L : Math.round(L * v.bw / v.bh), ch = v.bw >= v.bh ? Math.round(L * v.bh / v.bw) : L;
    const sig = `${this.id}|${this.r}|${cw}x${ch}`;
    if (this.miniSig !== sig) {
      this.miniSig = sig;
      Object.assign(this.mcan.style, {width:cw + 'px', height:ch + 'px'});
      this.mcan.width = cw * 2; this.mcan.height = ch * 2;
      this.paintMini && this.paintMini(this.mcan, this.id);
    }
    Object.assign(this.mrect.style, {left:v.x0 * cw + 'px', top:v.y0 * ch + 'px', width:(v.x1 - v.x0) * cw + 'px', height:(v.y1 - v.y0) * ch + 'px'});
    this.chip.textContent = zoomed ? '×' + (this.z < 9.95 ? String(Math.round(this.z * 10) / 10) : Math.round(this.z)) : 'Fit';
    this.chip.hidden = !zoomed;
  }

  /* --- pointer input --- */
  down(e) {
    if (!this.id || !this.iw || e.target.closest('.minimap, .ink-text, .note-bar, .note-handle')) return;
    const mouse = e.pointerType === 'mouse';
    if (mouse && e.button !== 0 && e.button !== 1) return;
    this.onFocus && this.onFocus(this);
    try { this.el.setPointerCapture(e.pointerId); } catch {}
    if (mouse && e.button === 1) e.preventDefault();   // middle button: pan, no autoscroll
    const panOnly = (mouse && e.button === 1) || this.handMode();
    if (!panOnly && e.pointerType === 'pen') { this.penSeen = true; this.cancelStroke(); return this.startStroke(e); }
    this.ptrs.set(e.pointerId, {x:e.clientX, y:e.clientY, t:e.pointerType});
    if (this.cur && this.curType === 'touch' && this.ptrs.size > 1) this.cancelStroke();   // second finger: pinch instead
    if (this.notes && this.notes.g && this.ptrs.size > 1) this.notes.cancel();
    if (!panOnly && !this.cur && this.ptrs.size === 1 && (e.pointerType !== 'touch' || !this.penSeen || this.textMode())) return this.startStroke(e);
    this.gesture();
    this.tap = this.ptrs.size === 1 && this.handMode() ? {x:e.clientX, y:e.clientY, at:Date.now()} : null;
    this.el.classList.add('panning');
  }
  gesture() {   // baseline for drag / pinch, re-taken whenever the finger count changes
    const p = [...this.ptrs.values()];
    if (!p.length) { this.g = null; this.el.classList.remove('panning'); this.spring(); return; }
    const c = p.length > 1 ? [(p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2] : [p[0].x, p[0].y];
    this.g = {c, d:p.length > 1 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1 : 0, tx:this.tx, ty:this.ty, z:this.z, n:p.length};
  }
  move(e) {
    if (this.notes && this.notes.g && e.pointerId === this.notes.g.pid) { const q = this.ptrs.get(e.pointerId); if (q) { q.x = e.clientX; q.y = e.clientY; } return this.notes.move(e); }
    if (this.cur && e.pointerId === this.curId && this.cur.laser) return this.laserAdd(e);
    if (this.notes && e.pointerType === 'mouse' && !e.buttons && this.textMode()) this.notes.hover(e);
    if (!this.cur && this.tool && this.tool.mode === 'laser' && e.pointerType === 'mouse' && !e.buttons && !input.space) return this.laserAdd(e);
    if (this.cur && e.pointerId === this.curId && SHAPES.includes(this.cur.t)) {
      this.cur.p[1] = this.snapEnd(this.cur.p[0], this.toImage(e.clientX, e.clientY), this.cur.t, e.shiftKey);
      this.liveKick(); return;
    }
    if (this.cur && e.pointerId === this.curId) {
      const q0 = this.ptrs.get(e.pointerId); if (q0) { q0.x = e.clientX; q0.y = e.clientY; }
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (evs.length ? evs : [e])) {
        const p = this.toImage(ev.clientX, ev.clientY), l = this.cur.p[this.cur.p.length - 1];
        if (Math.abs(p[0] - l[0]) * this.fw * this.z + Math.abs(p[1] - l[1]) * this.fh * this.z < 1.5) continue;
        this.cur.p.push(p);
      }
      this.liveKick(); return;
    }
    const q = this.ptrs.get(e.pointerId); if (!q) return;
    q.x = e.clientX; q.y = e.clientY;
    const g = this.g; if (!g) return;
    if (this.tap && Math.hypot(e.clientX - this.tap.x, e.clientY - this.tap.y) > 8) this.tap = null;
    if (g.n === 1) {
      this.tx = g.tx + q.x - g.c[0]; this.ty = g.ty + q.y - g.c[1]; this.apply();
    } else {
      const p = [...this.ptrs.values()], c = [(p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2], d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1;
      const nz = clamp(g.z * d / g.d, .5, this.zmax()), k = nz / g.z;
      const [gx, gy] = this.rel(g.c[0], g.c[1]), [cx, cy] = this.rel(c[0], c[1]);
      this.tx = cx - (gx - g.tx) * k; this.ty = cy - (gy - g.ty) * k; this.z = nz;
      this.apply(); this.resInk();
    }
  }
  up(e, cancelled) {
    if (this.notes && this.notes.g && e.pointerId === this.notes.g.pid) { this.ptrs.delete(e.pointerId); return this.notes.up(e, cancelled); }
    if (this.cur && e.pointerId === this.curId) {
      this.ptrs.delete(e.pointerId);
      if (cancelled && this.curType === 'touch') this.cancelStroke(); else this.endStroke();
      return;
    }
    if (!this.ptrs.delete(e.pointerId)) return;
    const t = this.tap; this.tap = null;
    if (t && !cancelled && Date.now() - t.at < 350 && this.notes) { const n = this.notes.hit(e.clientX, e.clientY); if (n) { this.notes.toggle(n); return this.gesture(); } }   // Hand: a tap closes a note to a dot, or opens it
    if (t && !cancelled && Date.now() - t.at < 350 && e.pointerType !== 'mouse') this.touchTap(e.clientX, e.clientY);
    this.gesture();
  }
  touchTap(x, y) {   // single tap toggles the toolbar (after a short wait); a double tap zooms
    const last = this.lastTap; this.lastTap = {x, y, at:Date.now()};
    if (last && Date.now() - last.at < 300 && Math.hypot(x - last.x, y - last.y) < 30) {
      clearTimeout(this.tapT); this.lastTap = null; this.toggleZoomAt(x, y); return;
    }
    clearTimeout(this.tapT); this.tapT = setTimeout(() => this.onTap && this.onTap(), 280);
  }
  wheel(e) {
    if (!this.id || !this.iw) return;
    e.preventDefault();
    this.onFocus && this.onFocus(this);
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? this.H : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) {   // trackpad pinch (ctrlKey) or Ctrl/⌘+wheel: always zoom
      const notch = e.deltaMode !== 0 || Math.abs(e.deltaY) >= 50;
      return this.zoomAt(e.clientX, e.clientY, this.z * (notch ? Math.pow(1.2, -Math.sign(dy)) : Math.exp(-dy * .01)));
    }
    if (e.shiftKey) return this.panBy(-(dx || dy), 0);
    const mode = (this.wheelMode && this.wheelMode()) || 'auto';
    const mouse = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Math.abs(e.deltaY - Math.round(e.deltaY)) < .01);
    if (mode === 'pan' || (mode === 'auto' && !mouse)) return this.panBy(-dx, -dy);
    // zoom: stepped for a mouse wheel notch, smooth for trackpad-sized deltas
    this.zoomAt(e.clientX, e.clientY, this.z * (mouse ? Math.pow(1.2, -Math.sign(dy)) : Math.exp(-dy * .005)));
  }
  /* pen / highlighter / shapes are marks in the item's ink list (see ink.js); text: see noteedit.js; laser is never saved */
  startStroke(e) {
    const m = this.tool.mode;
    if (m !== 'laser' && this.store.hidden(this.id) && !this.store.peek) { this.store.setHidden(this.id, false); this.paint(); this.onInk && this.onInk(this.id); }   // never draw blind
    if (m === 'text') return this.notes.down(e);
    this.curId = e.pointerId; this.curType = e.pointerType;
    if (m === 'laser') { this.cur = {laser:true}; this.laserAdd(e); return; }
    const hl = m === 'hl', px = hl ? HL_PX : (SIZES[this.tool.size] || SIZES.M).pen;
    const w = +(px / (Math.max(this.fw, this.fh) * this.z)).toFixed(5);   // same on-screen width at any zoom
    this.store.snapshot(this.id);
    const p0 = this.toImage(e.clientX, e.clientY);
    this.cur = {id:inkId(), item:this.id, t:SHAPES.includes(m) ? m : hl ? 'hl' : 'pen', c:this.tool.color, w, p:SHAPES.includes(m) ? [p0, p0.slice()] : [p0], at:Date.now()};
    if (this.tool.slot != null) this.cur.s = this.tool.slot;
    this.store.get(this.id).push(this.cur); this.paint();
  }
  endStroke() {
    const c = this.cur;
    if (c && c.laser) { this.cur = null; this.curId = null; if (this.curType !== 'mouse') this.laserLive = false; this.laserKick(); return; }
    if (c && SHAPES.includes(c.t)) {   // a click without a drag makes no shape
      const [a, b] = c.p; if (Math.abs(a[0] - b[0]) * this.fw * this.z + Math.abs(a[1] - b[1]) * this.fh * this.z < 4) return this.cancelStroke();
    }
    this.cur = null; this.curId = null; this.paint(); this.store.save(); this.refreshMini(true); this.onInk && this.onInk(this.id);
  }
  /* Shift: lines / arrows snap to 15° steps, rectangles / ellipses become squares / circles (in image pixels) */
  snapEnd(a, b, t, shift) {
    if (!shift) return b;
    let dx = (b[0] - a[0]) * this.fw, dy = (b[1] - a[1]) * this.fh;
    if (t === 'line' || t === 'arrow') { const st = Math.PI / 12, ang = Math.round(Math.atan2(dy, dx) / st) * st, l = Math.hypot(dx, dy); dx = l * Math.cos(ang); dy = l * Math.sin(ang); }
    else { const m = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * m; dy = (dy < 0 ? -1 : 1) * m; }
    return [+(a[0] + dx / this.fw).toFixed(4), +(a[1] + dy / this.fh).toFixed(4)];
  }

  /* --- laser pointer: screen-space dot + 0.6 s fading trail, nothing saved --- */
  laserAdd(e) {
    const b = this.el.getBoundingClientRect();
    this.trail.push({x:e.clientX - b.left, y:e.clientY - b.top, t:performance.now()});
    this.laserLive = this.laserOut = true; this.laserKick();
    this.onLaser && this.iw && this.onLaser(this.id, this.toImage(e.clientX, e.clientY));
  }
  /* laser points from somewhere else, as image 0..1 ([] = off); placed when drawn, so they stay right while zooming */
  laserRemote(pts) {
    const now = performance.now(); this.laserLive = pts.length > 0;
    pts.forEach(([u, v], i) => this.trail.push({u, v, t:now - (pts.length - 1 - i) * 12}));
    this.laserKick();
  }
  laserKick() {
    if (!this.laserLive && this.laserOut) { this.laserOut = false; this.onLaser && this.onLaser(this.id, null); } if (!this.lzRaf) this.lzRaf = requestAnimationFrame(() => this.laserDraw()); }
  laserDraw() {
    this.lzRaf = 0;
    const c = this.lz, now = performance.now(); if (this.trail.length) this.dot = this.trail[this.trail.length - 1];
    this.trail = this.trail.filter(p => now - p.t < 600);
    if (!this.laserLive && !this.trail.length) { c.width = c.height = 0; this.dot = null; return; }   // put away: gives its memory back
    const k = window.devicePixelRatio || 1, W = this.el.clientWidth, H = this.el.clientHeight, cw = Math.round(W * k), ch = Math.round(H * k);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const ctx = c.getContext('2d'), t = this.trail, dot = this.laserLive && this.dot; ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, W, H);
    if (this.iw) for (const p of dot ? [...t, dot] : t) if (p.u != null) [p.x, p.y] = this.toPane(p.u, p.v);
    ctx.lineCap = ctx.lineJoin = 'round';   // glow without shadowBlur: that blurs every piece of the trail on its own, each frame
    if (t.length > 1) {
      ctx.strokeStyle = 'rgba(255,40,30,.16)'; ctx.lineWidth = 16; ctx.beginPath(); ctx.moveTo(t[0].x, t[0].y); for (const p of t) ctx.lineTo(p.x, p.y); ctx.stroke();
    }
    for (let i = 1; i < t.length; i++) {
      const a = t[i - 1], b = t[i], f = 1 - (now - b.t) / 600;
      ctx.strokeStyle = `rgba(255,50,40,${(f * .8).toFixed(3)})`; ctx.lineWidth = 2 + 6 * f;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    if (dot) {
      const g = ctx.createRadialGradient(dot.x, dot.y, 6, dot.x, dot.y, 22); g.addColorStop(0, 'rgba(255,45,35,.75)'); g.addColorStop(.5, 'rgba(255,45,35,.3)'); g.addColorStop(1, 'rgba(255,45,35,0)');
      const disc = (r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(dot.x, dot.y, r, 0, Math.PI * 2); ctx.fill(); };
      disc(22, g); disc(7, '#ff2a1f'); disc(2.5, '#ffd6d2');
    }
    if (t.length) this.laserKick();   // a resting dot needs no more frames
  }
  cancelStroke() {
    if (!this.cur) return;
    if (this.cur.laser) { this.cur = null; this.curId = null; this.laserLive = false; this.laserKick(); return; }
    const list = this.store.get(this.id), i = list.indexOf(this.cur);
    if (i >= 0) list.splice(i, 1);
    const h = this.store.undo[this.id]; if (h) h.pop();
    this.cur = null; this.curId = null; this.paint();
  }
}
