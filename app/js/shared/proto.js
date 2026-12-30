/* Shared constants. Server mirrors these in server/src/session.js. See README.md. */
export const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;
export const MAX_PHOTOS = 120;                 // reel + inbox
export const STUDENT_UPLOAD_GAP_MS = 3000;
export const PHONE_PDF_MAX = 5 * 1024 * 1024, PDF_PART = 512 * 1024;   // v1.10: PDF sent from the teacher's phone, in parts
export const LONG_EDGE = 2000;
export const JPEG_Q = 0.82, JPEG_Q_RETRY = 0.7, RETRY_ABOVE = 1.4 * 1024 * 1024;
export const CODE_ALPHABET = '0123456789', CODE_LEN = 6;   // v0.3: digits, numeric keypad on phones
export const NAME_MAX = 30;
export const THEMES = [
  { id: 'charcoal', label: 'Charcoal', bg: '#1f2124' },
  { id: 'chalk', label: 'Chalkboard', bg: '#25382e' },
  { id: 'slate', label: 'Slate', bg: '#1e2733' },
  { id: 'black', label: 'Black', bg: '#000000' },
];
export const LS_HOST = 'cast.host';    // cache {sid, hostKey}
export const LS_THEME = 'cast.theme';
export const LS_DEV = 'cast.dev';      // {sid, deviceId, token}
export const LS_TRUST = 'cast.trust';  // trusted-phone token
export const LS_NAME = 'cast.name';
export const LS_PDFTIP = 'cast.pdfTip';   // sid of the session in which the "complex PDFs" note was dismissed
export const LS_INK = sid => `cast.ink.${sid}`;
/* drawings, notes and boards of old sessions left in this browser: everything except the sessions named */
export function wipeDrawings(keep) {
  try {
    for (const k of Object.keys(localStorage)) { const m = k.match(/^cast\.(?:ink|rot|inkoff|base|unsaved|lesson|boards|order|sync|cur)\.([0-9A-Z]{26})$/i); if (m && !keep.includes(m[1])) localStorage.removeItem(k); }
  } catch { /* storage off */ }
}
/* A request that hangs on a dead connection would never end: it gets a time limit. sendTime: links down to 20 KB/s get through */
export async function timed(ms, fn) { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); try { return await fn(c.signal, c); } finally { clearTimeout(t); } }
export const sendTime = bytes => 20e3 + bytes / 20;
export const api = sid => `/api/sessions/${sid}`;
export const wsUrl = sid => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/sessions/${sid}/ws`;
export const camUrl = sid => `${location.origin}/c#${sid}`;
export const watchUrl = (sid, key) => `${location.origin}/v#${sid}.${key}`;
export const uuid = () => crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
export const joinUrlText = code => code ? `${location.host}/j/${code}` : `${location.host}/j`;
export const deviceAuth = (id, token) => `Device ${id}.${token}`;
