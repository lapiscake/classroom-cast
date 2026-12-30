/* Serial in-memory upload queue. One capture id (uuid) per shot → retries never duplicate.
   Item status: queued · sending · sent (reel) · inbox · added · discarded · unsent · failed */
import { api, timed, sendTime, uuid } from '../shared/proto.js';
import { store } from './store.js';

const MAX_AUTO_TRY = 6;
export const UNDO_MS = 10000;            // server allows device DELETE within 10 s of photo.at
const UNDO_CLIENT_MS = UNDO_MS - 600;    // margin for latency / clock skew
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DONE = new Set(['sent', 'inbox', 'added', 'discarded']);
// photo-state from server → item status
const FROM_SERVER = { reel: 'added', inbox: 'inbox', discarded: 'discarded', unsent: 'unsent' };
const UNDOABLE = new Set(['sent', 'inbox', 'added']);

export class UploadQueue {
  /** opts: {sid, deviceId, auth():string, gap():ms, onChange(item), onEnded(), onOnline(bool), onToast(text)} */
  constructor(opts) {
    Object.assign(this, opts);
    this.items = [];               // newest last
    this.byPhoto = new Map();      // server photo id → item
    this.early = new Map();        // photo-state that arrived before our 201
    this.running = false;
    this.stopped = false;
    this.lastAt = 0;
    this.wake = null;
    this.up = null;                // the upload on its way: {at, ctl, again}
    this.n = 0;
  }

  /** New shot (persisted to IndexedDB until confirmed), or a restored one ({cid} given, already persisted). */
  add({ blob, w, h, thumb, cid }) {
    if (cid && this.items.some(i => i.cid === cid)) return null;
    const item = { cid: cid || uuid(), blob, w, h, thumb, status: 'queued', attempts: 0, photoId: null, err: '', student: false, n: ++this.n, undoUntil: 0, undoing: false, transient: false };
    this.items.push(item);
    item.saved = cid ? Promise.resolve() : store.put({ captureId: item.cid, sid: this.sid, deviceId: this.deviceId, blob, w, h });
    this.onChange(item);
    this.run();
    return item;
  }

  retry(item) {
    if (this.stopped || item.status !== 'failed' || !item.blob) return;
    item.status = 'queued'; item.attempts = 0; item.err = '';
    this.onChange(item);
    this.run();
  }

  /** {t:'photo-state', id, state} from the socket. */
  setState(id, state) {
    let st = FROM_SERVER[state];
    if (!st) return;
    const it = this.byPhoto.get(id);
    if (!it) { this.early.set(id, state); return; }
    if (st === 'added' && !it.student) st = 'sent';      // teacher photos are in the reel already
    if (it.status === 'unsent') return;
    if (st === 'discarded' || st === 'unsent') it.undoUntil = 0;
    if (it.status !== st) { it.status = st; this.onChange(it); }
  }

  canUndo(item) {
    return !!item.photoId && UNDOABLE.has(item.status) && !item.undoing && Date.now() < item.undoUntil;
  }

  /** Device unsend: DELETE within the 10 s window. */
  async unsend(item) {
    if (!this.canUndo(item) || this.stopped) return;
    item.undoing = true; this.onChange(item);
    let r = null, err = null;
    try {
      r = await fetch(`${api(this.sid)}/photos/${encodeURIComponent(item.photoId)}`, {
        method: 'DELETE', cache: 'no-store', headers: { 'Authorization': this.auth() },
      });
      try { err = (await r.clone().json()).error; } catch { /* 204 has no body */ }
    } catch { /* offline */ }
    item.undoing = false;
    if (!r) { this.onToast?.('No connection — try again'); }
    else if (r.ok || (r.status === 404 && err !== 'ended')) { item.status = 'unsent'; item.undoUntil = 0; }
    else if (r.status === 404) { this.onChange(item); this.onEnded(); return; }
    else if (r.status === 403 && err === 'too-late') { item.undoUntil = 0; this.onToast?.('Too late to undo'); }
    else if (r.status === 403) { item.undoUntil = 0; this.onToast?.("Can't undo this photo"); }
    else this.onToast?.(`Couldn't undo (error ${r.status})`);
    this.onChange(item);
  }

