import { Router } from 'express';
import { config, saveEnv } from '../config.js';
import { checkPassword, cpfHash, hashPassword, newId, newPin, same, sign, token, unsign } from '../crypto.js';
import { db, insert, setSetting, settings } from '../db.js';
import { flushMail, mailReady, mailTicket, sendTest } from '../mail.js';
import { autoProvider } from '../payments/index.js';
import { checkToken } from '../payments/mercadopago.js';
import * as sales from '../sales.js';
import { startTunnel, stopTunnel, tunnel } from '../tunnel.js';
import { UserError, dateShort, digits, maskCpf, parseInteger, parseLocal, parseMoney, slugify, toLocalInput } from '../util.js';
import { cookie, flash, forgive, limit, local, readFlash, setCookie } from '../web.js';
import * as view from '../views/admin.js';

const secretMark = async () => {
  const source = config.adminPassword || (await settings()).admin_password;
  return source ? cpfHash(`painel:${source}`).slice(0, 32) : null;
};
/** Descobre, em todas as páginas, se quem acessa é o organizador. */
export async function identify(req, res, next) {
  const s = unsign(cookie(req, 'painel'));
  const mark = s && await secretMark();
  req.admin = Boolean(mark && s.painel && same(s.painel, mark));
  next();
}
export const router = Router();
const enter = async (res) => { setCookie(res, 'painel', sign({ painel: await secretMark() }, 72), 72); res.redirect(303, '/admin'); };

router.post('/criar-senha', async (req, res) => {
  if (await secretMark() || !local(req)) return res.sendStatus(403);
  const p = String(req.body.password ?? '');
  if (p.length < 10) return res.status(400).send(view.login({ setup: true, error: 'Use pelo menos 10 caracteres.' }));
  await setSetting('admin_password', hashPassword(p));
  await enter(res);
});
router.post('/entrar', async (req, res) => {
  const key = `login:${req.ip}`;
  try {
    limit(key, 8, 15);
    const p = String(req.body.password ?? '');
    const stored = (await settings()).admin_password;
    if (!(config.adminPassword ? same(p, config.adminPassword) : stored && checkPassword(p, stored))) throw new UserError('Senha incorreta.');
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return res.status(400).send(view.login({ error: e.message }));
  }
  forgive(key);
  await enter(res);
});
router.use(async (req, res, next) => {
  if (req.admin) return next();
  const setup = !await secretMark();
  if (setup && !local(req)) return res.status(403).send('Crie a senha no computador onde o app está rodando.');
  if (req.method !== 'GET') return res.redirect(303, '/admin');
  res.status(401).send(view.login({ setup }));
});
router.post('/sair', (req, res) => { res.clearCookie('painel', { path: '/' }); res.redirect(303, '/admin'); });

router.get('/', async (req, res) => {
  const list = await db.all(`SELECT e.*, (SELECT COUNT(*) FROM orders o WHERE o.event_id = e.id AND o.status = 'paid') sold,
    (SELECT COALESCE(SUM(amount), 0) FROM orders o WHERE o.event_id = e.id AND o.status = 'paid') revenue FROM events e ORDER BY e.starts_at DESC`);
  const warnings = [];
  if (autoProvider() === 'simulated') warnings.push('Modo de teste: os pagamentos são simulados e nenhum dinheiro é movimentado.');
  if (!autoProvider()) warnings.push('O Mercado Pago ainda não foi configurado. Festas com pagamento automático não conseguem vender.');
  if (config.exposed && !mailReady()) warnings.push('O envio de e-mail não está configurado. Os compradores só verão o ingresso na tela.');
  const stuck = await db.get("SELECT COUNT(*) n, MAX(error) error FROM emails WHERE status = 'failed' OR (status = 'queued' AND attempts > 0)");
  if (mailReady() && stuck.n) warnings.push(`E-mails que não saíram: ${stuck.n}. Motivo: ${stuck.error}`);
  const conf = await settings();
  const steps = !config.production && { payment: Boolean(config.mpToken || conf.pix_key), mail: mailReady(), event: list.length > 0, link: config.fixedUrl || tunnel().step === 'on' };
  res.send(view.events({ list, warnings, steps, link: !config.production && !config.fixedUrl && tunnel(), here: local(req), flash: readFlash(req, res) }));
});
router.get('/config', async (req, res) => res.send(view.settingsPage({ conf: await settings(), mailReady: mailReady(), here: local(req), flash: readFlash(req, res) })));
router.post('/config', async (req, res) => {
  const contact = digits(req.body.contact).replace(/^55(?=\d{10,11}$)/, '');
  if (contact && !/^\d{10,11}$/.test(contact)) throw new UserError('Informe o WhatsApp com DDD.');
  const key = String(req.body.pix_key ?? '').trim();
  if (key && !/^(\+55\d{10,11}|\d{11}|\d{14}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[^\s@]+@[^\s@]+\.[^\s@]+)$/i.test(key)) throw new UserError('Essa chave Pix não está em um formato conhecido.');
  if (key && !String(req.body.pix_name ?? '').trim()) throw new UserError('Informe o nome do titular da chave Pix.');
  for (const [k, v] of Object.entries({ contact, pix_key: key, pix_name: req.body.pix_name, pix_city: req.body.pix_city })) await setSetting(k, String(v ?? '').trim());
  flash(res, 'ok', 'Configurações salvas.');
  res.redirect(303, '/admin/config');
});

