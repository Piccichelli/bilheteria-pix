// Regras da bilheteria. Toda decisão sobre vaga, pagamento e ingresso passa por aqui.
import { config } from './config.js';
import { cpfHash, decrypt, encrypt, newId, ticketCode, token } from './crypto.js';
import { db, insert, settings } from './db.js';
import { flushMail, mailRefunded, mailTicket, mailTransferred } from './mail.js';
import { autoProvider, provider } from './payments/index.js';
import { staticPix } from './pix.js';
import { UserError, money, personFrom } from './util.js';

const HOLDS = "status IN ('pending', 'paid')"; // pedidos que ocupam vaga
const sendSoon = () => { flushMail().catch((e) => console.error('E-mail:', e.message)); };

export const getEvent = (id, q = db) => q.get('SELECT * FROM events WHERE id = ?', [id]);
const count = async (q, sql, args) => Number((await q.get(sql, args)).n);
const eventUsed = (q, eventId) => count(q, `SELECT COUNT(*) n FROM orders WHERE event_id = ? AND ${HOLDS}`, [eventId]);

/** Tipos com seus lotes; `current` é o lote à venda agora (o primeiro aberto e com vaga). */
export async function catalog(event, q = db, now = Date.now()) {
  const types = await q.all('SELECT * FROM ticket_types WHERE event_id = ? ORDER BY created_at, rowid', [event.id]);
  const lots = await q.all(`SELECT l.*, (SELECT COUNT(*) FROM orders o WHERE o.lot_id = l.id AND o.${HOLDS}) used
    FROM lots l JOIN ticket_types t ON t.id = l.type_id WHERE t.event_id = ? ORDER BY l.created_at, l.rowid`, [event.id]);
  const room = Math.max(0, event.capacity - await eventUsed(q, event.id));
  return types.map((t) => {
    const mine = lots.filter((l) => l.type_id === t.id);
    const current = room > 0 && mine.find((l) => l.used < l.quantity && (!l.ends_at || l.ends_at > now));
    return { ...t, lots: mine, current: current || null, left: current ? Math.min(room, current.quantity - current.used) : 0 };
  });
}
export const salesOpen = (event, now = Date.now()) => event.status === 'published' && event.sales_end > now;

async function assertCpfFree(q, eventId, hash, { exceptOrder = '', exceptTicket = '' } = {}) {
  if (!hash) return;
  if (await q.get("SELECT 1 FROM tickets WHERE event_id = ? AND cpf_hash = ? AND status = 'valid' AND id <> ?", [eventId, hash, exceptTicket])) {
    throw new UserError('Já existe um ingresso para esse CPF nesta festa. O limite é um por pessoa.');
  }
  if (await q.get("SELECT 1 FROM orders WHERE event_id = ? AND cpf_hash = ? AND status = 'pending' AND id <> ?", [eventId, hash, exceptOrder])) {
    throw new UserError('Já existe um pedido em aberto para esse CPF. Conclua o pagamento dele ou espere o prazo terminar.');
  }
}

async function findCoupon(q, eventId, code) {
  const clean = String(code ?? '').trim().toUpperCase();
  if (!clean) return null;
  const c = await q.get('SELECT * FROM coupons WHERE event_id = ? AND code = ? AND active = 1', [eventId, clean]);
  if (!c) throw new UserError('Cupom não encontrado para esta festa.');
  if (c.max_uses !== null && await count(q, `SELECT COUNT(*) n FROM orders WHERE coupon_id = ? AND ${HOLDS}`, [c.id]) >= c.max_uses) throw new UserError('Esse cupom já foi todo usado.');
  return c;
}
const discounted = (price, c) => (!c ? price : Math.max(0, c.kind === 'percent' ? Math.round(price * (100 - c.value) / 100) : price - c.value));
export async function quote(event, typeId, code) {
  const type = (await catalog(event)).find((t) => t.id === typeId);
  if (!type?.current) throw new UserError('Esse ingresso está esgotado.');
  const coupon = await findCoupon(db, event.id, code);
  return discounted(type.current.price, coupon);
}

async function issueTicket(q, event, order) {
  const ticket = {
    id: newId(), token: token(), code: ticketCode(), order_id: order.id, event_id: event.id, type_id: order.type_id,
    name: order.name, email: order.email, phone: order.phone, cpf_enc: order.cpf_enc, cpf_hash: order.cpf_hash, created_at: Date.now(),
  };
  await insert(q, 'tickets', ticket);
  await mailTicket(q, event, ticket);
  return ticket;
}
async function markPaid(q, event, order) {
  await q.run("UPDATE orders SET status = 'paid', paid_at = COALESCE(paid_at, ?), review_reason = NULL WHERE id = ?", [Date.now(), order.id]);
  return issueTicket(q, event, order);
}

