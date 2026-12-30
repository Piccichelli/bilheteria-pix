import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { html, raw, inkFor, dateLong, dateTime, money, dateShort } from '../util.js';
import { config, root } from '../config.js';

// O endereço muda junto com o conteúdo, para o navegador nunca usar um script ou estilo antigo.
const dir = path.join(root, 'public');
const version = createHash('sha256').update(Buffer.concat(fs.readdirSync(dir).sort().map((f) => fs.readFileSync(path.join(dir, f))))).digest('hex').slice(0, 10);
const asset = (url) => `${url}?v=${version}`;

export function page({ title, body, bodyClass = '', color = '#e9e6df', script, description = '', noindex = true }) {
  return String(html`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>${description && html`<meta name="description" content="${description}">`}${noindex && html`<meta name="robots" content="noindex">`}
<meta name="theme-color" content="${color}"><link rel="icon" href="${asset('/assets/icon.svg')}"><link rel="stylesheet" href="${asset('/assets/app.css')}">
<style>:root{--tone:${color};--ink:${inkFor(color)}}</style></head>
<body class="${bodyClass}">${body}${(Array.isArray(script) ? script : [script]).filter(Boolean).map((s) => html`<script src="${asset(s)}" defer></script>`)}</body></html>`);
}
export const notice = (f) => f && html`<p class="notice ${f.kind === 'erro' ? 'bad' : 'good'}" role="${f.kind === 'erro' ? 'alert' : 'status'}">${f.text}</p>`;
const when = (e) => html`<p class="when">${dateLong(e.starts_at)}, ${dateTime(e.starts_at)}</p><p>${e.venue}${e.address && html`<br>${e.address}`}</p>`;
const support = (conf) => conf.contact && html`<p class="help">Precisa de ajuda? <a href="https://wa.me/55${conf.contact}">Fale com a organização no WhatsApp</a></p>`;

export const home = (events) => page({ title: 'Próximas festas', bodyClass: 'poster', body: html`<main class="home"><h1>Próximas festas</h1>
${events.length ? events.map((e) => html`<a class="event-link" style="--tone:${e.color};--ink:${inkFor(e.color)}" href="/e/${e.slug}"><strong>${e.name}</strong><span>${dateLong(e.starts_at)}, ${dateTime(e.starts_at)}</span><span>${e.venue}</span></a>`) : html`<p>Nenhuma festa com vendas abertas agora.</p>`}</main>` });

export const message = (title, text, color) => page({ title, color, bodyClass: 'poster', body: html`<main class="single"><section class="paper"><h1>${title}</h1><p>${text}</p></section></main>` });

const personFields = (v = {}) => html`
<label>Nome completo<input name="name" autocomplete="name" required minlength="5" maxlength="100" value="${v.name}"></label>
<div class="pair"><label>CPF<input name="cpf" data-mask="cpf" inputmode="numeric" autocomplete="off" required placeholder="000.000.000-00" value="${v.cpf}"></label>
<label>WhatsApp<input name="phone" data-mask="phone" type="tel" autocomplete="tel-national" required placeholder="(11) 91234-5678" value="${v.phone}"></label></div>
<label>E-mail<input name="email" type="email" autocomplete="email" required maxlength="150" value="${v.email}"></label>`;

