import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fail, requireOperator } from '@/lib/inventory/http';
import { getLastSync, propose } from '@/lib/inventory/service';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const [items, pending] = await Promise.all([
      prisma.inventoryItem.findMany({ orderBy: [{ sheet: 'asc' }, { assetName: 'asc' }] }),
      prisma.inventoryChange.count({ where: { status: 'PENDING' } }),
    ]);
    return NextResponse.json({ success: true, items, pending, admin: auth.admin, lastSync: getLastSync() });
  } catch (e) {
    return fail(e);
  }
}

/** Cria um novo ativo (admin aplica; demais ficam pendentes). */
export async function POST(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const { sheet, values } = await request.json();
    const res = await propose(auth.user, { action: 'CREATE', sheet, values });
    return NextResponse.json({ success: true, ...res });
  } catch (e) {
    return fail(e, 400);
  }
}