export async function createOrder(eventId, body) {
  const person = personFrom(body);
  const now = Date.now();
  const conf = await settings();
  const { event, order } = await db.tx(async (q) => {
    const event = await getEvent(eventId, q);
    if (!event || !salesOpen(event, now)) throw new UserError('As vendas desta festa não estão abertas.');
    const type = (await catalog(event, q, now)).find((t) => t.id === body.type);
    if (!type) throw new UserError('Escolha um tipo de ingresso.');
    if (!type.current) throw new UserError('Esse ingresso acabou de esgotar.');
    if (type.current.id !== body.lot) throw new UserError(`O lote mudou enquanto você preenchia. O preço agora é ${money(type.current.price)}.`);
    const hash = cpfHash(person.cpf);
    await assertCpfFree(q, event.id, hash);
    const coupon = await findCoupon(q, event.id, body.coupon);
    let amount = discounted(type.current.price, coupon);
    let via = 'free';
    if (amount > 0) via = event.pay_mode === 'manual' ? 'manual' : autoProvider();
    if (!via || (via === 'manual' && !conf.pix_key)) throw new UserError('O pagamento desta festa ainda não foi configurado. Fale com a organização.');
    if (via === 'manual') {
      // Centavos diferentes em cada pedido, para reconhecer o Pix no extrato.
      const busy = new Set((await q.all("SELECT amount FROM orders WHERE provider = 'manual' AND status = 'pending'")).map((r) => r.amount));
      const cents = Array.from({ length: 99 }, (_, i) => i + 1).find((c) => !busy.has(amount + c));
      if (!cents) throw new UserError('Há muitos pedidos esperando confirmação. Tente de novo em alguns minutos.');
      amount += cents;
    }
    const order = {
      id: newId(), token: token(), event_id: event.id, type_id: type.id, lot_id: type.current.id, coupon_id: coupon?.id ?? null,
      name: person.name, email: person.email, phone: person.phone, cpf_enc: encrypt(person.cpf), cpf_hash: hash, amount,
      status: 'pending', provider: via, created_at: now,
      expires_at: now + (via === 'manual' ? Math.min(config.manualHoldHours * 3600e3, Math.max(event.sales_end - now, 3600e3)) : config.holdMinutes * 60e3),
      pix_code: via === 'manual' ? staticPix({ key: conf.pix_key, name: conf.pix_name || '', city: conf.pix_city || '', amount, txid: 'INGRESSO' }) : null,
    };
    await insert(q, 'orders', order);
    if (via === 'free') await markPaid(q, event, order);
    return { event, order };
  });

  if (provider(order.provider)) {
    try {
      const charge = await provider(order.provider).create({ order, event, person });
      await db.run('UPDATE orders SET provider_id = ?, pix_code = ? WHERE id = ?', [charge.id, charge.pixCode, order.id]);
    } catch (e) {
      console.error(`Cobrança do pedido ${order.id}:`, e.message);
      await db.run("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'pending'", [order.id]);
      throw new UserError('Não conseguimos gerar o Pix agora. Nada foi cobrado; tente de novo em instantes.');
    }
  }
  sendSoon();
  return order;
}

/** Pergunta ao provedor se o Pix entrou. É a única forma de um pagamento automático virar ingresso. */
export async function verifyPayment(orderId) {
  const before = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  const p = before && provider(before.provider);
  if (!p || !before.provider_id) return;
  await db.run('UPDATE orders SET checked_at = ? WHERE id = ?', [Date.now(), orderId]);
  const pay = await p.get(before.provider_id);
  await db.tx(async (q) => {
    const order = await q.get('SELECT * FROM orders WHERE id = ?', [orderId]);
    const event = await getEvent(order.event_id, q);
    const review = (reason) => q.run("UPDATE orders SET status = 'review', review_reason = ?, paid_at = COALESCE(paid_at, ?) WHERE id = ?", [reason, Date.now(), order.id]);
    if (['refunded', 'charged_back'].includes(pay.status)) {
      if (order.status === 'refunded') await q.run("UPDATE orders SET refund_state = 'done' WHERE id = ?", [order.id]);
      else await cancelPaid(q, event, order, 'done');
      return;
    }
    if (pay.status === 'approved') {
      if (!['pending', 'expired', 'cancelled'].includes(order.status)) return; // aviso repetido
      if (pay.id !== order.provider_id || pay.reference !== order.id || pay.currency !== 'BRL') return void await review('O pagamento não corresponde a este pedido.');
      if (pay.amount !== order.amount) return void await review(`O valor pago foi ${money(pay.amount)}, mas o pedido era de ${money(order.amount)}.`);
      if (order.status !== 'pending') return void await review('O Pix entrou depois do prazo da reserva.');
      await markPaid(q, event, order);
      return;
    }
    if (['cancelled', 'rejected'].includes(pay.status) && order.status === 'pending') {
      await q.run("UPDATE orders SET status = 'expired' WHERE id = ?", [order.id]);
    }
  });
  sendSoon();
}

