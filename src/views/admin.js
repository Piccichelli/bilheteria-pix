import { config } from '../config.js';
import { decrypt } from '../crypto.js';
import { dateShort, formatCpf, formatPhone, html, money, moneyInput, toLocalInput } from '../util.js';
import { notice, page } from './public.js';

const shell = (title, body, { flash, script } = {}) => page({ title, bodyClass: 'desk', color: '#f4f4f1', script, body: html`
<nav class="top"><a href="/admin"><strong>Bilheteria</strong></a><a href="/admin/config">Configurações</a><form method="post" action="/admin/sair"><button class="link">Sair</button></form></nav>
<main>${notice(flash)}${body}</main>` });

export const login = ({ setup, error }) => page({ title: 'Painel', bodyClass: 'desk', color: '#f4f4f1', body: html`<main class="narrow"><h1>${setup ? 'Crie sua senha' : 'Entrar no painel'}</h1>
${setup && html`<p>É a primeira vez aqui. Esta senha protege as vendas e os dados dos compradores.</p>`}${error && html`<p class="notice bad" role="alert">${error}</p>`}
<form method="post" action="/admin/${setup ? 'criar-senha' : 'entrar'}" class="card"><label>Senha<input type="password" name="password" required minlength="${setup ? 10 : 1}" autocomplete="${setup ? 'new-password' : 'current-password'}" autofocus></label>
${setup && html`<p class="fine">Use pelo menos 10 caracteres.</p>`}<button class="main">${setup ? 'Criar senha' : 'Entrar'}</button></form></main>` });

const statusName = { draft: 'Rascunho', published: 'Vendas abertas', closed: 'Vendas encerradas' };
export const events = ({ list, flash, warnings }) => shell('Festas', html`<div class="row"><h1>Festas</h1><a class="main" href="/admin/festas/nova">Nova festa</a></div>
${warnings.map((w) => html`<p class="notice info">${w}</p>`)}
${list.length ? html`<div class="list">${list.map((e) => html`<a href="/admin/festas/${e.id}" style="--tone:${e.color}"><span><strong>${e.name}</strong><small>${dateShort(e.starts_at)}, ${e.venue}</small></span><span>${statusName[e.status]}<small>${e.sold} de ${e.capacity} ingressos</small></span><b>${money(e.revenue)}</b></a>`)}</div>`
    : html`<p class="empty">Nenhuma festa cadastrada. Crie a primeira para gerar a página de vendas.</p>`}`, { flash });

const eventFields = (v) => html`
<label>Nome da festa<input name="name" required maxlength="80" value="${v.name}"></label>
<label>Descrição<textarea name="description" rows="4" maxlength="2000">${v.description}</textarea></label>
<div class="pair"><label>Local<input name="venue" required maxlength="100" value="${v.venue}"></label><label>Endereço<input name="address" maxlength="200" value="${v.address}"></label></div>
<div class="pair"><label>Início<input type="datetime-local" name="starts_at" required value="${v.starts_at}"></label><label>Vendas até<input type="datetime-local" name="sales_end" value="${v.sales_end}"><small>Vazio: até o início da festa.</small></label></div>
<div class="pair"><label>Troca de nome até<input type="datetime-local" name="transfer_until" value="${v.transfer_until}"><small>Vazio: sem troca de nome.</small></label><label>Capacidade total<input name="capacity" inputmode="numeric" required value="${v.capacity}"><small>Inclui as cortesias.</small></label></div>
<p class="fine">Todos os horários são de Brasília.</p>
<fieldset><legend>Pagamento</legend>
<label class="pick"><input type="radio" name="pay_mode" value="auto" ${v.pay_mode !== 'manual' ? 'checked' : ''}><span>Automático, pelo Mercado Pago<small>O ingresso sai segundos depois do Pix. Taxa de cerca de 0,99%.</small></span></label>
<label class="pick"><input type="radio" name="pay_mode" value="manual" ${v.pay_mode === 'manual' ? 'checked' : ''}><span>Taxa zero, com minha chave Pix<small>Você confere o extrato e aprova cada pedido.</small></span></label></fieldset>
<div class="pair"><label>Cor da festa<input type="color" name="color" value="${v.color || '#ff5a36'}"></label><label>Arte da festa<input type="file" accept="image/*" id="art"><small>Opcional. A imagem é reduzida antes do envio.</small></label></div>
<input type="hidden" name="image"><input type="hidden" name="remove_image"><div id="art-box" ${v.id && v.image_v ? '' : 'hidden'}><img id="art-preview" alt="Prévia da arte" ${v.id && v.image_v && html`src="/img/${v.id}?v=${v.image_v}"`}><button type="button" class="ghost" id="art-remove">Remover imagem</button></div><p id="art-msg" class="fine" role="status"></p>`;
export const newEvent = ({ values = {}, error }) => shell('Nova festa', html`<h1>Nova festa</h1>${error && html`<p class="notice bad" role="alert">${error}</p>`}
<form method="post" action="/admin/festas" class="card" id="event-form">${eventFields(values)}
<h2>Primeiro ingresso</h2><p class="fine">Mais tipos e lotes podem ser criados depois.</p>
<div class="triple"><label>Nome<input name="type_name" required maxlength="60" value="${values.type_name ?? 'Ingresso'}"></label><label>Preço (R$)<input name="price" inputmode="decimal" required placeholder="30,00" value="${values.price}"></label><label>Quantidade<input name="quantity" inputmode="numeric" required value="${values.quantity}"></label></div>
<button class="main">Criar festa</button></form>`, { script: '/assets/admin.js' });

