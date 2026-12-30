import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bilheteria-'));
Object.assign(process.env, { NODE_ENV: 'test', BILHETERIA_DADOS: path.join(dir, 'dados'), APP_SECRET: 'x'.repeat(40), DATABASE_URL: pathToFileURL(path.join(dir, 't.db')).href, BASE_URL: 'http://localhost:3999' });
delete process.env.RENDER;
const { db, insert, migrate, setSetting } = await import('../src/db.js');
const { config, saveEnv } = await import('../src/config.js');
const sales = await import('../src/sales.js');
const { simulated } = await import('../src/payments/simulated.js');
const { staticPix, crc16 } = await import('../src/pix.js');
const { validCpf } = await import('../src/util.js');
const { app } = await import('../src/app.js');
const { newId } = await import('../src/crypto.js');
let server, base;

before(async () => { await migrate(); await new Promise((r) => { server = app.listen(0, r); }); base = `http://localhost:${server.address().port}`; });
after(() => { server.close(); db.close(); });

let seq = 100000000;
function cpf() {
  const d = String(seq++).split('').map(Number);
  for (const n of [9, 10]) d.push(((d.slice(0, n).reduce((s, x, i) => s + x * (n + 1 - i), 0) * 10) % 11) % 10);
  return d.join('');
}
const person = (extra = {}) => ({ name: 'Ana Souza', email: 'ana@example.com', phone: '11912345678', cpf: cpf(), ...extra });
async function party({ capacity = 100, lots = [[3000, 100]], ...extra } = {}) {
  const id = newId();
  await insert(db, 'events', { id, slug: id, name: 'Festa', venue: 'Casa', starts_at: Date.now() + 864e5, sales_end: Date.now() + 864e5, transfer_until: Date.now() + 36e5, capacity, color: '#ff5a36', pay_mode: 'auto', status: 'published', door_token: newId(), door_pin: '123456', created_at: Date.now(), ...extra });
  await insert(db, 'ticket_types', { id: `t${id}`, event_id: id, name: 'Pista', created_at: 1 });
  for (const [i, [price, quantity, ends_at = null]] of lots.entries()) await insert(db, 'lots', { id: `l${i}${id}`, type_id: `t${id}`, name: `${i + 1}º lote`, price, quantity, ends_at, created_at: i });
  return id;
}
const buy = (id, extra = {}, lot = 0) => sales.createOrder(id, { ...person(), type: `t${id}`, lot: `l${lot}${id}`, ...extra });
const order = (o) => db.get('SELECT * FROM orders WHERE id = ?', [o.id]);
const ticket = (o) => db.get('SELECT * FROM tickets WHERE order_id = ?', [o.id]);
const pay = async (o, amount) => { await simulated.pay((await order(o)).provider_id, amount); await sales.verifyPayment(o.id); };

