const only = (s) => s.replace(/\D/g, '');
const masks = {
  cpf: (d) => d.slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2'),
  phone: (d) => { d = d.length > 11 && d.startsWith('55') ? d.slice(2) : d; d = d.slice(0, 11); return d.length < 3 ? d : `(${d.slice(0, 2)}) ${d.length < 7 ? d.slice(2) : `${d.slice(2, -4)}-${d.slice(-4)}`}`; },
};
document.querySelectorAll('[data-mask]').forEach((el) => {
  const run = () => { if (el.selectionStart === el.value.length) el.value = masks[el.dataset.mask](only(el.value)); };
  el.addEventListener('input', run);
  el.addEventListener('change', () => { el.value = masks[el.dataset.mask](only(el.value)); });
});
const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const form = document.querySelector('#buy');
if (form && form.lot) {
  const pay = document.querySelector('#pay');
  const msg = document.querySelector('#coupon-msg');
  const label = (c) => { pay.textContent = c ? `Pagar ${brl(c)} com Pix` : 'Pegar ingresso'; };
  const picked = () => form.querySelector('[name=type]:checked');
  const apply = async () => {
    const base = Number(picked().dataset.price);
    msg.textContent = '';
    label(base);
    if (!form.coupon.value.trim()) return;
    const res = await fetch(form.dataset.coupon, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: picked().value, coupon: form.coupon.value }) });
    const data = await res.json();
    if (data.error) { msg.textContent = data.error; return; }
    label(data.amount);
    msg.textContent = `Cupom aplicado: de ${brl(base)} por ${brl(data.amount)}.`;
  };
  form.querySelectorAll('[name=type]').forEach((r) => r.addEventListener('change', () => { form.lot.value = r.dataset.lot; apply(); }));
  document.querySelector('#apply').addEventListener('click', apply);
  form.coupon.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
  form.addEventListener('submit', () => { pay.disabled = true; pay.textContent = 'Gerando seu pedido…'; });
  addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
}
