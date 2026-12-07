import { GoogleGenerativeAI } from '@google/generative-ai';
import { prisma } from '@/lib/db';
import { normalizeReportCategory, SGI_CATEGORY_COLUMNS } from '@/lib/ticket-categories';
import { RESOLUTION_TO_CONFIRM } from '@/lib/ticket-resolution';

export interface MessageAnalysis {
  isIssue: boolean;
  /** True when this message continues an open atendimento (same chat/assunto). */
  isContinuation: boolean;
  category: string;
  priority: string;
  title: string;
  summary: string;
  /** Quem respondeu. MOCK = triagem por palavra-chave (nenhuma IA respondeu). */
  provider?: ResolvedProvider;
}

export interface AnalyzeContext {
  conversationId?: string;
  existingPendingSummary?: string;
  /** Tempo máximo por provedor (ms). Padrão: AI_TIMEOUT_MS. */
  timeoutMs?: number;
}

export type ResolvedProvider = 'GEMINI' | 'CUSTOM' | 'MOCK';

/** Tempo máximo de resposta de cada provedor; cabe um relatório completo de um modelo de nuvem. */
const AI_TIMEOUT_MS = 30000;

/** Modelo enviado à IA personalizada quando o campo "Modelo" fica vazio. */
const DEFAULT_CUSTOM_AI_MODEL = 'gpt-4o-mini';

/**
 * Helper to dynamically load AI settings from the database (or environment variables as fallback)
 */
async function getAiConfig() {
  try {
    const configs = await prisma.systemConfig.findMany();
    const configMap = configs.reduce((acc, curr) => {
      acc[curr.key] = curr.value;
      return acc;
    }, {} as Record<string, string>);

    return {
      ai_provider: (configMap['ai_provider'] || 'GEMINI').toUpperCase(),
      gemini_api_key: (configMap['gemini_api_key'] || process.env.GEMINI_API_KEY || '').trim(),
      custom_ai_url: (configMap['custom_ai_url'] || '').trim(),
      custom_ai_key: (configMap['custom_ai_key'] || '').trim(),
      custom_ai_model: (configMap['custom_ai_model'] || '').trim() || DEFAULT_CUSTOM_AI_MODEL,
    };
  } catch (err) {
    console.error('Failed to read system configs from DB, using env fallback:', err);
    return {
      ai_provider: 'GEMINI',
      gemini_api_key: (process.env.GEMINI_API_KEY || '').trim(),
      custom_ai_url: '',
      custom_ai_key: '',
      custom_ai_model: DEFAULT_CUSTOM_AI_MODEL,
    };
  }
}

/**
 * Ordem dos provedores:
 * 1) o escolhido em Admin → Configurações de IA (ai_provider), se estiver configurado
 * 2) o outro, como reserva
 * 3) triagem por palavra-chave (MOCK)
 */
function resolveProviderOrder(config: Awaited<ReturnType<typeof getAiConfig>>): ResolvedProvider[] {
  const available: ResolvedProvider[] = [];
  if (config.gemini_api_key) available.push('GEMINI');
  if (config.custom_ai_url) available.push('CUSTOM');
  const preferred: ResolvedProvider = config.ai_provider === 'CUSTOM' ? 'CUSTOM' : 'GEMINI';
  available.sort((a, b) => Number(b === preferred) - Number(a === preferred));
  return [...available, 'MOCK'];
}

/**
 * Standard OpenAI format calling helper for custom APIs.
 * Rejects HTML/non-JSON immediately; the timeout leaves room for a cloud model to write a full audit report.
 */
