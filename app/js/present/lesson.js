/* Lesson files (.castlesson): a session's reel to open again later, with every mark still editable.
   A ZIP with slides/01.jpg … (the original pictures) and lesson.json:
     {app:'cast-lesson', v:1, name, saved, items:[{file, r?, off?, marks?} | {bg, r?, off?, marks?}]}    (bg = a board)
   No names of people or devices go in. Hidden notes do: the file is for the teacher.
   A file from anywhere may be opened, so everything read is checked and rebuilt field by field. */
import {zipSync, unzipSync, strToU8, strFromU8} from 'fflate';
import {MAX_PHOTO_BYTES} from '../shared/proto.js';
import {BOARD_BGS} from './boards.js';
import {SHAPES, inkId} from './ink.js';
import {DOTS, norm} from './text.js';

const VERSION = 1, MAX_FILE = 250e6, MAX_JSON = 40e6, MAX_ITEMS = 400, MAX_MARKS = 5000, MAX_POINTS = 50000, MAX_TEXT = 5000;
export const EXT = '.castlesson';
export const isLessonFile = f => /\.(castlesson|zip)$/i.test(f.name || '');
export const cleanName = n => String(n || '').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const fileName = n => (n.replace(/[\/\\:*?"<>|]/g, '-').replace(/^\.+/, '') || 'Lesson') + EXT;

export async function buildLesson(name, photos, host, store, onProgress = () => {}) {
  const files = {}, items = []; let i = 0;
  for (const p of photos) {
    const it = {}, n = String(++i).padStart(3, '0');
    if (p.board) it.bg = p.bg;
    else { it.file = `slides/${n}.jpg`; files[it.file] = [new Uint8Array(await (await host.photo(p.id)).blob.arrayBuffer()), {level:0}]; }
    if (store.rotation(p.id)) it.r = store.rotation(p.id);
    if (store.hidden(p.id)) it.off = true;
    if (store.has(p.id)) it.marks = store.get(p.id).map(({id, item, u, ...m}) => m);
    items.push(it); onProgress(i, photos.length);
  }
  files['lesson.json'] = [strToU8(JSON.stringify({app:'cast-lesson', v:VERSION, name, saved:new Date().toISOString(), items})), {level:6}];
  return {blob:new Blob([zipSync(files)], {type:'application/octet-stream'}), name:fileName(name)};
}

/* --- reading --- */
const num = (v, a, b) => typeof v === 'number' && Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : null;
const COLOUR = /^#[0-9a-f]{6}$/i, TYPES = ['pen', 'hl', 'text', ...SHAPES];
export function cleanMark(m) {
  if (!m || typeof m !== 'object' || !TYPES.includes(m.t) || !COLOUR.test(m.c)) return null;
  const o = {id:inkId(), t:m.t, c:m.c, at:num(m.at, 0, 1e14) || 0};
  if (Number.isInteger(m.s) && m.s >= 0 && m.s < 4) o.s = m.s; else if (m.t === 'hl' && ['yellow', 'green', 'pink'].includes(m.s)) o.s = m.s;
  if (m.t === 'text') {
    const x = num(m.x, 0, 1), y = num(m.y, 0, 1), size = num(m.size, .002, .5);
    if (typeof m.text !== 'string' || !m.text.trim() || x == null || y == null || size == null) return null;
    Object.assign(o, {x, y, size, text:m.text.slice(0, MAX_TEXT), r:Math.round(norm(num(m.r, -1e4, 1e4)) / 90) % 4 * 90});
    if (m.b === 'card' || m.b === 'yellow') o.b = m.b;
    if (num(m.tw, .01, 1) != null) o.tw = num(m.tw, .01, 1);
    if (DOTS[m.d]) o.d = m.d;
    if (m.h === true) o.h = true;
    return o;
  }
  const w = num(m.w, .0002, .2); if (w == null || !Array.isArray(m.p) || !m.p.length || m.p.length > MAX_POINTS) return null;
  const p = m.p.map(q => Array.isArray(q) ? [num(q[0], -1, 2), num(q[1], -1, 2)] : [null]);
  if (p.some(q => q[0] == null || q[1] == null)) return null;
  return Object.assign(o, {w, p:SHAPES.includes(m.t) ? [p[0], p[p.length - 1]] : p});
}
const isJpeg = b => b && b.length > 4 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF;

/** File → {name, items:[{bg} | {blob}, r, off, marks]}. Throws Error('not-lesson' | 'newer' | 'damaged'). */
export async function readLesson(file) {
  if (file.size > MAX_FILE) throw new Error('damaged');
  let zip, doc;
  try {
    zip = unzipSync(new Uint8Array(await file.arrayBuffer()), {filter:f => f.name === 'lesson.json' ? f.originalSize <= MAX_JSON : /^slides\/\d{1,4}\.jpg$/.test(f.name) && f.originalSize <= MAX_PHOTO_BYTES});
  } catch { throw new Error(/\.zip$/i.test(file.name) ? 'not-lesson' : 'damaged'); }
  if (!zip['lesson.json']) throw new Error('not-lesson');
  try { doc = JSON.parse(strFromU8(zip['lesson.json'])); } catch { throw new Error('damaged'); }
  if (!doc || doc.app !== 'cast-lesson') throw new Error('not-lesson');
  if (!(doc.v <= VERSION)) throw new Error('newer');
  if (!Array.isArray(doc.items) || !doc.items.length || doc.items.length > MAX_ITEMS) throw new Error('damaged');
  const items = doc.items.map(it => {
    if (!it || typeof it !== 'object') throw new Error('damaged');
    const o = {r:Math.round(norm(num(it.r, -1e4, 1e4)) / 90) % 4 * 90, off:it.off === true, marks:(Array.isArray(it.marks) ? it.marks.slice(0, MAX_MARKS) : []).map(cleanMark).filter(Boolean)};
    if (typeof it.file === 'string') {
      const b = Object.hasOwn(zip, it.file) ? zip[it.file] : null; if (!isJpeg(b)) throw new Error('damaged');
      o.blob = new Blob([b], {type:'image/jpeg'});
    } else o.bg = BOARD_BGS.some(b => b.id === it.bg) ? it.bg : BOARD_BGS[0].id;
    return o;
  });
  return {name:cleanName(doc.name), items};
}
/** width and height, and proof that the picture opens */
export async function measure(blob) { const b = await createImageBitmap(blob), s = {w:b.width, h:b.height}; b.close && b.close(); return s; }
