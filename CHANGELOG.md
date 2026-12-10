# Changelog

Todas as mudanças relevantes do Ticket Manager são documentadas neste arquivo.

Formato inspirado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
Versionamento: [SemVer](https://semver.org/lang/pt-BR/).

## [1.10.0] - 2026-12-10

### Added
- **Termo assinado atualiza o estoque**: ao assinar, a planilha do inventário é gravada sozinha. Entrega: *Usuário* = login corporativo da pessoa (sem e-mail corporativo, nome e sobrenome), *Status* = USO e quem tinha o equipamento vai para *Último usuário*. Devolução: *Status* = ESTOQUE com *Usuário* vazio (abas com Status) ou *Usuário* = ESTOQUE (Monitores e Celulares), `ESTOQUE/defeito` quando a devolução marca defeito; a pessoa fica em *Último usuário*. Devolução nunca tira o equipamento de uma terceira pessoa. A alteração aparece no histórico do item (origem "termo assinado") e no histórico do termo.
- **Atualizar estoque** na gaveta do termo assinado: mostra o que vai mudar, pede confirmação e grava. Serve para tentar de novo quando a planilha estava aberta no Excel na hora da assinatura (a falha fica no histórico do termo; a assinatura nunca é perdida) e para termos assinados antes desta versão.
- **Baixa ou entrada no estoque sugere o termo**: ao salvar (ou aprovar) uma troca de *Usuário* no painel do estoque, abre o termo preparado — entrega para quem recebeu, devolução para quem tinha entrega assinada — com **Abrir e coletar assinatura** e **Liberar para o funcionário assinar**, sem trocar de aba. Nome que o Portal não reconhece mostra as pessoas parecidas (o vínculo fica salvo) ou abre *Novo termo* com o equipamento já marcado; quem devolveu sem termo assinado no sistema ganha o atalho *Registrar devolução*.
- Rota `POST /api/terms/{id}/stock` (`?dry=1` só mostra o plano).

### Changed
- Pôr ESTOQUE, DESCARTE ou DEVOLVIDA no *Status* (mesmo deixando o nome em *Usuário*) conta como baixa e prepara a devolução, tanto pelo painel quanto editando a planilha direto.
- A devolução automática reconhece o equipamento de termos antigos em papel pelo número de série/asset quando o termo não está ligado à linha do estoque, e considera as contas duplicadas da pessoa no Portal.
- *Como funciona* (aba Termos) descreve a atualização automática da planilha.
- `package.json` → **1.10.0**.

### Fixed
- Termos assinados não mexiam no estoque: a devolução da Ana Torres (notebook 7MR7T73, 10/12) e a da Poliana Silva (monitor F4D2C03, 02/12) continuavam "em uso" na planilha.
- Mudar o *Usuário* no estoque criava o rascunho do termo em silêncio, só visível na aba Termos.

## [1.9.0] - 2026-12-07

### Added
- **Resolução redigida pela IA**: ao fechar um chamado, o campo de resolução já abre com um texto escrito pela IA a partir do relato e da conversa. O técnico pode digitar só o que fez ("troquei o toner") e clicar em **Redigir com IA**. Nada é salvo sem a confirmação do técnico; quando o chamado não mostra o que foi feito, a IA não inventa e termina o texto com `[confirmar ação executada]`.
- **Encerrados sem resolução**: na fila de tickets, o atalho **N sem resolução** lista os chamados fechados com resolução vazia ou genérica, pede sugestões à IA em lote (**Sugerir todas com IA**) e salva só os textos revisados. Texto ainda com a marca "a confirmar" não é aceito.
- Rota `POST /api/ai/suggest-resolution` e coluna `ExternalTrace.aiAnalysis` (migration `20261207_trace_ai_analysis`, aplicar antes do código).

### Changed
- **Gerar Ticket ficou imediato**: a triagem feita na varredura (título, categoria, prioridade, resumo) fica gravada na pendência e é reaproveitada. Antes a aprovação chamava a IA de novo e esperava de 4 a mais de 30 segundos. Pendências anteriores a esta versão ainda chamam a IA uma vez, com limite de 12 s por provedor.
- **Ordem da IA segue a tela de Configurações**: o provedor selecionado em *Admin → Configurações de IA* é usado primeiro e o outro fica de reserva. Antes o Gemini era sempre o primeiro, mesmo com a cota gratuita diária (20 requisições) esgotada.
- Botões **Gerar Ticket** e **Ignorar** mostram andamento e ficam bloqueados contra clique duplo; o resultado aparece na própria tela, sem caixa de alerta.
- O painel carrega tickets, indicadores, usuários e pendências em paralelo ao abrir.
- **Direct Fix** não chama a IA de novo ao reabrir um chamado já consultado na sessão; trocar de chamado no meio da resposta não mistura as sugestões.
- Gemini passa a ter tempo máximo de resposta (30 s), como a IA personalizada. O log informa o provedor que respondeu e o tempo.
- `package.json` → **1.9.0**.

### Fixed
- A resposta da IA personalizada era descartada quando o modelo devolvia a categoria como lista, e o ticket saía com título genérico por palavra-chave. A leitura da resposta agora aceita lista, texto em volta do JSON e prioridade fora do padrão.
- O ticket recém-criado a partir de uma pendência voltava sem solicitante, o que podia quebrar a fila de tickets ao exibi-lo sem recarregar a página.
- A resolução sugerida ao fechar deixou de ser o relatório do Direct Fix cortado em 500 caracteres.

## [1.8.4] - 2026-12-07

### Added
- **Termos unificados por pessoa**: cada pessoa tem **uma única entrega em aberto** (rascunho ou aguardando assinatura). *Novo termo*, termo de troca e atribuição pela planilha passam a incluir o equipamento nesse termo em vez de abrir outro; a tela avisa e o botão vira **Incluir no termo em aberto**. Devoluções da mesma entrega de origem também ficam em um termo só.
- **Liberar tudo junto**: a gaveta do termo mostra os outros termos em aberto da pessoa e libera todos de uma vez (**Liberar os N termos para o funcionário assinar**).
- **Uma assinatura para tudo**: a tela de assinatura (TI e funcionário) traz todos os termos em aberto da pessoa já marcados e assina devolução + entrega de uma vez. Cada termo mantém seu registro, código de verificação e arquivo. Para assinar só um, basta desmarcar os outros.
- **Criar rascunhos de todos** em *Rastrear → Em uso sem termo*: gera de uma vez os rascunhos de troca/entrega de todas as pessoas da lista. Nada é liberado para assinatura sem a TI conferir; repetir não duplica.

### Changed
- Item entregue depois que a pessoa já assinou tudo continua gerando um termo próprio; termos já assinados não são alterados.
- Ao assinar vários termos de uma vez, as cópias para a pasta de rede são feitas uma por vez.
- `package.json` → **1.8.4**.

## [1.8.3] - 2026-12-04

### Added
- **Modelo da IA personalizada configurável**: campo **Modelo (Opcional)** em *Admin → Configurações de IA* (chave `custom_ai_model`). Antes o sistema enviava sempre `gpt-4o-mini`, o que impedia usar como reserva um servidor que não tem esse modelo. Vazio continua usando `gpt-4o-mini`.

### Changed
- Tempo máximo de resposta da IA personalizada passou de 8 s para 30 s, para caber um relatório de auditoria completo escrito por um modelo de nuvem.
- O log da IA personalizada passa a mostrar o modelo usado.
- `package.json` → **1.8.3**.

## [1.8.2] - 2026-12-02

### Added
- **Sugestão de termo de troca** em *Rastrear → Em uso sem termo*: quando o termo da pessoa lista outro aparelho do mesmo tipo que não está mais com ela, a tela sugere a troca e o botão **Criar termo de troca** gera os rascunhos de **devolução** do antigo (ligada ao termo de origem, inclusive termos antigos em papel) e de **entrega** do que está com a pessoa hoje. Quem não tem termo nenhum recebe **Criar termo de entrega**. A sugestão é recalculada no servidor, cada aparelho antigo é usado uma vez e itens com rascunho em aberto não são duplicados (aparecem como "já tem rascunho em aberto — abrir").

### Changed
- `package.json` → **1.8.2**.

## [1.8.1] - 2026-12-02

### Fixed
- **"Em uso sem termo" mostrava equipamento coberto por termo** (ex.: iPhone 13 da Andresa): o cruzamento termo × planilha só reconhecia número de série/asset exatos. Agora, quando falta número de série em um dos lados (ou a planilha tem algo como "Entrada TAG"), o item casa pela **mesma pessoa + mesmo tipo + mesmo modelo**, se houver um único candidato; dois números de série diferentes continuam sendo aparelhos diferentes. Vale para lista, cards, gaveta, rastreio e desligados.
- "Em uso sem termo" lista só funcionários **ativos** (quem saiu está em *Desligados com equipamento*) e cada linha diz **o que o termo da pessoa lista no lugar** — quase sempre uma troca feita sem termo novo.
- Impressora passa a ser reconhecida como tipo de equipamento; só devolução **assinada** conta como devolvida; item repetido em termo posterior da mesma pessoa conta como renovado.
- Termos antigos: devolução do notebook anterior registrada na folha de 23/11/2026 (Caio) e página escaneada por engano anotada, conforme confirmação da TI.

### Changed
- `package.json` → **1.8.1**.

## [1.8.0] - 2026-12-02

### Added
- **Procedimento interno no sistema** (PR-TI-01 R1, AN-TI-002 e Mapa de Processo FR-GQ-SGQ-033), com o painel **Como funciona** na aba Termos:
  - **Admissão**: aba *Rastrear → Ativos sem termo* (todo colaborador assina o AN-TI-002 na admissão), com quem já tem equipamento na planilha primeiro.
  - **Desligamento**: quando o RH do Portal marca "Desligado" e a planilha ainda mostra equipamento com a pessoa, o sistema cria **sozinho, de hora em hora**, o rascunho de devolução ligado à entrega (nunca duplica); botão *Gerar rascunhos de devolução agora*.
  - **Guarda**: cada termo assinado mostra até quando deve ser guardado (5 anos após a devolução ou o desligamento).
  - **Planilha desatualizada**: devolução assinada mas planilha ainda mostrando o equipamento com a pessoa aparece como "Devolvido — planilha desatualizada".
- **Cards por funcionário**: um card por pessoa com o que está com ela pelos termos e o histórico de entregas e devoluções agrupado dentro.
- **Contas duplicadas no Portal** (conta corporativa + cadastro do RH da mesma pessoa) tratadas como uma só, pela conta ativa/corporativa — corrige pessoas ativas que apareciam como "desativadas" (ex.: Cristina Beghelli). Nunca junta quem o RH marcou como desligado.
- **Conferência dos termos antigos com o original**: selo *Conferido com o original*; leitura dos PDFs escaneados por dois leitores de IA (Gemini e IA local da VM) comparada com o Word e com o termo, e conferência visual das folhas manuscritas.
- Ao assinar desenhando na tela, o funcionário que ainda não tem assinatura no Portal pode marcar **"salvar também como minha assinatura no Portal"** (gravada só com o consentimento dele, nunca por cima de uma existente).

### Fixed
- Devoluções antigas corrigidas a partir do papel: datas manuscritas (ex.: 07/05 lido como 04/05 pelas IAs), condições e anotações, itens devolvidos (ex.: só o celular) e a entrega de origem certa.
- "Trocas de notebook" arquivadas na pasta de devolução eram termos de **entrega**; cópia duplicada anexada ao termo certo.
- A importação não reimporta as cópias que o próprio sistema salvou na rede nem cópias extras já anexadas.

### Changed
- `package.json` → **1.8.0**.

## [1.7.2] - 2026-12-02

### Added
- **Situação do funcionário no Portal** em toda a aba Termos: selo **Desligado em dd/mm/aaaa** (situação "Desligado" do RH no Portal, com a data), **Desativado no Portal** (conta inativa sem informação do RH) ou **Fora do Portal** (sem cadastro). Lê apenas a situação e a data do desligamento — nenhum outro dado do RH. Filtro "Desligados / desativados / Fora do Portal / Só ativos".
- Aba **Desligados com equipamento** no Rastrear (e contador no botão): equipamentos que a planilha ainda mostra com pessoas desligadas ou que constam em termo de entrega assinado sem devolução, do mais urgente (ainda com a pessoa) ao menos, com atalho **Registrar devolução**.
- Visão **Por funcionário**: histórico de cada pessoa em ordem cronológica pela data da assinatura (entrega antes da própria devolução; em troca no mesmo dia, devolução antes da nova entrega), com a devolução ligada à entrega de origem. A mesma ordem vale no Rastrear.

### Fixed
- Vínculo errado na importação dos termos antigos: um e-mail ou nome parecido ligava o termo a outra pessoa (ex.: "Marcelo Quirino da Silva" ligado a "Marcelo Afonso Silva", cozinheiro desligado). Agora o vínculo com o Portal só vale se os nomes forem compatíveis (cada palavra do nome mais curto aparece no mais longo); o nome impresso no papel é sempre mantido. Termos antigos reimportados e leitura por IA reaplicada.
- Equipamento só é ligado ao estoque quando o tipo confere (um número de série repetido entre notebook e celular não cruza mais) — também no rastreio.
- Status "No estoque" / "Hoje com outra pessoa" renomeados para **Divergência: planilha mostra…**, que é o que significam quando a entrega não tem devolução nem repasse.
- Sugestões da tela *Vínculos de usuários* não oferecem mais pessoas cujo nome do meio conflita.

### Changed
- `package.json` → **1.7.2**.

## [1.7.1] - 2026-12-02

### Added
- **Leitura (OCR) por IA local dos termos antigos escaneados**, feita uma única vez com o modelo de visão que já roda na VM (nada sai do servidor): `src/lib/terms/legacy-ocr.ts`. Nas **devoluções** preenche condições, defeitos e peças faltando escritos à mão; nas **11 entregas que só tinham o PDF** transcreve equipamentos, número de série (ligado ao estoque) e data. A data manuscrita só é aceita se for posterior à entrega e não depois da data do arquivo; fora disso mantém a data do arquivo. Tudo fica marcado "Lido por IA — conferir com o original" e o histórico do termo registra a leitura. Duas devoluções (Aislan, Caio) não tinham texto legível e ficaram como estavam.

### Changed
- `package.json` → **1.7.1**.

## [1.7.0] - 2026-12-02

### Added
- **Importação dos termos antigos** (botão *Importar termos antigos*, só administrador): lê os Words (`2 - ... (word)`) e PDFs escaneados (`1 - ...` e `3 - ... Devolução`) que a TI já guarda na pasta de rede. O Word é lido campo a campo (colaborador, equipamentos, data) e vira um termo de **entrega assinado em papel**; o PDF escaneado fica anexado. A pessoa é identificada pelo nome escrito *dentro* do documento (arquivos reaproveitados como modelo não confundem), pareando Word e PDF por pessoa e data. CPF do papel **não** é importado.
- PDFs de devolução (manuscritos, sem texto) viram termos de **devolução** ligados à entrega anterior, com data do arquivo e equipamentos deduzidos, sempre marcados **"conferir"**. A importação é idempotente (cada arquivo tem uma chave) e mostra uma prévia antes de gravar; nenhum arquivo da rede é alterado.
- **Devolução a partir de qualquer termo de entrega**, inclusive os antigos: botão *Registrar devolução* na gaveta do termo e fluxo *Novo termo → Devolução* por busca de nome/série. Itens que não estão no estoque também podem ser devolvidos; item já devolvido é bloqueado.
- **Rastreio** (botão *Rastrear*): por pessoa ou por equipamento (série, asset, IMEI, modelo), mostra a linha do tempo de todos os termos cruzada com o estoque de hoje e as mudanças de usuário registradas na planilha. Cada equipamento de uma entrega mostra sua situação: devolvido, com a pessoa hoje, passou para outra pessoa, hoje com outra pessoa, no estoque ou fora do estoque atual.
- Aba **Em uso sem termo**: equipamentos que a planilha mostra com um funcionário do Portal mas sem termo de entrega vigente.
- Filtro de origem (novos / antigos / antigos para conferir) e selo "antigo · papel" na lista; o administrador pode corrigir dados de termos antigos (fica no histórico). Termos antigos baixam o **arquivo original** (PDF escaneado ou Word), nunca um documento regerado; o funcionário vê os seus em "Meus termos".

### Changed
- Lista de termos ordenada pela data do termo; a devolução automática escolhe a entrega mais recente que contém o equipamento.
- `smb.ts`: `listDir`, `downloadDir` e `getFile`. Variável opcional `TERMOS_LEGACY_LOCAL_DIR` (somente testes).
- `package.json` → **1.7.0**.

## [1.6.0] - 2026-12-02

### Added
- Aba **Termos** no Admin: termos de responsabilidade (modelo `AN-TI-002-R0`) de **entrega** e de **devolução** preenchidos automaticamente com os dados do Portal (`users_unified`: nome, função, setor, telefone, e-mail) e do Estoque TI (equipamento, marca, modelo, série, asset, SO, IMEI).
- Geração do `.docx` sobre o próprio modelo da empresa (`templates/AN-TI-002-R0.docx`), sem alterar o restante do documento; mais de 3 equipamentos geram blocos extras; blocos e seções não são cortados entre páginas.
- **Criação automática**: quando o campo "Usuário" de um equipamento muda (pelo painel ou direto na planilha) nasce um rascunho de entrega para o funcionário; quando o equipamento sai de quem já assinou, nasce o rascunho de devolução. Atribuições seguidas são agrupadas num único rascunho. Também há criação manual.
- **Assinatura**: o funcionário assina no Portal do Cliente com a assinatura cadastrada no Portal ou desenhada na tela; o TI também pode coletar a assinatura no próprio dispositivo (registrado como coleta assistida). Registra data, IP, navegador e um código de verificação (hash do conteúdo + assinatura); termo assinado não pode ser editado.
- **Exportação** em Word e PDF (LibreOffice no servidor), **com ou sem assinatura**.
- Cópia automática do termo assinado na pasta de rede (`SMB_TERMOS_DIR`): PDF em `1 - Termo de Responsabilidade (pdf)`, Word em `2 - ... (word)` e devoluções em `3 - ... Devolução (pdf)`, seguindo os nomes já usados pela TI e **sem sobrescrever** arquivos existentes.
- Tela **Vínculos de usuários**: liga os nomes do campo "Usuário" da planilha (texto livre) aos cadastros do Portal, com sugestões para erros de digitação, e permite marcar textos que não são pessoas (`ESTOQUE`, áreas). O reconhecimento automático casa por e-mail e por nome (32 de 51 nomes sem ajuda).
- Tabelas `AssigneeLink` e `ResponsibilityTerm` (migration `20261202_terms`) e rotas `/api/terms/*`.
- Variáveis `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (somente servidor, para ler a assinatura do bucket privado `user-signatures`) e `SMB_TERMOS_DIR` no `.env.example`.

### Changed
- `package.json` → **1.6.0**.

## [1.5.0] - 2026-12-02

### Added
- Dashboard **Estoque TI** redesenhado: cartões no estilo "etiqueta de patrimônio" (ícone por tipo, asset-name em destaque), modo tabela, agrupamento por aba da planilha, ordenação e atalho `/` para a busca.
- **Tags reconhecidas automaticamente**: estado (em estoque, em uso, alugado, baixado), sistema operacional e alertas (sem responsável, sem serial, sem asset-name, Windows 10, serial ou asset-name repetido, alterado em 7 dias, aguardando aprovação), com filtro por chip e contagem.
- Faixa **Precisa de atenção** com contagens clicáveis que filtram a lista.
- Painel lateral de detalhes do item: todos os campos com botão de copiar, chave do Windows/IMEI mascarados, destaque colorido e histórico do próprio item.
- **Personalizar**: cor de acento, cartões/tabela, densidade, colunas extras da tabela, liga/desliga de cada alerta, tags personalizadas por regra (campo + condição + cor) e destaques por item. Ficam no navegador de cada usuário.
- `src/lib/inventory/xlsx-patch.ts`: edição cirúrgica do `.xlsx` (JSZip); `jszip` passa a ser dependência direta.

### Fixed
- Gravação na planilha não apaga mais o comentário encadeado nem desfigura as Tabelas do Excel (antes o arquivo era regravado inteiro pelo ExcelJS, perdendo comentários encadeados, estilos de tabela e configurações de impressão). Agora só o XML da aba editada muda; o restante do arquivo permanece idêntico.
- Gravação recusada se a planilha mudou entre a leitura e o salvamento (nada é sobrescrito) e mensagem clara quando o arquivo está aberto no Excel por outra pessoa.
- Novo item passa a ocupar a primeira linha vazia (e estende a Tabela quando fica logo abaixo dela).

### Changed
- Exclusão pelo dashboard **esvazia a linha** da planilha em vez de deslocar as linhas de baixo, para não quebrar comentários e tabelas.
- `overrides` de `ws` (^8.23.1) por aviso de segurança em dependência do `pm2`. `npm audit`: 0 vulnerabilidades.
- `package.json` → **1.5.0**.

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

[1.6.0]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.5.0...HEAD
[1.5.0]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.3.2...v1.4.0
[1.3.2]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/Caiolinooo/Ticket-Manager/compare/v1.2.2...v1.3.0