export function eventPage({ event, types, open, conf, error, values = {}, preview }) {
  const chosen = types.find((t) => t.id === values.type && t.current) || types.find((t) => t.current);
  return page({
    title: event.name, color: event.color, bodyClass: 'poster', script: '/assets/buy.js', noindex: preview,
    description: `${dateLong(event.starts_at)}, ${event.venue}`,
    body: html`${preview && html`<p class="preview">Prévia: só você vê esta página. Publique a festa para abrir as vendas.</p>`}
<main class="event"><header class="${event.image ? 'has-image' : ''}">
${event.image && html`<img src="/img/${event.id}?v=${event.image_v}" alt="Arte da festa ${event.name}">`}
<h1>${event.name}</h1>${when(event)}${event.description && html`<p class="about">${event.description}</p>`}</header>
<section class="paper" aria-labelledby="comprar">
<h2 id="comprar">Ingressos</h2>
${error && html`<p class="notice bad" role="alert">${error}</p>`}
${!open || !chosen ? html`<p>${event.sales_end < Date.now() ? 'As vendas terminaram.' : open ? 'Ingressos esgotados. Se alguma reserva não for paga, a vaga reaparece aqui.' : 'As vendas ainda não abriram.'}</p>` : ''}
${types.length > 0 && html`<form method="post" action="/e/${event.slug}/comprar" id="buy" data-coupon="/e/${event.slug}/cupom">
<fieldset class="types"><legend class="sr">Tipo de ingresso</legend>${types.map((t) => html`<label class="type ${t.current ? '' : 'off'}">
<input type="radio" name="type" value="${t.id}" data-price="${t.current?.price}" data-lot="${t.current?.id}" ${t.current && open ? '' : 'disabled'} ${t === chosen ? 'checked' : ''} required>
<span><strong>${t.name}</strong><small>${t.current ? html`${t.current.name}${t.current.ends_at && ` até ${dateShort(t.current.ends_at)}`}${t.left <= 10 && html`. ${t.left === 1 ? 'Resta 1' : `Restam ${t.left}`}`}` : 'Esgotado'}${t.door_note && html`<br>${t.door_note}`}</small></span>
<b>${t.current && (t.current.price ? money(t.current.price) : 'Grátis')}</b></label>`)}</fieldset>
${open && chosen && html`<input type="hidden" name="lot" value="${chosen.current.id}">
<div class="tear"></div>${personFields(values)}
<details ${values.coupon ? 'open' : ''}><summary>Tenho um cupom</summary><div class="inline"><label>Cupom<input name="coupon" autocapitalize="characters" autocomplete="off" maxlength="20" value="${values.coupon}"></label><button type="button" class="ghost" id="apply">Aplicar</button></div><p id="coupon-msg" role="status"></p></details>
<button class="main" id="pay" data-manual="${event.pay_mode === 'manual' ? 1 : ''}">${chosen.current.price ? `Pagar ${money(chosen.current.price)} com Pix` : 'Pegar ingresso'}</button>
<p class="fine">Um ingresso por CPF. ${event.pay_mode === 'manual' ? 'O valor final terá alguns centavos a mais para identificar seu pagamento. ' : `Sua vaga fica reservada por ${config.holdMinutes} minutos. `}Usamos seus dados só para a venda, o pagamento e a entrada. O CPF é guardado criptografado e apagado ${config.purgeDays} dias depois da festa.</p>`}</form>`}
${support(conf)}</section></main>` });
}

export function orderPage({ event, order, type, ticket, transferred, qr, conf, simulated, flash }) {
  let content;
  if (order.status === 'pending') {
    const manual = order.provider === 'manual';
    content = html`<h1>${manual ? 'Pague o valor exato' : 'Falta pagar o Pix'}</h1>
<p class="amount">${money(order.amount)}</p>
${manual && html`<p>Os centavos identificam o seu pedido. A organização confere o extrato e aprova; isso pode levar algumas horas.</p>`}
<div class="qr" role="img" aria-label="QR code do Pix">${raw(qr)}</div>
<label>Pix copia e cola<input id="pix" readonly value="${order.pix_code}"></label>
<button class="main" id="copy" type="button">Copiar código Pix</button>
${simulated && html`<form method="post" action="/pedido/${order.token}/simular"><button class="ghost wide">Simular pagamento (só em teste)</button></form>`}
<p class="fine" role="status">${manual ? `Pague até ${dateShort(order.expires_at)}. ` : html`Reserva termina em <span id="timer" data-until="${order.expires_at}"></span>. `}Esta página muda sozinha quando o pagamento for confirmado. Guarde o link dela.</p>`;
  } else if (order.status === 'paid') {
    content = transferred ? html`<h1>Ingresso transferido</h1><p>O ingresso agora está no nome de outra pessoa, e este pedido não dá mais acesso a ele.</p>`
      : html`<h1>Pagamento confirmado</h1><p>Seu ingresso está pronto.</p><a class="main" href="/ingresso/${ticket.token}">Abrir ingresso</a>`;
  } else {
    const [t, p] = {
      review: ['Pagamento em análise', 'Recebemos um Pix, mas algo não bateu com o pedido. A organização vai liberar o ingresso ou devolver o valor. Não pague de novo.'],
      expired: ['O prazo terminou', 'A vaga voltou para a venda. Se você já pagou, aguarde: o Pix será analisado pela organização.'],
      cancelled: ['Pedido cancelado', 'Nenhum ingresso foi emitido para este pedido.'],
      refunded: ['Ingresso cancelado', order.refund_state === 'processing' ? 'A devolução está sendo processada pelo Mercado Pago.' : order.amount ? 'O valor foi devolvido para a conta que pagou o Pix.' : 'Este ingresso não vale mais.'],
    }[order.status];
    content = html`<h1>${t}</h1><p>${p}</p>${['expired', 'cancelled'].includes(order.status) && html`<a class="main" href="/e/${event.slug}">Voltar aos ingressos</a>`}`;
  }
  return page({ title: `Pedido: ${event.name}`, color: event.color, bodyClass: 'poster', script: '/assets/order.js', body: html`<main class="single" id="order" data-status="${order.status}"><section class="paper center">${notice(flash)}
${content}<div class="tear"></div><p class="summary"><strong>${event.name}</strong><br>${type.name}, ${order.name}</p>${support(conf)}</section></main>` });
}

