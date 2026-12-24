/* Drag-to-reorder for the thumbnail strip (axis 'x') and the grid view (axis 'xy').
   Mouse / Pencil: the drag starts after 6 px of movement. Touch: long-press 250 ms first, so a quick swipe still scrolls.
   opts: {item: selector, id: el => id, onMove(id, index) — index counted without the dragged item, axis, scroller} */
export function reorderable(box, o) {
  let st = null, suppressUntil = 0;
  const scroller = o.scroller || box;
  const items = () => [...box.querySelectorAll(o.item)];

  box.addEventListener('pointerdown', e => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || (o.enabled && !o.enabled())) return;
    const el = e.target.closest(o.item);
    if (!el || !box.contains(el) || e.target.closest('[data-nodrag]')) return;
    cleanup();
    st = {el, id:o.id(el), x:e.clientX, y:e.clientY, pid:e.pointerId, type:e.pointerType, drag:false, k:-1};
    if (e.pointerType === 'touch') st.timer = setTimeout(begin, 250);
  });
  box.addEventListener('pointermove', e => {
    if (!st || e.pointerId !== st.pid) return;
    st.cx = e.clientX; st.cy = e.clientY;
    if (!st.drag) {
      if (Math.hypot(e.clientX - st.x, e.clientY - st.y) < (st.type === 'touch' ? 10 : 6)) return;
      if (st.type === 'touch') { cleanup(); return; }   // moved before the long-press: it's a scroll
      begin();
    }
    e.preventDefault();
    place(e.clientX, e.clientY);
    autoscroll(e.clientX, e.clientY);
  });
  box.addEventListener('pointerup', e => { if (st && e.pointerId === st.pid) finish(true); });
  box.addEventListener('pointercancel', e => { if (st && e.pointerId === st.pid) finish(false); });
  box.addEventListener('lostpointercapture', e => { if (st && st.drag && e.pointerId === st.pid) finish(true); });
  box.addEventListener('touchmove', e => { if (st && st.drag) e.preventDefault(); }, {passive:false});   // no scrolling while dragging
  box.addEventListener('contextmenu', e => { if (st) e.preventDefault(); });
  box.addEventListener('click', e => { if (Date.now() < suppressUntil) { e.stopPropagation(); e.preventDefault(); } }, true);

  function begin() {
    if (!st || st.drag) return;
    st.drag = true; clearTimeout(st.timer);
    try { box.setPointerCapture(st.pid); } catch {}
    const r = st.el.getBoundingClientRect(), g = st.el.cloneNode(true);
    g.removeAttribute('id'); g.classList.add('drag-ghost'); g.setAttribute('aria-hidden', 'true');
    const src = st.el.querySelectorAll('canvas'), dst = g.querySelectorAll('canvas');   // clones lose canvas pixels
    dst.forEach((c, i) => { try { c.getContext('2d').drawImage(src[i], 0, 0); } catch {} });
    Object.assign(g.style, {width:r.width + 'px', height:r.height + 'px', left:'0px', top:'0px'});
    st.dx = st.x - r.left; st.dy = st.y - r.top; st.ghost = g;
    document.body.append(g);
    st.el.classList.add('dragging'); document.body.classList.add('reordering');
    if (st.type === 'touch' && navigator.vibrate) navigator.vibrate(10);
    place(st.cx ?? st.x, st.cy ?? st.y);
  }

  function place(x, y) {
    st.ghost.style.transform = `translate(${x - st.dx}px,${y - st.dy}px)`;
    const list = items().filter(el => el !== st.el);
    let k = list.length;
    for (let i = 0; i < list.length; i++) {
      const r = list[i].getBoundingClientRect(), cx = r.left + r.width / 2;
      const before = o.axis === 'x' ? x < cx : (y < r.top || (y <= r.bottom && x < cx));
      if (before) { k = i; break; }
    }
    st.k = k;
    for (const el of list) el.classList.remove('drop-before', 'drop-after');
    if (list[k]) list[k].classList.add('drop-before'); else if (list.length) list[list.length - 1].classList.add('drop-after');
  }

  function autoscroll(x, y) {
    const r = scroller.getBoundingClientRect(), m = 48, v = 16;
    if (o.axis === 'x') { if (x < r.left + m) scroller.scrollLeft -= v; else if (x > r.right - m) scroller.scrollLeft += v; }
    else { if (y < r.top + m) scroller.scrollTop -= v; else if (y > r.bottom - m) scroller.scrollTop += v; }
  }

  function finish(commit) {
    const s = st; if (!s) return;
    if (s.drag) {
      suppressUntil = Date.now() + 400;   // the click that follows a drop must not open the item
      cleanup();
      if (commit && s.k >= 0) o.onMove(s.id, s.k);
    } else cleanup();
  }

  function cleanup() {
    if (!st) return;
    clearTimeout(st.timer);
    if (st.ghost) st.ghost.remove();
    st.el.classList.remove('dragging');
    for (const el of items()) el.classList.remove('drop-before', 'drop-after');
    document.body.classList.remove('reordering');
    try { box.releasePointerCapture(st.pid); } catch {}
    st = null;
  }
}