/** Encerra uma reserva vencida, mas só depois de garantir que o Pix não entrou. */
export async function expireOrder(order) {
  const p = provider(order.provider);
  if (p && order.provider_id) {
    await verifyPayment(order.id);
    const now = await db.get('SELECT status FROM orders WHERE id = ?', [order.id]);
    if (now.status !== 'pending') return;
    await p.cancel(order.provider_id); // se falhar (pagou agora), fica pendente e tentamos de novo
  }
  await db.run("UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'pending'", [order.id]);
}

/** Taxa zero: aprovar após ver o extrato. Também libera pagamentos que ficaram em análise. */
export async function approveOrder(orderId) {
  await db.tx(async (q) => {
    const order = await q.get('SELECT * FROM orders WHERE id = ?', [orderId]);
    const manual = order?.provider === 'manual' && ['pending', 'expired'].includes(order.status);
    if (!manual && order?.status !== 'review') throw new UserError('Esse pedido não está esperando aprovação.');
    const event = await getEvent(order.event_id, q);
    if (order.status !== 'pending') {
      if (await eventUsed(q, event.id) >= event.capacity) throw new UserError('A festa está lotada. Aumente a capacidade ou devolva o pagamento.');
      await assertCpfFree(q, event.id, order.cpf_hash, { exceptOrder: order.id });
    }
    await markPaid(q, event, order);
  });
  sendSoon();
}
export async function rejectManual(orderId) {
  if (!await db.run("UPDATE orders SET status = 'cancelled' WHERE id = ? AND provider = 'manual' AND status = 'pending'", [orderId])) throw new UserError('Esse pedido não está mais aguardando.');
}