/** Chaves e link só mudam no próprio computador: nem quem descobrir a senha consegue pela internet. */
const onlyHere = (path, fn) => router.post(path, async (req, res) => {
  if (!local(req)) throw new UserError('Isso só pode ser mudado no computador onde a bilheteria está aberta.');
  await fn(req, res);
});
onlyHere('/config/pagamento', async (req, res) => {
  const token = String(req.body.token ?? '').trim();
  await checkToken(token);
  saveEnv({ MP_ACCESS_TOKEN: token });
  config.mpToken = token;
  flash(res, 'ok', 'Mercado Pago conectado. A partir de agora, o Pix é de verdade.');
  res.redirect(303, '/admin/config');
});
onlyHere('/config/email', async (req, res) => {
  const key = String(req.body.key ?? '').trim() || config.brevoKey;
  const from = String(req.body.from ?? '').trim();
  const name = String(req.body.from_name ?? '').replace(/["\\<>\r\n]/g, '').trim().slice(0, 60) || 'Bilheteria';
  if (/^xsmtpsib-/.test(key)) throw new UserError('Essa é a chave de SMTP. No Brevo, use a aba "Chaves de API". A certa começa com xkeysib-.');
  if (!/^xkeysib-[\w-]{20,}$/.test(key)) throw new UserError('Isso não parece a chave de API do Brevo. Ela começa com xkeysib-.');
  if (!/^[^\s@"\\]+@[^\s@"\\]+\.[^\s@"\\]+$/.test(from)) throw new UserError('Informe o e-mail remetente que você confirmou no Brevo.');
  saveEnv({ BREVO_API_KEY: key, MAIL_FROM: from, MAIL_FROM_NAME: name });
  Object.assign(config, { brevoKey: key, mailFrom: from, mailFromName: name });
  flash(res, 'ok', 'E-mail salvo. Envie um teste para conferir.');
  res.redirect(303, '/admin/config');
});
onlyHere('/link', async (req, res) => {
  if (config.fixedUrl) throw new UserError('Este app já usa um endereço fixo.');
  if (req.body.on) startTunnel(); else stopTunnel();
  res.redirect(303, '/admin');
});
router.post('/config/email-teste', async (req, res) => {
  const to = String(req.body.to ?? '').trim();
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(to)) throw new UserError('Informe um e-mail válido para o teste.');
  if (!mailReady()) throw new UserError('Preencha BREVO_API_KEY e MAIL_FROM antes de testar.');
  limit('mail-test', 10, 10);
  try { await sendTest(to); } catch (e) { throw new UserError(`O e-mail não saiu. ${e.message}`); }
  flash(res, 'ok', 'O Brevo aceitou o e-mail. Confira a caixa de entrada e o spam.');
  res.redirect(303, '/admin/config');
});

// ---- Festas ----
function eventFrom(b) {
  const text = (v, label, max) => { const s = String(v ?? '').trim(); if (!s) throw new UserError(`${label}: preencha este campo.`); return s.slice(0, max); };
  const starts = parseLocal(b.starts_at, 'Início');
  const row = {
    name: text(b.name, 'Nome da festa', 80), description: String(b.description ?? '').trim().slice(0, 2000), venue: text(b.venue, 'Local', 100),
    address: String(b.address ?? '').trim().slice(0, 200), starts_at: starts, sales_end: b.sales_end ? parseLocal(b.sales_end, 'Vendas até') : starts,
    transfer_until: b.transfer_until ? parseLocal(b.transfer_until, 'Troca de nome até') : null, capacity: parseInteger(b.capacity, 'Capacidade'),
    color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#ff5a36', pay_mode: b.pay_mode === 'manual' ? 'manual' : 'auto',
  };
  if (b.image) {
    const img = Buffer.from(String(b.image).replace(/^data:image\/jpeg;base64,/, ''), 'base64');
    if (img.length > 1.5e6 || img[0] !== 0xff || img[1] !== 0xd8) throw new UserError('Não foi possível usar essa imagem. Tente outra em JPG ou PNG.');
    row.image = img.toString('base64');
    row.image_v = Date.now();
  } else if (b.remove_image) Object.assign(row, { image: null, image_v: 0 });
  return row;
}
const lotFrom = (b) => ({ name: String(b.name || '1º lote').trim().slice(0, 60), price: parseMoney(b.price), quantity: parseInteger(b.quantity, 'Quantidade'), ends_at: b.ends_at ? parseLocal(b.ends_at, 'Vende até') : null });
const typeName = (v) => { const s = String(v ?? '').trim().slice(0, 60); if (!s) throw new UserError('Dê um nome ao tipo de ingresso.'); return s; };
async function addType(q, eventId, name, note, lot) {
  const id = newId();
  await insert(q, 'ticket_types', { id, event_id: eventId, name, door_note: String(note ?? '').trim().slice(0, 120), created_at: Date.now() });
  await insert(q, 'lots', { id: newId(), type_id: id, ...lot, created_at: Date.now() });
}
router.get('/festas/nova', (req, res) => res.send(view.newEvent({})));
router.post('/festas', async (req, res) => {
  try {
    const row = eventFrom(req.body);
    const lot = lotFrom({ price: req.body.price, quantity: req.body.quantity });
    const name = typeName(req.body.type_name);
    const id = newId();
    await db.tx(async (q) => {
      let slug = slugify(row.name);
      if (await q.get('SELECT 1 FROM events WHERE slug = ?', [slug])) slug += `-${id.slice(0, 5)}`;
      await insert(q, 'events', { id, slug, ...row, door_token: token(), door_pin: newPin(), created_at: Date.now() });
      await addType(q, id, name, '', lot);
    });
    flash(res, 'ok', 'Festa criada como rascunho. Confira a página e publique quando estiver pronta.');
    res.redirect(303, `/admin/festas/${id}`);
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    res.status(400).send(view.newEvent({ values: req.body, error: e.message }));
  }
});

const orderSelect = `SELECT o.*, ty.name type_name, l.name lot_name, c.code coupon, t.id ticket_id, t.token ticket_token, t.code, t.name holder, t.email holder_email,
  t.phone holder_phone, t.cpf_enc holder_cpf, t.cpf_hash holder_hash, t.checked_in_at,
  (SELECT m.status FROM emails m WHERE m.event_id = o.event_id AND m.recipient = COALESCE(t.email, o.email) ORDER BY m.created_at DESC LIMIT 1) mail
  FROM orders o JOIN ticket_types ty ON ty.id = o.type_id LEFT JOIN lots l ON l.id = o.lot_id LEFT JOIN coupons c ON c.id = o.coupon_id LEFT JOIN tickets t ON t.order_id = o.id`;
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

router.param('id', async (req, res, next, id) => {
  req.event = await sales.getEvent(id);
  if (!req.event) return res.status(404).send('Festa não encontrada.');
  next();
});
router.get('/festas/:id', async (req, res) => {
  const event = req.event;
  const tab = ['vendas', 'ingressos', 'cupons', 'cortesias', 'porta', 'dados'].includes(req.query.aba) ? req.query.aba : '';
  const stats = await db.get(`SELECT COALESCE(SUM(CASE WHEN status = 'paid' THEN amount END), 0) revenue, COUNT(CASE WHEN status = 'paid' THEN 1 END) sold,
    COUNT(CASE WHEN status = 'pending' THEN 1 END) pending FROM orders WHERE event_id = ?`, [event.id]);
  stats.inside = (await sales.doorCount(event.id)).inside;
  const data = { event, tab, stats, mail: mailReady(), onlyHere: !config.exposed, preparing: config.exposed && !config.baseUrl.startsWith('https://'), flash: readFlash(req, res), url: `${config.baseUrl}/e/${event.slug}`, doorUrl: `${config.baseUrl}/porta/${event.door_token}` };
  if (tab === '') data.todo = await db.all(`${orderSelect} WHERE o.event_id = ? AND (o.status = 'review' OR (o.status = 'pending' AND o.provider = 'manual') OR (o.status = 'paid' AND o.refund_requested_at IS NOT NULL)) ORDER BY o.created_at`, [event.id]);
  if (tab === 'vendas') {
    data.q = String(req.query.q ?? '').trim();
    data.filter = ['todos', 'refunded'].includes(req.query.f) ? req.query.f : 'ativos';
    let rows = await db.all(`${orderSelect} WHERE o.event_id = ? ORDER BY o.created_at DESC`, [event.id]);
    if (data.filter === 'ativos') rows = rows.filter((o) => ['pending', 'paid', 'review'].includes(o.status));
    if (data.filter === 'refunded') rows = rows.filter((o) => o.status === 'refunded');
    if (data.q) {
      const hash = digits(data.q).length === 11 ? cpfHash(digits(data.q)) : '-';
      rows = rows.filter((o) => [o.name, o.holder, o.email, o.holder_email, o.code].some((v) => fold(v).includes(fold(data.q))) || o.cpf_hash === hash || o.holder_hash === hash);
    }
    data.orders = rows;
  }
  if (['ingressos', 'cortesias'].includes(tab)) data.types = await sales.catalog(event);
  if (tab === 'cupons') data.coupons = await db.all(`SELECT c.*, (SELECT COUNT(*) FROM orders o WHERE o.coupon_id = c.id AND o.status IN ('pending', 'paid')) used,
    (SELECT COALESCE(SUM(amount), 0) FROM orders o WHERE o.coupon_id = c.id AND o.status = 'paid') revenue FROM coupons c WHERE c.event_id = ? ORDER BY c.code`, [event.id]);
  if (tab === 'cortesias') data.courtesies = await db.all(`${orderSelect} WHERE o.event_id = ? AND o.provider = 'free' AND o.lot_id IS NULL ORDER BY o.created_at DESC`, [event.id]);
  if (tab === 'dados') data.values = { ...event, starts_at: toLocalInput(event.starts_at), sales_end: toLocalInput(event.sales_end), transfer_until: toLocalInput(event.transfer_until) };
  res.send(view.event(data));
});
/** Ação do painel: executa, avisa e volta para a aba. */
const action = (path, tab, text, fn) => router.post(`/festas/:id/${path}`, async (req, res) => {
  await fn(req);
  flash(res, 'ok', text);
  res.redirect(303, `/admin/festas/${req.event.id}?aba=${tab ?? (/[?&]aba=(\w+)/.exec(req.headers.referer || '')?.[1] || '')}`);
});
action('dados', 'dados', 'Dados salvos.', async (req) => {
  const row = eventFrom(req.body);
  await db.run(`UPDATE events SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(row), req.event.id]);
});
action('status', '', 'Situação das vendas atualizada.', async (req) => {
  const status = req.body.status === 'published' ? 'published' : 'closed';
  if (status === 'published') {
    if (req.event.sales_end < Date.now()) throw new UserError('O prazo de vendas já passou. Ajuste em Dados da festa.');
    if (req.event.pay_mode === 'manual' && !(await settings()).pix_key) throw new UserError('Cadastre sua chave Pix em Configurações antes de publicar.');
    if (req.event.pay_mode === 'auto' && !autoProvider()) throw new UserError('Configure o Mercado Pago antes de publicar.');
  }
  await db.run('UPDATE events SET status = ? WHERE id = ?', [status, req.event.id]);
});
action('pin', 'porta', 'PIN trocado.', (req) => db.run('UPDATE events SET door_pin = ? WHERE id = ?', [newPin(), req.event.id]));

const ownType = (req) => db.get('SELECT * FROM ticket_types WHERE id = ? AND event_id = ?', [req.params.type, req.event.id]).then((t) => t || Promise.reject(new UserError('Tipo não encontrado.')));
const ownLot = (req) => db.get('SELECT l.* FROM lots l JOIN ticket_types t ON t.id = l.type_id WHERE l.id = ? AND t.event_id = ?', [req.params.lot, req.event.id]).then((l) => l || Promise.reject(new UserError('Lote não encontrado.')));
action('tipos', 'ingressos', 'Tipo criado.', async (req) => { const lot = lotFrom({ price: req.body.price, quantity: req.body.quantity }); const name = typeName(req.body.name); await db.tx((q) => addType(q, req.event.id, name, req.body.door_note, lot)); });
action('tipos/:type', 'ingressos', 'Tipo salvo.', async (req) => { const t = await ownType(req); await db.run('UPDATE ticket_types SET name = ?, door_note = ? WHERE id = ?', [typeName(req.body.name), String(req.body.door_note ?? '').trim().slice(0, 120), t.id]); });
action('tipos/:type/excluir', 'ingressos', 'Tipo excluído.', async (req) => {
  const t = await ownType(req);
  await db.tx(async (q) => {
    if (await q.get('SELECT 1 FROM orders WHERE type_id = ?', [t.id])) throw new UserError('Esse tipo já tem pedidos e não pode ser excluído. Para parar de vender, encerre o prazo dos lotes.');
    await q.run('DELETE FROM lots WHERE type_id = ?', [t.id]);
    await q.run('DELETE FROM ticket_types WHERE id = ?', [t.id]);
  });
});
action('tipos/:type/lotes', 'ingressos', 'Lote adicionado.', async (req) => { const t = await ownType(req); await insert(db, 'lots', { id: newId(), type_id: t.id, ...lotFrom(req.body), created_at: Date.now() }); });
action('lotes/:lot', 'ingressos', 'Lote salvo.', async (req) => { const l = await ownLot(req); const n = lotFrom(req.body); await db.run('UPDATE lots SET name = ?, price = ?, quantity = ?, ends_at = ? WHERE id = ?', [n.name, n.price, n.quantity, n.ends_at, l.id]); });
action('lotes/:lot/excluir', 'ingressos', 'Lote excluído.', async (req) => {
  const l = await ownLot(req);
  await db.tx(async (q) => {
    if (await q.get('SELECT 1 FROM orders WHERE lot_id = ?', [l.id])) throw new UserError('Esse lote já tem pedidos e não pode ser excluído.');
    await q.run('DELETE FROM lots WHERE id = ?', [l.id]);
  });
});
action('cupons', 'cupons', 'Cupom criado.', async (req) => {
  const code = String(req.body.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{3,20}$/.test(code)) throw new UserError('O código deve ter de 3 a 20 letras ou números.');
  if (await db.get('SELECT 1 FROM coupons WHERE event_id = ? AND code = ?', [req.event.id, code])) throw new UserError('Já existe um cupom com esse código.');
  const kind = req.body.kind === 'fixed' ? 'fixed' : 'percent';
  await insert(db, 'coupons', { id: newId(), event_id: req.event.id, code, kind, value: kind === 'percent' ? parseInteger(req.body.value, 'Desconto', { max: 100 }) : parseMoney(req.body.value), max_uses: req.body.max_uses ? parseInteger(req.body.max_uses, 'Limite de usos') : null });
});
action('cupons/:coupon/alternar', 'cupons', 'Cupom atualizado.', (req) => db.run('UPDATE coupons SET active = 1 - active WHERE id = ? AND event_id = ?', [req.params.coupon, req.event.id]));
action('cortesias', 'cortesias', 'Cortesia emitida.', (req) => sales.issueCourtesy(req.event.id, req.body));

const ownOrder = (req) => db.get('SELECT * FROM orders WHERE id = ? AND event_id = ?', [req.params.order, req.event.id]).then((o) => o || Promise.reject(new UserError('Pedido não encontrado.')));
action('pedidos/:order/aprovar', undefined, 'Ingresso liberado.', async (req) => sales.approveOrder((await ownOrder(req)).id));
action('pedidos/:order/recusar', undefined, 'Pedido cancelado.', async (req) => sales.rejectManual((await ownOrder(req)).id));
action('pedidos/:order/devolver', undefined, 'Pedido devolvido e ingresso cancelado.', async (req) => sales.refundOrder((await ownOrder(req)).id));
action('pedidos/:order/reenviar', undefined, 'E-mail colocado na fila de envio.', async (req) => {
  const o = await ownOrder(req);
  const t = await db.get("SELECT * FROM tickets WHERE order_id = ? AND status = 'valid'", [o.id]);
  if (!t) throw new UserError('Esse pedido não tem ingresso válido.');
  await mailTicket(db, req.event, t);
  await flushMail();
});
action('pedidos/:order/desfazer-entrada', undefined, 'Entrada desfeita.', async (req) => db.run('UPDATE tickets SET checked_in_at = NULL WHERE order_id = ?', [(await ownOrder(req)).id]));

router.get('/festas/:id/lista.csv', async (req, res) => {
  const rows = await db.all("SELECT t.*, ty.name type_name FROM tickets t JOIN ticket_types ty ON ty.id = t.type_id WHERE t.event_id = ? AND t.status = 'valid' ORDER BY t.name COLLATE NOCASE", [req.event.id]);
  const cell = (v) => `"${String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
  const lines = [['Nome', 'Tipo', 'CPF parcial', 'Código', 'Entrada'], ...rows.map((t) => [t.name, t.type_name, t.cpf_enc ? maskCpf(sales.readCpf(t)).replace(/^\*/, 'x') : '', t.code, t.checked_in_at ? dateShort(t.checked_in_at) : ''])];
  res.type('csv').set('Content-Disposition', `attachment; filename="lista-${req.event.slug}.csv"`).send(`\ufeff${lines.map((l) => l.map(cell).join(';')).join('\r\n')}`);
});
