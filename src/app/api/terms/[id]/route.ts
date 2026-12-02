import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { requireUser } from '@/lib/terms/http';
import { getTermRow, isOwner, patchTerm, toView, type PatchInput } from '@/lib/terms/service';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    const t = await getTermRow(id);
    if (!auth.operator && (!(await isOwner(auth.user, t)) || t.status === 'DRAFT')) return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 });
    return NextResponse.json({ success: true, term: toView(t) });
  } catch (e) {
    return fail(e, 404);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    return NextResponse.json({ success: true, term: await patchTerm(id, (await request.json()) as PatchInput, auth.user) });
  } catch (e) {
    return fail(e, 400);
  }
}
