const root = document.querySelector('#door');
const out = document.querySelector('#result');
const video = document.querySelector('video');
const start = document.querySelector('#start');
let busy = false, last = '', lastAt = 0;

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
async function api(action, body = {}) {
  let data;
  try {
    const r = await fetch(`${root.dataset.base}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    data = await r.json();
  } catch { data = { error: 'Sem conexão. Confira a internet e tente de novo.' }; }
  if (data.count) document.querySelector('#count').textContent = `${data.count.inside} de ${data.count.total} entraram`;
  return data;
}
function verdict(cls, title, text) {
  const b = el('div', `verdict ${cls}`); b.append(el('strong', '', title)); if (text) b.append(el('p', '', text)); return b;
}
function show(data) {
  out.replaceChildren();
  if (data.error || data.problem) { out.append(verdict('no', data.error ? 'Não foi possível conferir' : 'Não vale', data.error || data.problem)); navigator.vibrate?.([200, 100, 200]); return; }
  if (!data.tickets.length) { out.append(verdict('no', 'Ninguém encontrado', 'Digite o código completo ou ao menos 3 letras do nome.')); return; }
  for (const t of data.tickets) {
    if (data.done) { out.append(verdict('yes', 'Pode entrar', `${t.name}, ${t.type}`)); navigator.vibrate?.(120); continue; }
    if (t.state === 'cancelled') { out.append(verdict('no', 'Ingresso cancelado', t.name)); continue; }
    if (t.state === 'used') { out.append(verdict('no', 'Já entrou', `${t.name}, em ${t.usedAt}`)); continue; }
    const b = el('div', 'verdict check');
    b.append(el('strong', '', t.name), el('p', '', `${t.type}. CPF ${t.cpf}`));
    if (t.note) b.append(el('p', 'note', t.note));
    const go = el('button', 'main', 'Confirmar entrada');
    go.onclick = async () => { go.disabled = true; show(await api('entrar', { id: t.id })); };
    b.append(go); out.append(b);
  }
}
document.querySelector('#manual').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = e.target.q.value.trim();
  if (!q) return;
  const isCode = /^[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}$/i.test(q);
  let data = await api(isCode ? 'ler' : 'buscar', { code: q, q });
  if (isCode && data.problem && !q.includes('-')) { const names = await api('buscar', { q }); if (names.tickets?.length) data = names; }
  show(data); e.target.reset(); document.activeElement.blur();
});
start.addEventListener('click', async () => {
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    await video.play();
  } catch { show({ error: 'A câmera não abriu. Permita o acesso no navegador ou digite o código abaixo.' }); return; }
  start.hidden = true; root.classList.add('live');
  const canvas = document.createElement('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
  setInterval(async () => {
    if (busy || document.hidden || !video.videoWidth) return;
    busy = true;
    try {
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = video.videoWidth * scale; canvas.height = video.videoHeight * scale;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
      if (hit?.data && (hit.data !== last || Date.now() - lastAt > 6000)) { last = hit.data; show(await api('ler', { code: hit.data })); }
      if (hit?.data) lastAt = Date.now();
    } finally { busy = false; }
  }, 200);
});
api('contagem');
setInterval(() => { if (!document.hidden) api('contagem'); }, 30000);
