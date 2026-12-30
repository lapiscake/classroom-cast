/* Small helpers shared by the Worker and the Durable Objects. */
export const enc = new TextEncoder();
export const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const sha256 = async s => b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const sha256hex = async s => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
export const sameStr = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
export const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
export const randomKey = () => b64u(crypto.getRandomValues(new Uint8Array(32)));        // 43 chars
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => '0123456789abcdefghjkmnpqrstvwxyz'[b & 31]).join('');   // 12 chars
export const ID_RE = /^[0-9a-z]{12}$/;
export const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
export const OWNER_RE = /^[0-9a-f]{32}$/;
export const SESSION_TTL_MS = 4 * 3600e3;
export const ttl = env => Number(env.QA_TTL_MS) > 0 ? Number(env.QA_TTL_MS) : SESSION_TTL_MS;
export const ownerKeyOf = async email => (await sha256hex(String(email).toLowerCase())).slice(0, 32);

/* Reads a small JSON body (null if missing, too big or not an object). */
export async function readJson(req, max = 4096) {
  const cl = req.headers.get('Content-Length');
  if (cl !== null && Number(cl) > max) return null;
  let t; try { t = await req.text(); } catch { return null; }
  if (t.length > max) return null;
  try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}
