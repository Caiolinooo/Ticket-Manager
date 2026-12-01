import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { analyzeIncomingMessage } from '@/lib/ai';
import { getSession } from '@/lib/auth';
import { canApproveIntegrations } from '@/lib/permissions';
import { errMsg } from '@/lib/errors';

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

    // 4. Run AI analysis on full grouped context (title/category/priority)
    const analysis = await analyzeIncomingMessage(
      trace.rawContent,
      employee.name,
      trace.platform === 'EXCHANGE' ? 'EXCHANGE' : 'TEAMS',
      { conversationId: trace.conversationId || undefined }
    );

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
        accountUpn: (trace as { accountUpn?: string | null }).accountUpn || null,
      }
    });

    // 6. Update trace
    await prisma.externalTrace.update({
      where: { id: trace.id },
      data: {
        status: 'APPROVED',
        ticketId: ticket.id,
      }
    });

    // 7. Write Audit Log — prefer acting operator session
    try {
      const auditorId =
        session?.id ||
        (await prisma.supportUser.findFirst({ where: { role: 'ADMIN' } }))?.id ||
        employee.id;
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

    return NextResponse.json({
      success: true,
      ticket
    });
  } catch (error) {
    console.error('Approve trace error:', error);
    return NextResponse.json({ success: false, error: errMsg(error) }, { status: 500 });
  }
}
