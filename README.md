# Ticket Manager

Sistema de gestão de tickets de suporte que coleta mensagens de **Microsoft Exchange (e-mail)** e **Microsoft Teams** via Microsoft Graph, tria com IA e organiza o fluxo de aprovação/atendimento.

**Versão:** 1.10.0  
**Autor:** Caio Correia  
**Licença:** Proprietária — ver [LICENSE](./LICENSE) · mudanças em [CHANGELOG.md](./CHANGELOG.md)

---

## Visão geral

O Ticket Manager monitora contas autorizadas, importa mensagens como *external traces*, analisa com IA (provedor escolhido no Admin, com reserva) e permite que operadores aprovem, ignorem ou convertam itens em tickets.

Principais capacidades:

- Sync de inbox Exchange (`Mail.Read`)
- Sync de chats e canais Teams (`Chat.Read.All`, `ChannelMessage.Read.All`, `Team.ReadBasic.All`)
- Triagem IA: provedor escolhido no Admin → o outro como reserva → Mock
- **Resolução redigida pela IA** ao fechar o chamado, e revisão em lote dos encerrados sem resolução
- Painel Admin (configuração, sync manual, revisão de traces)
- Operadores ADMIN e TECHNICIAN (técnicos via Portal)
- Relatórios & KPIs unificados do setor (SLA, MTTR, MTTFR, export Excel)
- **Estoque TI**: dashboard em tempo real sincronizado com a planilha de inventário no SMB (edição com aprovação do admin e histórico)
- Persistência PostgreSQL (Prisma)

---

## Stack

| Camada | Tecnologia |
|--------|------------|
| Framework | Next.js 16 (App Router) |
| UI | React 19 + Tailwind CSS 4 |
| ORM | Prisma 7 |
| Banco | PostgreSQL (ex.: Supabase) |
| Integrações | Microsoft Graph (Azure AD app) |
| IA | Google Gemini (`@google/generative-ai`) + Custom AI opcional |
| Processo (prod) | PM2, porta **9120** |

---

## Pré-requisitos

- Node.js 20+ (recomendado)
- npm
- PostgreSQL acessível (`DATABASE_URL`)
- App Azure AD com permissões Graph + Admin Consent
- Conta com acesso ao servidor de deploy (opcional)

---

## Variáveis de ambiente

Copie `.env.example` para `.env` e preencha (nunca commite secrets):

| Variável | Descrição |
|----------|-----------|
| `DATABASE_URL` | Connection string PostgreSQL (pooler IPv4 ok); precisa acessar `public.users_unified` e `ticket_support` |
| `JWT_SECRET` | Mesmo secret do EmployeeHub/Portal — valida soft-SSO (`abzToken`) e assina sessão se `TM_SESSION_SECRET` ausente |
| `TM_SESSION_SECRET` | Opcional — secret dedicado do cookie de sessão do Ticket-Manager |
| `PORTAL_JWT_COOKIE` | Nome do cookie JWT do Portal (default `abzToken`) |
| `MS_GRAPH_CLIENT_ID` | Application (client) ID do app Azure |
| `MS_GRAPH_CLIENT_SECRET` | Client secret do app |
| `MS_GRAPH_TENANT_ID` | Directory (tenant) ID |
| `GEMINI_API_KEY` | Chave Gemini (opcional se já existir em SystemConfig) |
| `SMB_HOST` / `SMB_SHARE` / `SMB_DOMAIN` | Servidor, share e domínio da planilha de inventário |
| `SMB_USER` / `SMB_PASS` | Credenciais SMB (sem `SMB_PASS` o Estoque TI fica desativado) |
| `SMB_TERMOS_DIR` | Pasta de rede dos termos assinados (padrão `11. TI/16 - Termos de Responsabilidade/Termo de Responsabilidade`) |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Leitura da assinatura cadastrada no Portal (bucket privado). Somente servidor |
| `SMB_PATH` / `SMB_BACKUP_DIR` | Arquivo `.xlsx` e pasta das cópias diárias de segurança |
| `SMB_POLL_SECONDS` | Intervalo de verificação da planilha (padrão 20) |

