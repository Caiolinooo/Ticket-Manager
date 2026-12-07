import { NextResponse, after } from 'next/server';
import { prisma } from '@/lib/db';
import { analyzeIncomingMessage, type MessageAnalysis } from '@/lib/ai';
import { getSession } from '@/lib/auth';
import { canApproveIntegrations } from '@/lib/permissions';
import { errMsg } from '@/lib/errors';

/** Triagem gravada na varredura; ignora a de palavra-chave (MOCK) para dar outra chance à IA. */
function parseSavedAnalysis(raw: string | null): MessageAnalysis | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as MessageAnalysis;
    return saved.title && saved.provider && saved.provider !== 'MOCK' ? saved : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!canApproveIntegrations(session)) {
      return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 });
    }

    const { traceId } = await request.json();

    if (!traceId) {
      return NextResponse.json({ success: false, error: 'traceId é obrigatório' }, { status: 400 });
    }

    // 1. Fetch trace
    const trace = await prisma.externalTrace.findUnique({
      where: { id: traceId }
    });

    if (!trace) {
      return NextResponse.json({ success: false, error: 'Trace não encontrado' }, { status: 404 });
    }

    if (trace.status !== 'PENDING_APPROVAL') {
      return NextResponse.json({ success: false, error: 'Esta pendência já foi processada' }, { status: 400 });
    }

    // 2. Extract email from originalSender (e.g. "João Silva (joao.silva@empresa.com)")
    let email = '';
    const emailMatch = trace.originalSender.match(/\(([^)]+)\)/);
    if (emailMatch && emailMatch[1]) {
      email = emailMatch[1].trim();
    } else {
      email = trace.originalSender.trim();
    }

    // 3. Find or create Employee User
    let employee = await prisma.supportUser.findUnique({ where: { email } });
    if (!employee) {
      const cleanName = trace.originalSender.split('(')[0].trim() || 'Usuário Integrado';
      employee = await prisma.supportUser.create({
        data: {
          email,
          name: cleanName,
          role: 'EMPLOYEE',
          passwordHash: 'no-login-external-user',
        }
      });
    }

    // 4. Triagem (título/categoria/prioridade): reaproveita a que a varredura já gravou na pendência.
    //    Só chama a IA de novo se a pendência é antiga (sem triagem salva) ou se na hora nenhuma IA respondeu.
    const saved = parseSavedAnalysis(trace.aiAnalysis);
    const analysis =
      saved ||
      (await analyzeIncomingMessage(
        trace.rawContent,
        employee.name,
        trace.platform === 'EXCHANGE' ? 'EXCHANGE' : 'TEAMS',
        { conversationId: trace.conversationId || undefined, timeoutMs: 12000 }
      ));

    // 5. Create Ticket — description keeps the full grouped thread context
    const ticket = await prisma.ticket.create({
      data: {
        title: analysis.title || trace.channelOrSubject || 'Chamado via ' + trace.platform,
        description: analysis.summary
          ? `${analysis.summary}\n\n---\n${trace.rawContent}`
          : trace.rawContent,
        status: 'OPEN',
        priority: analysis.priority || 'MEDIUM',
        category: analysis.category || 'Geral',
        source: trace.platform,
        externalReferenceId: trace.externalId,
        createdById: employee.id,
        accountUpn: trace.accountUpn || null,
      }
    });

    // 6. Update trace
    const approvedTrace = await prisma.externalTrace.update({
      where: { id: trace.id },
      data: {
        status: 'APPROVED',
        ticketId: ticket.id,
      }
    });

    // 7. Audit log depois da resposta — não segura a tela de quem aprovou
    const auditorId = session?.id || employee.id;
    after(async () => {
      try {
        await prisma.auditLog.create({
          data: {
            userId: auditorId,
            action: 'TICKET_CREATE_FROM_INTEGRATION',
            details: `Ticket "${ticket.title}" (${ticket.id}) criado a partir de pendência do ${trace.platform} de ${trace.originalSender}.`,
          }
        });
      } catch (auditError) {
        console.error('Approve trace audit log error (non-critical):', auditError);
      }
    });

    // Mesmo formato de GET /api/tickets: a fila do admin usa creator/messages/externalTraces de cada ticket.
    return NextResponse.json({
      success: true,
      ticket: {
        ...ticket,
        creator: { id: employee.id, name: employee.name, email: employee.email },
        assignee: null,
        messages: [],
        externalTraces: [approvedTrace],
      },
    });
  } catch (error) {
    console.error('Approve trace error:', error);
    return NextResponse.json({ success: false, error: errMsg(error) }, { status: 500 });
  }
}
