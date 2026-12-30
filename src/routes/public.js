import { Router } from 'express';
import QRCode from 'qrcode';
import { config } from '../config.js';
import { cpfHash, sign, unsign, same } from '../crypto.js';
import { db, settings } from '../db.js';
import { mailReady } from '../mail.js';
import { simulated } from '../payments/simulated.js';
import * as sales from '../sales.js';
import { UserError, dateShort, maskCpf } from '../util.js';
import { cookie, flash, forgive, limit, local, readFlash, setCookie } from '../web.js';
import * as view from '../views/public.js';

export const isAdmin = (req) => req.admin === true;
const svg = (text) => QRCode.toString(text, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
const notFound = (res) => res.status(404).send(view.message('Página não encontrada', 'Confira se o link está completo.'));
export const router = Router();

router.get('/', async (req, res) => res.send(view.home(await db.all("SELECT * FROM events WHERE status = 'published' AND sales_end > ? ORDER BY starts_at", [Date.now()]))));
router.get('/img/:id', async (req, res) => {
  const e = await db.get('SELECT image FROM events WHERE id = ?', [req.params.id]);
  if (!e?.image) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=604800').type('jpeg').send(Buffer.from(e.image, 'base64'));
});

// ---- Compra ----
async function showEvent(req, res, extra = {}) {
  const event = await db.get('SELECT * FROM events WHERE slug = ?', [req.params.slug]);
  if (!event || (event.status === 'draft' && !isAdmin(req))) return notFound(res);
  res.send(view.eventPage({ event, types: await sales.catalog(event), open: sales.salesOpen(event), conf: await settings(), preview: event.status === 'draft', ...extra }));
}
router.get('/e/:slug', (req, res) => showEvent(req, res));
router.post('/e/:slug/comprar', async (req, res) => {
  try {
    limit(`buy:${req.ip}`, 30, 10);
    const event = await db.get('SELECT id FROM events WHERE slug = ?', [req.params.slug]);
    if (!event) return notFound(res);
    const order = await sales.createOrder(event.id, req.body);
    res.redirect(303, `/pedido/${order.token}`);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    res.status(400);
    await showEvent(req, res, { error: e.message, values: req.body });
  }
});
router.post('/e/:slug/cupom', async (req, res) => {
  limit(`coupon:${req.ip}`, 30, 10);
  const event = await db.get("SELECT * FROM events WHERE slug = ? AND status <> 'draft'", [req.params.slug]);
  if (!event) throw new UserError('Festa não encontrada.');
  res.json({ amount: await sales.quote(event, req.body.type, req.body.coupon) });
});

// ---- Pedido ----
const orderBy = (token) => db.get('SELECT * FROM orders WHERE token = ?', [token]);
router.get('/pedido/:token', async (req, res) => {
  const order = await orderBy(req.params.token);
  if (!order) return notFound(res);
  const ticket = await db.get('SELECT * FROM tickets WHERE order_id = ?', [order.id]);
  res.send(view.orderPage({
    order, ticket, event: await sales.getEvent(order.event_id), type: await db.get('SELECT * FROM ticket_types WHERE id = ?', [order.type_id]),
    transferred: ticket && await db.get('SELECT 1 FROM transfers WHERE ticket_id = ?', [ticket.id]),
    qr: order.status === 'pending' && await svg(order.pix_code || 'aguarde'), conf: await settings(),
    simulated: local(req) && order.provider === 'simulated', flash: readFlash(req, res),
  }));
});
router.get('/pedido/:token/status', async (req, res) => {
  let order = await orderBy(req.params.token);
  if (!order) return res.sendStatus(404);
  if (order.status === 'pending' && order.checked_at < Date.now() - 8000) {
    await sales.verifyPayment(order.id).catch((e) => console.error('Conferência:', e.message));
    order = await orderBy(req.params.token);
  }
  res.json({ status: order.status });
});
if (!config.production) {
  router.post('/pedido/:token/simular', async (req, res) => {
    const order = await orderBy(req.params.token);
    if (order?.provider !== 'simulated' || !local(req)) return notFound(res);
    await simulated.pay(order.provider_id);
    await sales.verifyPayment(order.id); // mesmo caminho de um pagamento real
    res.redirect(303, `/pedido/${order.token}`);
  });
}
// O aviso não é prova de nada: serve só para consultarmos o Mercado Pago na hora.
router.post('/webhooks/mercadopago', async (req, res) => {
  const id = String(req.query['data.id'] || req.body?.data?.id || req.query.id || '');
  const order = id && await db.get("SELECT id FROM orders WHERE provider = 'mercadopago' AND provider_id = ?", [id]);
  if (order) await sales.verifyPayment(order.id);
  res.sendStatus(200);
});

// ---- Ingresso ----
async function showTicket(req, res, extra = {}) {
  const ticket = await db.get('SELECT * FROM tickets WHERE token = ?', [req.params.token]);
  if (!ticket) {
    const old = await db.get('SELECT 1 FROM transfers WHERE old_token = ?', [req.params.token]);
    return old ? res.status(410).send(view.message('Ingresso transferido', 'Este ingresso foi passado para outra pessoa e este link não vale mais.')) : notFound(res);
  }
  res.send(view.ticketPage({
    ticket, event: await sales.getEvent(ticket.event_id), type: await db.get('SELECT * FROM ticket_types WHERE id = ?', [ticket.type_id]),
    order: await db.get('SELECT * FROM orders WHERE id = ?', [ticket.order_id]),
    transferred: await db.get('SELECT 1 FROM transfers WHERE ticket_id = ?', [ticket.id]),
    mail: mailReady(), qr: await svg(ticket.code), conf: await settings(), flash: readFlash(req, res), ...extra,
  }));
}
router.get('/ingresso/:token', (req, res) => showTicket(req, res));
router.get('/ingresso/:token/qr.png', async (req, res) => {
  const t = await db.get("SELECT code FROM tickets WHERE token = ? AND status = 'valid'", [req.params.token]);
  if (!t) return notFound(res);
  res.type('png').send(await QRCode.toBuffer(t.code, { width: 800, margin: 4 }));
});
router.post('/ingresso/:token/transferir', async (req, res) => {
  try {
    limit(`transfer:${req.ip}`, 20, 10);
    await sales.transferTicket(req.params.token, req.body);
    res.send(view.message('Ingresso transferido', `O código antigo não vale mais. ${mailReady() ? 'A outra pessoa vai receber o novo ingresso por e-mail.' : 'A outra pessoa deve pedir o novo ingresso à organização.'}`));
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    res.status(400);
    await showTicket(req, res, { error: e.message, values: req.body });
  }
});
router.post('/ingresso/:token/devolucao', async (req, res) => {
  await sales.requestRefund(req.params.token);
  flash(res, 'ok', 'Pedido de devolução enviado para a organização.');
  res.redirect(303, `/ingresso/${req.params.token}`);
});

// ---- Porta ----
const doorEvent = async (req) => db.get('SELECT * FROM events WHERE door_token = ?', [req.params.door]);
const pinMark = (e) => cpfHash(`porta:${e.id}:${e.door_pin}`).slice(0, 24);
const hasDoor = (req, e) => { const s = unsign(cookie(req, `porta_${e.id}`)); return Boolean(s && same(s.pin, pinMark(e))); };
router.get('/porta/:door', async (req, res) => {
  const event = await doorEvent(req);
  if (!event) return notFound(res);
  res.send(view.doorPage({ event, inside: hasDoor(req, event) }));
});
router.post('/porta/:door/pin', async (req, res) => {
  const event = await doorEvent(req);
  if (!event) return notFound(res);
  const key = `pin:${event.id}:${req.ip}`;
  try {
    limit(`pin:${event.id}`, 100, 60);
    limit(key, 8, 10);
    if (!same(String(req.body.pin ?? '').trim(), event.door_pin)) throw new UserError('PIN incorreto.');
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return res.status(400).send(view.doorPage({ event, inside: false, error: e.message }));
  }
  forgive(key);
  setCookie(res, `porta_${event.id}`, sign({ pin: pinMark(event) }, 24), 24);
  res.redirect(303, `/porta/${event.door_token}`);
});
const card = (t) => ({
  id: t.id, name: t.name, type: t.type_name, note: t.door_note, cpf: maskCpf(sales.readCpf(t)),
  state: t.status !== 'valid' ? 'cancelled' : t.checked_in_at ? 'used' : 'ok', usedAt: t.checked_in_at && dateShort(t.checked_in_at),
});
router.post('/porta/:door/:action', async (req, res) => {
  const event = await doorEvent(req);
  if (!event || !hasDoor(req, event)) return res.status(401).json({ error: 'Sessão encerrada. Recarregue a página e digite o PIN.' });
  const { action } = req.params;
  const out = {};
  if (action === 'ler') {
    const r = await sales.findAtDoor(event.id, req.body.code);
    Object.assign(out, r.ticket ? { tickets: [card(r.ticket)] } : { problem: r.problem });
  } else if (action === 'buscar') out.tickets = (await sales.searchAtDoor(event.id, req.body.q)).map(card);
  else if (action === 'entrar') {
    const r = await sales.checkIn(event.id, String(req.body.id));
    if (!r.ticket) out.problem = 'Ingresso não encontrado.';
    else Object.assign(out, { done: r.ok, tickets: [card(r.ticket)] });
  } else if (action !== 'contagem') return res.sendStatus(404);
  res.json({ ...out, count: await sales.doorCount(event.id) });
});
