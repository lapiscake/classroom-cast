/* Text notes: layout, drawing and geometry, shared by the presenter, class viewers, thumbnails and the ZIP.
   A note is an ink mark: {id, item, t:'text', c, s?, x, y, text, size, r, b?, tw?, h?, at}
     x, y  = top-left corner, image 0..1        size, tw = text size and chosen box width, fractions of the long edge
     r     = view rotation when placed, so it reads upright      b = 'card' | 'yellow' (none = plain text, also all text before v1.12)
     d     = colour of its dot (none = blue)
     h     = hidden: only a dot is drawn (class viewers never get the text)
   Marks are never changed in place: an edit replaces the mark, so undo snapshots stay right.
   Line breaks are worked out in em, from one reference size, so they are the same at every zoom and in the ZIP. */
export const TEXT_FONT = '600 {px}px system-ui, -apple-system, "Segoe UI", sans-serif';
export const LINE = 1.25, PAD_X = .4, PAD_Y = .22;      // em
const REF = 32, MIN_EM = 8, DOT = .013;                           // size used for measuring (system fonts are spaced tighter when large); narrowest automatic wrap; dot radius / long edge
export const DOTS = {'#2f7bff':'blue', '#e5322d':'red', '#14a050':'green', '#ffc21a':'yellow', '#8f4dff':'purple'};
export const dotColour = d => DOTS[d] ? d : '#2f7bff';
export const norm = r => (((r || 0) % 360) + 360) % 360;

let mctx = null;
function em(s) {
  if (!mctx) { mctx = document.createElement('canvas').getContext('2d'); mctx.font = TEXT_FONT.replace('{px}', REF); }
  return mctx.measureText(s).width / REF;
}
export function wrap(text, max) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/(?<= )/)) {
      if (em((line + word).trimEnd()) <= max) { line += word; continue; }
      if (line) { out.push(line.trimEnd()); line = ''; }
      for (const ch of word) { if (line && em((line + ch).trimEnd()) > max) { out.push(line); line = ''; } line += ch; }   // a word wider than the box
    }
    out.push(line.trimEnd());
  }
  return out;
}

/* the note's corner in its own upright page: u to the right, v down; bw × bh = that page */
function upright(s, W, H) {
  const x = s.x * W, y = s.y * H;
  switch (norm(s.r)) {
    case 90: return {u:H - y, v:x, bw:H, bh:W};
    case 180: return {u:W - x, v:H - y, bw:W, bh:H};
    case 270: return {u:y, v:W - x, bw:H, bh:W};
    default: return {u:x, v:y, bw:W, bh:H};
  }
}
function fromUpright(r, u, v, W, H) {
  const [x, y] = {90:[v, H - u], 180:[W - u, H - v], 270:[W - v, u]}[norm(r)] || [u, v];
  return {x:+(x / W).toFixed(4), y:+(y / H).toFixed(4)};
}

const cache = new WeakMap();
/* box in the units of W × H: {lines, px, w, h, padX, padY}. Without tw the box grows with the text and wraps at the page edge. */
export function layoutNote(s, W, H) {
  const L = Math.max(W, H), px = s.size * L, key = (W / H).toFixed(3);
  let c = cache.get(s);
  if (!c || c.key !== key) {
    const pad = s.b ? PAD_X : 0, {u, bw} = upright(s, W, H);
    const outer = s.tw ? s.tw * L / px : Math.max((bw - u) / px, Math.min(MIN_EM, bw / px));
    const lines = wrap(s.text || '', Math.max(1, outer - 2 * pad) + .01);
    c = {key, lines, w:s.tw ? outer : Math.max(1, ...lines.map(em)) + 2 * pad, h:lines.length * LINE + (s.b ? 2 * PAD_Y : 0)};
    cache.set(s, c);
  }
  return {lines:c.lines, px, w:c.w * px, h:c.h * px, padX:s.b ? PAD_X * px : 0, padY:s.b ? PAD_Y * px : 0};
}
/* moves a note so its whole box is on the page (when it fits). w0: a note being dragged keeps at least this width, instead of wrapping tighter at the edge */
export function keepOnPage(s, W, H, w0 = 0) {
  for (let i = 0; i < 2; i++) {   // moving left can change the wrapping, so look twice
    const b = layoutNote(s, W, H), p = upright(s, W, H);
    const u = Math.max(0, Math.min(p.u, p.bw - Math.max(b.w, w0))), v = Math.max(0, Math.min(p.v, p.bh - b.h));
    if (Math.abs(u - p.u) < .01 && Math.abs(v - p.v) < .01) break;
    s = {...s, ...fromUpright(s.r, u, v, W, H)};
  }
  return s;
}

export function cardStyle(b, dark, c) {
  if (b === 'yellow') return {bg:'#ffe680', line:'rgba(0,0,0,.18)', ink:'#1d1d1f'};
  if (b === 'card') return dark ? {bg:'rgba(18,20,23,.9)', line:'rgba(255,255,255,.28)', ink:c} : {bg:'rgba(255,255,255,.92)', line:'rgba(0,0,0,.16)', ink:c};
  return {bg:'transparent', line:'transparent', ink:c};
}
const dotR = (W, H) => Math.max(W, H) * DOT;

export function drawNote(ctx, s, W, H, dark, peek) {
  ctx.save(); ctx.translate(s.x * W, s.y * H); ctx.rotate(-norm(s.r) * Math.PI / 180);
  if (s.h) {
    const R = dotR(W, H);
    if (peek) { ctx.save(); ctx.globalAlpha = .4; ctx.translate(R * 2.3, 0); ctx.rotate(norm(s.r) * Math.PI / 180); ctx.translate(-s.x * W, -s.y * H); drawNote(ctx, {...s, h:undefined}, W, H, dark); ctx.restore(); }
    ctx.beginPath(); ctx.arc(R, R, R * .85, 0, Math.PI * 2); ctx.fillStyle = dotColour(s.d); ctx.fill();
    ctx.lineWidth = R * .22; ctx.strokeStyle = '#fff'; ctx.stroke(); ctx.restore(); return;
  }
  const b = layoutNote(s, W, H), st = cardStyle(s.b, dark, s.c);
  if (s.b) {
    ctx.beginPath(); const q = b.px * .25;
    if (ctx.roundRect) ctx.roundRect(0, 0, b.w, b.h, q); else ctx.rect(0, 0, b.w, b.h);
    ctx.fillStyle = st.bg; ctx.fill(); ctx.lineWidth = Math.max(.5, b.px * .03); ctx.strokeStyle = st.line; ctx.stroke();
  }
  ctx.font = TEXT_FONT.replace('{px}', Math.max(1, b.px).toFixed(1)); ctx.textBaseline = 'alphabetic'; ctx.fillStyle = st.ink;
  const m = ctx.measureText('x'), base = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 || b.px * .36;   // the same baseline as the text field
  b.lines.forEach((l, i) => ctx.fillText(l, b.padX, b.padY + (i + .5) * LINE * b.px + base));
  ctx.restore();
}

/* is image point (px, py), in W × H units, on the note? slop = extra reach, minR = smallest reach of a dot */
export function onNote(s, px, py, W, H, slop, minR) {
  const a = norm(s.r) * Math.PI / 180, dx = px - s.x * W, dy = py - s.y * H;
  const u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a);
  if (s.h) { const R = dotR(W, H); return Math.hypot(u - R, v - R) <= Math.max(R, minR); }
  const b = layoutNote(s, W, H);
  return u >= -slop && v >= -slop && u <= b.w + slop && v <= b.h + slop;
}
