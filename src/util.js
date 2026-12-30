const TZ = 'America/Sao_Paulo';

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s));
export const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const render = (v) => {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
};
/** Template que escapa tudo por padrão. */
export const html = (parts, ...values) => new Raw(parts.reduce((out, p, i) => out + p + (i < values.length ? render(values[i]) : ''), ''));

export class UserError extends Error {}

export const money = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
export const moneyInput = (cents) => (cents / 100).toFixed(2).replace('.', ',');
export function parseMoney(text) {
  let s = String(text ?? '').replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) throw new UserError('Valor inválido. Use o formato 30,00.');
  return Math.round(Number(s) * 100);
}
export function parseInteger(text, label, { min = 1, max = 100000 } = {}) {
  const n = Number(String(text ?? '').trim());
  if (!Number.isInteger(n) || n < min || n > max) throw new UserError(`${label}: informe um número inteiro entre ${min} e ${max}.`);
  return n;
}

export const digits = (s) => String(s ?? '').replace(/\D/g, '');
export function validCpf(value) {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const check = (n) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    return ((sum * 10) % 11) % 10;
  };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}
export const formatCpf = (d) => (d ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '');
/** Mostra só o miolo do CPF: basta para conferir com o documento. */
export const maskCpf = (d) => (d ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : 'não informado');
export const formatPhone = (d) => (d ? d.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3') : '');

export function personFrom(body, { cpfRequired = true } = {}) {
  const name = String(body.name ?? '').replace(/\s+/g, ' ').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  let phone = digits(body.phone);
  if (phone.length > 11 && phone.startsWith('55')) phone = phone.slice(2);
  const cpf = digits(body.cpf);
  if (name.length < 5 || name.length > 100 || !name.includes(' ')) throw new UserError('Informe nome e sobrenome, como no documento.');
  if (cpfRequired || cpf) if (!validCpf(cpf)) throw new UserError('Esse CPF não é válido. Confira os números.');
  if (cpfRequired || phone) if (!/^[1-9]{2}\d{8,9}$/.test(phone)) throw new UserError('Informe o WhatsApp com DDD, como (11) 91234-5678.');
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(email) || email.length > 150) throw new UserError('Esse e-mail não parece válido.');
  return { name, email, phone, cpf };
}

const fmt = (opts) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...opts });
const longDate = fmt({ weekday: 'long', day: 'numeric', month: 'long' });
const time = fmt({ hour: '2-digit', minute: '2-digit' });
const short = fmt({ day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
export const dateLong = (ms) => longDate.format(ms);
export const dateTime = (ms) => time.format(ms).replace(':', 'h');
export const dateShort = (ms) => short.format(ms).replace(',', '');
export function parseLocal(text, label = 'Data') {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(text ?? ''))) throw new UserError(`${label}: informe data e hora.`);
  const ms = Date.parse(`${text}:00-03:00`);
  if (Number.isNaN(ms)) throw new UserError(`${label}: data inválida.`);
  return ms;
}
export const toLocalInput = (ms) => (ms ? new Date(ms - 3 * 3600e3).toISOString().slice(0, 16) : '');

export const slugify = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'festa';

/** Preto ou branco, o que contrastar mais com a cor escolhida. */
export function inkFor(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (l + 0.05) / 0.0575 >= 1.05 / (l + 0.05) ? '#141414' : '#ffffff';
}
