/* A connection can die without the browser noticing (Wi-Fi roaming, sleep): it still looks open, but nothing arrives.
   So a ping is sent now and then, and when nothing at all comes back within 10 s the connection counts as lost.
   The server answers pings without waking up (setWebSocketAutoResponse in session.js). */
const EVERY = 25e3, WAIT = 10e3, SLACK = 1500;

export class Alive {
  /** lost(): called once. every = false: only when check() is called. */
  constructor(ws, lost, every = true) { this.ws = ws; this.lost = lost; this.t = 0; this.it = every ? setInterval(() => this.check(), EVERY) : 0; }
  /** Something arrived. */
  heard() { clearTimeout(this.t); this.t = 0; }
  /** Is anyone there? */
  check() {
    if (this.t || this.ws.readyState !== 1) return;
    this.ws.send('{"t":"ping"}'); this.wait();
  }
  wait() {
    const due = Date.now() + WAIT;
    this.t = setTimeout(() => {
      this.t = 0;
      if (document.hidden) return;                                   // timers are unreliable there; the page checks when it is shown again
      if (Date.now() - due > SLACK) return this.check();             // this page itself was asleep or busy: ask again
      if (this.ws.bufferedAmount > 0) return this.wait();            // still sending: slow, not dead
      this.stop(); this.lost();
    }, WAIT);
  }
  stop() { clearInterval(this.it); clearTimeout(this.t); this.t = 0; }
}
