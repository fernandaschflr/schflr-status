# SCHFLR Status

Painel de monitoramento de instabilidades dos serviços digitais usados pela SCHFLR. Roda inteiro no **plano gratuito da Cloudflare**: Workers + Static Assets + Cron Triggers + Workers KV.

- Verificação automática **a cada 5 minutos**, com o painel aberto ou fechado
- Dados **somente de fontes oficiais**. Sem scraping de HTML e sem incidentes inventados
- Status: Operacional, Instabilidade, Interrupção, Manutenção, Sem dados, Sem confirmação
- **Falha do monitoramento** (a fonte não respondeu) é separada de **falha do serviço**
- Alertas opcionais (Telegram e/ou e-mail) com confirmação e sem duplicadas
- Interface em português do Brasil, horário de Brasília (America/Sao_Paulo)

## Fontes de dados

| Serviço | Fonte | Tipo | Confiabilidade |
|---|---|---|---|
| Gmail, Google Drive, Google Agenda, Google Meet | Google Workspace Status Dashboard `incidents.json` | JSON oficial | Alta |
| Monday | `status.monday.com/api/v2/summary.json` | API oficial Statuspage | Alta |
| ClickUp | `status.clickup.com/api/v2/` (summary + incidents) | API oficial de status | Alta |
| Outlook / Hotmail | `status.cloud.microsoft/api/posts/m365Consumer` | JSON público da página oficial, não documentado | Média |
| Microsoft 365 | **Microsoft Graph Service Health** (se configurada) ou `status.cloud.microsoft/api/posts/mac` | API oficial / JSON público com cobertura parcial | Alta / Média |
| WhatsApp | Nenhuma | Sem fonte automatizável | Exibe “Sem confirmação” + links manuais |

Observações importantes:

- **Microsoft 365 sem Graph**: o feed público só registra falhas amplas que impedem o acesso ao Service Health do Admin Center. Para cobertura real do tenant, configure a Graph (abaixo).
- **Microsoft (status desconhecido)**: se a Microsoft publicar um valor de status que o sistema não reconhece, o cartão mostra “Sem dados” com o texto original. Nunca há interpretação por suposição.
- **WhatsApp**: a Meta não publica status automatizável para o WhatsApp comum. O metastatus.com cobre só a plataforma WhatsApp Business e não tem API documentada, por isso não é consultado.
- **Informativos do Google** (`SERVICE_INFORMATION`) aparecem como aviso, sem mudar o status.

## Estrutura

```
src/index.js              Worker: rotas da API e handler do cron
src/monitor.js            Verificação, comparação com o estado anterior, histórico e alertas
src/services.js           Catálogo de serviços (adicione novos aqui)
src/collectors/           Coletores: google, statuspage, microsoft (pública e Graph), manual
src/lib/                  HTTP com timeout, status normalizado, KV, alertas, fuso horário
public/                   Painel (HTML, CSS, JS, sem dependências externas)
test/                     Testes com incidentes SIMULADOS + amostras reais das fontes
scripts/check-sources.mjs Consulta as fontes reais agora, sem gravar nada
```

## API

| Rota | Uso |
|---|---|
| `GET /api/status` | Último estado (nenhum segredo é exposto) |
| `GET /api/history?service=gmail&limit=100` | Histórico de mudanças |
| `POST /api/refresh` | Atualização manual (no máximo 1 consulta às fontes a cada 3 min) |
| `GET /api/health` | 200 se a última verificação tem menos de 15 min, 503 se o monitor atrasou |
| `POST /api/test-alert` | Envia alerta de TESTE. Exige `Authorization: Bearer <ADMIN_TOKEN>` |

## Limites do plano gratuito

| Recurso | Limite gratuito | Uso estimado |
|---|---|---|
| KV gravações | 1.000/dia | ~288/dia (1 por verificação) + histórico só quando muda + atualização manual limitada |
| KV leituras | 100.000/dia | Poucas centenas a alguns milhares |
| Requisições Worker | 100.000/dia | Polling do painel a cada 60 s só com a aba visível |
| Cron Triggers | 5 por conta | 1 |
| Subrequisições | 50 por execução | ~6 a 9 |

