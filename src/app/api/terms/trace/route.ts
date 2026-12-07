import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { activeWithoutTerm, createSwapDrafts, createSwapDraftsForAll, draftReturnsForDismissed } from '@/lib/terms/procedure';
import { coverageGaps, offboarding, searchTrace, termStatuses } from '@/lib/terms/trace';

export const dynamic = 'force-dynamic';

/**
 * ?q=texto      → pessoas e equipamentos que casam, com a linha do tempo dos termos
 * ?termId=id    → situação atual de cada equipamento de um termo de entrega
 * ?gaps=1       → equipamentos em uso (pela planilha) sem termo de entrega vigente
 * ?offboarding=1 → equipamentos que ainda constam com pessoas desligadas/desativadas
 */
export async function GET(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const q = new URL(request.url).searchParams;
    if (q.get('termId')) return NextResponse.json({ success: true, statuses: await termStatuses(q.get('termId')!) });
    if (q.get('active')) return NextResponse.json({ success: true, people: await activeWithoutTerm() });
    if (q.get('offboarding')) return NextResponse.json({ success: true, rows: await offboarding() });
    if (q.get('gaps')) return NextResponse.json({ success: true, gaps: await coverageGaps() });
    return NextResponse.json({ success: true, ...(await searchTrace(q.get('q') || '')) });
  } catch (e) {
    return fail(e);
  }
}

/**
 * POST ?draftDismissed=1 — cria agora os rascunhos de devolução de quem foi desligado (também roda de hora em hora).
 * POST ?swap=1   — rascunhos de troca/entrega de uma pessoa da lista "Em uso sem termo".
 * POST ?swap=all — o mesmo, para todas as pessoas da lista de uma vez.
 */
export async function POST(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const q = new URL(request.url).searchParams;
    if (q.get('swap') === 'all') return NextResponse.json({ success: true, ...(await createSwapDraftsForAll({ id: auth.user.id, name: auth.user.name })) });
    if (q.get('swap')) {
      const b = await request.json();
      if (typeof b.personId !== 'string' || !Array.isArray(b.invItemIds)) throw new Error('Informe o funcionário e os equipamentos');
      return NextResponse.json({ success: true, ...(await createSwapDrafts(b.personId, b.invItemIds.filter((x: unknown) => typeof x === 'string'), { id: auth.user.id, name: auth.user.name })) });
    }
    if (!q.get('draftDismissed')) throw new Error('Ação inválida');
    return NextResponse.json({ success: true, created: await draftReturnsForDismissed(auth.user.name) });
  } catch (e) {
    return fail(e, 400);
  }
}