async function cancelPaid(q, event, order, state) {
  await q.run("UPDATE orders SET status = 'refunded', refunded_at = ?, refund_state = ?, refund_requested_at = NULL, review_reason = NULL WHERE id = ?", [Date.now(), state, order.id]);
  await q.run("UPDATE tickets SET status = 'cancelled' WHERE order_id = ?", [order.id]);
  await mailRefunded(q, event, order);
}
export async function refundOrder(orderId) {
  const order = await db.get('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order || !['paid', 'review'].includes(order.status)) throw new UserError('Esse pedido não tem pagamento para devolver.');
  let state = 'done';
  const p = provider(order.provider);
  if (p) {
    try { state = await p.refund(order.provider_id); } catch (e) {
      console.error(`Devolução do pedido ${order.id}:`, e.message);
      throw new UserError('O Mercado Pago não aceitou a devolução agora. O ingresso continua válido. Confira o saldo da conta e tente de novo.');
    }
  } else if (!['manual', 'free'].includes(order.provider)) throw new UserError('Este pagamento não pode ser devolvido por aqui.');
  await db.tx(async (q) => {
    const now = await q.get('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (now.status !== 'refunded') await cancelPaid(q, await getEvent(order.event_id, q), now, state);
  });
  sendSoon();
}

export async function requestRefund(ticketToken) {
  const t = await db.get("SELECT * FROM tickets WHERE token = ? AND status = 'valid' AND checked_in_at IS NULL", [ticketToken]);
  if (!t || await db.get('SELECT 1 FROM transfers WHERE ticket_id = ?', [t.id])) throw new UserError('Só quem pagou o ingresso pode pedir a devolução.');
  await db.run("UPDATE orders SET refund_requested_at = COALESCE(refund_requested_at, ?) WHERE id = ? AND status = 'paid'", [Date.now(), t.order_id]);
}

export async function transferTicket(ticketToken, body) {
  const person = personFrom(body);
  const fresh = await db.tx(async (q) => {
    const t = await q.get('SELECT * FROM tickets WHERE token = ?', [ticketToken]);
    if (!t || t.status !== 'valid') throw new UserError('Esse ingresso não está válido.');
    if (t.checked_in_at) throw new UserError('Esse ingresso já foi usado na entrada.');
    const event = await getEvent(t.event_id, q);
    if (!event.transfer_until || event.transfer_until < Date.now()) throw new UserError('O prazo para trocar o nome terminou.');
    const order = await q.get('SELECT refund_requested_at FROM orders WHERE id = ?', [t.order_id]);
    if (order.refund_requested_at) throw new UserError('Há um pedido de devolução em aberto para este ingresso.');
    const hash = cpfHash(person.cpf);
    if (hash === t.cpf_hash) throw new UserError('Esse já é o CPF do ingresso.');
    await assertCpfFree(q, event.id, hash, { exceptTicket: t.id });
    const next = { ...t, ...person, token: token(), code: ticketCode() };
    await insert(q, 'transfers', { id: newId(), ticket_id: t.id, old_token: t.token, old_code: t.code, from_name: t.name, to_name: person.name, created_at: Date.now() });
    await q.run('UPDATE tickets SET token = ?, code = ?, name = ?, email = ?, phone = ?, cpf_enc = ?, cpf_hash = ? WHERE id = ?',
      [next.token, next.code, person.name, person.email, person.phone, encrypt(person.cpf), hash, t.id]);
    await mailTicket(q, event, next);
    await mailTransferred(q, event, t.email, person.name);
    return next;
  });
  sendSoon();
  return fresh;
}

export async function issueCourtesy(eventId, body) {
  const person = personFrom(body, { cpfRequired: false });
  await db.tx(async (q) => {
    const event = await getEvent(eventId, q);
    const type = await q.get('SELECT id FROM ticket_types WHERE id = ? AND event_id = ?', [body.type, eventId]);
    if (!type) throw new UserError('Escolha o tipo da cortesia.');
    if (await eventUsed(q, eventId) >= event.capacity) throw new UserError('A festa está lotada. Aumente a capacidade para emitir cortesias.');
    const hash = cpfHash(person.cpf);
    await assertCpfFree(q, eventId, hash);
    const order = {
      id: newId(), token: token(), event_id: eventId, type_id: type.id, name: person.name, email: person.email, phone: person.phone,
      cpf_enc: encrypt(person.cpf), cpf_hash: hash, amount: 0, status: 'pending', provider: 'free', created_at: Date.now(),
    };
    await insert(q, 'orders', order);
    await markPaid(q, event, order);
  });
  sendSoon();
}

// ---- Porta ----
const doorSelect = 'SELECT t.*, ty.name type_name, ty.door_note FROM tickets t JOIN ticket_types ty ON ty.id = t.type_id';
export async function findAtDoor(eventId, input) {
  const code = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(.{4})(.{4})$/, '$1-$2');
  const t = await db.get(`${doorSelect} WHERE t.event_id = ? AND t.code = ?`, [eventId, code]);
  if (t) return { ticket: t };
  const old = await db.get('SELECT tr.to_name FROM transfers tr JOIN tickets t ON t.id = tr.ticket_id WHERE tr.old_code = ? AND t.event_id = ?', [code, eventId]);
  return { problem: old ? `Código antigo. O ingresso foi passado para ${old.to_name}.` : 'Código não encontrado nesta festa.' };
}
export async function searchAtDoor(eventId, text) {
  const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = fold(String(text ?? '')).split(/\s+/).filter(Boolean);
  if (words.join('').length < 3) return [];
  const rows = await db.all(`${doorSelect} WHERE t.event_id = ? ORDER BY t.name`, [eventId]);
  return rows.filter((r) => words.every((w) => fold(r.name).includes(w))).slice(0, 15);
}
/** Marca a entrada uma única vez, mesmo com dois celulares lendo juntos. */
export async function checkIn(eventId, ticketId) {
  const ok = await db.run("UPDATE tickets SET checked_in_at = ? WHERE id = ? AND event_id = ? AND status = 'valid' AND checked_in_at IS NULL", [Date.now(), ticketId, eventId]);
  return { ok: ok === 1, ticket: await db.get(`${doorSelect} WHERE t.id = ? AND t.event_id = ?`, [ticketId, eventId]) };
}
export const doorCount = (eventId) => db.get("SELECT COUNT(*) total, COUNT(checked_in_at) inside FROM tickets WHERE event_id = ? AND status = 'valid'", [eventId]);

// ---- Rotina de fundo ----
export async function sweep(now = Date.now()) {
  const attempt = async (what, fn) => { try { await fn(); } catch (e) { console.error(`${what}:`, e.message); } };
  for (const o of await db.all("SELECT * FROM orders WHERE status = 'pending' AND expires_at < ?", [now])) await attempt(`Encerrar pedido ${o.id}`, () => expireOrder(o));
  for (const o of await db.all("SELECT id FROM orders WHERE provider_id IS NOT NULL AND checked_at < ? AND (status = 'pending' OR refund_state = 'processing')", [now - 60e3])) await attempt(`Conferir pedido ${o.id}`, () => verifyPayment(o.id));
  for (const e of await db.all('SELECT id FROM events WHERE purged_at IS NULL AND starts_at < ?', [now - config.purgeDays * 864e5])) {
    await db.tx(async (q) => {
      for (const table of ['orders', 'tickets']) await q.run(`UPDATE ${table} SET cpf_enc = NULL, cpf_hash = NULL WHERE event_id = ?`, [e.id]);
      await q.run('DELETE FROM emails WHERE event_id = ?', [e.id]);
      await q.run('UPDATE events SET purged_at = ? WHERE id = ?', [now, e.id]);
    });
  }
  await flushMail();
}
export const readCpf = (row) => decrypt(row.cpf_enc);
