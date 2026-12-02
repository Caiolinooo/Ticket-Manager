import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { cancelTerm } from '@/lib/terms/service';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    const { note } = await request.json().catch(() => ({}));
    return NextResponse.json({ success: true, term: await cancelTerm(id, auth.user, note) });
  } catch (e) {
    return fail(e, 400);
  }
}
