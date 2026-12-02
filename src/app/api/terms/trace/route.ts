import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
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
    if (q.get('offboarding')) return NextResponse.json({ success: true, rows: await offboarding() });
    if (q.get('gaps')) return NextResponse.json({ success: true, gaps: await coverageGaps() });
    return NextResponse.json({ success: true, ...(await searchTrace(q.get('q') || '')) });
  } catch (e) {
    return fail(e);
  }
}