Configurações adicionais ficam em **SystemConfig** (banco / Admin UI), não necessariamente no `.env`.

---

## Autenticação (Admin vs Client)

| Área | Fonte de credenciais |
|------|----------------------|
| **Operador ADMIN** | Tabela `ticket_support.SupportUser` (hash SHA-256 local) — aba **Operador** |
| **Operador TECHNICIAN** | Mesmas credenciais do Portal (`users_unified`, bcrypt) — aba **Operador**; o TM reconhece o `SupportUser` TECHNICIAN vinculado ao e-mail/`portalUserId` |
| **Cliente** | Mesmas credenciais do Portal / EmployeeHub (`public.users_unified`, bcrypt) — aba **Cliente (Portal)** |

### Técnicos (v1.3.1)

1. Em **Admin → Configurações → Técnicos**, busque um usuário do Portal (nome/e-mail) e selecione.
2. Não há senha local: o login do técnico é o do Portal.
3. Configure `monitoredEmails`, `monitoredTeamsAccounts`, `receiveMode` e `active`.
4. API de busca: `GET /api/settings/technicians/portal-users?q=` (ADMIN).
5. Criação: `POST /api/settings/technicians` com `{ portalUserId | email, monitoredEmails?, … }` — sem `password`.

Fluxo do client:

1. Em `/`, escolha **Cliente (Portal)** e entre com e-mail/senha do Portal → TM valida bcrypt em `users_unified` → upsert/vínculo em `SupportUser` → cookie de sessão JWT (`session`) com role `EMPLOYEE`.
2. Soft-SSO: se o browser já tiver o cookie JWT do Portal (`abzToken`) e `JWT_SECRET` for o mesmo, `POST /api/auth/sso` cria a sessão do client sem pedir senha de novo (só funciona se o cookie for visível no host do TM — mesmo site/domínio pai).
3. Logout limpa o cookie `session` do TM (não encerra a sessão do Portal em outro domínio).
4. API: `POST /api/auth/login` aceita `area: "client" | "admin" | "auto"`.

Smoke local: `node scripts/smoke-portal-auth.mjs` (opcional: `PORTAL_TEST_EMAIL` + `PORTAL_TEST_PASSWORD`).

---

## Relatórios & KPIs

Disponível em **Admin → Relatórios & KPIs** (dados setoriais para ADMIN e TECHNICIAN). O motor compartilhado fica em `src/lib/kpi-metrics.ts` e alimenta a UI, `GET /api/kpi` e o export Excel (`GET /api/export`).

### Onde olhar na UI

1. Faça login como operador.
2. Abra a aba **Relatórios & KPIs**.
3. Escolha o período: Hoje, 7d, 30d, 90d ou intervalo customizado.
4. Confira cards (total, resolução, MTTR, compliance SLA, estouros, backlog, MTTFR) e breakdowns por técnico / prioridade / SLA.
5. Exporte Excel — as abas de resumo/KPIs usam as mesmas fórmulas.

### Definições

| Métrica | Significado |
|---------|-------------|
| **SLA de resolução** | Meta por prioridade (tempo corrido, não horário comercial): Urgente/Alta **2h**, Média **24h**, Baixa **72h**. |
| **Cumprido** | Ticket resolvido/fechado dentro da meta. |
| **Estourado** | Aberto além da meta, ou resolvido após a meta. |
| **No prazo** | Ainda aberto e dentro da meta — **não** entra no denominador da compliance. |
| **Compliance SLA %** | `cumpridos ÷ (cumpridos + estourados) × 100`. |
| **MTTR** | Média de `(resolvedAt − createdAt)` nos tickets Resolvidos/Fechados com data válida. |
| **MTTFR** | Média até a primeira mensagem de um remetente diferente do solicitante; sem resposta de agente, o ticket fica de fora da média. |

