import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { getTermRow, toView, updateStockFromTerm } from '@/lib/terms/service';
import { planStock } from '@/lib/terms/stock';

export const dynamic = 'force-dynamic';

/**
 * Reaplica no estoque (planilha) o que o termo assinado diz. Idempotente: o que já está de acordo não é regravado.
 * `?dry=1` só mostra o que mudaria (a tela pede confirmação antes de gravar).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    const t = await getTermRow(id);
    if (t.status !== 'SIGNED') throw new Error('Só termos assinados atualizam o estoque');
    if (t.source === 'LEGACY') throw new Error('Termos antigos (papel) não alteram o estoque');
    if (new URL(request.url).searchParams.get('dry') === '1') {
      const steps = await planStock(t);
      return NextResponse.json({
        success: true,
        changes: steps.filter((s) => s.itemId && Object.keys(s.values).length).map((s) => ({ label: s.label, values: s.values, reason: s.reason })),
        lines: steps.filter((s) => !s.itemId || !Object.keys(s.values).length).map((s) => `${s.label}: ${s.reason || 'nada a alterar'}`),
      });
    }
    const lines = await updateStockFromTerm(id);
    return NextResponse.json({ success: true, lines, term: toView(await getTermRow(id)) });
  } catch (e) {
    return fail(e, 400);
  }
}
