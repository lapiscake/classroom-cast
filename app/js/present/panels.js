/* Join-request cards, devices drawer, inbox tray. Names are user input: only ever set with textContent. */

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, cls, label, fn) => { const b = el('button', cls || 'btn', text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.onclick = fn; return b; };
export const ROLE_LABEL = {pending:'Waiting', student:'Student', teacher:'My phone or iPad', denied:'Denied'};

function ago(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60e3);
  if (m < 2) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/* ---------- join requests (top-right stack, non-blocking) ---------- */
export function renderRequests(box, devices, act, nameOf = d => d.name, phoneFirst = false) {   // phoneFirst: no My phone yet → it is the primary button
  const pend = [...devices.values()].filter(d => d.role === 'pending').sort((a, b) => (a.at || 0) - (b.at || 0));
  box.textContent = '';
  if (pend.length > 2) box.append(btn(`Allow all ${pend.length} as students`, 'btn all', 'Allow all as students', () => act.allStudents(pend)));
  for (const d of pend.slice(0, 3)) {
    const nm = nameOf(d);
    const card = el('div', 'req'); card.setAttribute('role', 'group'); card.setAttribute('aria-label', `Join request from ${nm}`);
    const t = el('p', 'req-text'); t.append(el('strong', null, nm), document.createTextNode(' wants to join'));
    const row = el('div', 'req-row');
    const rem = el('label', 'remember'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = true;
    cb.setAttribute('aria-label', `Remember ${nm}'s phone`);
    rem.append(cb, document.createTextNode(' Remember'));
    row.append(
      btn('Student', phoneFirst ? 'btn' : 'btn primary', `Allow ${nm} as student`, () => act.role(d, 'student')),
      btn('My phone or iPad', phoneFirst ? 'btn primary' : 'btn', `Allow ${nm} as my phone or iPad`, () => act.role(d, 'teacher', cb.checked)),
      btn('Deny', 'btn ghost', `Deny ${nm}`, () => act.role(d, 'denied')),
    );
    card.append(t, row, rem);
    box.append(card);
  }
  if (pend.length > 3) box.append(el('p', 'req-more', `+ ${pend.length - 3} more waiting`));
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
      host.thumb(p.id).then(x => { img.src = x.url; }, () => c.classList.add('broken'));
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
