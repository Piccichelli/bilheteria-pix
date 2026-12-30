import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
export const production = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const testing = process.env.NODE_ENV === 'test';

if (!testing) {
  if (!production && !fs.existsSync(envFile)) {
    const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
    fs.writeFileSync(envFile, example.replace(/^APP_SECRET=$/m, `APP_SECRET=${randomBytes(32).toString('hex')}`));
  }
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
}

const env = (name, fallback = '') => (process.env[name] || '').trim() || fallback;
const port = Number(env('PORT', '3000'));

export const config = {
  port,
  production,
  secret: env('APP_SECRET'),
  baseUrl: env('BASE_URL', env('RENDER_EXTERNAL_URL', `http://localhost:${port}`)).replace(/\/+$/, ''),
  adminPassword: env('ADMIN_PASSWORD'),
  mpToken: env('MP_ACCESS_TOKEN'),
  brevoKey: env('BREVO_API_KEY'),
  mailFrom: env('MAIL_FROM'),
  mailFromName: env('MAIL_FROM_NAME', 'Bilheteria'),
  dbUrl: env('DATABASE_URL'),
  dbToken: env('DATABASE_AUTH_TOKEN'),
  holdMinutes: 30,
  manualHoldHours: 24,
  purgeDays: 30,
};

const problems = [];
if (config.secret.length < 32) problems.push('APP_SECRET precisa ter pelo menos 32 caracteres.');
if (production) {
  if (!config.baseUrl.startsWith('https://')) problems.push('BASE_URL precisa começar com https://');
  if (config.adminPassword.length < 10) problems.push('ADMIN_PASSWORD precisa ter pelo menos 10 caracteres.');
  if (!config.dbUrl) problems.push('DATABASE_URL é obrigatória: em hospedagem gratuita, o arquivo local é apagado a cada reinício.');
}
if (problems.length) throw new Error(`Configuração incompleta:\n- ${problems.join('\n- ')}`);