async function callCustomAi(
  url: string,
  apiKey: string,
  prompt: string,
  model: string,
  timeoutMs = AI_TIMEOUT_MS
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Custom AI server responded with code ${response.status}: ${errText.substring(0, 200)}`);
    }

    const rawText = await response.text();
    const trimmed = rawText.trimStart();

    // Detect HTML error pages (e.g. nginx/apache proxy returning 200 but serving HTML)
    if (trimmed.startsWith('<') || /^<!doctype/i.test(trimmed)) {
      throw new Error(
        `Custom AI endpoint returned an HTML page instead of JSON. Check if the URL is correct and the service is running. URL: ${url}`
      );
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- formatos de resposta variam por provedor (OpenAI, Ollama, ...)
    let data: any;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(`Custom AI endpoint returned non-JSON body (${rawText.substring(0, 80)}...)`);
    }

    if (data.choices?.[0]?.message?.content) {
      return String(data.choices[0].message.content).trim();
    }
    if (data.response) return String(data.response).trim(); // Ollama format
    if (data.output) return String(data.output).trim();
    if (typeof data === 'string') return data.trim();
    return JSON.stringify(data);
  } finally {
    clearTimeout(timer);
  }
}

const GEMINI_MODEL_CANDIDATES = [
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
  'gemini-flash-latest',
] as const;

async function callGemini(apiKey: string, prompt: string, timeoutMs = AI_TIMEOUT_MS): Promise<string> {
  const ai = new GoogleGenerativeAI(apiKey);
  let lastError: unknown;

  for (const modelName of GEMINI_MODEL_CANDIDATES) {
    try {
      const geminiModel = ai.getGenerativeModel({ model: modelName }, { timeout: timeoutMs });
      const result = await geminiModel.generateContent(prompt);
      console.log(`[AI] Gemini model ok: ${modelName}`);
      return result.response.text().trim();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Only rotate models on "model unavailable / not found"; otherwise fail immediately.
      if (!/404|not found|no longer available|not supported/i.test(msg)) {
        throw err;
      }
      console.warn(`[AI] Gemini model unavailable (${modelName}), trying next…`);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('All Gemini model candidates failed');
}

/** Modelos às vezes devolvem lista onde se pede um valor: fica o primeiro. */
function asText(value: unknown): string {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' ? v.trim() : '';
}

/** Recorta o objeto JSON da resposta (ignora cercas de markdown e texto em volta). */
function extractJson(resultText: string): string {
  const start = resultText.indexOf('{');
  const end = resultText.lastIndexOf('}');
  return start >= 0 && end > start ? resultText.slice(start, end + 1) : resultText.trim();
}

function parseAnalysisJson(resultText: string, text: string, sourceLabel: string): MessageAnalysis {
  const parsed = JSON.parse(extractJson(resultText));
  const priority = asText(parsed.priority).toUpperCase();
  return {
    isIssue: !!parsed.isIssue,
    isContinuation: !!parsed.isContinuation,
    category: normalizeReportCategory(asText(parsed.category) || 'Geral'),
    priority: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority) ? priority : 'MEDIUM',
    title: asText(parsed.title) || `Chamado Detectado via ${sourceLabel}`,
    summary: asText(parsed.summary) || text.substring(0, 150),
  };
}

/**
 * Tenta os provedores na ordem configurada e devolve a primeira resposta que `parse` aceitar.
 * `null` = nenhuma IA respondeu (quem chama decide o texto reserva).
 */
async function runAi<T>(
  tag: string,
  prompt: string,
  parse: (text: string, provider: ResolvedProvider) => T,
  timeoutMs = AI_TIMEOUT_MS
): Promise<{ value: T; provider: ResolvedProvider } | null> {
  const config = await getAiConfig();
  const order = resolveProviderOrder(config);
  console.log(`[${tag}] providerOrder=${order.join('→')} ai_provider_setting=${config.ai_provider}`);

  for (const provider of order) {
    if (provider === 'MOCK') break;
    const started = Date.now();
    try {
      const text =
        provider === 'GEMINI'
          ? await callGemini(config.gemini_api_key, prompt, timeoutMs)
          : await callCustomAi(config.custom_ai_url, config.custom_ai_key, prompt, config.custom_ai_model, timeoutMs);
      const value = parse(text, provider);
      console.log(
        `[${tag}] ${provider} ok em ${Date.now() - started}ms` +
          (provider === 'CUSTOM' ? ` model=${config.custom_ai_model}` : '')
      );
      return { value, provider };
    } catch (err) {
      console.error(`[${tag}] ${provider} falhou em ${Date.now() - started}ms, tentando o próximo:`, err);
    }
  }
  return null;
}

function smartMockAnalysis(text: string, ctx?: AnalyzeContext): MessageAnalysis {
  const lowerText = text.toLowerCase();

  let category = 'Geral';
  let priority = 'MEDIUM';
  let isIssue = false;
  let title = '';
  let summary = '';

  const hasIssueKeywords = [
    'erro', 'problema', 'bug', 'travando', 'bloqueado', 'não funciona',
    'fora do ar', 'não consigo', 'ajuda', 'tela azul', 'senha', 'acesso',
    'vpn', 'impressora', 'lentidão', 'lento', 'quebrado', 'falha', 'atendimento',
  ];

  const isDirectIssue = hasIssueKeywords.some(kw => lowerText.includes(kw));

  const hasResolvedKeywords = [
    'resolvido', 'funcionou', 'deu certo', 'esquece', 'obrigado', 'resolvi', 'deixa pra lá',
  ];
  const isResolved = hasResolvedKeywords.some(kw => lowerText.includes(kw));

  const continuationHints = [
    'ainda', 'continua', 'mesmo problema', 'como falei', 'sobre aquilo',
    'update', 'atualizando', 'tentei de novo', 'não deu',
  ];
  const looksLikeContinuation =
    !!ctx?.existingPendingSummary ||
    continuationHints.some(kw => lowerText.includes(kw)) ||
    lowerText.includes('[contexto agrupado');

  if (isDirectIssue && !isResolved) {
    isIssue = true;
    if (lowerText.includes('impressora') || lowerText.includes('teclado') || lowerText.includes('mouse') || lowerText.includes('notebook')) {
      category = 'Atendimento Hardware';
      priority = lowerText.includes('impressora') ? 'MEDIUM' : 'LOW';
      title = lowerText.includes('impressora') ? 'Falha na Impressora do Setor' : 'Problema de Hardware Relatado';
    } else if (lowerText.includes('wk radar') || lowerText.includes('wkradar')) {
      category = 'Atendimento WK Radar';
      priority = 'MEDIUM';
      title = 'Atendimento WK Radar';
    } else if (lowerText.includes('dominio') || lowerText.includes('domínio')) {
      category = 'Atendimento Dominio';
      priority = 'MEDIUM';
      title = 'Atendimento Domínio';
    } else if (lowerText.includes('facilities') || lowerText.includes('ar-condicionado') || lowerText.includes('predial')) {
      category = 'Facilities';
      priority = 'MEDIUM';
      title = 'Chamado de Facilities';
    } else if (lowerText.includes('senha') || lowerText.includes('bloqueado') || lowerText.includes('acesso') || lowerText.includes('login') || lowerText.includes('sap')) {
      category = 'Acessos';
      priority = lowerText.includes('sap') || lowerText.includes('bloqueado') ? 'HIGH' : 'MEDIUM';
      title = lowerText.includes('sap') ? 'Reset de Senha / Desbloqueio SAP' : 'Problema com Acesso / Senha';
    } else if (lowerText.includes('vpn') || lowerText.includes('wifi') || lowerText.includes('internet') || lowerText.includes('conectar')) {
      category = 'Redes';
      priority = 'HIGH';
      title = lowerText.includes('vpn') ? 'Erro de Acesso VPN Corporativa' : 'Instabilidade de Rede Relatada';
    } else {
      category = 'Desenvolvimento Interno de Software';
      priority = 'LOW';
      title = 'Erro de Execução em Software';
    }

    summary = `O funcionário relatou uma pendência ligada a ${category}: "${text.substring(0, 100)}..."`;
  }

  return {
    isIssue,
    isContinuation: looksLikeContinuation && (isIssue || !!ctx?.existingPendingSummary),
    category,
    priority,
    title: title || 'Pendência Pendente via Chat',
    summary: summary || 'Mensagem sem problemas técnicos pendentes detectados.',
  };
}

function buildTriagePrompt(
  text: string,
  sender: string,
  platform?: 'TEAMS' | 'EXCHANGE',
  ctx?: AnalyzeContext
): string {
  const existingBlock = ctx?.existingPendingSummary
    ? `
CONTEXTO DE PENDÊNCIA JÁ ABERTA (mesmo chat/thread recente):
"""
${ctx.existingPendingSummary}
"""
Se a nova mensagem for continuidade óbvia do mesmo assunto, marque isContinuation=true e isIssue=true (não trate como chamado novo isolado).
`
    : '';

  const conversationHint = ctx?.conversationId
    ? `Identificador da conversa: ${ctx.conversationId}`
    : '';

  return `
Você é um analista de triagem de suporte de TI corporativo. Seu papel é classificar relatos com precisão — sem inventar detalhes.

Analise o texto abaixo enviado por ${sender}${platform ? ` via ${platform}` : ''}.
${conversationHint}
${existingBlock}

O texto pode ser um CONTEXTO AGRUPADO (várias mensagens do mesmo chat com timestamps). Use o histórico completo para decidir.

Classifique:
1) Há problema técnico pendente que a TI deve tratar? (isIssue)
2) É CONTINUAÇÃO de um atendimento já em andamento no mesmo chat/assunto, ou um atendimento NOVO? (isContinuation)
   - Continuação: mesmo chat, mesmo assunto, follow-up, "ainda não funciona", detalhes adicionais.
   - Novo: assunto diferente, outro sistema, ou intervalo/contexto claramente distinto.