Fuso usado nos rótulos de período: `America/Fortaleza` (UTC−3).

### Smoke das fórmulas

```bash
node scripts/smoke-kpi-metrics.mjs
```

---

## Estoque TI (inventário em tempo real)

Aba **Estoque TI** do painel Admin. Cada linha das abas da planilha SMB (`inventario-2026.xlsx`) é um ativo; o servidor detecta mudanças no arquivo (hash, a cada `SMB_POLL_SECONDS`) e o dashboard atualiza ao vivo via SSE.

- **ADMIN**: edita, cria e exclui direto — a alteração é gravada no `.xlsx` (com cópia diária em `Antigos/`).
- **TECHNICIAN**: a alteração fica **pendente**; o admin **aprova, nega ou sobrescreve**.
- **Histórico**: quem alterou, antes/depois e quem decidiu (inclui edições feitas direto na planilha); o admin pode **reverter**.
- Requisitos: `smbclient` instalado no servidor (`apt install smbclient`), variáveis `SMB_*` e a migration `prisma/migrations/20261201_inventory/migration.sql` aplicada.
- **Tags automáticas e alertas** (sem responsável, sem serial, Windows 10, serial/asset repetido…), faixa "Precisa de atenção" e painel de detalhes por item.
- **Personalizar**: cor, cartões/tabela, colunas, alertas, tags por regra e destaques — salvos no navegador de cada usuário.
- A gravação altera só a aba editada (comentários e Tabelas do Excel são preservados); excluir esvazia a linha e um novo item reaproveita a primeira linha vazia.
- Evite deixar a planilha aberta no Excel durante a gravação.

---

## Termos de responsabilidade

Aba **Termos** do painel Admin (e bloco "Termos de responsabilidade" no Portal do Cliente). Usa o modelo `templates/AN-TI-002-R0.docx` (variável `TERMO_TEMPLATE_PATH` aponta para outro arquivo, se a TI publicar uma nova revisão).

