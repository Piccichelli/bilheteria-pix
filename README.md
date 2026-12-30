# Bilheteria Pix

Sua própria bilheteria para festas pequenas. O comprador paga com Pix, o dinheiro cai direto na sua conta e o ingresso sai na hora, com QR code para a entrada.

**[Baixar para Windows](https://github.com/Piccichelli/bilheteria-pix/releases/latest/download/bilheteria-pix-windows.zip)**: extraia a pasta e abra **Abrir bilheteria**. O site roda no seu computador, e as vendas ficam salvas nele.

Cada pessoa usa a sua cópia e as próprias contas. Não há servidor central, mensalidade nem comissão deste projeto.

![Página de uma festa de exemplo, com os ingressos e o formulário de compra](docs/pagina-da-festa.jpg)

<img src="docs/ingresso.jpg" width="260" alt="Ingresso com QR code e código de entrada"> <img src="docs/porta.jpg" width="260" alt="Leitor da porta com o botão Confirmar entrada">

## O que faz

- **Venda:** tipos de ingresso, lotes, cupons e cortesias, com um ingresso por CPF em cada festa
- **Pagamento:** automático pelo Mercado Pago, ou taxa zero com a sua chave Pix e aprovação manual
- **Depois da compra:** ingresso na tela e por e-mail, troca de nome e devolução pelo painel
- **Porta:** link com PIN para a equipe validar pela câmera, pelo código ou pelo nome

## Quanto custa

O app é gratuito. No modo automático, o Mercado Pago desconta a taxa dele de cada venda: 0,99% por Pix em dezembro de 2026. Confira a da sua conta em Seu negócio > Custos. Rodando no seu computador, não há custo de hospedagem. O e-mail tem um plano gratuito que costuma bastar para uma festa pequena, mas os limites mudam.

## Usar no seu computador

1. **Baixe** o [pacote para Windows](https://github.com/Piccichelli/bilheteria-pix/releases/latest/download/bilheteria-pix-windows.zip), clique nele com o botão direito e escolha **Extrair tudo**. Guarde a pasta em um lugar fixo, como Documentos.
2. **Abra** o arquivo **Abrir bilheteria** com dois cliques. O painel aparece no navegador; crie a sua senha.
3. **Siga os Primeiros passos** na tela: conectar o Mercado Pago, configurar o e-mail e criar a festa. Antes de conectar, dá para testar com pagamentos simulados.
4. **Clique em Colocar no ar.** O app cria um link público, sem conta e sem mexer no roteador. Mande esse link para os compradores.

O Windows pode mostrar "O Windows protegeu o computador", porque o programa não tem assinatura paga. Se você baixou desta página, clique em **Mais informações** e em **Executar assim mesmo**.

### O que saber antes de vender

- **O site só funciona com o computador ligado,** com internet, sem suspender e com a janela da bilheteria aberta.
- **O link muda toda vez que você fecha e abre o app.** Divulgue o link novo. Os ingressos já vendidos continuam valendo na porta, e o QR code vai anexado no e-mail.
- **O link demora um pouco.** Em dezembro de 2026, a Cloudflare estava com [atrasos nesse serviço](https://github.com/cloudflare/cloudflared/issues/1835): nos nossos testes, de 2 a 8 minutos, mas há relatos de mais de 20. O painel avisa quando estiver funcionando. Abra o app bem antes de divulgar e, no dia da festa, bem antes da entrada.
- **O túnel gratuito não tem garantia de funcionamento.** A Cloudflare o [oferece para testes](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/). Serve para uma festa pequena; para não depender dele, use um endereço fixo ou a hospedagem, abaixo.
- **Na porta, os celulares também usam o link.** O computador precisa ficar ligado até o fim da entrada. Leve a lista impressa, que fica na aba Porta.
- **Faça cópia da pasta `dados`** com a bilheteria fechada. Ela guarda as vendas, os dados dos compradores e as suas chaves: não mande para ninguém.

Para atualizar, extraia a versão nova em outro lugar e copie a sua pasta `dados` para dentro dela.

### Contas que você vai precisar

- **[Mercado Pago](https://www.mercadopago.com.br), para receber.** Cadastre uma chave Pix na conta. Em [Suas integrações](https://www.mercadopago.com.br/developers/panel/app), crie uma aplicação com **Checkout Transparente** e, se perguntarem, **API de Pagamentos**. Em **Credenciais**, escolha **Produção** e copie o **Access Token**. No modo taxa zero, basta a sua chave Pix.
- **[Brevo](https://www.brevo.com), para o e-mail (recomendado).** Confirme um remetente e crie uma **chave de API** só com permissão para e-mails transacionais.

### Mac, Linux e endereço fixo

Com o [Node.js 22](https://nodejs.org), baixe o código em **Code > Download ZIP**, rode `npm install` e `npm start` e abra `http://localhost:3000/admin`. Para o botão **Colocar no ar**, instale também o [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).

Se você já tem um endereço `https://` que aponta para o seu computador, como um túnel próprio, escreva-o em `BASE_URL` no arquivo de configuração e reinicie. O link deixa de mudar. O túnel precisa repassar o cabeçalho `X-Forwarded-For`, que o app usa para reconhecer quem vem de fora.

## Hospedar na internet

Para o site ficar no ar com o computador desligado e com o mesmo endereço. Dá mais trabalho e pede contas no GitHub, no Turso e no Render.

1. **Código:** faça um *fork* deste repositório no seu GitHub.
2. **Banco de dados:** no [Turso](https://turso.tech), crie um banco, de preferência na Virgínia (us-east-1), e copie a URL, que começa com `libsql://`, e um token de leitura e escrita sem data de expiração. Se perguntarem o tipo do banco, escolha **libSQL**.
3. **Hospedagem:** no [Render](https://render.com), escolha **New > Blueprint**, selecione o seu repositório e preencha:

   | Campo | Valor |
   |---|---|
   | `ADMIN_PASSWORD` | A senha do seu painel, com 10 caracteres ou mais |
   | `MP_ACCESS_TOKEN` | O Access Token de produção |
   | `DATABASE_URL` | A URL do banco no Turso |
   | `DATABASE_AUTH_TOKEN` | O token do banco no Turso |
   | `BREVO_API_KEY` | Opcional: a chave de API do Brevo |
   | `MAIL_FROM` | Opcional: o remetente verificado no Brevo |
   | `MAIL_FROM_NAME` | Opcional: o nome que aparece no e-mail |

4. **Cópia de segurança:** em **Environment**, copie o `APP_SECRET` gerado e guarde fora do Render. Sem ele, os CPFs salvos ficam ilegíveis. Não o troque depois de começar a vender.
5. **E-mail (recomendado):** no [Brevo](https://www.brevo.com), verifique um remetente e crie uma chave de API com permissão só para **E-mails transacionais**. Preencha os três campos acima, ou adicione-os depois em **Environment**. Em seguida, use **Configurações > Enviar teste** no painel.

   O Brevo pode [bloquear servidores que não reconhece](https://help.brevo.com/hc/en-us/articles/5740111683858-Block-unknown-IP-addresses-for-API-security), mesmo que o envio funcione no começo. Em **Settings > Security > Authorized IPs**, autorize os endereços de saída do seu serviço no Render. Se algum e-mail falhar, o painel mostra o motivo na página inicial.

O painel fica em `/admin`, no endereço que o Render criar. Se usar domínio próprio, adicione também `BASE_URL`, com `https://`.

**Nunca coloque chaves no GitHub.** Elas ficam só no seu computador e nas variáveis do Render.

## Antes da primeira venda

- Venda um ingresso de R$ 1 com Pix real, confira se o e-mail chegou e devolva pelo painel. Use CPF e e-mail diferentes dos da sua conta do Mercado Pago.
- Abra o leitor da porta nos celulares que serão usados. A câmera só funciona pelo link público, que começa com `https://`.
- Se hospedar no Render: no plano gratuito, ele [suspende o site após 15 minutos sem visitas](https://render.com/docs/free), e o primeiro acesso depois disso leva cerca de 1 minuto. Eles não recomendam esse plano para uso sério. Durante as vendas e no dia da festa, considere um plano pago.
- Baixe e imprima a lista de emergência na aba Porta. O leitor precisa de internet.

## Sua responsabilidade como organizador

Quem usa uma cópia é responsável pela festa, pelas devoluções e pelos dados dos compradores.

- **Dados pessoais:** o app guarda nome, CPF, WhatsApp e e-mail. O CPF é criptografado, aparece completo só no painel e é apagado 30 dias depois da festa, se o app estiver aberto (ou na próxima vez que abrir); os outros dados permanecem. No modo automático, nome, e-mail e CPF também vão para o Mercado Pago. Veja o que a LGPD exige de você.
- **Desistência:** compras pela internet têm prazo de arrependimento no Código de Defesa do Consumidor. O painel indica os pedidos feitos dentro de 7 dias.
- **Meia-entrada, alvará e impostos** seguem as regras da sua cidade e do seu evento.

O projeto é oferecido como está, sem garantia, e não tem vínculo com o Mercado Pago nem com os outros serviços citados.

## Como o pagamento é confirmado

O app consulta o Mercado Pago e só emite o ingresso se o pagamento estiver aprovado, com o valor exato e para aquele pedido. O aviso recebido pela internet nunca libera ingresso sozinho: ele só faz o app consultar na hora. Valor errado ou Pix fora do prazo aparece em **Para resolver**, onde você libera ou devolve.

No modo taxa zero, cada pedido tem centavos diferentes. Procure o valor exato **no extrato do banco**, nunca no comprovante enviado pela pessoa.

## Para quem programa

Node 22, Express e SQLite (libSQL), sem etapa de build. `npm run dev` reinicia a cada alteração, `npm test` roda os testes e `npm run pacote` monta o zip do Windows em `dist/`. Uma tag `v1.2.3` publica o pacote na página de downloads.

- As regras de venda ficam em `src/sales.js`, e o link público, em `src/tunnel.js`.
- Um novo provedor de Pix entra como mais um arquivo em `src/payments/`.
- Rode **uma única instância** do app. Os horários são sempre os de Brasília.

Sugestões e correções são bem-vindas. Se encontrar uma falha de segurança, não publique os detalhes em uma *issue*: use **Security > Report a vulnerability**.

## Licença

[MIT](LICENSE): pode usar, modificar e distribuir, inclusive comercialmente, mantendo o aviso de licença.
