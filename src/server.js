import { app } from './app.js';
import { config } from './config.js';
import { migrate } from './db.js';
import { sweep } from './sales.js';

await migrate();
app.listen(config.port, () => {
  console.log(`Bilheteria no ar: ${config.baseUrl}`);
  console.log(`Painel:           ${config.baseUrl}/admin`);
  if (!config.mpToken) console.log(config.production ? 'Falta MP_ACCESS_TOKEN: a venda automática está desligada.' : 'Modo de teste: pagamentos simulados.');
});
let running = false;
const tick = async () => {
  if (running) return;
  running = true;
  try { await sweep(); } catch (e) { console.error('Rotina:', e.message); } finally { running = false; }
};
tick();
setInterval(tick, 20e3);
