import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { buildPlan, importLegacy } from '@/lib/terms/legacy';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/** Prévia da importação dos termos antigos (não grava nada). Só administrador. */
export async function GET() {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  if (!auth.admin) return NextResponse.json({ success: false, error: 'Somente o administrador importa termos antigos' }, { status: 403 });
  try {
    const { rows, summary } = await buildPlan();
    return NextResponse.json({
      success: true, summary,
      rows: rows.map((r) => ({
        key: r.key, kind: r.kind, name: r.employee.name, inPortal: r.inPortal, date: r.eventDate.toISOString(), approxDate: r.meta.approxDate, items: r.items.length,
        linked: r.items.filter((i) => i.itemId).length, word: r.meta.word ?? null, pdf: r.meta.pdf ?? null, review: r.meta.review, existing: r.existing,
      })),
    });
  } catch (e) {
    return fail(e);
  }
}

/** Importa (idempotente: o que já foi importado não é repetido). */
export async function POST() {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  if (!auth.admin) return NextResponse.json({ success: false, error: 'Somente o administrador importa termos antigos' }, { status: 403 });
  try {
    return NextResponse.json({ success: true, result: await importLegacy(auth.user.name) });
  } catch (e) {
    return fail(e);
  }
}
