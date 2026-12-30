import QRCode from 'qrcode';
import { config } from './config.js';
import { db, insert } from './db.js';
import { newId } from './crypto.js';
import { dateLong, dateTime, html } from './util.js';

export const mailReady = () => Boolean(config.brevoKey && config.mailFrom);

const SITE = '{{site}}'; // trocado na hora do envio: no computador, o endereço muda
/** Entra na fila junto com a venda; o envio acontece em seguida, fora da transação. */
const enqueue = (q, eventId, to, subject, body, code = null) => insert(q, 'emails', {
  id: newId(), event_id: eventId, recipient: to, subject, body: String(body), ticket_code: code, next_at: Date.now(), created_at: Date.now(),
});
const layout = (event, content) => html`<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#141414;max-width:520px">
${content}<p style="color:#555;font-size:14px">${event.name}<br>${dateLong(event.starts_at)}, ${dateTime(event.starts_at)}<br>${event.venue}${event.address && `, ${event.address}`}</p></div>`;

export function mailTicket(q, event, ticket) {
  const link = `${SITE}/ingresso/${ticket.token}`;
  return enqueue(q, event.id, ticket.email, `Seu ingresso: ${event.name}`, layout(event, html`
<p>Oi, ${ticket.name.split(' ')[0]}. Seu ingresso está confirmado.</p>
<p><a href="${link}" style="display:inline-block;background:#141414;color:#fff;padding:12px 20px;text-decoration:none;border-radius:6px">Abrir ingresso</a></p>
<p>Código de entrada: <strong>${ticket.code}</strong>. O QR code está em anexo: guarde a imagem, porque ela vale na entrada mesmo se o link não abrir.</p>
<p>Leve um documento com foto. Não repasse este e-mail: quem tiver o código pode entrar no seu lugar.</p>`), ticket.code);
}
export const mailTransferred = (q, event, to, newName) => enqueue(q, event.id, to, `Ingresso transferido: ${event.name}`, layout(event, html`
<p>Seu ingresso foi passado para ${newName}. O código antigo não vale mais.</p><p>Se não foi você, fale com a organização.</p>`));
export const mailRefunded = (q, event, order) => enqueue(q, event.id, order.email, `Ingresso cancelado: ${event.name}`, layout(event, html`
<p>Seu ingresso foi cancelado${order.amount > 0 && ' e a devolução foi feita para a conta que pagou o Pix'}.</p>`));

async function deliver({ to, subject, body, code }) {
  const attachment = code && [{ name: 'ingresso.png', content: (await QRCode.toBuffer(code, { width: 800, margin: 4 })).toString('base64') }];
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': config.brevoKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sender: { name: config.mailFromName, email: config.mailFrom }, to: [{ email: to }], subject, htmlContent: body.replaceAll(SITE, config.baseUrl), ...(attachment && { attachment }) }),
    signal: AbortSignal.timeout(15000),
  });
  if (res.ok) return;
  const detail = await res.json().catch(() => ({}));
  throw new Error(`Brevo respondeu ${res.status}: ${String(detail.message || detail.code || 'sem detalhes').slice(0, 250)}`);
}
/** Envia na hora, sem fila, para o organizador ver o erro exato se algo estiver errado. */
export const sendTest = (to) => deliver({
  to, subject: 'Teste da sua bilheteria',
  body: String(html`<p style="font-family:Arial,sans-serif;font-size:16px">O envio de e-mail da sua bilheteria está funcionando. É assim que os compradores vão receber os ingressos.</p>`),
});

let sending = null;
/** Quem chamar durante um envio espera esse envio terminar. */
export const flushMail = () => (sending ??= sendQueue().finally(() => { sending = null; }));
async function sendQueue() {
  if (config.exposed && !config.baseUrl.startsWith('https://')) return; // o link público ainda está sendo criado
  const pending = await db.all("SELECT * FROM emails WHERE status = 'queued' AND next_at <= ? ORDER BY created_at LIMIT 20", [Date.now()]);
  for (const m of pending) {
    if (!mailReady()) {
      await db.run("UPDATE emails SET status = 'not_configured' WHERE id = ?", [m.id]);
      continue;
    }
    try {
      await deliver({ to: m.recipient, subject: m.subject, body: m.body, code: m.ticket_code });
      await db.run("UPDATE emails SET status = 'sent', error = NULL WHERE id = ?", [m.id]);
    } catch (e) {
      const attempts = m.attempts + 1;
      await db.run('UPDATE emails SET status = ?, attempts = ?, next_at = ?, error = ? WHERE id = ?',
        [attempts >= 6 ? 'failed' : 'queued', attempts, Date.now() + 60e3 * 2 ** attempts, String(e.message).slice(0, 300), m.id]);
    }
  }
}