Regras:
- Mensagens informais do Teams ("tá lento", "não imprime", "não consigo abrir") CONTAM como issue se houver pendência.
- Se o funcionário disser que já resolveu / obrigado sem nova pendência → isIssue=false, isContinuation=false.
- NÃO invente sistemas, portais ou sintomas que não estejam no texto.
- title e summary devem refletir o contexto agrupado (não só a última linha).

Texto:
"""
${text}
"""

Responda ESTRITAMENTE em JSON puro (sem markdown):
{
  "isIssue": boolean,
  "isContinuation": boolean,
  "category": "uma única opção, em texto, entre: ${[...SGI_CATEGORY_COLUMNS, 'Acessos', 'Redes', 'Geral'].join(' | ')}",
  "priority": "LOW" | "MEDIUM" | "HIGH" | "URGENT",
  "title": "título curto e profissional",
  "summary": "resumo técnico de 1 a 3 frases com base no contexto completo"
}
`;
}

/**
 * Analyzes a raw text message (or grouped thread context) from Teams/Exchange.
 */
export async function analyzeIncomingMessage(
  text: string,
  sender: string,
  platform?: 'TEAMS' | 'EXCHANGE',
  ctx?: AnalyzeContext
): Promise<MessageAnalysis> {
  const defaultResponse: MessageAnalysis = {
    isIssue: false,
    isContinuation: false,
    category: 'Geral',
    priority: 'LOW',
    title: '',
    summary: '',
  };

  if (!text || text.trim().length < 5) {
    return defaultResponse;
  }

  const prompt = buildTriagePrompt(text, sender, platform, ctx);
  const answer = await runAi(
    'AI',
    prompt,
    (resultText, provider) => parseAnalysisJson(resultText, text, provider === 'GEMINI' ? 'Gemini' : 'Custom AI'),
    ctx?.timeoutMs
  );
  if (answer) return { ...answer.value, provider: answer.provider };

  console.log('[AI] Using Smart Mock keyword triage');
  return { ...smartMockAnalysis(text, ctx), provider: 'MOCK' };
}

function buildDirectFixPrompt(title: string, description: string, category: string): string {
  return `