const post = (event, path, label, { cls = 'ghost', confirm, fields = '' } = {}) => html`<form method="post" action="/admin/festas/${event.id}/${path}" ${confirm ? html`data-confirm="${confirm}"` : ''}>${fields}<button class="${cls}">${label}</button></form>`;
const tabs = [['', 'Resumo'], ['vendas', 'Vendas'], ['ingressos', 'Ingressos e lotes'], ['cupons', 'Cupons'], ['cortesias', 'Cortesias'], ['porta', 'Porta'], ['dados', 'Dados da festa']];
const orderState = (o) => ({ pending: 'Aguardando Pix', paid: o.checked_in_at ? 'Entrou' : 'Pago', review: 'Em análise', expired: 'Expirado', cancelled: 'Cancelado', refunded: o.refund_state === 'processing' ? 'Devolvendo' : 'Devolvido' })[o.status];
const mailState = { sent: 'enviado', queued: 'na fila', failed: 'falhou', not_configured: 'não enviado, falta configurar o e-mail' };

function orderCard(event, o) {
  const refund = o.provider === 'manual'
    ? { label: 'Já devolvi, cancelar ingresso', text: `Confirma que você JÁ devolveu ${money(o.amount)} pelo app do seu banco? O ingresso será cancelado.` }
    : o.amount ? { label: `Devolver ${money(o.amount)}`, text: `Devolver ${money(o.amount)} para a conta que pagou e cancelar o ingresso? Não dá para desfazer.` }
      : { label: 'Cancelar ingresso', text: 'Cancelar este ingresso? Não dá para desfazer.' };
  const holder = o.holder && o.holder !== o.name;
  return html`<details class="order ${o.status}"><summary><span><strong>${o.holder || o.name}</strong><small>${o.type_name}${o.lot_name && `, ${o.lot_name}`}${o.coupon && `, cupom ${o.coupon}`}</small></span><span>${orderState(o)}<small>${dateShort(o.created_at)}</small></span><b>${o.provider === 'free' && !o.lot_id ? 'Cortesia' : money(o.amount)}</b></summary>
<dl>${holder && html`<dt>Comprador</dt><dd>${o.name}</dd>`}<dt>CPF ${holder && 'atual'}</dt><dd>${formatCpf(decrypt(o.holder_cpf || o.cpf_enc)) || 'não informado ou já apagado'}</dd><dt>WhatsApp</dt><dd>${formatPhone(o.holder_phone || o.phone) || 'não informado'}</dd><dt>E-mail</dt><dd>${o.holder_email || o.email}${o.mail && html` (${mailState[o.mail]})`}</dd>
${o.code && html`<dt>Código</dt><dd>${o.code}</dd>`}${o.provider_id && html`<dt>Pagamento</dt><dd>${o.provider_id}</dd>`}${o.review_reason && html`<dt>Problema</dt><dd>${o.review_reason}</dd>`}
${o.refund_requested_at && html`<dt>Desistência</dt><dd>Pedida em ${dateShort(o.refund_requested_at)}${o.refund_requested_at - o.paid_at <= 7 * 864e5 && ', dentro dos 7 dias da compra'}</dd>`}</dl>
<div class="actions">
${(o.status === 'review' || (o.provider === 'manual' && ['pending', 'expired'].includes(o.status))) && post(event, `pedidos/${o.id}/aprovar`, o.status === 'review' ? 'Liberar ingresso' : `Recebi ${money(o.amount)}, aprovar`, { cls: 'main' })}
${o.provider === 'manual' && o.status === 'pending' && post(event, `pedidos/${o.id}/recusar`, 'Cancelar pedido', { confirm: 'Cancelar este pedido e liberar a vaga?' })}
${['paid', 'review'].includes(o.status) && post(event, `pedidos/${o.id}/devolver`, refund.label, { confirm: (o.checked_in_at ? 'ATENÇÃO: esta pessoa já entrou na festa. ' : '') + refund.text })}
${o.status === 'paid' && !o.checked_in_at && post(event, `pedidos/${o.id}/reenviar`, 'Reenviar e-mail')}
${o.checked_in_at && o.status === 'paid' && post(event, `pedidos/${o.id}/desfazer-entrada`, 'Desfazer entrada', { confirm: 'O código voltará a valer para entrar. Continuar?' })}
${o.ticket_token && o.status === 'paid' && html`<a class="ghost" href="/ingresso/${o.ticket_token}" target="_blank">Ver ingresso</a>`}</div></details>`;
}

