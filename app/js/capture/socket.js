/* Device WebSocket: hello role device, reconnect with backoff (0.5 s → 5 s) while the page is visible. */
import { wsUrl } from '../shared/proto.js';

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
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'hello', role: 'device', id: this.id, token: this.token })); };
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (!got) { got = true; this.delay = 500; this.fails = 0; this.onStatus('ok'); }
      if (m.t === 'ended') this.closed = true;
      this.onMessage(m);
    };
    ws.onclose = () => {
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

  /** Visible again: reconnect right away. */
  wake() { this.delay = 500; this.connect(); }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
  }
}