export function ticketPage({ event, ticket, type, order, transferred, qr, conf, flash, error, values, mail }) {
  const valid = ticket.status === 'valid';
  const canTransfer = valid && !ticket.checked_in_at && event.transfer_until > Date.now() && !order.refund_requested_at;
  return page({ title: `Ingresso: ${event.name}`, color: event.color, bodyClass: 'poster', script: '/assets/buy.js', body: html`<main class="single">
<section class="paper center ticket">${notice(flash)}${error && html`<p class="notice bad" role="alert">${error}</p>`}
<h1>${event.name}</h1>${when(event)}<div class="tear"></div>
${valid ? html`<div class="qr" role="img" aria-label="QR code de entrada">${raw(qr)}</div><p class="code">${ticket.code}</p>`
    : html`<p class="notice bad">Este ingresso foi cancelado e não vale para entrar.</p>`}
<p class="holder"><strong>${ticket.name}</strong><br>${type.name}</p>
${ticket.checked_in_at ? html`<p class="notice good">Entrada registrada em ${dateShort(ticket.checked_in_at)}</p>` : valid && html`<p class="fine">Mostre este QR code na entrada com um documento com foto. ${type.door_note}</p><a class="ghost wide" href="/ingresso/${ticket.token}/qr.png" download="ingresso.png">Baixar QR code</a>`}
</section>
${valid && !ticket.checked_in_at && html`<section class="after">
${canTransfer && html`<details ${error ? 'open' : ''}><summary>Passar para outra pessoa</summary><form method="post" action="/ingresso/${ticket.token}/transferir">
<p>O código atual deixa de valer e a outra pessoa ${mail ? 'recebe um novo por e-mail' : 'deve pedir o novo à organização'}. Não dá para desfazer. Prazo: ${dateShort(event.transfer_until)}.</p>${personFields(values)}<button class="main">Transferir ingresso</button></form></details>`}
${order.refund_requested_at ? html`<p>Devolução pedida em ${dateShort(order.refund_requested_at)}. A organização vai analisar.</p>`
    : !transferred && order.amount > 0 && html`<details><summary>Desistir da compra</summary><form method="post" action="/ingresso/${ticket.token}/devolucao"><p>A organização recebe seu pedido e faz a devolução para a conta que pagou. O ingresso vale até lá.</p><button class="ghost">Pedir devolução</button></form></details>`}
${support(conf)}</section>`}</main>` });
}

export function doorPage({ event, inside, error }) {
  const base = `/porta/${event.door_token}`;
  return page({ title: `Porta: ${event.name}`, color: '#141414', bodyClass: 'door', script: inside && ['/assets/jsQR.js', '/assets/door.js'], body: !inside
    ? html`<main class="pin"><h1>${event.name}</h1><form method="post" action="${base}/pin">${error && html`<p class="notice bad" role="alert">${error}</p>`}<label>PIN da porta<input name="pin" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" maxlength="6" required autofocus></label><button class="main">Entrar</button></form></main>`
    : html`<main id="door" data-base="${base}"><header><h1>${event.name}</h1><p id="count"></p></header>
<div id="camera"><video playsinline muted></video><button class="main" id="start" type="button">Abrir câmera</button></div>
<form id="manual"><label>Código ou nome<input name="q" autocomplete="off" autocapitalize="characters" enterkeyhint="search"></label><button class="ghost">Buscar</button></form>
<div id="result" role="status" aria-live="assertive"></div></main>` });
}
