/* QR code as an inline SVG element (qrcode-generator, no style attributes → CSP-safe). */
import qrcode from 'qrcode-generator';

export function qrSvg(text, label) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  const wrap = document.createElement('div');
  wrap.innerHTML = q.createSvgTag({cellSize:4, margin:8, scalable:true});
  const svg = wrap.firstElementChild;
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label || 'QR code');
  svg.setAttribute('shape-rendering', 'crispEdges');
  return svg;
}
