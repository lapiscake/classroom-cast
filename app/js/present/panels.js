/* Join-request cards, devices drawer, inbox tray. Names are user input: only ever set with textContent. */

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, cls, label, fn) => { const b = el('button', cls || 'btn', text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.onclick = fn; return b; };
const setText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
export const ROLE_LABEL = {pending:'Waiting', student:'Student', teacher:'My phone or iPad', denied:'Denied'};

function ago(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60e3);
  if (m < 2) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/* ---------- join requests (top-right stack, non-blocking) ---------- */
/* Cards are kept between renders: an unticked Remember stays unticked, and a tap is never lost to a redraw. */
export function renderRequests(box, devices, act, nameOf = d => d.name, phoneFirst = false) {   // phoneFirst: no My phone yet → it is the primary button
  const pend = [...devices.values()].filter(d => d.role === 'pending').sort((a, b) => (a.at || 0) - (b.at || 0)), top = pend.slice(0, 3);
  const cards = box.cards || (box.cards = new Map()), want = new Set(top.map(d => d.id)), show = [];
  for (const [id, c] of cards) if (!want.has(id) || !c.isConnected) { c.remove(); cards.delete(id); }
  if (pend.length > 2) {
    const all = box.all || (box.all = btn('', 'btn all', 'Allow all as students', () => box.act.allStudents(box.pend)));
    box.act = act; box.pend = pend; setText(all, `Allow all ${pend.length} as students`); show.push(all);
  }
  for (const d of top) {
    const nm = nameOf(d);
    let c = cards.get(d.id);
    if (!c) {
      c = el('div', 'req'); c.setAttribute('role', 'group');
      const t = el('p', 'req-text'); c.who = el('strong'); t.append(c.who, document.createTextNode(' wants to join'));
      const row = el('div', 'req-row'), rem = el('label', 'remember'), cb = c.cb = el('input'); cb.type = 'checkbox'; cb.checked = true;
      rem.append(cb, document.createTextNode(' Remember'));
      c.student = btn('Student', 'btn', null, () => act.role(d, 'student'));
      c.mine = btn('My phone or iPad', 'btn', null, () => act.role(d, 'teacher', cb.checked));
      c.deny = btn('Deny', 'btn ghost', null, () => act.role(d, 'denied'));
      row.append(c.student, c.mine, c.deny); c.append(t, row, rem);
      cards.set(d.id, c);
    }
    setText(c.who, nm);
    c.setAttribute('aria-label', `Join request from ${nm}`); c.cb.setAttribute('aria-label', `Remember ${nm}'s phone`);
    c.student.setAttribute('aria-label', `Allow ${nm} as student`); c.mine.setAttribute('aria-label', `Allow ${nm} as my phone or iPad`); c.deny.setAttribute('aria-label', `Deny ${nm}`);
    c.student.classList.toggle('primary', !phoneFirst); c.mine.classList.toggle('primary', phoneFirst);
    show.push(c);
  }
  if (pend.length > 3) { const more = box.more || (box.more = el('p', 'req-more')); setText(more, `+ ${pend.length - 3} more waiting`); show.push(more); }
  for (const c of [...box.children]) if (!show.includes(c)) c.remove();
  show.forEach((c, i) => { if (box.children[i] !== c) box.insertBefore(c, box.children[i] || null); });
  document.body.classList.toggle('has-req', pend.length > 0);
}

/* ---------- devices drawer ---------- */
export function renderDevices(list, devices, act) {
  list.textContent = '';
  const ds = [...devices.values()].filter(d => d.role !== 'denied').sort((a, b) => (a.at || 0) - (b.at || 0));
  if (!ds.length) { list.append(el('li', 'fine', 'No devices yet. Use Add device.')); return; }
  for (const d of ds) {
    const li = el('li', 'dev');
    const dot = el('span', 'odot' + (d.online ? ' on' : '')); dot.title = d.online ? 'Online' : 'Offline'; dot.setAttribute('aria-label', dot.title);
    const info = el('span', 'dev-info'); info.append(el('span', 'dev-name', d.name), el('span', 'dev-role', ROLE_LABEL[d.role] || d.role));
    li.append(dot, info, btn('Remove', 'btn small', `Remove ${d.name}`, () => act.kick(d)));
    list.append(li);
  }
}

export function renderTrusted(list, items, act) {
  list.textContent = '';
  if (items === null) { list.append(el('li', 'fine', 'Loading…')); return; }
  if (items === false) { list.append(el('li', 'fine', 'Couldn’t load remembered phones.')); return; }
  if (!items.length) { list.append(el('li', 'fine', 'None yet.')); return; }
  for (const d of items) {
    const li = el('li', 'dev');
    const info = el('span', 'dev-info'); info.append(el('span', 'dev-name', d.name), el('span', 'dev-role', d.lastSeen ? 'Last used ' + ago(d.lastSeen) : 'Added ' + ago(d.addedAt)));
    li.append(info, btn('Forget', 'btn small', `Forget ${d.name}`, () => act.forget(d)));
    list.append(li);
  }
}

/* ---------- inbox tray ---------- */
export function renderInbox(list, inbox, host, act, cards, nameOf = p => p.name) {
  const want = new Set(inbox.map(p => p.id));
  for (const [id, c] of cards) if (!want.has(id)) { c.remove(); cards.delete(id); }
  inbox.forEach((p, i) => {
    let c = cards.get(p.id);
    if (!c) {
      const who = nameOf(p) || 'a student';
      c = el('li', 'inbox-card'); c.setAttribute('aria-label', `Photo from ${who}`);
      const img = el('img'); img.alt = ''; img.draggable = false; img.decoding = 'async';
      c.fill = () => host.thumb(p.id).then(x => { img.src = x.url; c.classList.remove('broken'); }, () => c.classList.add('broken')); c.fill();
      const pic = btn('', 'inbox-pic', null, () => act.show(p)); pic.append(img); pic.tabIndex = -1; pic.setAttribute('aria-hidden', 'true');
      const row = el('div', 'inbox-row');
      row.append(
        btn('Show now', 'btn primary small', `Show photo from ${who} now`, () => act.show(p)),
        btn('Add to reel', 'btn small', `Add photo from ${who} to reel`, () => act.reel(p)),
        btn('Discard', 'btn ghost small', `Discard photo from ${who}`, () => act.discard(p)),
      );
      c.append(pic, el('span', 'inbox-name', who), row);
      cards.set(p.id, c);
    }
    if (list.children[i] !== c) list.insertBefore(c, list.children[i] || null);
  });
}