Nenhum serviço pago é usado. Telegram e Resend têm uso gratuito.

## Configuração

### 1. Instalar e testar

```bash
npm install
npm test                 # 27 testes, incluindo incidentes simulados
npm run check:sources    # consulta as fontes reais agora
npm run dev              # painel local em http://localhost:8787
curl "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"   # dispara o cron localmente
```

### 2. KV

```bash
npx wrangler kv namespace create STATUS_KV
```
Copie o `id` retornado para `wrangler.jsonc` (o ID não é segredo).

### 3. Publicar

```bash
npx wrangler login
npx wrangler deploy
```

Ou automaticamente pelo GitHub Actions: cadastre em *Settings → Secrets and variables → Actions* os segredos `CLOUDFLARE_API_TOKEN` (modelo “Edit Cloudflare Workers”) e `CLOUDFLARE_ACCOUNT_ID`. Cada push na `main` roda os testes e publica.

### 4. Alertas no Telegram (opcional, gratuito)

1. No Telegram, fale com **@BotFather**, envie `/newbot` e copie o token.
2. Mande qualquer mensagem para o seu bot. Acesse `https://api.telegram.org/bot<TOKEN>/getUpdates` e copie `chat.id`. Para um grupo, adicione o bot ao grupo e faça o mesmo.
3. Grave os segredos:
```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler secret put ADMIN_TOKEN        # senha longa para o teste de alerta
```
4. Teste: `curl -X POST https://SEU-ENDERECO/api/test-alert -H "Authorization: Bearer SEU_ADMIN_TOKEN"`

### 5. Alertas por e-mail (opcional)

Usa o Resend (plano gratuito). Verifique o domínio remetente no Resend e grave:
`RESEND_API_KEY`, `ALERT_EMAIL_FROM` (ex.: `Status <status@seudominio.com.br>`), `ALERT_EMAIL_TO` (separe vários por vírgula).

### 6. Microsoft Graph (opcional, recomendado para Microsoft 365)

1. Entra ID → Registros de aplicativo → Novo registro.
2. Permissões de API → Microsoft Graph → **Permissões de aplicativo** → `ServiceHealth.Read.All` → Conceder consentimento do administrador.
3. Crie um segredo do cliente e grave `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`.

O cartão Microsoft 365 passa a usar a API oficial automaticamente.

## Como os alertas funcionam

- A primeira leitura de cada serviço vira linha de base, sem alerta.
- Uma mudança só gera alerta depois de confirmada em **2 verificações seguidas** (`ALERT_CONFIRMATIONS`), evitando alarme por oscilação.
- Cada alerta tem uma chave única gravada no KV: a mesma mudança nunca é enviada duas vezes.
- Recuperação (volta a Operacional) também gera alerta.
- **Falha do monitoramento** só alerta após 3 falhas seguidas (~15 min), com texto deixando claro que não significa queda do serviço. A volta da fonte também é avisada.
- “Sem confirmação” (WhatsApp) nunca gera alerta.
- WhatsApp como canal de alerta: só com WhatsApp Business Platform oficial e aprovação posterior.

## Adicionar serviços

Inclua um objeto em `src/services.js`:

```js
{
  id: 'slack', name: 'Slack', group: 'mensageria',
  collector: 'statuspage', params: { base: 'https://status.exemplo.com' },
  links: [{ label: 'Status oficial', url: 'https://status.exemplo.com/' }],
}
```

Coletores disponíveis: `google` (passando `productId` do `products.json` do Google), `statuspage` (qualquer página com `/api/v2/summary.json`), `microsoftPublic`, `microsoftGraph`, `manual` (sem fonte automatizável). Rode `npm test` e `npm run check:sources` antes de publicar.

## Segurança

- Segredos apenas como *secrets* do Worker. Nunca no código nem no navegador (há teste garantindo isso).
- Consultas com timeout de 8 s e tratamento de erro por fonte: uma fonte fora do ar não derruba as outras.
- CSP restritiva, sem scripts de terceiros, todo texto vindo das fontes é escapado.
- Para restringir o acesso ao painel, use o **Cloudflare Access** (gratuito até 50 usuários).
