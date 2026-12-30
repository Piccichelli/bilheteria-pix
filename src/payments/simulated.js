// Imita o Mercado Pago para testes no computador. Só vale neste computador, com o link público desligado.
import { db, insert } from '../db.js';
import { newId } from '../crypto.js';

export const simulated = {
  name: 'simulated',
  async create({ order }) {
    const id = `sim${newId()}`;
    await insert(db, 'sim_payments', { id, reference: order.id, amount: order.amount });
    return { id, pixCode: `PAGAMENTO-SIMULADO-${id}` };
  },
  async get(id) {
    const p = await db.get('SELECT * FROM sim_payments WHERE id = ?', [id]);
    if (!p) throw new Error('Pagamento simulado não encontrado.');
    return { id: p.id, status: p.status, amount: p.amount, currency: 'BRL', reference: p.reference };
  },
  async cancel(id) {
    if (!await db.run("UPDATE sim_payments SET status = 'cancelled' WHERE id = ? AND status = 'pending'", [id])) throw new Error('Não dá mais para cancelar.');
  },
  async refund(id) {
    if (!await db.run("UPDATE sim_payments SET status = 'refunded' WHERE id = ? AND status IN ('approved', 'refunded')", [id])) throw new Error('Pagamento não aprovado.');
    return 'done';
  },
  pay: (id, amount) => db.run("UPDATE sim_payments SET status = 'approved', amount = COALESCE(?, amount) WHERE id = ?", [amount ?? null, id]),
};
