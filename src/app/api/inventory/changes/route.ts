import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fail, requireOperator } from '@/lib/inventory/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const url = new URL(request.url);
    const status = url.searchParams.get('status');
    const itemId = url.searchParams.get('itemId');
    const limit = Math.min(Number(url.searchParams.get('limit')) || 100, 500);
    const changes = await prisma.inventoryChange.findMany({
      where: { ...(status ? { status } : {}), ...(itemId ? { itemId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return NextResponse.json({ success: true, changes });
  } catch (e) {
    return fail(e);
  }
}
