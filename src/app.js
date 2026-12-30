import path from 'node:path';
import express from 'express';
import { config, root } from './config.js';
import { UserError } from './util.js';
import { flash, headers, local, sameOrigin } from './web.js';
import { cpfHash } from './crypto.js';
import { identify, router as admin } from './routes/admin.js';
import { router as site } from './routes/public.js';
import { message } from './views/public.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.production ? 1 : 'loopback'); // no computador, só o túnel local
app.use(headers);
const assets = { maxAge: config.production ? '1h' : 0 };
app.get('/assets/archivo.woff2', (req, res) => res.sendFile('archivo-latin-standard-normal.woff2', { root: path.join(root, 'node_modules/@fontsource-variable/archivo/files'), maxAge: '30d' }));
app.get('/assets/jsQR.js', (req, res) => res.sendFile('jsQR.js', { root: path.join(root, 'node_modules/jsqr/dist'), ...assets }));
app.use('/assets', express.static(path.join(root, 'public'), assets));
export const instance = cpfHash('instancia').slice(0, 16); // reconhece esta mesma pasta já aberta
app.get('/saude', (req, res) => { if (local(req)) res.set('X-Bilheteria', instance); res.send('ok'); });
app.use(sameOrigin, express.urlencoded({ extended: false, limit: '3mb' }), express.json({ limit: '50kb' }));
app.use((req, res, next) => { req.body ??= {}; next(); });
app.use(identify);
app.use('/admin', admin);
app.use(site);
app.use((req, res) => res.status(404).send(message('Página não encontrada', 'Confira se o link está completo.')));
app.use((err, req, res, next) => {
  const known = err instanceof UserError;
  const status = known ? 400 : err.status >= 400 && err.status < 500 ? err.status : 500;
  const text = known ? err.message : 'Algo deu errado do nosso lado. Tente de novo em instantes.';
  if (status === 500) console.error(err);
  if (res.headersSent) return next(err);
  if (req.is('json')) return res.status(status).json({ error: text });
  if (known && req.admin && req.path.startsWith('/admin') && req.headers.referer) {
    flash(res, 'erro', text);
    const back = new URL(req.headers.referer);
    return res.redirect(303, back.pathname + back.search);
  }
  res.status(status).send(message('Não deu certo', text));
});
