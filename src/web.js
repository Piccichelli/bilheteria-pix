// Peças comuns das rotas: sessão, avisos, limite de tentativas e proteção de formulários.
import { config } from './config.js';
import { sign, unsign } from './crypto.js';
import { UserError } from './util.js';

const LOOPBACK = /^(::1|(::ffff:)?127\.0\.0\.1)$/;
const FORWARDED = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'cf-connecting-ip', 'cf-ray'];
/** Só quem está neste computador. Pelo túnel, todos chegam por 127.0.0.1, mas com endereço ou cabeçalhos de fora. */
export const local = (req) => !config.production && LOOPBACK.test(req.socket.remoteAddress) && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '') && !FORWARDED.some((h) => h in req.headers);
export const cookie = (req, name) => {
  const found = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return found && decodeURIComponent(found.slice(name.length + 1));
};
export const setCookie = (res, name, value, hours) => res.cookie(name, value, { httpOnly: true, sameSite: 'lax', secure: config.production || res.req.secure, path: '/', maxAge: hours * 3600e3 });

export const flash = (res, kind, text) => setCookie(res, 'aviso', sign({ kind, text }, 0.05), 0.05);
export function readFlash(req, res) {
  const f = unsign(cookie(req, 'aviso'));
  if (cookie(req, 'aviso')) res.clearCookie('aviso', { path: '/' });
  return f;
}

const hits = new Map();
setInterval(() => { for (const [k, v] of hits) if (v.until < Date.now()) hits.delete(k); }, 60e3).unref();
export function limit(key, max, minutes) {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || h.until < now) hits.set(key, h = { n: 0, until: now + minutes * 60e3 });
  if (++h.n > max) throw new UserError(`Muitas tentativas. Espere ${Math.ceil((h.until - now) / 60e3)} min e tente de novo.`);
}
export const forgive = (key) => hits.delete(key);

/** Recusa formulários enviados a partir de outros sites. */
export function sameOrigin(req, res, next) {
  if (req.method !== 'POST' || req.path.startsWith('/webhooks/')) return next();
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  let ok = !site || ['same-origin', 'none'].includes(site);
  if (origin) { try { ok = ok && new URL(origin).host === req.headers.host; } catch { ok = false; } }
  if (!ok) return res.status(403).send('Envio recusado.');
  next();
}
export function headers(req, res, next) {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  });
  if (config.production) res.set('Strict-Transport-Security', 'max-age=31536000');
  if (!/^\/(assets|img)\//.test(req.path)) res.set('Cache-Control', 'no-store');
  next();
}
