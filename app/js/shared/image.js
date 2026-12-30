/* A picture from the phone's library or from the computer (picker, drop, paste) → the JPEG that Cast stores:
   decode → long edge ≤ LONG_EDGE → JPEG (retry at lower quality, shrink as a last resort).
   Transparency becomes white. Re-encoding strips EXIF. */
import {LONG_EDGE, JPEG_Q, JPEG_Q_RETRY, RETRY_ABOVE, MAX_PHOTO_BYTES} from './proto.js';

const toBlob = (c, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode failed')), 'image/jpeg', q));

async function decode(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, {imageOrientation:'from-image'}); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);   // fallback (older Safari / HEIC): <img> applies EXIF orientation itself
  try { const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode(); return img; }
  finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
}

/** File/Blob → canvas scaled to LONG_EDGE. Throws if the file can't be decoded. */
export async function fileToCanvas(file) {
  const src = await decode(file);
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  if (!w || !h) throw new Error('not an image');
  const s = Math.min(1, LONG_EDGE / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);   // transparent PNG / GIF → white
  ctx.drawImage(src, 0, 0, c.width, c.height);
  src.close?.();
  return c;
}

/** Canvas → {blob, w, h} JPEG within MAX_PHOTO_BYTES. */
export async function canvasToJpeg(c) {
  let blob = await toBlob(c, JPEG_Q);
  if (blob.size > RETRY_ABOVE) blob = await toBlob(c, JPEG_Q_RETRY);
  while (blob.size > MAX_PHOTO_BYTES && c.width > 400) {
    const n = document.createElement('canvas');
    n.width = Math.round(c.width * .8); n.height = Math.round(c.height * .8);
    n.getContext('2d').drawImage(c, 0, 0, n.width, n.height);
    c = n; blob = await toBlob(c, JPEG_Q_RETRY);
  }
  return {blob, w:c.width, h:c.height};
}

/** File/Blob → {blob, w, h} JPEG. */
export async function fileToJpeg(file) {
  const c = await fileToCanvas(file);
  try { return await canvasToJpeg(c); } finally { c.width = c.height = 0; }   // free its memory now
}

/** Small thumbnail for the phone's strip (object URL of a tiny JPEG). */
export async function thumbUrl(canvas, edge = 120) {
  const s = edge / Math.max(canvas.width, canvas.height), t = document.createElement('canvas');
  t.width = Math.max(1, Math.round(canvas.width * s)); t.height = Math.max(1, Math.round(canvas.height * s));
  t.getContext('2d').drawImage(canvas, 0, 0, t.width, t.height);
  return URL.createObjectURL(await toBlob(t, .6));
}

export const isImageFile = f => !!f && (/^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/i.test(f.name || ''));
