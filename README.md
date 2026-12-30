# Bilheteria Pix

Venda de ingressos com Pix, um ingresso por CPF, e conferência na porta pelo celular.

## Usar no computador (modo de teste)

1. Dê dois cliques em **Abrir bilheteria.bat**. Se a página abrir antes do app, recarregue.
2. Crie a senha do painel.
3. Cadastre uma festa, publique e faça uma compra. O botão "Simular pagamento" faz o papel do Pix.

Para fechar, feche a janela preta. Os dados ficam na pasta `data`.

No computador, só você acessa. Para vender, é preciso publicar.

## Publicar

Você vai criar as contas abaixo e colar os valores nas variáveis de ambiente da hospedagem. Não envie o arquivo `.env` para ninguém nem para o GitHub. Confira os limites dos planos gratuitos, que mudam.

| Variável | De onde vem |
|---|---|
| `APP_SECRET` | Texto aleatório de 32 caracteres ou mais. **Guarde uma cópia e não troque**: sem ele, os CPFs ficam ilegíveis. |
| `ADMIN_PASSWORD` | Senha do painel, com 10 caracteres ou mais |
| `BASE_URL` | Endereço do app, com `https://`. No Render é preenchido sozinho; informe se usar domínio próprio. |
| `DATABASE_URL`, `DATABASE_AUTH_TOKEN` | Banco no [Turso](https://turso.tech). A hospedagem gratuita apaga arquivos locais, por isso o banco fica fora dela. |
| `MP_ACCESS_TOKEN` | [Mercado Pago](https://www.mercadopago.com.br/developers): Suas integrações, criar aplicação, Credenciais de produção. A conta precisa ter uma chave Pix cadastrada. |
| `BREVO_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME` | [Brevo](https://www.brevo.com): chave de API e um remetente verificado |
| `NODE_ENV` | `production` |

Passo a passo:

1. **GitHub:** suba esta pasta para um repositório **privado**.
2. **Turso:** crie um banco, de preferência na região Virgínia (us-east-1), e copie a URL e um token de acesso.
3. **[Render](https://render.com):** New > Blueprint, escolha o repositório e preencha os valores pedidos. O arquivo `render.yaml` cuida do resto e gera o `APP_SECRET`. Copie esse valor em Environment e guarde fora do Render.
4. **Brevo:** depois, adicione `BREVO_API_KEY`, `MAIL_FROM` e `MAIL_FROM_NAME` em Environment.

Mantenha **uma única instância**.

O aviso de pagamento do Mercado Pago é configurado pelo próprio app em cada cobrança.

### Antes da primeira venda

- Compre um ingresso de R$ 1 com Pix real, confira se o e-mail chegou e devolva pelo painel.
- Abra o leitor da porta nos celulares que serão usados. A câmera só funciona no endereço `https://`.
- Planos gratuitos podem "dormir" sem visitas, e o primeiro acesso demora. No dia da festa, considere um plano pago.
- Baixe e imprima a lista de emergência na aba Porta. O leitor precisa de internet.

## Como o pagamento é confirmado

O app consulta o Mercado Pago e só emite o ingresso se o pagamento estiver aprovado, com o valor exato e para aquele pedido. Isso acontece quando chega um aviso, enquanto o comprador está na página e a cada minuto para pedidos pendentes. O aviso sozinho nunca libera ingresso.

Valor errado ou Pix fora do prazo aparece em **Para resolver**, onde você libera ou devolve.

No modo taxa zero, cada pedido tem centavos diferentes. Procure o valor exato **no extrato do banco**, nunca no comprovante enviado pela pessoa.

## Dados pessoais

O CPF é criptografado, aparece completo só no painel e é apagado 30 dias depois da festa. Ele também é enviado ao Mercado Pago, que o exige para gerar o Pix.

## Para quem for mexer no código

Node 22 ou mais novo. `npm test` roda os testes, `npm run dev` reinicia a cada alteração. As regras de venda ficam em `src/sales.js`; um novo banco entra como mais um arquivo em `src/payments/`.
