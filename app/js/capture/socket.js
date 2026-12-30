/* Device WebSocket: hello role device, reconnect with backoff (0.5 s → 5 s) while the page is visible. */
import { wsUrl } from '../shared/proto.js';
import { Alive } from '../shared/alive.js';

export class DeviceSocket {
  /** opts: {sid, id, token, onMessage(m), onStatus('ok'|'connecting'|'down'), onFailures(n)} */
  constructor(opts) {
    Object.assign(this, opts);
    this.ws = null;
    this.delay = 500;
    this.timer = 0;
    this.fails = 0;
    this.closed = false;
  }

  get open() { return !!this.ws && this.ws.readyState === WebSocket.OPEN; }

  connect() {
    if (this.closed || document.hidden) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    clearTimeout(this.timer);
    this.onStatus('connecting');
    let ws;
    try { ws = new WebSocket(wsUrl(this.sid)); } catch { this.schedule(); return; }
    this.ws = ws;
    let got = false;
    const alive = this.alive = new Alive(ws, () => { ws.onclose(); try { ws.close(); } catch { /* ignore */ } }, false);
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'hello', role: 'device', id: this.id, token: this.token })); };
    ws.onmessage = ev => {
      if (this.ws !== ws) return;
      alive.heard();
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'pong') return;
      if (!got) { got = true; this.delay = 500; this.fails = 0; this.onStatus('ok'); }
      if (m.t === 'ended') this.closed = true;
      this.onMessage(m);
    };
    ws.onclose = () => {
      alive.stop();
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closed) return;
      if (!got) { this.fails++; this.onFailures?.(this.fails); }
      this.onStatus(document.hidden ? 'connecting' : 'down');
      this.schedule();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  schedule() {
    if (this.closed || document.hidden) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connect(), this.delay);
    this.delay = Math.min(5000, this.delay * 2);
  }

  /** Visible or online again: reconnect right away, or check that the connection still works. */
  wake() { this.delay = 500; if (this.open && !document.hidden) this.alive.check(); else this.connect(); }

  close() {
    this.closed = true;
    clearTimeout(this.timer); this.alive?.stop();
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
  }
}