- **Dados**: funcionário vem do Portal (`public.users_unified`: nome, função, setor, telefone, e-mail); equipamentos vêm do Estoque TI. Telefone/e-mail pessoais que o Portal não tem ficam editáveis antes de gerar.
- **Criação automática**: ao mudar o campo "Usuário" de um equipamento (painel ou planilha) nasce um rascunho de **entrega**; quando sai de quem já assinou, nasce o de **devolução**. Também dá para criar à mão.
- **Vínculos**: o campo "Usuário" da planilha é texto livre; a tela *Vínculos de usuários* liga cada nome a um cadastro do Portal (ou marca como "não é pessoa").
- **Assinatura**: o funcionário assina no Portal do Cliente (assinatura cadastrada no Portal ou desenhada na tela) ou o TI coleta no próprio dispositivo. Fica registrado data, IP e um código de verificação; termo assinado é imutável.
- **Exportar**: Word e PDF, com ou sem assinatura. O PDF exige LibreOffice no servidor (`apt install libreoffice-writer`; `LIBREOFFICE_BIN` opcional).
- **Termo ↔ estoque**: ao assinar, a planilha é atualizada sozinha. Entrega: *Usuário* = login corporativo da pessoa (sem e-mail corporativo, nome e sobrenome), *Status* = USO e quem tinha o item vai para *Último usuário*. Devolução: *Status* = ESTOQUE com *Usuário* vazio (abas com Status) ou *Usuário* = ESTOQUE (Monitores, Celulares); `ESTOQUE/defeito` se a devolução marcou defeito. Devolução nunca tira o item de uma terceira pessoa. A alteração fica no histórico do item (origem "termo") e do termo; se a planilha estiver aberta no Excel, o termo registra a falha e o botão **Atualizar estoque** tenta de novo (mostra antes o que vai mudar). No sentido inverso, trocar o *Usuário* (ou pôr ESTOQUE/DESCARTE no *Status*) pelo painel do estoque abre o termo preparado — entrega para quem recebeu, devolução para quem tinha termo assinado — com atalho para liberar ou coletar a assinatura; nome que o Portal não reconhece pede a pessoa e grava o vínculo.
- **Pasta de rede**: o termo assinado é copiado para `SMB_TERMOS_DIR` (`1 - ... (pdf)`, `2 - ... (word)`, `3 - ... Devolução (pdf)`), sem sobrescrever arquivos existentes.
- **Termos antigos**: *Importar termos antigos* (admin) lê os Words/PDFs que já estão na pasta de rede e cria o histórico (entrega assinada em papel + PDF escaneado anexo; devoluções com data e itens deduzidos, marcadas "conferir"). É seguro repetir. Todo termo de entrega, antigo ou novo, serve de origem para a **devolução** (*Registrar devolução*).
- **Leitura por IA**: os PDFs escaneados sem texto foram lidos uma vez por um modelo de visão local da VM (`src/lib/terms/legacy-ocr.ts`): condições das devoluções e equipamentos das entregas só com PDF; tudo marcado "Lido por IA — conferir".
- **Desligados**: o Portal marca quem foi desligado (situação do RH + data); a aba *Termos* mostra o selo, filtra e lista em *Rastrear → Desligados com equipamento* o que ainda consta com essas pessoas. Visão *Por funcionário* mostra o histórico em ordem cronológica.
- **Procedimento**: o sistema segue o PR-TI-01 (termo na admissão), o AN-TI-002 (devolução na rescisão) e o FR-GQ-SGQ-033 (arquivo cronológico, guarda de 5 anos). Desligado com equipamento gera rascunho de devolução de hora em hora; *Como funciona* explica cada etapa.
- **Trocas sem termo**: em *Rastrear → Em uso sem termo*, cada pessoa com aparelho diferente do que o termo lista ganha a sugestão *Criar termo de troca* (rascunhos de devolução do antigo + entrega do atual).
- **Termos unificados**: cada pessoa tem **uma entrega em aberto**; o que for entregue enquanto ela não assina entra nesse termo. Numa troca, a devolução do antigo e a entrega do novo são liberadas juntas e assinadas com **uma assinatura só** (cada termo mantém registro, código de verificação e arquivo próprios). Item entregue depois de tudo assinado gera termo próprio. *Criar rascunhos de todos* prepara de uma vez os termos de quem está em *Em uso sem termo*.
- **Rastreio**: *Rastrear* busca por pessoa ou equipamento (série, asset, IMEI, modelo) e mostra a linha do tempo dos termos cruzada com o estoque de hoje; a aba *Em uso sem termo* lista o que está com alguém sem termo vigente.
- Requisitos: migration `prisma/migrations/20261202_terms/migration.sql`, `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` (só no servidor) para usar a assinatura cadastrada no Portal.

## Setup local

```bash
git clone <url-do-repo>
cd Ticket-Manager
cp .env.example .env   # edite com seus valores
npm install
npx prisma generate
npm run dev
```

App de desenvolvimento: `http://localhost:3000`  
Produção local: `npm run build && npm start` (porta **9120**).

---

## Azure AD / Microsoft Graph

Crie (ou use) um App Registration com **Application permissions** e conceda **Admin Consent**:

| Permissão | Uso |
|-----------|-----|
| `Mail.Read` | Leitura de e-mails (Exchange) |
| `Chat.Read.All` | Chats 1:1 / grupo |
| `ChannelMessage.Read.All` | Mensagens de canais |
| `Team.ReadBasic.All` | Listar times (`joinedTeams`) |

Fluxo de token: `client_credentials` contra `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token` com scope `https://graph.microsoft.com/.default`.

