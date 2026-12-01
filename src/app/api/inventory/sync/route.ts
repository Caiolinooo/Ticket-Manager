import { NextResponse } from 'next/server';
import { fail, requireOperator } from '@/lib/inventory/http';
import { syncFromSheet } from '@/lib/inventory/service';

export async function POST() {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  if (!auth.admin) return fail('Somente o administrador sincroniza', 403);
  try {
    return NextResponse.json({ success: true, ...(await syncFromSheet()) });
  } catch (e) {
    return fail(e);
  }
}