const sections = {
  '': ({ event, stats, url, todo }) => html`<dl class="stats"><div><dt>Recebido</dt><dd>${money(stats.revenue)}</dd></div><div><dt>Ingressos</dt><dd>${stats.sold} <small>de ${event.capacity}</small></dd></div><div><dt>Aguardando Pix</dt><dd>${stats.pending}</dd></div><div><dt>Entraram</dt><dd>${stats.inside}</dd></div></dl>
<h2>Para resolver</h2>${todo.length ? todo.map((o) => orderCard(event, o)) : html`<p class="empty">Nada pendente.</p>`}
<h2>Página de vendas</h2><div class="card"><div class="inline"><label>Link<input readonly value="${url}" data-copy></label><button class="ghost" type="button" data-copy-button>Copiar</button></div>
<div class="actions"><a class="ghost" href="/e/${event.slug}" target="_blank">Abrir página</a>${event.status === 'published' ? post(event, 'status', 'Encerrar vendas', { confirm: 'Parar de vender agora? Os ingressos já vendidos continuam valendo.', fields: html`<input type="hidden" name="status" value="closed">` }) : post(event, 'status', event.status === 'draft' ? 'Publicar e abrir vendas' : 'Reabrir vendas', { cls: 'main', fields: html`<input type="hidden" name="status" value="published">` })}</div></div>`,
  vendas: ({ event, orders, q, filter }) => html`<form class="inline search"><input type="hidden" name="aba" value="vendas"><label>Nome, e-mail, código ou CPF<input name="q" value="${q}"></label><label>Situação<select name="f">${[['ativos', 'Pagos e pendentes'], ['todos', 'Todos'], ['refunded', 'Devolvidos']].map(([k, n]) => html`<option value="${k}" ${k === filter ? 'selected' : ''}>${n}</option>`)}</select></label><button class="ghost">Filtrar</button><a class="ghost" href="/admin/festas/${event.id}/lista.csv">Baixar lista</a></form>
${orders.length ? orders.map((o) => orderCard(event, o)) : html`<p class="empty">Nenhum pedido encontrado.</p>`}`,
  ingressos: ({ event, types }) => html`<p>Em cada tipo, o primeiro lote com vaga e dentro do prazo fica à venda. Quando ele esgota ou vence, o próximo assume.</p>
${types.map((t) => html`<section class="card"><form method="post" action="/admin/festas/${event.id}/tipos/${t.id}" class="triple"><label>Tipo<input name="name" required maxlength="60" value="${t.name}"></label><label>Exigência na entrada<input name="door_note" maxlength="120" placeholder="Ex.: apresentar carteirinha" value="${t.door_note}"></label><button class="ghost">Salvar tipo</button></form>
${t.lots.map((l) => html`<div class="lot"><form method="post" action="/admin/festas/${event.id}/lotes/${l.id}" class="lot-fields"><label>Lote<input name="name" required maxlength="60" value="${l.name}"></label><label>Preço (R$)<input name="price" inputmode="decimal" required value="${moneyInput(l.price)}"></label><label>Quantidade<input name="quantity" inputmode="numeric" required value="${l.quantity}"></label><label>Vende até<input type="datetime-local" name="ends_at" value="${toLocalInput(l.ends_at)}"></label><button class="ghost">Salvar</button></form>
<p class="fine">Vendidos ou reservados: ${l.used}${t.current?.id === l.id && html`. <strong>À venda agora</strong>`}</p>${t.lots.length > 1 && post(event, `lotes/${l.id}/excluir`, 'Excluir lote', { cls: 'link', confirm: 'Excluir este lote?' })}</div>`)}
<details><summary>Adicionar lote</summary><form method="post" action="/admin/festas/${event.id}/tipos/${t.id}/lotes" class="lot-fields"><label>Lote<input name="name" required maxlength="60" value="${t.lots.length + 1}º lote"></label><label>Preço (R$)<input name="price" inputmode="decimal" required></label><label>Quantidade<input name="quantity" inputmode="numeric" required></label><label>Vende até<input type="datetime-local" name="ends_at"></label><button class="main">Adicionar</button></form></details>
${types.length > 1 && post(event, `tipos/${t.id}/excluir`, 'Excluir tipo', { cls: 'link', confirm: 'Excluir este tipo e seus lotes?' })}</section>`)}
<section class="card"><h2>Novo tipo</h2><form method="post" action="/admin/festas/${event.id}/tipos"><div class="pair"><label>Nome<input name="name" required maxlength="60" placeholder="VIP, meia-entrada…"></label><label>Exigência na entrada<input name="door_note" maxlength="120" placeholder="Ex.: apresentar carteirinha"></label></div><div class="pair"><label>Preço (R$)<input name="price" inputmode="decimal" required></label><label>Quantidade<input name="quantity" inputmode="numeric" required></label></div><button class="main">Criar tipo</button></form></section>`,
  cupons: ({ event, coupons }) => html`<section class="card"><h2>Novo cupom</h2><form method="post" action="/admin/festas/${event.id}/cupons"><div class="quad"><label>Código<input name="code" required pattern="[A-Za-z0-9]{3,20}" maxlength="20" autocapitalize="characters" placeholder="ANA10"></label><label>Desconto<input name="value" required inputmode="decimal"></label><label>Em<select name="kind"><option value="percent">porcentagem (%)</option><option value="fixed">reais (R$)</option></select></label><label>Limite de usos<input name="max_uses" inputmode="numeric" placeholder="sem limite"></label></div><button class="main">Criar cupom</button></form></section>
${coupons.length ? html`<div class="table"><table><thead><tr><th>Código</th><th>Desconto</th><th>Usos</th><th>Vendas</th><th></th></tr></thead><tbody>${coupons.map((c) => html`<tr><td><strong>${c.code}</strong>${!c.active && ' (pausado)'}</td><td>${c.kind === 'percent' ? `${c.value}%` : money(c.value)}</td><td>${c.used}${c.max_uses !== null && ` de ${c.max_uses}`}</td><td>${money(c.revenue)}</td><td>${post(event, `cupons/${c.id}/alternar`, c.active ? 'Pausar' : 'Reativar', { cls: 'link' })}</td></tr>`)}</tbody></table></div>` : html`<p class="empty">Nenhum cupom. Dê um para cada promoter e acompanhe aqui quanto cada um vendeu.</p>`}`,
  cortesias: ({ event, types, courtesies, mail }) => html`<section class="card"><h2>Emitir cortesia</h2><p>${mail ? 'O convidado recebe o ingresso por e-mail.' : 'O e-mail não está configurado: depois de emitir, abra o ingresso abaixo em "Ver ingresso" e envie o link ao convidado.'} A cortesia ocupa uma vaga da capacidade total.</p><form method="post" action="/admin/festas/${event.id}/cortesias"><div class="pair"><label>Nome completo<input name="name" required></label><label>E-mail<input name="email" type="email" required></label></div><div class="triple"><label>CPF (opcional)<input name="cpf" inputmode="numeric" autocomplete="off"></label><label>WhatsApp (opcional)<input name="phone" type="tel"></label><label>Tipo<select name="type">${types.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select></label></div><button class="main">Emitir cortesia</button></form></section>${courtesies.map((o) => orderCard(event, o))}`,
  porta: ({ event, doorUrl, stats }) => html`<section class="card"><p>Envie o link e o PIN para quem vai ficar na entrada. Essa pessoa só confere ingressos: não vê vendas, valores nem o CPF completo.</p>
<div class="inline"><label>Link da porta<input readonly value="${doorUrl}" data-copy></label><button class="ghost" type="button" data-copy-button>Copiar</button></div><p class="pin-value">PIN <strong>${event.door_pin}</strong></p>
<div class="actions"><a class="main" href="/porta/${event.door_token}" target="_blank">Abrir leitor</a>${post(event, 'pin', 'Trocar PIN', { confirm: 'Quem está na porta vai precisar digitar o novo PIN. Trocar?' })}<a class="ghost" href="/admin/festas/${event.id}/lista.csv">Baixar lista de emergência</a></div></section><p>${stats.inside} pessoas entraram. Leve a lista impressa: se a internet do local cair, o leitor para de funcionar.</p>`,
  dados: ({ event, values }) => html`<form method="post" action="/admin/festas/${event.id}/dados" class="card" id="event-form">${eventFields(values)}<button class="main">Salvar</button></form>`,
};
export const event = (data) => shell(data.event.name, html`<div class="row"><h1>${data.event.name}</h1><span class="state ${data.event.status}">${statusName[data.event.status]}</span></div>
<nav class="tabs">${tabs.map(([k, n]) => html`<a href="?aba=${k}" ${k === data.tab ? html`aria-current="page"` : ''}>${n}</a>`)}</nav>${sections[data.tab](data)}`, { flash: data.flash, script: '/assets/admin.js' });