  /** Connection is back: wake backoffs and requeue items that failed for transient reasons. */
  resume(online = false) {
    if (this.stopped) return;
    if (online && this.up && Date.now() - this.up.at > 3000) { this.up.again = true; this.up.ctl.abort(); }   // it was being sent over the connection that is gone
    for (const it of this.items) if (it.status === 'failed' && it.transient && it.blob) { it.status = 'queued'; it.attempts = 0; it.err = ''; this.onChange(it); }
    this.kick();
    this.run();
  }

  /** Nudge a waiting backoff (e.g. socket came back / page visible). */
  kick() { this.wake?.(); }

  stop() { this.stopped = true; this.kick(); }

  get sentCount() { return this.items.filter(i => DONE.has(i.status)).length; }

  async run() {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      for (;;) {
        const item = this.items.find(i => i.status === 'queued');
        if (!item || this.stopped) break;
        await this.send(item);
      }
    } finally { this.running = false; }
  }

  async wait(ms) {
    await new Promise(r => { this.wake = r; setTimeout(r, ms); });
    this.wake = null;
  }

  async send(item) {
    for (;;) {
      if (this.stopped) return;
      const gap = this.lastAt + this.gap() - Date.now();
      if (gap > 0) await sleep(gap);
      if (this.stopped) return;
      item.status = 'sending'; item.attempts++;
      this.onChange(item);
      let res, retryable = true, msg = '', body = null, up = null;
      try {
        this.lastAt = Date.now();
        const t0 = performance.now();
        await timed(sendTime(item.blob.size) * item.attempts, async (signal, ctl) => {
          up = this.up = { at: Date.now(), ctl, again: false };
          res = await fetch(`${api(this.sid)}/photos`, {
            signal,
            method: 'POST',
            body: item.blob,
            cache: 'no-store',
            headers: {
              'Authorization': this.auth(),
              'Content-Type': 'image/jpeg',
              'X-Capture-Id': item.cid,
              'X-Width': String(item.w),
              'X-Height': String(item.h),
            },
          });
          try { body = await res.json(); } catch { /* ignore */ }
        });
        item.upMs = Math.round(performance.now() - t0); item.bytes = item.blob?.size || 0;
      } catch { msg = 'No connection'; }
      this.up = null;
      if (!res && up?.again && !this.stopped) { item.attempts--; continue; }   // back online: straight on
      if (res) {
        if (res.ok) {
          const meta = body && body.photo;
          item.photoId = meta && meta.id;
          item.student = !!(meta && meta.state === 'inbox');
          item.status = item.student ? 'inbox' : 'sent';
          item.blob = null;
          item.saved.then(() => store.del(item.cid));
          // 201 = stored just now → Undo window; 200 = dedupe of an earlier upload (e.g. before a reload) → no Undo.
          item.undoUntil = res.status === 201 ? Date.now() + UNDO_CLIENT_MS : 0;
          if (item.photoId) {
            this.byPhoto.set(item.photoId, item);
            const e = this.early.get(item.photoId);
            if (e) { this.early.delete(item.photoId); this.setState(item.photoId, e); }
          }
          this.onOnline?.(true);
          this.onChange(item);
          return;
        }
        const code = body && body.error;
        if (res.status === 404) { item.saved.then(() => store.clear()); item.status = 'failed'; item.err = 'Session ended'; this.onChange(item); this.onEnded(); return; }
        if (res.status === 409) { retryable = false; msg = code === 'full' ? 'Session full' : 'Too many waiting'; }
        else if (res.status === 413) { retryable = false; msg = 'Photo too large'; item.saved.then(() => store.del(item.cid)); }
        else if (res.status === 400 || res.status === 415) { retryable = false; msg = 'Not a valid photo'; item.saved.then(() => store.del(item.cid)); }
        else if (res.status === 401 || res.status === 403) { retryable = false; msg = 'Not allowed'; }
        else msg = res.status === 429 ? 'Busy, retrying' : `Server error ${res.status}`;
      } else this.onOnline?.(false);

      if (!retryable || item.attempts >= MAX_AUTO_TRY) {
        item.status = 'failed'; item.err = msg || 'Failed'; item.transient = retryable;
        this.onChange(item);
        return;
      }
      item.err = msg;
      this.onChange(item);
      const back = Math.max(this.gap(), Math.min(15000, 500 * 2 ** (item.attempts - 1))) * (0.8 + Math.random() * 0.4);
      await this.wait(back);
    }
  }
}
