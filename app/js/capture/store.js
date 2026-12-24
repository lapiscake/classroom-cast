/* IndexedDB 'cast-queue': unconfirmed compressed JPEGs survive a reload. No service worker.
   Record: {captureId, sid, deviceId, bytes:ArrayBuffer, w, h, at}. All ops fail soft (private mode etc.). */

const DB = 'cast-queue', STORE = 'items';
const MAX_ITEMS = 20, MAX_BYTES = 30 * 1024 * 1024, MAX_AGE_MS = 4 * 3600e3;

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no idb'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'captureId' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('blocked'));
    }).catch(e => { dbp = null; throw e; });
  }
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}

async function all() {
  try { return (await tx('readonly', s => s.getAll())) || []; } catch { return []; }
}

async function remove(ids) {
  if (!ids.length) return;
  try { await tx('readwrite', s => { ids.forEach(id => s.delete(id)); }); } catch { /* ignore */ }
}

export const store = {
  /** Persist one unconfirmed photo; evicts oldest beyond 20 items / 30 MB. */
  async put({ captureId, sid, deviceId, blob, w, h }) {
    try {
      const bytes = await blob.arrayBuffer();        // ArrayBuffer is the most portable IDB value (old Safari & Blobs)
      await tx('readwrite', s => { s.put({ captureId, sid, deviceId, bytes, w, h, at: Date.now() }); });
      const items = (await all()).sort((a, b) => a.at - b.at);
      let total = items.reduce((n, r) => n + r.bytes.byteLength, 0);
      const evict = [];
      while (items.length - evict.length > MAX_ITEMS || total > MAX_BYTES) {
        const r = items[evict.length];
        if (!r || r.captureId === captureId) break;
        evict.push(r.captureId); total -= r.bytes.byteLength;
      }
      await remove(evict);
    } catch { /* quota / private mode: in-memory queue still works */ }
  },

  del(captureId) { return remove([captureId]); },

  async clear() { try { await tx('readwrite', s => { s.clear(); }); } catch { /* ignore */ } },

  /** Drop records older than 4 h, and (if sid given) records of other sessions. */
  async purge(sid) {
    const now = Date.now();
    const items = await all();
    await remove(items.filter(r => now - r.at > MAX_AGE_MS || (sid && r.sid !== sid)).map(r => r.captureId));
  },

  /** Pending records for this session, oldest first, as {captureId, blob, w, h, at}. */
  async pending(sid) {
    const now = Date.now();
    return (await all())
      .filter(r => r.sid === sid && now - r.at <= MAX_AGE_MS)
      .sort((a, b) => a.at - b.at)
      .map(r => ({ captureId: r.captureId, blob: new Blob([r.bytes], { type: 'image/jpeg' }), w: r.w, h: r.h, at: r.at }));
  },
};
