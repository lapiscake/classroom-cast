/* Writes a ZIP one file at a time. Pictures go in as they are (stored) and stay Blobs, which browsers can keep outside the page's
   memory: only the file being added is read, for its checksum. The result is a Blob made of those parts, so nothing is copied into one big array. */
import {deflateSync} from 'fflate';

const TABLE = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export class ZipFile {
  constructor(d = new Date()) {
    this.parts = []; this.dir = []; this.at = 0; this.n = 0;
    this.time = (d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1) + ((d.getFullYear() - 1980) << 9 | d.getMonth() + 1 << 5 | d.getDate()) * 65536;
  }
  /* the 26 bytes that a file's own header and its line in the directory share */
  static common(v, o, f) {
    v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 4, f.method, true); v.setUint32(o + 6, f.time, true);   // 0x0800: names are UTF-8
    v.setUint32(o + 10, f.crc, true); v.setUint32(o + 14, f.packed, true); v.setUint32(o + 18, f.size, true); v.setUint16(o + 22, f.name.length, true);
  }
  /** data: Blob (stored) or string (compressed) */
  async add(name, data) {
    const text = typeof data === 'string', raw = text ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
    const body = text ? deflateSync(raw) : data;
    const f = {name:new TextEncoder().encode(name), method:text ? 8 : 0, time:this.time, crc:crc32(raw), size:raw.length, packed:text ? body.length : raw.length};
    const h = new Uint8Array(30 + f.name.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); ZipFile.common(v, 4, f); h.set(f.name, 30);
    const c = new Uint8Array(46 + f.name.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); ZipFile.common(w, 6, f); w.setUint32(42, this.at, true); c.set(f.name, 46);
    this.parts.push(h, body); this.dir.push(c); this.at += h.length + f.packed; this.n++;
  }
  blob(type) {
    const e = new Uint8Array(22), v = new DataView(e.buffer), size = this.dir.reduce((a, c) => a + c.length, 0);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, this.n, true); v.setUint16(10, this.n, true); v.setUint32(12, size, true); v.setUint32(16, this.at, true);
    return new Blob([...this.parts, ...this.dir, e], {type});
  }
}
