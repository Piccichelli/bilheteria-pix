import { config } from '../config.js';
import { UserError } from '../util.js';

async function call(method, path, body, headers = {}) {
  const res = await fetch(`https://api.mercadopago.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.mpToken}`, 'Content-Type': 'application/json', ...headers },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Mercado Pago respondeu ${res.status}: ${data.message || data.error || 'sem detalhes'}`);
  return data;
}
const normalize = (p) => ({
  id: String(p.id), status: p.status, amount: Math.round(Number(p.transaction_amount) * 100),
  currency: p.currency_id, reference: p.external_reference,
});

/** Confere a credencial antes de guardar, para o erro aparecer na configuração e não na primeira venda. */
export async function checkToken(token) {
  if (/^TEST-/.test(token)) throw new UserError('Essa é a credencial de teste, que não recebe Pix. Use o Access Token de produção.');
  if (!/^APP_USR-[\w-]{20,}$/.test(token)) throw new UserError('Isso não parece o Access Token. Ele começa com APP_USR- e é a maior das chaves.');
  let res;
  try { res = await fetch('https://api.mercadopago.com/users/me', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) }); } catch { throw new UserError('Não consegui falar com o Mercado Pago. Confira a internet e tente de novo.'); }
  if ([401, 403].includes(res.status)) throw new UserError('O Mercado Pago não aceitou essa chave. Copie o Access Token de produção de novo.');
  if (!res.ok) throw new UserError('O Mercado Pago não respondeu agora. Tente de novo em instantes.');
  const me = await res.json();
  if (me.site_id !== 'MLB') throw new UserError('Essa conta do Mercado Pago não é do Brasil.');
  if (me.tags?.includes('test_user')) throw new UserError('Essa é uma conta de teste, que não recebe Pix.');
}

export const mercadopago = {
  name: 'mercadopago',
  async create({ order, event, person }) {
    const [first, ...rest] = person.name.split(' ');
    // O mínimo aceito é 30 min. O app cancela a cobrança antes disso, ao fim da reserva.
    const expires = new Date(Date.now() + (config.holdMinutes + 2) * 60e3 - 3 * 3600e3).toISOString().replace('Z', '-03:00');
    const p = await call('POST', '/v1/payments', {
      transaction_amount: order.amount / 100,
      description: `Ingresso ${event.name}`.slice(0, 200),
      payment_method_id: 'pix',
      external_reference: order.id,
      date_of_expiration: expires,
      ...(config.baseUrl.startsWith('https://') && { notification_url: `${config.baseUrl}/webhooks/mercadopago` }),
      payer: { email: person.email, first_name: first, last_name: rest.join(' '), identification: { type: 'CPF', number: person.cpf } },
    }, { 'X-Idempotency-Key': `pedido-${order.id}` });
    const pixCode = p.point_of_interaction?.transaction_data?.qr_code;
    if (!pixCode) throw new Error('O Mercado Pago não devolveu o código Pix.');
    return { id: String(p.id), pixCode };
  },
  get: async (id) => normalize(await call('GET', `/v1/payments/${encodeURIComponent(id)}`)),
  cancel: (id) => call('PUT', `/v1/payments/${encodeURIComponent(id)}`, { status: 'cancelled' }),
  async refund(id) {
    const r = await call('POST', `/v1/payments/${encodeURIComponent(id)}/refunds`, {}, {
      'X-Idempotency-Key': `devolucao-${id}`, 'X-Render-In-Process-Refunds': 'true',
    });
    if (['rejected', 'cancelled'].includes(r.status)) throw new Error('O Mercado Pago recusou a devolução.');
    return r.status === 'in_process' ? 'processing' : 'done';
  },
};
