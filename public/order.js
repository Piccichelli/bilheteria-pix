const box = document.querySelector('#order');
const pix = document.querySelector('#pix');
document.querySelector('#copy')?.addEventListener('click', async (e) => {
  try { await navigator.clipboard.writeText(pix.value); } catch { pix.select(); document.execCommand('copy'); }
  e.target.textContent = 'Código copiado';
  setTimeout(() => { e.target.textContent = 'Copiar código Pix'; }, 2500);
});
const timer = document.querySelector('#timer');
if (timer) {
  const tick = () => {
    const s = Math.max(0, Math.round((timer.dataset.until - Date.now()) / 1000));
    timer.textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'instantes';
  };
  tick(); setInterval(tick, 1000);
}
if (['pending', 'review'].includes(box.dataset.status)) {
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const r = await fetch(`${location.pathname}/status`);
      if (r.ok && (await r.json()).status !== box.dataset.status) location.reload();
    } catch { /* sem rede: tenta de novo */ }
  }, 5000);
}