export const settingsPage = ({ conf, flash, mailReady }) => shell('Configurações', html`<h1>Configurações</h1>
<section class="card"><h2>Pagamento automático</h2><p>${config.mpToken ? 'Mercado Pago configurado.' : config.production ? 'Falta a variável MP_ACCESS_TOKEN na hospedagem.' : 'Sem credencial: os pagamentos são simulados. Para receber de verdade, preencha MP_ACCESS_TOKEN no arquivo .env e reinicie o app.'}</p></section>
<section class="card"><h2>E-mail</h2><p>${mailReady ? `Envio ativo por ${config.mailFrom}.` : `Sem envio: os ingressos aparecem só na tela. Preencha BREVO_API_KEY e MAIL_FROM ${config.production ? 'nas variáveis da hospedagem' : 'no arquivo .env e reinicie o app'}.`}</p>${mailReady && html`<form method="post" action="/admin/config/email-teste" class="inline"><label>Enviar um teste para<input type="email" name="to" required></label><button class="ghost">Enviar teste</button></form>`}</section>
<form method="post" action="/admin/config" class="card"><h2>Contato e chave Pix</h2><label>Seu WhatsApp para compradores<input name="contact" type="tel" value="${formatPhone(conf.contact)}"><small>Aparece como "Fale com a organização" na página da festa.</small></label>
<label>Chave Pix para festas com taxa zero<input name="pix_key" maxlength="77" autocomplete="off" value="${conf.pix_key}"><small>Celular no formato +5511912345678; CPF ou CNPJ só com números. Atenção: a chave fica visível para quem compra.</small></label>
<div class="pair"><label>Nome do titular<input name="pix_name" maxlength="60" value="${conf.pix_name}"></label><label>Cidade<input name="pix_city" maxlength="40" value="${conf.pix_city}"></label></div><button class="main">Salvar</button></form>`, { flash });
