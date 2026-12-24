/* Host WebSocket: hello, reconnect with backoff (0.5 s → 5 s) while the page is visible, ping every 25 s.
   status: 'ok' (green) · 'wait' (amber, connecting/reconnecting) · 'off' (red, offline or failing). */
import {wsUrl} from '../shared/proto.js';

export class Conn {
  constructor(sid, key, {onMsg, onStatus, onTrouble}) {
    Object.assign(this, {sid, key, onMsg, onStatus, onTrouble, ws:null, delay:500, fails:0, stopped:false, ready:false});
    this.vis = () => { if (document.visibilityState === 'visible' && !this.ws) { clearTimeout(this.rt); this.open(); } };
    this.net = () => { this.status(); if (navigator.onLine) this.vis(); };
    document.addEventListener('visibilitychange', this.vis);
    addEventListener('online', this.net); addEventListener('offline', this.net);
    this.open();
  }
  status() {
    const s = this.ready ? 'ok' : (!navigator.onLine || this.fails >= 4) ? 'off' : 'wait';
    if (s !== this.last) { this.last = s; this.onStatus(s); }
  }
  open() {
    if (this.stopped || this.ws) return;
    let ws;
    try { ws = new WebSocket(wsUrl(this.sid)); } catch { return this.retry(); }
    this.ws = ws; this.ready = false; this.status();
    ws.onopen = () => ws.send(JSON.stringify({t:'hello', role:'host', key:this.key, v:APP_VERSION}));
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'state') { this.ready = true; this.fails = 0; this.delay = 500; this.status(); this.startPing(); }
      if (m.t === 'pong') return;
      this.onMsg(m);
    };
    ws.onclose = ws.onerror = () => {
      if (this.ws !== ws) return;
      this.ws = null; this.ready = false; clearInterval(this.pt);
      try { ws.close(); } catch {}
      if (this.stopped) return;
      this.fails++; this.status();
      if (this.fails % 3 === 0) this.onTrouble && this.onTrouble();   // let the app check whether the session still exists
      this.retry();
    };
  }
  retry() {
    if (this.stopped) return;
    clearTimeout(this.rt);
    const d = this.delay; this.delay = Math.min(5000, this.delay * 2);
    this.rt = setTimeout(() => { if (document.visibilityState === 'visible') this.open(); }, d);
  }
  startPing() { clearInterval(this.pt); this.pt = setInterval(() => this.send({t:'ping'}), 25e3); }
  send(m) { if (this.ws && this.ws.readyState === 1 && this.ready) { this.ws.send(JSON.stringify(m)); return true; } return false; }
  stop() {
    this.stopped = true; clearTimeout(this.rt); clearInterval(this.pt);
    document.removeEventListener('visibilitychange', this.vis);
    removeEventListener('online', this.net); removeEventListener('offline', this.net);
    if (this.ws) { const w = this.ws; this.ws = null; try { w.close(); } catch {} }
  }
}
