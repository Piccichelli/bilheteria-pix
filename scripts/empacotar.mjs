// Monta o pacote do Windows: dist/bilheteria-pix-windows.zip. Roda no Windows, com Node 22.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (...p) => path.join(root, ...p);
const NODE = '22.24.0';
const CLOUDFLARED = '2026.12.2';
// O endereço e o código do cloudflared ficam em src/tunnel.js, que também o baixa quando falta.
const tunnel = fs.readFileSync(at('src/tunnel.js'), 'utf8');
const files = {
  'node.exe': { url: `https://nodejs.org/dist/v${NODE}/win-x64/node.exe`, sha256: 'f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825' },
  'cloudflared.exe': { url: /url: '([^']+)'/.exec(tunnel)[1], sha256: /sha256: '([0-9a-f]{64})'/.exec(tunnel)[1] },
  'LICENCA-node.txt': { url: `https://raw.githubusercontent.com/nodejs/node/v${NODE}/LICENSE` },
  'LICENCA-cloudflared.txt': { url: `https://raw.githubusercontent.com/cloudflare/cloudflared/${CLOUDFLARED}/LICENSE` },
};
if (!files['cloudflared.exe'].url.includes(`/${CLOUDFLARED}/`)) throw new Error('A versão do cloudflared aqui e em src/tunnel.js está diferente.');

const cache = at('dist/cache');
const stage = at('dist/pacote');
const base = path.join(stage, 'Bilheteria Pix');
const app = path.join(base, 'app');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(app, 'bin'), { recursive: true });
fs.mkdirSync(cache, { recursive: true });

const sha = (data) => createHash('sha256').update(data).digest('hex');
await Promise.all(Object.entries(files).map(async ([name, { url, sha256 }]) => {
  const file = path.join(cache, name);
  if (!fs.existsSync(file) || (sha256 && sha(fs.readFileSync(file)) !== sha256)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${name}: o download respondeu ${res.status}`);
    const data = Buffer.from(await res.arrayBuffer());
    if (sha256 && sha(data) !== sha256) throw new Error(`${name}: o arquivo baixado não é o esperado`);
    fs.writeFileSync(file, data);
  }
  fs.copyFileSync(file, path.join(app, name === 'cloudflared.exe' ? 'bin' : '', name));
}));

// Só o que está no Git entra: nunca o .env, o banco ou outros arquivos locais.
const tracked = execFileSync('git', ['ls-files', '-z', 'src', 'public', 'package.json', 'package-lock.json', '.env.example', 'LICENSE'], { cwd: root }).toString().split('\0').filter(Boolean);
for (const f of tracked) {
  fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
  fs.copyFileSync(at(f), path.join(app, f));
}
execFileSync('npm ci --omit=dev --ignore-scripts --no-audit --no-fund', { cwd: app, shell: true, stdio: 'inherit' });

const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
fs.writeFileSync(path.join(base, 'Abrir bilheteria.bat'), crlf(fs.readFileSync(at('pacote/Abrir bilheteria.bat'), 'utf8')));
fs.writeFileSync(path.join(base, 'LEIA-ME.txt'), `\ufeff${crlf(fs.readFileSync(at('pacote/LEIA-ME.txt'), 'utf8'))}`);

const zip = at('dist/bilheteria-pix-windows.zip');
fs.rmSync(zip, { force: true });
execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', zip, '-C', stage, 'Bilheteria Pix']);
const data = fs.readFileSync(zip);
fs.writeFileSync(`${zip}.sha256`, `${sha(data)}  bilheteria-pix-windows.zip\n`);
console.log(`Pronto: ${zip} (${Math.round(data.length / 1048576)} MB)`);