Você é um técnico de TI preenchendo um RELATÓRIO DE AUDITORIA / guia de correção direta.
Tom: objetivo, factual, específico ao conteúdo do chamado. Sem enrolação, sem boilerplate genérico.

PROIBIDO:
- Inventar sistemas, portais, servidores, políticas LGPD/compliance ou passos sem evidência no relato
- Textos genéricos do tipo "verificar boas práticas", "garantir conformidade", "entrar em contato para entender melhor" sem necessidade
- Textos inventados (ex.: SU01, FortiClient, IP do 3º andar) se NÃO constarem no relato — se precisar, marque como "a confirmar"
- Textos longos, motivacionais ou repetitivos

OBRIGATÓRIO — use EXATAMENTE esta estrutura Markdown (máx. ~400–600 palavras no total):

### Relatório técnico — Correção direta

**1. Resumo do problema**
(1–2 frases, só com base no relato)

**2. Evidências**
(trechos relevantes das mensagens/descrição; cite literalmente quando possível)

**3. Causa provável**
(somente se suportada pelo contexto; senão: "Insuficiente no relato — a confirmar")

**4. Ações executadas / a executar**
(checklist curto, específico, numerado; cada item verificável)

**5. Resultado / status**
(ex.: pendente de execução | resolvido após X | aguardando confirmação do usuário)

Dados do chamado:
- Título: "${title}"
- Categoria: "${category}"
- Descrição / contexto:
"""
${description}
"""
`;
}

function smartMockDirectFix(title: string, description: string, category: string): string {
  const evidence = description
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 6)
    .map((l) => `- ${l.substring(0, 180)}`)
    .join('\n');

  const lower = `${title} ${description}`.toLowerCase();
  const actions: string[] = [];

  if (lower.includes('senha') || lower.includes('bloqueado') || lower.includes('acesso') || category === 'Acessos') {
    actions.push('Validar se a conta do usuário está bloqueada no diretório (AD) — a confirmar ferramenta usada no ambiente.');
    actions.push('Se houver menção a SAP no relato: verificar bloqueio/reset na transação indicada pelo cliente (a confirmar).');
    actions.push('Registrar senha temporária apenas se o procedimento padrão da empresa autorizar; comunicar ao usuário por canal seguro.');
  } else if (lower.includes('impressora') || category === 'Hardware' || category === 'Atendimento Hardware') {
    actions.push('Confirmar status online da impressora citada no relato (ping/painel — a confirmar IP/nome).');
    actions.push('Verificar fila/spooler no posto do usuário e limpar trabalhos travados se aplicável.');
    actions.push('Orientar reinício físico do equipamento se o relato indicar atolamento ou luz de erro.');
  } else if (lower.includes('vpn') || lower.includes('rede') || category === 'Redes') {
    actions.push('Validar conectividade local do usuário (link/Wi-Fi) antes do túnel VPN.');
    actions.push('Coletar sintoma exato (erro na tela / momento da falha) a partir do contexto agrupado.');
    actions.push('Testar reconexão do cliente VPN corporativo usado no ambiente (nome a confirmar).');
  } else {
    actions.push('Reproduzir o sintoma descrito nas evidências com o usuário ou no ambiente equivalente.');
    actions.push('Isolar se o problema é estação, rede ou aplicação — com base só no que o relato permite.');
    actions.push('Documentar o resultado do teste e próxima ação específica.');
  }

  return `### Relatório técnico — Correção direta

