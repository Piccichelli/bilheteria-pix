import http from 'node:http';
import { spawn } from 'node:child_process';
import { app, instance } from './app.js';
import { config, setPort } from './config.js';
import { migrate } from './db.js';
import { sweep } from './sales.js';
import { closeTunnel, resumeTunnel } from './tunnel.js';

const openPanel = () => {
  if (process.argv.includes('--abrir') && process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', `${config.localUrl}/admin`], { stdio: 'ignore' }).on('error', () => {});
};
const server = http.createServer(app);
const listen = () => new Promise((resolve, reject) => {
  server.once('error', reject);
  // No computador, só ele mesmo acessa direto; quem vem de fora passa pelo link público.
  server.listen(config.port, config.production ? undefined : '127.0.0.1', () => { server.off('error', reject); resolve(); });
});
for (let first = config.port; ;) {
  try { await listen(); break; } catch (e) {
    if (config.production || e.code !== 'EADDRINUSE' || config.port >= first + 10) throw e;
    const other = await fetch(`http://127.0.0.1:${config.port}/saude`, { signal: AbortSignal.timeout(3000) }).catch(() => null);
    if (other?.headers.get('x-bilheteria') === instance) {
      console.log('A bilheteria já está aberta em outra janela.');
      openPanel();
      await new Promise((r) => { setTimeout(r, 3000); });
      process.exit(0);
    }
    setPort(config.port + 1); // porta ocupada por outro programa
  }
}
await migrate();
console.log(config.production ? `Bilheteria no ar: ${config.baseUrl}` : `
  Bilheteria aberta. NÃO FECHE ESTA JANELA enquanto estiver vendendo.

  Painel: ${config.localUrl}/admin
`);
if (config.production && !config.mpToken) console.log('Falta MP_ACCESS_TOKEN: a venda automática está desligada.');

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => { closeTunnel(); process.exit(0); });
process.on('exit', closeTunnel);
resumeTunnel();
openPanel();

let running = false;
const tick = async () => {
  if (running) return;
  running = true;
  try { await sweep(); } catch (e) { console.error('Rotina:', e.message); } finally { running = false; }
};
tick();
setInterval(tick, 20e3);
