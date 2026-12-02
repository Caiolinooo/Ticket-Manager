import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { requireUser } from '@/lib/terms/http';
import { createTerm, listTerms, type TermKind } from '@/lib/terms/service';
import { findPersonByEmail } from '@/lib/terms/portal';
import { portalSignatureEnabled } from '@/lib/terms/portal';

export const dynamic = 'force-dynamic';

/** Operador: todos os termos (filtros). Funcionário: só os seus, já liberados para assinatura. */
export async function GET(request: Request) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const q = new URL(request.url).searchParams;
    if (auth.operator && q.get('mine') !== '1') {
      const terms = await listTerms({ status: q.get('status') || undefined, kind: q.get('kind') || undefined });
      return NextResponse.json({ success: true, terms, admin: auth.admin, portalSignature: portalSignatureEnabled() });
    }
    const me = await findPersonByEmail(auth.user.email);
    const personId = auth.user.portalUserId || me?.id;
    const own = personId ? await listTerms({ personId, excludeDraft: true }) : [];
    const terms = own.map((t) => ({ ...t, signedMeta: t.source === 'LEGACY' ? { legacy: { pdf: !!(t.signedMeta as { legacy?: { pdf?: string } } | null)?.legacy?.pdf } } : null }));
    return NextResponse.json({ success: true, terms, admin: false, portalSignature: portalSignatureEnabled() && !!me?.hasSignature });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const b = await request.json();
    if (b.kind !== 'DELIVERY' && b.kind !== 'RETURN') throw new Error('Tipo de termo inválido');
    const term = await createTerm({
      kind: b.kind as TermKind, personId: b.personId || undefined, manualName: b.manualName || undefined,
      itemIds: Array.isArray(b.itemIds) ? b.itemIds : [], parentId: b.parentId || undefined,
      parentItems: Array.isArray(b.parentItems) ? b.parentItems.filter((n: unknown) => Number.isInteger(n)) : undefined,
      eventDate: b.eventDate ? new Date(b.eventDate) : undefined, note: b.note || undefined, condition: b.condition,
      source: 'MANUAL', actor: { id: auth.user.id, name: auth.user.name },
    });
    return NextResponse.json({ success: true, term });
  } catch (e) {
    return fail(e, 400);
  }
}
