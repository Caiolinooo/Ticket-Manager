import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fail, requireOperator } from '@/lib/inventory/http';
import { canonical, norm } from '@/lib/terms/match';
import { listPeople } from '@/lib/terms/portal';
import { loadLinks } from '@/lib/terms/service';
import { resolveLabel } from '@/lib/terms/match';

export const dynamic = 'force-dynamic';

/** ?q= busca funcionários do Portal. ?personId= devolve também os equipamentos que a planilha atribui a essa pessoa. */
export async function GET(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const q = new URL(request.url).searchParams;
    const people = await listPeople();
    const personId = q.get('personId');
    if (personId) {
      const [links, items] = await Promise.all([loadLinks(), prisma.inventoryItem.findMany({ where: { assignedTo: { not: '' } } })]);
      const mine = items.filter((i) => { const r = resolveLabel(i.assignedTo, people, links); return r.kind === 'person' && r.person.id === personId; });
      return NextResponse.json({ success: true, items: mine.map((i) => ({ id: i.id, sheet: i.sheet, type: i.type, brand: i.brand, model: i.model, serial: i.serial, assetName: i.assetName })) });
    }
    const term = norm(q.get('q') || '');
    if (term.length < 2) return NextResponse.json({ success: true, people: [] });
    const hits = [...new Map(people
      .filter((p) => norm(`${p.name} ${p.email}`).includes(term))
      .map((p) => canonical(p, people)) // contas duplicadas aparecem uma vez só, pela conta principal
      .map((p) => [p.id, p])).values()]
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, 'pt-BR'))
      .slice(0, 20)
      .map((p) => ({ id: p.id, name: p.name, email: p.email, position: p.position, department: p.department, active: p.active, status: p.status }));
    return NextResponse.json({ success: true, people: hits });
  } catch (e) {
    return fail(e);
  }
}
