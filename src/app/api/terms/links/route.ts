import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { fail, requireOperator } from '@/lib/inventory/http';
import { norm, resolveLabel, suggest } from '@/lib/terms/match';
import { listPeople } from '@/lib/terms/portal';
import { loadLinks } from '@/lib/terms/service';

export const dynamic = 'force-dynamic';

const brief = (p: { id: string; name: string; email: string; position: string; active: boolean; status: string }) => ({ id: p.id, name: p.name, email: p.email, position: p.position, active: p.active, status: p.status });

/** Nomes do campo "Usuário" da planilha que ainda não casam com um funcionário do Portal, com sugestões. */
export async function GET() {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const [people, links, items] = await Promise.all([listPeople(), loadLinks(), prisma.inventoryItem.findMany({ select: { assignedTo: true } })]);
    const counts = new Map<string, { label: string; count: number }>();
    for (const i of items) {
      const l = i.assignedTo.trim();
      if (!l) continue;
      const e = counts.get(norm(l)) ?? { label: l, count: 0 };
      e.count++; counts.set(norm(l), e);
    }
    const unresolved = [...counts.values()]
      .filter((c) => resolveLabel(c.label, people, links).kind === 'none' || resolveLabel(c.label, people, links).kind === 'ambiguous')
      .map((c) => ({ ...c, suggestions: suggest(c.label, people).map(brief) }))
      .sort((a, b) => b.count - a.count);
    const saved = await prisma.assigneeLink.findMany({ orderBy: { createdAt: 'desc' } });
    return NextResponse.json({
      success: true, unresolved,
      links: saved.map((l) => ({ id: l.id, label: l.rawLabel, ignored: l.ignored, person: l.portalUserId ? people.find((p) => p.id === l.portalUserId) ?? null : null })).map((l) => ({ ...l, person: l.person ? brief(l.person) : null })),
    });
  } catch (e) {
    return fail(e);
  }
}

/** Salva o vínculo de um nome da planilha: `portalUserId` (pessoa) ou `ignored: true` (não é pessoa). `remove: true` apaga. */
export async function PUT(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;
  try {
    const b = await request.json();
    const raw = String(b.label || '').trim();
    const label = norm(raw);
    if (!label) throw new Error('Nome inválido');
    if (b.remove) {
      await prisma.assigneeLink.deleteMany({ where: { label } });
      return NextResponse.json({ success: true });
    }
    if (!b.ignored && !(await listPeople()).some((p) => p.id === b.portalUserId)) throw new Error('Funcionário não encontrado no Portal');
    await prisma.assigneeLink.upsert({
      where: { label },
      update: { portalUserId: b.ignored ? null : b.portalUserId, ignored: !!b.ignored },
      create: { label, rawLabel: raw, portalUserId: b.ignored ? null : b.portalUserId, ignored: !!b.ignored, createdById: auth.user.id },
    });
    return NextResponse.json({ success: true });
  } catch (e) {
    return fail(e, 400);
  }
}
