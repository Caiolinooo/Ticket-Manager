# Changelog

Todas as mudanças relevantes do Ticket Manager são documentadas neste arquivo.

Formato inspirado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
Versionamento: [SemVer](https://semver.org/lang/pt-BR/).

## [1.4.0] - 2026-12-01

### Added
- Aba **Estoque TI** (`InventoryDashboard`): inventário de ativos sincronizado em tempo real com a planilha `inventario-2026.xlsx` no servidor SMB (abas `laptop-desktop`, `Monitores`, `Celulares`, `Impressoras`).
- Indicadores (ativos, em estoque, em uso, aguardando aprovação), gráficos por tipo e por planilha, busca e filtros; atualização ao vivo via SSE (`/api/inventory/stream`) com releitura de segurança a cada 30 s.
- Edição pelo dashboard grava de volta no `.xlsx` (ExcelJS, preserva formatação) com cópia diária de segurança em `Antigos/`.
- Controle por usuário: **ADMIN** aplica direto; **TECHNICIAN** gera alteração pendente que o admin **aprova, nega ou sobrescreve**; histórico completo (autor, decisão, antes/depois) com **reverter**. Edições feitas direto na planilha também entram no histórico.
- Watcher no servidor (`src/instrumentation.ts`): detecta mudança da planilha por hash (`SMB_POLL_SECONDS`, padrão 20 s) e sincroniza.
- Tabelas `InventoryItem` e `InventoryChange` (migration `20261201_inventory`) e rotas `GET/POST /api/inventory`, `PATCH/DELETE /api/inventory/[id]`, `GET /api/inventory/changes`, `POST /api/inventory/changes/[id]`, `POST /api/inventory/sync`.
- Variáveis `SMB_*` no `.env.example`. Requer `smbclient` instalado no servidor.

### Changed
- `next` 16.2.10 → 16.4.6; `xlsx` → 0.20.3 (distribuição oficial SheetJS); `overrides` para `uuid` e `effect`. `npm audit`: 0 vulnerabilidades (antes: 2 críticas, 22 altas).
- Lint zerado (`eslint src` sem erros/avisos): `catch` tipados com `errMsg` (`src/lib/errors.ts`), tipos de navegação no Admin, efeitos sem `setState` síncrono, relógio do KPI em estado.
- `package.json` → **1.4.0**.

## [1.3.2] - 2026-07-30

### Added
- Motor compartilhado `src/lib/kpi-metrics.ts` (fonte única para UI, `GET /api/kpi` e export Excel).
- Aba **Relatórios & KPIs** (`KpiDashboard`): total, taxa de resolução, MTTR, MTTFR, compliance SLA, estouros e backlog.
- Filtros de período: Hoje, 7d, 30d, 90d e intervalo personalizado.
- Breakdowns por técnico, prioridade, status, categoria e fonte; tendência de volume diário.
- Smoke unitário `scripts/smoke-kpi-metrics.mjs`.
- `CHANGELOG.md` e documentação de Relatórios & KPIs no README.

### Changed
- `GET /api/kpi` com summary, breakdowns, trends e filtro `dateFrom`/`dateTo`.
- Export Excel (`GET /api/export`) alinhado às mesmas definições de SLA/MTTR/MTTFR.
- LICENSE: nota explícita de que dependências npm permanecem sob as licenças próprias.
- `package.json` → **1.3.2**.

### SLA / métricas (tempo corrido)
- Urgente / Alta: 2h · Média: 24h · Baixa: 72h.
- Cumprido = resolvido dentro da meta; estourado = aberto ou resolvido após a meta; no prazo = aberto ainda dentro da meta.
- Compliance = cumpridos ÷ (cumpridos + estourados); tickets “no prazo” fora do denominador.
- MTTR = média `(resolvedAt − createdAt)` em Resolvidos/Fechados; MTTFR = média até 1ª mensagem de agente.

## [1.3.1] - 2026-07-28

### Added
- Técnicos vinculados a usuários do Portal (`portalUserId` / `authSource`).
- Busca de usuários Portal e login do técnico com credenciais do Portal (bcrypt).

## [1.3.0] - 2026-07-28

### Added
- Routing multi-operador (`accountUpn`), sync unificado e KPIs de setor para ADMIN e TECHNICIAN.
- Matriz de permissões operador ADMIN vs TECHNICIAN.

## [1.2.2] - 2026-07

### Fixed
- Cookies de sessão em deploys HTTP (`Secure` condicional) para evitar loop de login.

## [1.2.1] - 2026-07

### Fixed
- Separação do login Cliente (Portal) da área Operador.

## [1.2.0] / [1.1.0] / [1.0.x]

- Agrupamento de traces, Direct Fix / auditoria, portal client auth, baseline do produto.

[1.4.0]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.3.2...HEAD
[1.3.2]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.2.2...v1.3.0

