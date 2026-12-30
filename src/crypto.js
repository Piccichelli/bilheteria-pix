import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

const key = (purpose) => Buffer.from(hkdfSync('sha256', config.secret, 'bilheteria-pix', purpose, 32));
const cpfKey = key('cpf-encryption');
const hashKey = key('cpf-lookup');
const signKey = key('sessions');

export function encrypt(text) {
  if (!text) return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cpfKey, iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(blob) {
  if (!blob) return '';
  const b = Buffer.from(blob, 'base64');
  const d = createDecipheriv('aes-256-gcm', cpfKey, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
/** Impressão do CPF para achar repetidos sem descriptografar. */
export const cpfHash = (cpf) => (cpf ? createHmac('sha256', hashKey).update(cpf).digest('hex') : null);

export const token = () => randomBytes(18).toString('base64url');
export const newId = () => randomBytes(10).toString('hex');
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // sem 0, 1, I e O, que se confundem
export function ticketCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export const newPin = () => String(randomInt(1000000)).padStart(6, '0');

export const same = (a, b) => {
  const x = createHmac('sha256', signKey).update(String(a)).digest();
  const y = createHmac('sha256', signKey).update(String(b)).digest();
  return timingSafeEqual(x, y);
};
export function hashPassword(p) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(p, salt, 32).toString('hex')}`;
}
export function checkPassword(p, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(p, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
}

export function sign(data, hours) {
  const body = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + hours * 3600e3 })).toString('base64url');
  return `${body}.${createHmac('sha256', signKey).update(body).digest('base64url')}`;
}
export function unsign(value) {
  const [body, mac] = String(value ?? '').split('.');
  if (!body || !mac || !same(mac, createHmac('sha256', signKey).update(body).digest('base64url'))) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString());
  return data.exp > Date.now() ? data : null;
}