Sem Admin Consent para Teams, o sync de e-mail pode funcionar enquanto Teams retorna **403**. As rotas de integração propagam `errors`/`warnings` e podem responder HTTP **502** quando o Graph falha.

---

## SystemConfig (Admin)

Chaves relevantes gerenciadas pela UI Admin / API `/api/settings`:

| Key | Função |
|-----|--------|
| `monitored_accounts` | Contas monitoradas (e-mails separados por vírgula) |
| `sync_since_date` | Data inicial de sync (ISO date) |
| `teams_enabled` | `true` / `false` |
| `exchange_enabled` | `true` / `false` |
| `gemini_api_key` | Chave Gemini (alternativa ao `.env`) |
| `ai_provider` | Preferência legada; **não impede** Gemini se houver key |
| `custom_ai_url` / `custom_ai_key` / `custom_ai_model` | Fallback OpenAI-compatible (endpoint completo `/v1/chat/completions`, token e nome do modelo; modelo vazio = `gpt-4o-mini`) |
| `sync_interval_minutes` | Reservado (sync atual é on-demand) |

Exemplo de configuração (placeholders — configure os UPNs reais no Admin / SystemConfig):

- `monitored_accounts` = `user@example.com, support@example.com`
- `teams_enabled` / `exchange_enabled` = `true`

Os defaults de código usam `user@example.com` apenas como fallback de demo. Em produção, defina as contas reais via Admin UI (elas ficam no banco e **não** são sobrescritas pelo deploy).

---

## Prioridade de IA

Ordem definida em `src/lib/ai.ts`:

1. **O provedor escolhido** em *Admin → Configurações de IA* (`ai_provider`): **Gemini** (`gemini_api_key` no SystemConfig ou `GEMINI_API_KEY` no env) ou **Custom AI** (URL OpenAI-compatible; rejeita HTML/non-JSON)
2. **O outro provedor**, se configurado, como reserva
3. **Mock** — heurística por palavras-chave

Cada provedor tem até 30 s para responder (12 s ao gerar ticket de uma pendência antiga). O log mostra quem respondeu e em quanto tempo (`[AI] CUSTOM ok em 3345ms`).

Modelos Gemini tentados em sequência (ex.: `gemini-3.5-flash` → `2.5` → `2.0` → `1.5` → `flash-latest`). O plano gratuito do Gemini aceita poucas requisições por dia; esgotada a cota, as chamadas caem na reserva.

### Onde a IA é usada

- **Varredura** (Teams/Exchange): decide se a mensagem é pendência e grava a triagem (título, categoria, prioridade, resumo) em `ExternalTrace.aiAnalysis`.
- **Gerar Ticket**: reaproveita a triagem gravada, sem chamar a IA de novo. Só chama se a pendência é anterior à 1.9.0 ou se na varredura nenhuma IA respondeu.
- **Direct Fix**: relatório de correção ao abrir um chamado (`POST /api/ai/suggest-fix`); fica guardado na sessão do navegador.
- **Resolução**: ao fechar um chamado, a IA redige a resolução a partir do relato, da conversa e do que o técnico digitou (`POST /api/ai/suggest-resolution`). Só o técnico grava. Se o chamado não mostra o que foi feito, o texto termina com `[confirmar ação executada]`.
- **Encerrados sem resolução**: na fila de tickets, o atalho *N sem resolução* lista os chamados fechados com resolução vazia ou genérica, pede sugestões em lote e salva só os textos revisados.

Requisito: migration `prisma/migrations/20261207_trace_ai_analysis/migration.sql` aplicada **antes** de subir o código.

---

## Sync Email / Teams

Sync é **manual** via Admin (ou APIs):

| Endpoint | Função |
|----------|--------|
| `POST /api/integrations/exchange` | Sync e-mail |
| `POST /api/integrations/teams` | Sync Teams |
| `GET /api/integrations/pending` | Traces pendentes |

