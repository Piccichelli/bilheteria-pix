import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@libsql/client';
import { config, dataDir } from './config.js';

let url = config.dbUrl;
if (!url) {
  fs.mkdirSync(dataDir, { recursive: true });
  url = pathToFileURL(path.join(dataDir, 'bilheteria.db')).href;
}
const client = createClient({ url, authToken: config.dbToken || undefined });

// O app roda em um só processo. Esta fila garante uma gravação por vez,
// para que duas pessoas nunca levem a última vaga.
let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}
const wrap = (target) => ({
  all: async (sql, args = []) => (await target.execute({ sql, args })).rows.map((r) => ({ ...r })),
  get: async (sql, args = []) => { const r = (await target.execute({ sql, args })).rows[0]; return r && { ...r }; },
  run: async (sql, args = []) => (await target.execute({ sql, args })).rowsAffected,
});
const direct = wrap(client);

export const db = {
  all: direct.all,
  get: direct.get,
  run: (sql, args) => exclusive(() => direct.run(sql, args)),
  /** Tudo dentro de fn vale por inteiro ou não vale. Use só o `tx` recebido. */
  tx: (fn) => exclusive(async () => {
    const t = await client.transaction('write');
    try {
      const out = await fn(wrap(t));
      await t.commit();
      return out;
    } catch (e) {
      await t.rollback().catch(() => {});
      throw e;
    } finally { t.close(); }
  }),
  close: () => client.close(),
};

export function insert(q, table, row) {
  const cols = Object.keys(row);
  return q.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, Object.values(row));
}

const schema = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  venue TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', starts_at INTEGER NOT NULL, sales_end INTEGER NOT NULL,
  transfer_until INTEGER, capacity INTEGER NOT NULL, color TEXT NOT NULL, image TEXT, image_v INTEGER NOT NULL DEFAULT 0,
  pay_mode TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', door_token TEXT NOT NULL UNIQUE, door_pin TEXT NOT NULL,
  created_at INTEGER NOT NULL, purged_at INTEGER);
CREATE TABLE IF NOT EXISTS ticket_types (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), name TEXT NOT NULL,
  door_note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lots (
  id TEXT PRIMARY KEY, type_id TEXT NOT NULL REFERENCES ticket_types(id), name TEXT NOT NULL,
  price INTEGER NOT NULL, quantity INTEGER NOT NULL, ends_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), code TEXT NOT NULL, kind TEXT NOT NULL,
  value INTEGER NOT NULL, max_uses INTEGER, active INTEGER NOT NULL DEFAULT 1, UNIQUE(event_id, code));
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, event_id TEXT NOT NULL REFERENCES events(id),
  type_id TEXT NOT NULL REFERENCES ticket_types(id), lot_id TEXT, coupon_id TEXT,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, cpf_enc TEXT, cpf_hash TEXT,
  amount INTEGER NOT NULL, status TEXT NOT NULL, provider TEXT NOT NULL, provider_id TEXT, pix_code TEXT,
  expires_at INTEGER, checked_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, paid_at INTEGER,
  review_reason TEXT, refund_requested_at INTEGER, refunded_at INTEGER, refund_state TEXT);
CREATE INDEX IF NOT EXISTS orders_event ON orders(event_id, status);
CREATE INDEX IF NOT EXISTS orders_provider ON orders(provider_id);
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE, order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  event_id TEXT NOT NULL REFERENCES events(id), type_id TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
  phone TEXT NOT NULL, cpf_enc TEXT, cpf_hash TEXT, status TEXT NOT NULL DEFAULT 'valid',
  checked_in_at INTEGER, created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ticket_cpf ON tickets(event_id, cpf_hash) WHERE status = 'valid' AND cpf_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL REFERENCES tickets(id), old_token TEXT NOT NULL UNIQUE, old_code TEXT NOT NULL UNIQUE,
  from_name TEXT NOT NULL, to_name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS emails (
  id TEXT PRIMARY KEY, event_id TEXT NOT NULL, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, error TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sim_payments (
  id TEXT PRIMARY KEY, reference TEXT NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending');
`;
export async function migrate() {
  if (url.startsWith('file:')) await client.execute('PRAGMA journal_mode = WAL');
  for (const sql of schema.split(';').map((s) => s.trim()).filter(Boolean)) await db.run(sql);
  const columns = await db.all('PRAGMA table_info(emails)');
  if (!columns.some((c) => c.name === 'ticket_code')) await db.run('ALTER TABLE emails ADD COLUMN ticket_code TEXT');
}

export async function settings() {
  return Object.fromEntries((await db.all('SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
}
export const setSetting = (k, v) => db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, v]);
