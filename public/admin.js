document.querySelectorAll('[data-confirm]').forEach((f) => f.addEventListener('submit', (e) => { if (!confirm(f.dataset.confirm)) e.preventDefault(); }));
document.querySelectorAll('[data-copy-button]').forEach((b) => b.addEventListener('click', async () => {
  const input = b.parentElement.querySelector('[data-copy]');
  try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
  b.textContent = 'Copiado';
  setTimeout(() => { b.textContent = 'Copiar'; }, 2000);
}));
document.querySelector('#art')?.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try { await img.decode(); } catch { alert('Não foi possível abrir essa imagem. Tente JPG ou PNG.'); e.target.value = ''; return; }
  const scale = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
  const data = c.toDataURL('image/jpeg', 0.82);
  document.querySelector('#event-form [name=image]').value = data;
  document.querySelector('#event-form [name=remove_image]').value = '';
  document.querySelector('#art-preview').src = data;
  document.querySelector('#art-box').hidden = false;
  document.querySelector('#art-msg').textContent = '';
});
document.querySelector('#art-remove')?.addEventListener('click', () => {
  const form = document.querySelector('#event-form');
  form.elements.image.value = '';
  form.elements.remove_image.value = '1';
  document.querySelector('#art').value = '';
  document.querySelector('#art-box').hidden = true;
  document.querySelector('#art-msg').textContent = 'A festa vai ficar sem imagem. Salve para confirmar.';
});
if (document.querySelector('[data-refresh]')) setTimeout(() => location.reload(), 5000);
