/* Grid view (slide sorter): every reel item as a large tile with its ink, drag to reorder, multi-select.
   Tiles are canvases painted from the photo (or board background) + ink, with rotation applied. */
import {drawInk} from './ink.js';
import {bgImage, bgInfo} from './boards.js';

const TW = 480, TH = 270;
const imgs = new Map();   // key → Promise<{im, w, h}>: the small copy, and the size of the original
function imageFor(item, host, soon) {
  const key = item.board ? 'bg:' + item.bg : item.id;
  let p = imgs.get(key);
  if (!p) {
    p = (item.board ? bgImage(item.bg) : host.thumb(item.id, soon)).then(({url, w, h}) => { const im = new Image(); im.src = url; return im.decode().then(() => ({im, w:w || im.naturalWidth, h:h || im.naturalHeight})); });
    p.catch(() => imgs.delete(key));
    imgs.set(key, p);
  }
  return p;
}
export function forgetGridImage(id) { imgs.delete(id); }
export function clearGridImages() { imgs.clear(); }

/* draws item (rotation applied, contained) + ink into the whole canvas */
export async function paintItem(canvas, item, host, store, soon) {
  let pic; try { pic = await imageFor(item, host, soon); } catch { canvas.classList.add('broken'); return; }
  canvas.classList.remove('broken');
  const {im, w, h} = pic, ctx = canvas.getContext('2d'), rot = store.rotation(item.id), odd = rot % 180 !== 0;
  const CW = canvas.width, CH = canvas.height, s = Math.min(CW / (odd ? h : w), CH / (odd ? w : h));
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, CW, CH);
  ctx.translate(CW / 2, CH / 2); ctx.rotate(rot * Math.PI / 180); ctx.scale(s, s); ctx.translate(-w / 2, -h / 2);
  ctx.drawImage(im, 0, 0, w, h);
  drawInk(ctx, store.shown(item.id), w, h, {dark:!!(item.board && bgInfo(item.bg).dark)});
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/* state: {items, cur, sel:Set, host, store}; act: {open(id), toggle(id), del(id)}; tiles: Map id → element */
export function renderGrid(list, state, act, tiles) {
  const want = new Set(state.items.map(p => p.id));
  list.state = state;   // tiles are kept, state is new each time: their handlers must look here
  for (const [id, t] of tiles) if (!want.has(id)) { t.remove(); tiles.delete(id); }
  state.items.forEach((p, i) => {
    let t = tiles.get(p.id);
    if (!t) {
      t = document.createElement('div'); t.className = 'tile'; t.tabIndex = 0; t.setAttribute('role', 'option'); t.dataset.id = p.id;
      const c = document.createElement('canvas'); c.width = TW; c.height = TH; c.className = 'tile-pic';
      const num = document.createElement('span'); num.className = 'tile-num';
      const name = document.createElement('span'); name.className = 'tile-name';
      const del = document.createElement('button'); del.type = 'button'; del.className = 'tile-del'; del.dataset.nodrag = '';
      del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      del.onclick = e => { e.stopPropagation(); act.del(p.id); };
      const mark = document.createElement('span'); mark.className = 'tile-check'; mark.textContent = '✓';
      t.append(c, num, name, mark, del);
      t.onclick = e => (e.shiftKey || e.metaKey || e.ctrlKey || list.state.selMode) ? act.toggle(p.id) : act.open(p.id);
      t.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); list.state.selMode ? act.toggle(p.id) : act.open(p.id); } };
      tiles.set(p.id, t);
    }
    if (list.children[i] !== t) list.insertBefore(t, list.children[i] || null);
    const label = p.board ? 'Board' : (state.nameOf ? state.nameOf(p) : p.name) || 'Photo';
    t.querySelector('.tile-num').textContent = i + 1;
    t.querySelector('.tile-name').textContent = label;
    t.setAttribute('aria-label', `${label}, item ${i + 1}`);
    t.querySelector('.tile-del').setAttribute('aria-label', `Delete item ${i + 1}`);
    t.classList.toggle('cur', p.id === state.cur);
    t.classList.toggle('sel', state.sel.has(p.id));
    t.setAttribute('aria-selected', state.sel.has(p.id));
    const sig = `${p.bg || ''}|${state.store.rotation(p.id)}|${state.store.shown(p.id).length}|${state.store.revs[p.id] || 0}`;
    if (t.dataset.sig !== sig) { t.dataset.sig = sig; paintItem(t.querySelector('canvas'), p, state.host, state.store); }
  });
}
