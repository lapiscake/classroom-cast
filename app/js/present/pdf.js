/* PDF → one JPEG per page, on this computer (a PDF picked here is never uploaded).
   pdf.js (legacy build, for older iPads) is loaded only when a PDF is picked; build.sh copies it to PDF_BASE.
   useWasm:false uses its plain-JS image decoders, so the CSP needs no 'wasm-unsafe-eval'. */
import {LONG_EDGE} from '../shared/proto.js';
import {canvasToJpeg} from '../shared/image.js';

export const PDF_MAX_PAGES = 50;
export const isPdfFile = f => !!f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''));

let lib;
async function pdfjs() {
  if (!lib) lib = import(PDF_BASE + 'pdf.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = PDF_BASE + 'pdf.worker.min.mjs'; return m; }, e => { lib = null; throw e; });
  return lib;
}

/** File → {pages, render(n) → {blob, w, h}, close()}. Throws; e.name === 'PasswordException' for locked files. */
export async function openPdf(file) {
  const {getDocument} = await pdfjs();
  const task = getDocument({data:new Uint8Array(await file.arrayBuffer()), cMapUrl:PDF_BASE + 'cmaps/', cMapPacked:true,
    standardFontDataUrl:PDF_BASE + 'standard_fonts/', wasmUrl:PDF_BASE + 'wasm/', useWasm:false,
    enableHWA:true});   // graphics card: a design PDF with 1,256 gradient masks took 30 s per page without it, 2.5 s with it
  let doc; try { doc = await task.promise; } catch (e) { task.destroy(); throw e; }
  const canvas = document.createElement('canvas');   // one canvas for all pages (iPad memory)
  return {
    pages:doc.numPages,
    async render(n) {
      const page = await doc.getPage(n), base = page.getViewport({scale:1});
      const viewport = page.getViewport({scale:LONG_EDGE / Math.max(base.width, base.height)});
      canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height));
      await page.render({canvas, viewport, intent:'print'}).promise;   // 'display' waits for animation frames: it stalls when the window is covered or in the background
      page.cleanup();
      return canvasToJpeg(canvas);
    },
    close() { canvas.width = canvas.height = 0; task.destroy(); },
  };
}

/** "1-10, 14" → [1..10, 14]; null if unreadable or out of 1..total. */
export function parsePages(text, total) {
  const set = new Set();
  for (const part of String(text).split(/[,，]/)) {
    if (!part.trim()) continue;
    const m = part.match(/^\s*(\d+)\s*(?:[-–~]\s*(\d+)\s*)?$/); if (!m) return null;
    const a = +m[1], b = +(m[2] || m[1]);
    if (a < 1 || b < a || b > total) return null;
    for (let i = a; i <= b; i++) set.add(i);
  }
  return set.size ? [...set].sort((a, b) => a - b) : null;
}
