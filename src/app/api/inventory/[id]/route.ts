import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { propose } from '@/lib/inventory/service';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    const { values } = await request.json();
    const res = await propose(auth.user, { action: 'UPDATE', itemId: id, values });
    return NextResponse.json({ success: true, ...res });
  } catch (e) {
    return fail(e, 400);
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    const res = await propose(auth.user, { action: 'DELETE', itemId: id });
    return NextResponse.json({ success: true, ...res });
  } catch (e) {
    return fail(e, 400);
  }
}