**1. Resumo do problema**
${title}. Categoria: ${category}.

**2. Evidências**
${evidence || '- (sem trechos adicionais no relato)'}

**3. Causa provável**
Insuficiente no relato para afirmar causa raiz — a confirmar após as ações abaixo.

**4. Ações executadas / a executar**
${actions.map((a, i) => `${i + 1}. ${a}`).join('\n')}

**5. Resultado / status**
Pendente de execução / validação com o solicitante.`;
}

/**
 * Generates an audit-style direct-fix report for a ticket (not generic fluff).
 */
export async function suggestDirectFix(title: string, description: string, category: string): Promise<string> {
  const prompt = buildDirectFixPrompt(title, description, category);
  const answer = await runAi('AI/fix', prompt, nonEmpty);
  if (answer) return answer.value;

  console.log('[AI/fix] Using Smart Mock audit-style report');
  return smartMockDirectFix(title, description, category);
}

function nonEmpty(text: string): string {
  const out = text.trim();
  if (!out) throw new Error('resposta vazia');
  return out;
}

export interface ResolutionInput {
  title: string;
  description: string;
  category: string;
  /** Conversa do chamado, já no formato "Nome: mensagem". */
  messages: string[];
  /** O que o técnico digitou no campo de resolução (pode ser só palavras-chave). */
  notes?: string;
}

function buildResolutionPrompt(input: ResolutionInput): string {
  const conversation = input.messages.length ? input.messages.join('\n') : '(sem mensagens no chamado)';
  const notes = input.notes?.trim();
  return `
Você é um técnico de TI registrando a RESOLUÇÃO de um chamado encerrado. O texto vai para o histórico do chamado e para o relatório do setor.

Escreva a resolução em português, texto corrido, de 1 a 4 frases, no passado ("Realizado...", "Reinstalado...", "Orientado o usuário a...").
Sem markdown, sem título, sem saudação, sem repetir o enunciado do problema além do necessário.

REGRAS:
- Baseie-se SOMENTE no que está abaixo. Não invente ferramentas, sistemas, comandos, nomes ou passos.
- ${
    notes
      ? 'As ANOTAÇÕES DO TÉCNICO dizem o que foi feito: elas mandam. Apenas redija de forma clara e profissional, sem acrescentar ações.'
      : 'Use o que a conversa mostra que foi feito.'
  }
- Se o que foi feito não estiver claro, descreva só o que dá para afirmar e termine com "${RESOLUTION_TO_CONFIRM}".
- Se o usuário confirmou que voltou a funcionar, diga isso.

Chamado:
- Título: "${input.title}"
- Categoria: "${input.category}"
- Descrição / relato original:
"""
${input.description.substring(0, 6000)}
"""

Conversa do chamado:
"""
${conversation.substring(0, 6000)}
"""
${notes ? `\nANOTAÇÕES DO TÉCNICO:\n"""\n${notes.substring(0, 2000)}\n"""\n` : ''}
Responda apenas com o texto da resolução.
`;
}

/**
 * Redige a resolução do chamado para o técnico revisar antes de salvar.
 * `fromAi=false` quando nenhuma IA respondeu: devolve as anotações do técnico (ou vazio), sem inventar.
 */
export async function suggestResolution(input: ResolutionInput): Promise<{ text: string; fromAi: boolean }> {
  const answer = await runAi('AI/resolucao', buildResolutionPrompt(input), (text) =>
    nonEmpty(text.replace(/^```\w*\s*|```\s*$/g, '').trim().replace(/^["“]|["”]$/g, ''))
  );
  if (answer) return { text: answer.value, fromAi: true };
  return { text: input.notes?.trim() || '', fromAi: false };
}
