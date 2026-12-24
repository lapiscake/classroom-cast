/* Boards: blank 16:9 pages in the reel, local to this presenter (never uploaded).
   localStorage cast.boards.<sid> = [{id:'b…', bg, at, seq}]. Ink uses the normal InkStore keyed by board id.
   Backgrounds are drawn procedurally onto a 1920×1080 canvas, turned into a cached blob URL (CSP-safe, like photos). */
import {drawInk} from './ink.js';

export const BW = 1920, BH = 1080;
export const LS_BOARDS = sid => `cast.boards.${sid}`;
export const BOARD_BGS = [
  {id:'charcoal', label:'Charcoal', fill:'#1f2124', dark:true},
  {id:'chalk', label:'Chalkboard', fill:'#25382e', dark:true},
  {id:'slate', label:'Slate', fill:'#1e2733', dark:true},
  {id:'black', label:'Black', fill:'#000000', dark:true},
  {id:'white', label:'White', fill:'#ffffff', dark:false},
  {id:'ruled', label:'Ruled', fill:'#fbfaf5', dark:false},
  {id:'grid', label:'Grid', fill:'#fbfaf5', dark:false},
];
export const bgInfo = id => BOARD_BGS.find(b => b.id === id) || BOARD_BGS[0];

/* pens that read on the background: chalk-white first on dark boards, dark blue first on light ones */
export const DARK_PENS = ['#f4f1e6', '#ffd84a', '#ff7a6b', '#7fb6ff'];
export const LIGHT_PENS = ['#1c3f94', '#d7261e', '#11884a', '#111111'];

export function drawBg(ctx, id, W, H) {
  const b = bgInfo(id);
  ctx.save();
  ctx.fillStyle = b.fill; ctx.fillRect(0, 0, W, H);
  if (id === 'chalk') {   // faint chalk dust
    const g = ctx.createRadialGradient(W * .3, H * .25, 0, W * .3, H * .25, W * .7);
    g.addColorStop(0, 'rgba(236,233,223,.06)'); g.addColorStop(1, 'rgba(236,233,223,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (id === 'ruled' || id === 'grid') {
    const step = H / 24;
    ctx.strokeStyle = 'rgba(96,150,214,.55)'; ctx.lineWidth = Math.max(1, H / 900);
    ctx.beginPath();
    for (let y = id === 'ruled' ? step * 3 : step; y < H - .5; y += step) { ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); }
    if (id === 'grid') for (let x = step; x < W - .5; x += step) { ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); }
    ctx.stroke();
    if (id === 'ruled') {
      ctx.strokeStyle = 'rgba(214,72,72,.7)'; ctx.lineWidth = Math.max(1.5, H / 600);
      ctx.beginPath(); ctx.moveTo(Math.round(W * .08) + .5, 0); ctx.lineTo(Math.round(W * .08) + .5, H); ctx.stroke();
    }
  }
  ctx.restore();
}

const urls = new Map();   // bg id → Promise<{blob, url}>
export function bgImage(id) {
  let p = urls.get(id);
  if (!p) {
    p = new Promise((res, rej) => {
      const c = document.createElement('canvas'); c.width = BW; c.height = BH;
      drawBg(c.getContext('2d'), id, BW, BH);
      c.toBlob(b => b ? res({blob:b, url:URL.createObjectURL(b)}) : rej(new Error('toBlob')), 'image/png');
    });
    urls.set(id, p);
  }
  return p;
}

/* small thumbnail: background + ink */
export function paintThumb(canvas, board, strokes) {
  const r = Math.min(2, window.devicePixelRatio || 1), w = Math.round(84 * r), h = Math.round(w * 9 / 16);
  if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
  const ctx = canvas.getContext('2d');
  drawBg(ctx, board.bg, w, h);
  drawInk(ctx, strokes, w, h, {dark:bgInfo(board.bg).dark});
}

export function loadBoards(sid) {
  try { const a = JSON.parse(localStorage.getItem(LS_BOARDS(sid))); return Array.isArray(a) ? a.filter(b => b && b.id) : []; } catch { return []; }
}
export function saveBoards(sid, list) {
  try { localStorage.setItem(LS_BOARDS(sid), JSON.stringify(list.map(({id, bg, at, seq}) => ({id, bg, at, seq})))); } catch {}
}
/* v1.1: the first new board of a session follows the presenter theme; after that, the last background picked
   in this session (sessionStorage, keyed by sid). Changing the theme resets it. */
const SS_BOARD_BG = sid => `cast.boardBg.${sid}`;
export function defaultBg(sid) {
  let v = null; try { v = sessionStorage.getItem(SS_BOARD_BG(sid)); } catch {}
  if (BOARD_BGS.some(b => b.id === v)) return v;
  const t = document.documentElement.dataset.theme;
  return BOARD_BGS.some(b => b.id === t) ? t : 'charcoal';
}
export function rememberBg(sid, id) { try { sessionStorage.setItem(SS_BOARD_BG(sid), id); } catch {} }
export function resetBg(sid) { try { sessionStorage.removeItem(SS_BOARD_BG(sid)); } catch {} }
export const newBoardId = () => 'b' + Array.from(crypto.getRandomValues(new Uint8Array(8)), x => (x % 36).toString(36)).join('');
