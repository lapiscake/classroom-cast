/* Making and editing text notes on one Viewer pane (presenter only). Used while the Text tool is on:
   tap empty space = new note · tap a note = select · tap it again = edit · drag = move · side handle = width.
   A tap outside only finishes, so stray taps never make boxes. With the Hand, a tap closes any note to a dot and opens it again; the Text tool opens dots too. */
import {inkId} from './ink.js';
import {TEXT_FONT, LINE, PAD_X, PAD_Y, layoutNote, keepOnPage, cardStyle, onNote, norm, DOTS, dotColour} from './text.js';

const LS = 'cast.text', STYLES = ['card', 'yellow', ''], STYLE_NAMES = {card:'card', yellow:'yellow', '':'none'};
const MIN_PX = 12, MAX_PX = 160, START_PX = 30, STEP = 1.2;
const pref = (() => { try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch { return {}; } })();   // last size (screen px), background and dot colour
if (!(pref.px >= MIN_PX && pref.px <= MAX_PX)) pref.px = START_PX;
if (!STYLES.includes(pref.b)) pref.b = 'card';
pref.d = dotColour(pref.d);
const savePref = () => { try { localStorage.setItem(LS, JSON.stringify(pref)); } catch {} };

const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const BUTTONS = [
  ['smaller', 'Smaller text', '<b>A−</b>'], ['bigger', 'Bigger text', '<b>A+</b>'],
  ['style', 'Background', '<i class="nb-bg"></i>'],
  ['dot', 'Dot colour', '<i class="nb-dot"></i>'],
  ['hide', 'Hide this note', svg('<path d="M3 3l18 18M10.6 6.1A10 10 0 0112 6c6 0 9.5 6 9.5 6a17 17 0 01-3 3.6M6.5 7.6A16.5 16.5 0 002.5 12S6 18 12 18a9.6 9.6 0 004-.9M10 10a3 3 0 004 4"/>')],
  ['del', 'Delete this note', svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>')],
];

export class NoteEditor {
  constructor(v) {
    this.v = v; this.sel = null; this.draft = null; this.g = null;
    const box = this.box = document.createElement('div'); box.className = 'note-box'; box.hidden = true;
    this.handle = document.createElement('div'); this.handle.className = 'note-handle'; this.handle.title = 'Drag to set the width';
    this.grab = document.createElement('div'); this.grab.className = 'note-grab';   // the border (while typing) or the whole note: drag to move
    box.append(this.grab, this.handle);
    this.grab.addEventListener('pointerdown', e => this.grabDown(e));
    this.grab.addEventListener('pointermove', e => this.grabMove(e));
    for (const t of ['pointerup', 'pointercancel']) this.grab.addEventListener(t, e => { if (this.mg && e.pointerId === this.mg.pid) { e.stopPropagation(); this.mg = null; } });
    const bar = this.bar = document.createElement('div'); bar.className = 'note-bar'; bar.hidden = true;
    bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Text note');
    for (const [act, label, html] of BUTTONS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tbtn'; b.dataset.note = act; b.title = label; b.setAttribute('aria-label', label);
      b.innerHTML = html; b.onclick = () => this.act(act); bar.append(b);
    }
    const pal = this.pal = document.createElement('div'); pal.className = 'nb-pal'; pal.hidden = true; pal.setAttribute('role', 'group'); pal.setAttribute('aria-label', 'Dot colours');
    for (const [c, name] of Object.entries(DOTS)) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'tbtn'; b.dataset.dot = c; b.title = name; b.setAttribute('aria-label', `Dot colour ${name}`);
      const i = document.createElement('i'); i.className = 'nb-dot'; i.style.background = c; b.append(i);
      b.onclick = () => { pref.d = c; savePref(); pal.hidden = true; this.change({d:c}, false); }; pal.append(b);
    }
    bar.append(pal);
    bar.addEventListener('mousedown', e => e.preventDefault());   // keep the caret in the text
    v.el.append(box, bar);
    this.handle.addEventListener('pointerdown', e => this.widthDown(e));
    this.handle.addEventListener('mousedown', e => e.preventDefault());
    this.handle.addEventListener('pointermove', e => this.widthMove(e));
    for (const t of ['pointerup', 'pointercancel']) this.handle.addEventListener(t, e => this.widthUp(e));
    // touch: the simulated mouse press after a tap would take the caret away, and the empty note with it
    v.el.addEventListener('mousedown', e => { if (this.ta && e.target !== this.ta) e.preventDefault(); });
    // iPad: if the focus call in pointerup was ignored, the click that follows opens the keyboard
    v.el.addEventListener('click', () => { if (this.ta && document.activeElement !== this.ta) this.ta.focus({preventScroll:true}); });
    this.onVV = () => this.lift();
    if (window.visualViewport) for (const t of ['resize', 'scroll']) visualViewport.addEventListener(t, this.onVV);
  }
  destroy() { this.close(); if (window.visualViewport) for (const t of ['resize', 'scroll']) visualViewport.removeEventListener(t, this.onVV); }

  get store() { return this.v.store; }
  get long() { return Math.max(this.v.fw, this.v.fh) * this.v.z; }   // long edge on screen, px
  get editing() { return !!this.draft; }
  note() { return this.draft || (this.sel && this.store.shown(this.v.id).find(m => m.id === this.sel)) || null; }
  hit(cx, cy) {
    const v = this.v; if (!v.iw || !v.id) return null;
    const [x, y] = v.toImage(cx, cy), l = this.store.shown(v.id);
    for (let i = l.length - 1; i >= 0; i--) if (l[i].t === 'text' && onNote(l[i], x * v.fw, y * v.fh, v.fw, v.fh, 6 / v.z, 22 / v.z)) return l[i];
    return null;
  }

  /* --- changes: one undo step each; the draft (being typed) is saved when it is finished --- */
  commit(fn) { const id = this.v.id; this.store.snapshot(id); fn(id); this.store.save(); this.done(id); }
  done(id) { this.v.paint(); this.v.refreshMini(true); this.v.onInk && this.v.onInk(id); }
  change(props, fit = true) {
    const n = this.note(); if (!n) return;
    let m = {...n, ...props}; if (fit) m = keepOnPage(m, this.v.fw, this.v.fh);
    if (this.draft) { this.draft = m; this.render(); } else this.commit(id => this.store.replace(id, m));
  }
  recolour(c, s) { const n = this.note(); if (!n || n.c === c) return; const m = {c}; if (s != null) m.s = s; this.change(m, false); }
  /* open ↔ closed (a dot) with one tap, like comments in Acrobat */
  toggle(n) { this.at = Date.now(); this.commit(id => this.store.replace(id, {...n, h:n.h ? undefined : true})); }
  remove() {
    const id = this.sel, fresh = this.fresh; this.stop(); this.sel = null;
    if (id && !fresh) this.commit(item => this.store.remove(item, id)); else this.render();
  }
  act(a) {
    const n = this.note(); if (!n) return;
    if (a === 'smaller' || a === 'bigger') {
      const px = Math.max(MIN_PX, Math.min(MAX_PX, n.size * this.long * (a === 'bigger' ? STEP : 1 / STEP)));
      pref.px = Math.round(px); savePref(); this.change({size:+(px / this.long).toFixed(5)});
    } else if (a === 'style') {
      pref.b = STYLES[(STYLES.indexOf(n.b || '') + 1) % STYLES.length]; savePref(); this.change({b:pref.b || undefined});
    } else if (a === 'dot') { this.pal.hidden = !this.pal.hidden; this.render();
    } else if (a === 'hide') {
      this.finish(); const m = this.note(); this.sel = null;
      if (m) this.commit(id => this.store.replace(id, {...m, h:true})); else this.render();
    } else if (a === 'del') this.remove();
  }

  /* --- typing --- */
  create(cx, cy) {
    const v = this.v, t = v.tool, [x, y] = v.toImage(cx, cy);
    if (x < 0 || y < 0 || x > 1 || y > 1) return;
    const n = {id:inkId(), item:v.id, t:'text', c:t.color, x, y, text:'', size:+(pref.px / this.long).toFixed(5), r:norm(v.r), at:Date.now()};
    if (t.slot != null) n.s = t.slot; if (pref.b) n.b = pref.b; n.d = pref.d;
    this.fresh = true; this.edit(n);
  }
  edit(n) {
    this.was = n; this.sel = n.id; this.draft = n;
    const ta = this.ta = document.createElement('textarea');
    ta.className = 'ink-text'; ta.value = n.text; ta.rows = 1; ta.placeholder = 'Type here'; ta.spellcheck = false; ta.autocomplete = 'off';
    ta.setAttribute('aria-label', 'Note text. Esc or a click outside finishes');
    ta.addEventListener('input', () => { const m = {...this.draft, text:ta.value}; this.draft = ta.value ? keepOnPage(m, this.v.fw, this.v.fh) : m; this.render(); });
    ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); this.finish(); } });
    ta.addEventListener('blur', () => this.finish());
    this.grab.after(ta);
    this.v.paint(); this.render();
    ta.focus({preventScroll:true}); ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  stop() { const ta = this.ta; this.ta = null; this.draft = null; this.fresh = false; if (ta) ta.remove(); this.lift(); }
  /* keeps what was typed; an empty note disappears. The note stays selected */
  finish() {
    if (!this.draft) return;
    const n = this.draft, was = this.was, fresh = this.fresh; this.stop();
    const m = {...n, text:n.text.replace(/\s+$/, '')};
    if (!m.text.trim()) { this.sel = null; if (!fresh) return this.commit(id => this.store.remove(id, n.id)); }
    else if (fresh) return this.commit(id => this.store.add(id, m));
    else if (JSON.stringify(m) !== JSON.stringify(was)) return this.commit(id => this.store.get(id).some(x => x.id === m.id) ? this.store.replace(id, m) : this.store.add(id, m));   // deleted on another screen meanwhile: what was typed stays
    this.v.paint();
  }
  close() { this.finish(); if (this.sel) { this.sel = null; this.render(); } }

  /* --- pointer, called by the Viewer while the Text tool is on --- */
  down(e) {
    this.pal.hidden = true; const was = this.sel, busy = this.editing; if (busy) this.finish();
    const n = (e.target === this.grab && !busy && this.note()) || this.hit(e.clientX, e.clientY);
    this.g = {pid:e.pointerId, x:e.clientX, y:e.clientY, n, again:!!n && !busy && n.id === was, idle:!n && (busy || !!was)};
    this.sel = n && !n.h ? n.id : null; this.render();
  }
  move(e) {
    const g = this.g; if (!g || e.pointerId !== g.pid) return;
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 6) return;
    if (!g.n || g.n.h) { g.moved = true; return; }
    const v = this.v; if (!g.moved) { g.moved = true; this.store.snapshot(v.id); this.bar.hidden = true; }
    this.store.replace(v.id, this.moved(g, e)); v.paint();
  }
  up(e, cancelled) {
    const g = this.g; if (!g || e.pointerId !== g.pid) return; this.g = null;
    if (g.moved) { if (g.n && !g.n.h) { this.store.save(); this.done(this.v.id); } return; }
    if (cancelled || g.idle) return;
    if (g.n && g.n.h) this.toggle(g.n);
    else if (g.again) this.edit(this.note() || g.n);
    else if (!g.n) this.create(e.clientX, e.clientY);
  }
  cancel() {   // a second finger came down: pinch instead
    const g = this.g; this.g = null; if (g && g.moved && g.n && !g.n.h) { this.store.save(); this.done(this.v.id); }
  }

  moved(g, e) {
    const v = this.v, [x0, y0] = v.toImage(g.x, g.y), [x1, y1] = v.toImage(e.clientX, e.clientY);
    return keepOnPage({...g.n, x:g.n.x + x1 - x0, y:g.n.y + y1 - y0}, v.fw, v.fh, layoutNote(g.n, v.fw, v.fh).w);
  }
  /* while typing: the border moves the note and the caret stays (otherwise the pane handles it, see down) */
  grabDown(e) {
    if (!this.draft || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.stopPropagation(); e.preventDefault(); try { this.grab.setPointerCapture(e.pointerId); } catch {}
    this.mg = {pid:e.pointerId, x:e.clientX, y:e.clientY, n:this.draft};
  }
  grabMove(e) {
    const g = this.mg; if (!g || e.pointerId !== g.pid) return; e.stopPropagation();
    if (!this.draft || (!g.on && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 4)) return;
    g.on = true; const m = this.moved(g, e); this.draft = {...this.draft, x:m.x, y:m.y}; this.render();
  }
  hover(e) { const n = this.hit(e.clientX, e.clientY); this.v.el.classList.toggle('over-note', !!n && !n.h); this.v.el.classList.toggle('over-dot', !!n && !!n.h); }

  /* --- width handle --- */
  widthDown(e) {
    const n = this.note(); if (!n) return;
    e.stopPropagation(); e.preventDefault(); try { this.handle.setPointerCapture(e.pointerId); } catch {}
    this.wg = {pid:e.pointerId, x:e.clientX, y:e.clientY, w:layoutNote(n, this.v.fw, this.v.fh).w * this.v.z, n};
  }
  widthMove(e) {
    const g = this.wg; if (!g || e.pointerId !== g.pid) return; e.stopPropagation();
    const v = this.v, a = (v.r - g.n.r) * Math.PI / 180, d = (e.clientX - g.x) * Math.cos(a) + (e.clientY - g.y) * Math.sin(a);
    const min = g.n.size * this.long * 2.5, tw = +(Math.max(min, Math.min(this.long, g.w + d)) / this.long).toFixed(4);
    if (!g.moved) { if (Math.abs(d) < 3) return; g.moved = true; if (!this.draft) this.store.snapshot(v.id); }
    const m = {...this.note(), tw};
    if (this.draft) { this.draft = m; this.render(); } else { this.store.replace(v.id, m); v.paint(); }
  }
  widthUp(e) {
    const g = this.wg; if (!g || e.pointerId !== g.pid) return; e.stopPropagation(); this.wg = null;
    if (g.moved && !this.draft) { this.store.replace(this.v.id, keepOnPage(this.note(), this.v.fw, this.v.fh)); this.store.save(); this.done(this.v.id); }
  }

  /* --- drawing the frame, the text field and the small bar (also after every zoom and paint) --- */
  render() {
    const v = this.v, n = this.note(), on = !!n && !n.h && !!v.iw;
    this.box.hidden = !on; if (!on) { this.bar.hidden = this.pal.hidden = true; if (this.sel && !this.draft) this.sel = null; return; }
    const z = v.z, b = layoutNote(n, v.fw, v.fh), px = b.px * z, [x, y] = v.toPane(n.x, n.y), rot = v.r - n.r, st = cardStyle(n.b, v.dark, n.c);
    const empty = this.ta && !n.text, w = empty ? Math.max(b.w * z, px * (5 + (n.b ? 2 * PAD_X : 0))) : b.w * z, h = b.h * z;
    Object.assign(this.box.style, {left:x + 'px', top:y + 'px', width:w + 'px', height:h + 'px', transform:`rotate(${rot}deg)`});
    if (this.ta) Object.assign(this.ta.style, {font:TEXT_FONT.replace('{px}', px), lineHeight:LINE, padding:n.b ? `${PAD_Y * px}px 0 ${PAD_Y * px}px ${PAD_X * px}px` : '0',
      width:w + px * .15 + 'px', height:h + 'px', color:st.ink, background:st.bg, borderRadius:px * .25 + 'px'});
    const bg = this.bar.querySelector('.nb-bg'); bg.dataset.b = n.b || 'none'; bg.classList.toggle('dark', v.dark);
    const dc = dotColour(n.d); this.bar.querySelector('[data-note=dot] .nb-dot').style.background = dc;
    this.bar.querySelector('[data-note=dot]').setAttribute('aria-expanded', !this.pal.hidden);
    for (const b of this.pal.children) b.setAttribute('aria-pressed', b.dataset.dot === dc);
    const sb = this.bar.querySelector('[data-note=style]'), name = `Background: ${STYLE_NAMES[n.b || '']}`; sb.title = name; sb.setAttribute('aria-label', name);
    this.bar.hidden = !!(this.g && this.g.moved);
    // above the note, or below when there is no room; clear of the pen bar
    const a = rot * Math.PI / 180, xs = [0, w * Math.cos(a), -h * Math.sin(a), w * Math.cos(a) - h * Math.sin(a)], ys = [0, w * Math.sin(a), h * Math.cos(a), w * Math.sin(a) + h * Math.cos(a)];
    const L = x + Math.min(...xs), T = y + Math.min(...ys), B = y + Math.max(...ys), bw = this.bar.offsetWidth, bh = this.bar.offsetHeight, own = v.el.getBoundingClientRect();
    let lo = 8, hi = v.W - 8; const pb = document.getElementById('penbar');
    if (pb && !pb.hidden) { const q = pb.getBoundingClientRect(); if (pb.dataset.dock === 'left') lo = Math.max(lo, q.right - own.left + 8); else if (pb.dataset.dock === 'right') hi = Math.min(hi, q.left - own.left - 8); }
    const top = T - bh - 10 >= 4 ? T - bh - 10 : B + 10 + bh <= v.H - 4 ? B + 10 : Math.max(4, Math.min(v.H - bh - 4, T + 10));
    Object.assign(this.bar.style, {left:Math.max(lo, Math.min(hi - bw, L)) + 'px', top:top + 'px'});
    this.lift();
  }
  /* on-screen keyboard: move the page up when it would cover the note */
  lift() {
    const el = this.v.el, vv = window.visualViewport; let by = 0;
    if (this.ta && vv) {
      const had = this.up0 || 0, r = this.ta.getBoundingClientRect(), over = r.bottom + had + 16 - (vv.offsetTop + vv.height);
      if (innerHeight - vv.height > 80 && over > 0) by = Math.round(Math.min(over, Math.max(0, r.top + had - vv.offsetTop - 8)));
    }
    if (by === (this.up0 || 0)) return;
    this.up0 = by; el.style.transform = by ? `translateY(${-by}px)` : '';
  }
}
