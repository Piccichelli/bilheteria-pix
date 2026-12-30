// Link público para quem roda o app no próprio computador: um túnel gratuito da Cloudflare, sem conta.
// O endereço muda a cada abertura e pode levar alguns minutos para existir, então só é mostrado quando abre.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { config, dataDir, root, saveEnv } from './config.js';

export const program = {
  url: 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-windows-amd64.exe',
  sha256: '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264',
};
const DNS_LIMIT = 25 * 60e3;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let child = null;
let run = 0; // cada início ou parada invalida as esperas anteriores
let falls = 0;
let state = { step: 'off' };
export const tunnel = () => state;

export async function download({ url, sha256 }, file) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 60e3) });
  if (!res.ok) throw new Error(`O download respondeu ${res.status}.`);
  const data = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw new Error('O arquivo baixado não é o original e foi descartado.');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.parte`, data);
  fs.renameSync(`${file}.parte`, file);
}
async function findProgram() {
  if (process.platform !== 'win32') return 'cloudflared'; // instalado pela própria pessoa
  const bundled = path.join(root, 'bin', 'cloudflared.exe');
  if (fs.existsSync(bundled)) return bundled;
  const own = path.join(dataDir, 'cloudflared.exe');
  if (!fs.existsSync(own)) {
    state = { step: 'downloading' };
    await download(program, own);
  }
  return own;
}

/** Pergunta por HTTPS a um DNS público, para o computador não guardar um "não existe" antes da hora. */
async function published(host) {
  for (const dns of ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve']) {
    try {
      const r = await fetch(`${dns}?name=${host}&type=A`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
      if ((await r.json()).Answer?.length) return true;
    } catch { /* tenta o próximo */ }
  }
  return false;
}
async function answers(url) {
  try { return (await fetch(`${url}/saude`, { signal: AbortSignal.timeout(8000) })).ok; } catch { return false; }
}

function close() {
  run += 1;
  child?.kill();
  child = null;
  config.baseUrl = config.localUrl;
}
function fail(error) {
  close();
  config.exposed = false;
  state = { step: 'off', error };
  console.error('Link público:', error);
}

async function open() {
  close();
  const mine = run;
  const current = () => mine === run;
  config.exposed = true; // a partir daqui, nada de pagamento simulado
  state = { step: 'starting', since: Date.now() };
  let file;
  try { file = await findProgram(); } catch (e) { return current() && fail(`Não consegui baixar o programa da Cloudflare. ${e.message}`); }
  if (!current()) return;
  state = { step: 'starting', since: Date.now() };
  // Um arquivo próprio evita que uma configuração antiga da Cloudflare no computador atrapalhe.
  const conf = path.join(dataDir, 'tunel.yml');
  fs.writeFileSync(conf, 'no-autoupdate: true\n');
  const proc = spawn(file, ['tunnel', '--config', conf, '--metrics', '127.0.0.1:0', '--url', `http://127.0.0.1:${config.port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  child = proc;
  let log = '';
  let url;
  const again = async (reason) => {
    if (!current()) return;
    console.error('Link público:', reason, 'Tentando de novo.');
    close();
    const next = run;
    state = { step: 'starting', since: Date.now(), retry: reason };
    falls += 1;
    await wait(Math.min(15e3 * 2 ** (falls - 1), 5 * 60e3)); // insistir demais faz a Cloudflare recusar
    if (next === run) open();
  };
  proc.on('error', (e) => current() && fail(e.code === 'ENOENT' ? 'Instale o cloudflared para criar o link público.' : e.message));
  proc.on('exit', () => again('A conexão com a Cloudflare caiu.'));
  proc.stderr.on('data', async (d) => {
    if (url || !current()) return;
    log = (log + d).slice(-20000);
    const found = /https:\/\/((?!api\.)[a-z0-9-]+\.trycloudflare\.com)/.exec(log);
    if (!found || !/Registered tunnel connection/.test(log)) return;
    url = found[0];
    log = '';
    const since = Date.now();
    state = { step: 'waiting', since };
    while (current() && !await published(found[1])) {
      if (Date.now() - since > DNS_LIMIT) return again('O endereço não ficou pronto a tempo.');
      await wait(5000);
    }
    let checked = false;
    for (let i = 0; current() && !checked && i < 12; i++) if (!(checked = await answers(url))) await wait(5000);
    if (!current()) return;
    config.baseUrl = url;
    falls = 0;
    state = { step: 'on', url, checked };
    console.log(`Link público: ${url}`);
  });
}

export function startTunnel() {
  saveEnv({ LINK_PUBLICO: '1' });
  if (state.step === 'off') open();
}
export function stopTunnel() {
  saveEnv({ LINK_PUBLICO: '' });
  closeTunnel();
}
/** Encerra sem mudar a escolha: na próxima vez que o app abrir, o link volta. */
export function closeTunnel() {
  close();
  config.exposed = false;
  state = { step: 'off' };
}
export const resumeTunnel = () => { if (!config.production && !config.fixedUrl && process.env.LINK_PUBLICO === '1') open(); };