test('CPF e código Pix', () => {
  assert.ok(validCpf('529.982.247-25')); assert.ok(!validCpf('529.982.247-24')); assert.ok(!validCpf('11111111111'));
  assert.equal(crc16('123456789'), '29B1'); // valor de referência do CRC-16/CCITT-FALSE
  const code = staticPix({ key: 'a@b.com', name: 'José Ávila', city: 'São Paulo', amount: 3001, txid: 'X1' });
  assert.match(code, /540530\.01/); assert.match(code, /5910Jose Avila/); assert.equal(crc16(code.slice(0, -4)), code.slice(-4));
});
test('ingresso só sai com pagamento aprovado, e avisos repetidos não duplicam', async () => {
  const o = await buy(await party());
  await sales.verifyPayment(o.id);
  assert.equal(await ticket(o), undefined);
  await Promise.all([pay(o), sales.verifyPayment(o.id), sales.verifyPayment(o.id)]);
  assert.equal((await order(o)).status, 'paid');
  assert.equal((await db.all('SELECT id FROM tickets WHERE order_id = ?', [o.id])).length, 1);
});
test('valor diferente vai para análise e pode ser devolvido', async () => {
  const o = await buy(await party());
  await pay(o, 100);
  assert.equal((await order(o)).status, 'review'); assert.equal(await ticket(o), undefined);
  await sales.refundOrder(o.id);
  assert.equal((await order(o)).status, 'refunded');
});
test('última vaga não é vendida duas vezes', async () => {
  const id = await party({ capacity: 1 });
  const r = await Promise.allSettled(Array.from({ length: 8 }, () => buy(id)));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
});
test('lote vira ao esgotar e ao vencer; preço antigo é recusado', async () => {
  const id = await party({ lots: [[3000, 1], [4000, 5, Date.now() - 1], [5000, 5]] });
  await buy(id);
  await assert.rejects(buy(id), /R\$ 50,00/);
  assert.equal((await buy(id, {}, 2)).amount, 5000);
});
test('um ingresso por CPF, mesmo em compras simultâneas', async () => {
  const id = await party(); const same = cpf();
  const r = await Promise.allSettled([1, 2, 3].map(() => buy(id, { cpf: same })));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  const o = r.find((x) => x.status === 'fulfilled').value;
  await pay(o);
  await assert.rejects(buy(id, { cpf: same }), /um por pessoa/);
});
test('CPF fica criptografado no banco e some depois do prazo', async () => {
  const id = await party(); const c = cpf(); const o = await buy(id, { cpf: c });
  await pay(o);
  const row = await order(o);
  assert.ok(!JSON.stringify(row).includes(c)); assert.equal(sales.readCpf(row), c);
  await db.run('UPDATE events SET starts_at = ? WHERE id = ?', [Date.now() - 31 * 864e5, id]);
  await sales.sweep();
  assert.equal((await order(o)).cpf_enc, null); assert.equal((await ticket(o)).cpf_hash, null);
});
test('reserva vencida libera a vaga; Pix pago a tempo é honrado; atrasado vai para análise', async () => {
  const id = await party({ capacity: 2 });
  const a = await buy(id); const b = await buy(id);
  await simulated.pay((await order(a)).provider_id); // pagou, mas o aviso não chegou
  await db.run('UPDATE orders SET expires_at = 1 WHERE event_id = ?', [id]);
  await sales.sweep();
  assert.equal((await order(a)).status, 'paid'); assert.equal((await order(b)).status, 'expired');
  await buy(id);
  await pay(b);
  assert.equal((await order(b)).status, 'review');
  await assert.rejects(sales.approveOrder(b.id), /lotada/);
  await db.run('UPDATE events SET capacity = 3 WHERE id = ?', [id]);
  await sales.approveOrder(b.id);
  assert.ok(await ticket(b));
});
test('cupom com limite, e desconto total sai grátis', async () => {
  const id = await party();
  await insert(db, 'coupons', { id: newId(), event_id: id, code: 'ANA10', kind: 'percent', value: 10, max_uses: 1 });
  await insert(db, 'coupons', { id: newId(), event_id: id, code: 'VIP', kind: 'fixed', value: 9999 });
  assert.equal((await buy(id, { coupon: 'ana10' })).amount, 2700);
  await assert.rejects(buy(id, { coupon: 'ANA10' }), /todo usado/);
  const free = await buy(id, { coupon: 'VIP' });
  assert.equal((await order(free)).status, 'paid'); assert.ok(await ticket(free));
});
test('taxa zero: centavos únicos e aprovação manual', async () => {
  await setSetting('pix_key', 'a@b.com');
  const id = await party({ pay_mode: 'manual' });
  const [a, b] = [await buy(id), await buy(id)];
  assert.notEqual(a.amount, b.amount);
  assert.equal(await ticket(a), undefined);
  await sales.approveOrder(a.id);
  assert.ok(await ticket(a));
  await assert.rejects(sales.approveOrder(a.id), /não está esperando/);
});
test('troca de nome invalida o código antigo', async () => {
  const id = await party(); const o = await buy(id); await pay(o);
  const old = await ticket(o);
  const next = await sales.transferTicket(old.token, person({ name: 'Bia Lima', email: 'bia@example.com' }));
  assert.notEqual(next.code, old.code);
  assert.match((await sales.findAtDoor(id, old.code)).problem, /Bia Lima/);
  assert.equal((await sales.findAtDoor(id, next.code.toLowerCase().replace('-', ''))).ticket.name, 'Bia Lima');
  await assert.rejects(sales.requestRefund(next.token), /Só quem pagou/);
  await assert.rejects(sales.transferTicket(old.token, person()), /não está válido/);
});
test('entrada vale uma vez, só na festa certa, e nunca após devolução', async () => {
  const id = await party(); const other = await party(); const o = await buy(id); await pay(o); const t = await ticket(o);
  assert.ok((await sales.findAtDoor(other, t.code)).problem);
  assert.equal((await sales.checkIn(other, t.id)).ok, false);
  const r = await Promise.all([sales.checkIn(id, t.id), sales.checkIn(id, t.id), sales.checkIn(id, t.id)]);
  assert.equal(r.filter((x) => x.ok).length, 1);
  const o2 = await buy(id); await pay(o2); await sales.refundOrder(o2.id);
  assert.equal((await sales.checkIn(id, (await ticket(o2)).id)).ok, false);
});
test('Mercado Pago: cobrança, confirmação por consulta e devolução', async () => {
  const real = globalThis.fetch; const calls = []; let remote;
  config.mpToken = 'TEST-token';
  globalThis.fetch = async (url, init = {}) => {
    if (!String(url).startsWith('https://api.mercadopago.com')) return real(url, init);
    const body = init.body && JSON.parse(init.body); calls.push({ url: String(url), method: init.method, body, headers: init.headers });
    if (String(url).endsWith('/refunds')) return Response.json({ status: 'in_process' }, { status: 201 });
    if (init.method === 'POST') { remote = { id: 777, status: 'pending', transaction_amount: String(body.transaction_amount), currency_id: 'BRL', external_reference: body.external_reference }; return Response.json({ ...remote, point_of_interaction: { transaction_data: { qr_code: '000201PIX' } } }, { status: 201 }); }
    return Response.json(remote);
  };
  try {
    const o = await buy(await party({ lots: [[3010, 5]] }));
    assert.equal((await order(o)).pix_code, '000201PIX');
    assert.equal(calls[0].body.transaction_amount, 30.1); assert.ok(calls[0].headers['X-Idempotency-Key']);
    const minutes = (Date.parse(calls[0].body.date_of_expiration) - Date.now()) / 60e3;
    assert.ok(minutes > 30 && minutes < 33);
    const hook = () => fetch(`${base}/webhooks/mercadopago?data.id=777&type=payment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"status":"approved"}' });
    assert.equal((await hook()).status, 200);
    assert.equal((await order(o)).status, 'pending', 'aviso forjado não libera ingresso');
    remote.status = 'approved';
    await hook(); await hook();
    assert.equal((await order(o)).status, 'paid');
    const n = calls.length;
    await fetch(`${base}/webhooks/mercadopago?data.id=999`, { method: 'POST' });
    assert.equal(calls.length, n, 'aviso desconhecido é ignorado');
    await sales.refundOrder(o.id);
    assert.equal((await order(o)).refund_state, 'processing'); assert.equal((await ticket(o)).status, 'cancelled');
    remote.status = 'refunded';
    await sales.verifyPayment(o.id);
    assert.equal((await order(o)).refund_state, 'done');
  } finally { globalThis.fetch = real; config.mpToken = ''; }
});
test('e-mail: envia o ingresso, tenta de novo se falhar e o teste mostra o erro', async () => {
  const { sendTest } = await import('../src/mail.js');
  const real = globalThis.fetch; const sent = []; let fail = true;
  Object.assign(config, { brevoKey: 'k', mailFrom: 'festa@example.com' });
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.brevo.com')) return real(url, init);
    if (fail) return Response.json({ code: 'unauthorized', message: 'Key not found' }, { status: 401 });
    sent.push(JSON.parse(init.body)); return Response.json({ messageId: '1' }, { status: 201 });
  };
  try {
    await assert.rejects(sendTest('eu@example.com'), /401: Key not found/);
    const o = await buy(await party(), { email: 'carla@example.com' }); await pay(o); await sales.sweep();
    const mail = () => db.get("SELECT * FROM emails WHERE recipient = 'carla@example.com'");
    assert.equal((await mail()).status, 'queued'); assert.equal((await mail()).attempts, 1);
    fail = false;
    await db.run("UPDATE emails SET next_at = 0 WHERE recipient = 'carla@example.com'");
    await sales.sweep();
    assert.equal((await mail()).status, 'sent');
    const t = await ticket(o); const m = sent.find((x) => x.to[0].email === 'carla@example.com');
    assert.ok(m.htmlContent.includes(t.code) && m.htmlContent.includes(`${config.baseUrl}/ingresso/${t.token}`));
    const png = Buffer.from(m.attachment[0].content, 'base64');
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    // Com o link público ainda sendo criado, o e-mail espera para não sair com um endereço que não abre.
    config.exposed = true;
    await db.run("UPDATE emails SET status = 'queued', next_at = 0 WHERE recipient = 'carla@example.com'");
    await sales.sweep(); assert.equal((await mail()).status, 'queued');
    config.baseUrl = 'https://festa.trycloudflare.com';
    await sales.sweep(); assert.equal((await mail()).status, 'sent');
    assert.ok(sent.at(-1).htmlContent.includes(`https://festa.trycloudflare.com/ingresso/${t.token}`));
  } finally { globalThis.fetch = real; Object.assign(config, { brevoKey: '', mailFrom: '', exposed: false, baseUrl: config.localUrl }); }
});
test('acesso: painel, porta e formulários de outros sites são barrados', async () => {
  const id = await party(); const e = await sales.getEvent(id);
  assert.equal((await fetch(`${base}/admin/festas/${id}`)).status, 401);
  assert.equal((await fetch(`${base}/admin/festas/${id}/lista.csv`)).status, 401);
  assert.equal((await fetch(`${base}/porta/${e.door_token}/buscar`, { method: 'POST' })).status, 401);
  assert.equal((await fetch(`${base}/e/${id}/comprar`, { method: 'POST', headers: { Origin: 'https://golpe.example' } })).status, 403);
  let last;
  for (let i = 0; i < 9; i++) last = await (await fetch(`${base}/porta/${e.door_token}/pin`, { method: 'POST', body: new URLSearchParams({ pin: '000000' }) })).text();
  assert.match(last, /Muitas tentativas/);
});
test('link público: quem vem de fora não cria senha, não muda chaves e não simula pagamento', async () => {
  const outside = [{ 'X-Forwarded-For': '203.0.113.9' }, { 'CF-Connecting-IP': '203.0.113.9' }, { 'CF-Ray': 'x' }, { 'X-Forwarded-Host': 'localhost' }];
  const post = (url, headers, body = {}) => fetch(base + url, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(body) });
  const o = await buy(await party()); const token = (await order(o)).token;
  for (const h of outside) {
    assert.equal((await post('/admin/criar-senha', h, { password: 'senha-do-invasor' })).status, 403);
    assert.equal((await fetch(`${base}/admin`, { headers: h })).status, 403);
    assert.equal((await post(`/pedido/${token}/simular`, h)).status, 404);
  }
  assert.equal((await order(o)).status, 'pending');
  assert.ok(!(await (await fetch(`${base}/pedido/${token}`, { headers: outside[0] })).text()).includes('/simular'));
  config.adminPassword = 'senha-de-teste';
  try {
    // Mesmo com a senha certa, chaves e link só mudam neste computador.
    const login = await post('/admin/entrar', { 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '203.0.113.9' }, { password: 'senha-de-teste' });
    assert.match(login.headers.get('set-cookie'), /; Secure/);
    const Cookie = login.headers.get('set-cookie').split(';')[0];
    for (const url of ['/admin/config/pagamento', '/admin/config/email', '/admin/link']) assert.equal((await post(url, { ...outside[0], Cookie }, { on: '1', token: 'x', key: 'x' })).status, 400);
    const page = await (await fetch(`${base}/admin/config`, { headers: { ...outside[0], Cookie } })).text();
    assert.ok(!page.includes('name="token"') && page.includes('name="contact"'));
    assert.ok((await (await fetch(`${base}/admin/config`, { headers: { Cookie } })).text()).includes('name="token"'));
  } finally { config.adminPassword = ''; }
  config.exposed = true;
  try { await assert.rejects(buy(await party()), /não foi configurado/); } finally { config.exposed = false; }
});
test('limite de tentativas conta cada visitante do link público, não o computador inteiro', async () => {
  const id = await party();
  const tryPin = async (ip) => (await fetch(`${base}/porta/${(await sales.getEvent(id)).door_token}/pin`, { method: 'POST', headers: { 'X-Forwarded-For': ip }, body: new URLSearchParams({ pin: '000000' }) })).text();
  let last; for (let i = 0; i < 9; i++) last = await tryPin(`10.0.0.${i}, 203.0.113.1`); // o começo da lista é inventado pelo visitante
  assert.match(last, /Muitas tentativas/); assert.match(await tryPin('203.0.113.2'), /PIN incorreto/);
});
test('configuração: guarda valores sem mexer no resto nem aceitar linhas extras', () => {
  const file = path.join(dir, 'dados', 'configuracao.env');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# aviso\r\nAPP_SECRET=abc\r\nMAIL_FROM_NAME=\r\n');
  saveEnv({ MAIL_FROM_NAME: 'Festa #1 da "Ana"\nAPP_SECRET=xyz', NOVA_CHAVE: 'a-b_c' });
  const v = parseEnv(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([v.APP_SECRET, v.MAIL_FROM_NAME, v.NOVA_CHAVE], ['abc', 'Festa #1 da AnaAPP_SECRET=xyz', 'a-b_c']);
  assert.match(fs.readFileSync(file, 'utf8'), /^# aviso/);
});
test('imagem da festa: fica ao salvar outros dados e some ao remover', async () => {
  config.adminPassword = 'senha-de-teste';
  try {
    const login = await fetch(`${base}/admin/entrar`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ password: 'senha-de-teste' }) });
    const Cookie = login.headers.get('set-cookie').split(';')[0];
    const id = await party();
    const save = (extra) => fetch(`${base}/admin/festas/${id}/dados`, { method: 'POST', redirect: 'manual', headers: { Cookie }, body: new URLSearchParams({ name: 'Festa', venue: 'Casa', starts_at: '2030-01-01T22:00', capacity: '10', color: '#ff5a36', pay_mode: 'auto', ...extra }) });
    const status = async () => (await fetch(`${base}/img/${id}`)).status;
    await save({ image: `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64')}` });
    assert.equal(await status(), 200);
    await save({}); assert.equal(await status(), 200);
    await save({ remove_image: '1' }); assert.equal(await status(), 404);
    assert.ok(!(await (await fetch(`${base}/e/${id}`)).text()).includes('/img/'));
  } finally { config.adminPassword = ''; }
});
test('scripts e estilos têm endereço próprio por versão', async () => {
  const page = await (await fetch(`${base}/e/${await party()}`)).text();
  const urls = page.match(/\/assets\/[^"]+/g);
  assert.ok(urls.length >= 3);
  for (const u of urls) { assert.match(u, /\?v=[0-9a-f]{10}$/); assert.equal((await fetch(base + u)).status, 200); }
});
test('texto digitado por compradores e organizador não vira código na página', async () => {
  const id = await party({ name: '<script>alert(1)</script>' });
  const page = await (await fetch(`${base}/e/${id}`)).text();
  assert.ok(!page.includes('<script>alert')); assert.ok(page.includes('&lt;script&gt;'));
});
