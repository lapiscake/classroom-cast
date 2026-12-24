/* Images from the computer (drop, paste, file picker) → the same JPEG the phone makes.
   Ported from capture/image.js: decode → long edge ≤ LONG_EDGE → JPEG (retry lower quality, shrink as last resort).
   Transparency is flattened onto white. Re-encoding strips EXIF. */
import {LONG_EDGE, JPEG_Q, JPEG_Q_RETRY, RETRY_ABOVE, MAX_PHOTO_BYTES} from '../shared/proto.js';

const toBlob = (c, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode failed')), 'image/jpeg', q));

async function decode(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, {imageOrientation:'from-image'}); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);   // fallback (older Safari / HEIC): <img> applies EXIF orientation itself
  try { const img = new Image(); img.decoding = 'async'; img.src = url; await img.decode(); return img; }
  finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
}

/** File/Blob → {blob, w, h} JPEG. Throws if the file can't be decoded. */
export async function fileToJpeg(file) {
  const src = await decode(file);
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  if (!w || !h) throw new Error('not an image');
  const s = Math.min(1, LONG_EDGE / Math.max(w, h));
  let c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);   // transparent PNG / GIF → white
  ctx.drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  return canvasToJpeg(c);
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

export const isImageFile = f => !!f && (/^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/i.test(f.name || ''));
