/* Save ZIP: original JPEGs + annotated PNGs (visible ink burned in, rotation applied; hidden notes and layers stay out). Built in the browser with fflate. */
import {zipSync} from 'fflate';
import {drawInk} from './ink.js';
import {bgImage, bgInfo} from './boards.js';

const pad = n => String(n).padStart(2, '0');
export function zipName(d = new Date()) { return `cast-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`; }

async function annotated(blob, strokes, rot, dark) {
  const bmp = await createImageBitmap(blob);
  const w = bmp.width, h = bmp.height, odd = rot % 180 !== 0;
  const c = document.createElement('canvas'); c.width = odd ? h : w; c.height = odd ? w : h;
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2); ctx.rotate(rot * Math.PI / 180); ctx.translate(-w / 2, -h / 2);
  ctx.drawImage(bmp, 0, 0); bmp.close && bmp.close();
  drawInk(ctx, strokes, w, h, {dark});
  const png = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('toBlob')), 'image/png'));
  c.width = c.height = 0;
  return new Uint8Array(await png.arrayBuffer());
}

/* '-maya-k' from 'Maya K.' (ASCII-safe, max 24 chars), '' when nothing usable */
export function safeName(n) {
  const s = String(n || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-+$/, '');
  return s ? '-' + s : '';
}

const visible = (store, id) => store.shown(id).filter(m => !m.h);

/* photos: Meta[] (reel only) in order in order; host: Host; store: InkStore; onProgress(done, total) */
export async function buildZip(photos, host, store, onProgress = () => {}) {
  const dir = zipName(), files = {};
  let i = 0;   // one running index in the presenter's order: 01-photo-maya.jpg, 02-board.png, 03-photo-leo-annotated.png
  for (const m of photos) {
    const n = pad(++i);
    if (m.board) {   // 1920×1080 background + ink
      const {blob} = await bgImage(m.bg);
      files[`${dir}/${n}-board.png`] = [await annotated(blob, visible(store, m.id), store.rotation(m.id), bgInfo(m.bg).dark), {level:0}];
    } else {
      const {blob} = await host.photo(m.id), base = `${dir}/${n}-photo${safeName(m.name)}`;
      files[`${base}.jpg`] = [new Uint8Array(await blob.arrayBuffer()), {level:0}];
      if (visible(store, m.id).length) files[`${base}-annotated.png`] = [await annotated(blob, visible(store, m.id), store.rotation(m.id), false), {level:0}];
    }
    onProgress(i, photos.length);
  }
  const data = zipSync(files);
  return {blob:new Blob([data], {type:'application/zip'}), name:dir + '.zip'};
}

export function download({blob, name}) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60e3);
}
