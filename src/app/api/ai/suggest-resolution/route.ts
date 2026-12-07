import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { suggestResolution } from '@/lib/ai';
import { getSession } from '@/lib/auth';
import { canAccessOperatorArea } from '@/lib/permissions';
import { errMsg } from '@/lib/errors';

/**
 * Redige a resolução do chamado a partir do relato, da conversa e do que o técnico anotou.
 * Só devolve o texto: quem grava é o técnico, depois de revisar, pelo PATCH do ticket.
 */
export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!canAccessOperatorArea(session)) {
      return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 });
    }

    const { ticketId, notes } = await request.json();
    if (!ticketId) {
      return NextResponse.json({ success: false, error: 'ticketId é obrigatório' }, { status: 400 });
    }

    const ticket = await prisma.ticket.findUnique({
      where: { id: ticketId },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: { sender: { select: { name: true } } },
        },
      },
    });
    if (!ticket) {
      return NextResponse.json({ success: false, error: 'Ticket não encontrado' }, { status: 404 });
    }

    const result = await suggestResolution({
      title: ticket.title,
      description: ticket.description,
      category: ticket.category,
      messages: ticket.messages.map((m) => `${m.sender.name}: ${m.content}`),
      notes: typeof notes === 'string' ? notes : undefined,
    });

    return NextResponse.json({ success: true, suggestion: result.text, fromAi: result.fromAi });
  } catch (error) {
    console.error('Suggest resolution error:', error);
    return NextResponse.json({ success: false, error: errMsg(error) }, { status: 500 });
  }
}