Respostas incluem contagens e, em falha Graph, `errors` / `warnings`.

---

## Deploy no servidor (PM2)

Ambiente de produção típico (servidor Linux):

| Item | Valor |
|------|-------|
| Host | servidor Linux do mantenedor |
| Path | `/home/caio/ticket-manager` |
| Processo PM2 | `ticket-manager` |
| Porta | `9120` |

Sync de código (exemplo com rsync, **preservando** `.env` do servidor):

```bash
rsync -avz --delete \
  --exclude node_modules --exclude .next --exclude .env --exclude .git \
  ./ USER@HOST:/home/caio/ticket-manager/
```

Substitua `USER@HOST` pelo usuário e hostname SSH do seu servidor.

No servidor:

```bash
cd /home/caio/ticket-manager
npm install
npx prisma generate
npm run build
pm2 restart ticket-manager
# ou: pm2 start npm --name ticket-manager -- start
pm2 status
curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:9120/
```

O script `npm start` já sobe em `-p 9120`.

---

## Estrutura relevante

```
src/
  app/
    admin/                 # Painel administrativo
    client/                # Área do cliente
    api/
      integrations/        # exchange, teams, approve, ignore, pending
      tickets/             # CRUD tickets + messages
      kpi/                  # Relatórios setoriais (SLA/MTTR/MTTFR)
      export/               # Excel alinhado ao motor de KPIs
      settings/            # SystemConfig
      ai/                  # suggest-fix
      auth/                # login / me / logout
  components/
    kpi-dashboard.tsx      # UI Relatórios & KPIs
  lib/
    ai.ts                  # Gemini → Custom → Mock
    kpi-metrics.ts         # Motor compartilhado SLA/MTTR/MTTFR
    microsoft.ts           # Graph token + coleta
    db.ts                  # Prisma / PostgreSQL
prisma/                    # Schema Prisma
LICENSE                    # Licença proprietária
CHANGELOG.md               # Histórico de versões
scripts/smoke-kpi-metrics.mjs
tasks.md                   # Checklist de alto nível
```

---

## Licença

Software **proprietário** (`package.json` → `"license": "SEE LICENSE IN LICENSE"`). Cópia, redistribuição, venda e uso comercial sem autorização escrita do autor (**Caio Correia**) são proibidos. Uso interno apenas por pessoas autorizadas pelo autor.

Detalhes: [LICENSE](./LICENSE)

Dependências de terceiros (`node_modules`) permanecem sob as licenças dos respectivos pacotes; este repositório não redistribui o código-fonte delas.

---

## Troubleshooting

| Sintoma | Causa provável | Ação |
|---------|----------------|------|
| Teams sync 0 itens / 403 | Falta Application permission ou Admin Consent | Conceder `Chat.Read.All`, `ChannelMessage.Read.All`, `Team.ReadBasic.All` + consent |
| API responde 502 no sync | Graph falhou; erros não são mais engolidos | Ver `errors`/`warnings` no JSON e logs PM2 |
| IA lenta / HTML na Custom AI | URL Custom devolve HTML (não JSON) | Corrigir a URL ou escolher Gemini em Configurações de IA |
| IA responde com texto genérico | Cota diária do Gemini esgotada (`429`) e sem reserva | Configurar a Custom AI ou escolher outro provedor |
| Token Graph inválido | Secrets errados ou com aspas | Conferir `MS_GRAPH_*` sem aspas extras |
| Build falha no server | Dependências / Prisma desatualizados | `npm install && npx prisma generate && npm run build` |

Logs úteis:

```bash
pm2 logs ticket-manager --lines 100
```

---

## Versionamento

- Semântico em `package.json` (atual: **1.10.0**)
- Tags Git: `v1.10.0`, `v1.9.0`, …
- Histórico: [CHANGELOG.md](./CHANGELOG.md)
- Repositório privado no GitHub (conta do mantenedor)
