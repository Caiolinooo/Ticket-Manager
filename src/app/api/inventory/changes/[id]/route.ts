import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { decide } from '@/lib/inventory/service';

/** Body: { decision: 'approve' | 'reject' | 'override', values?, note? } — somente ADMIN. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  if (!auth.admin) return fail('Somente o administrador decide alterações', 403);
  try {
    const { id } = await params;
    const { decision, values, note } = await request.json();
    if (!['approve', 'reject', 'override'].includes(decision)) return fail('Decisão inválida', 400);
    const change = await decide(auth.user, id, decision, values, note);
    return NextResponse.json({ success: true, change });
  } catch (e) {
    return fail(e, 400);
  }
}
