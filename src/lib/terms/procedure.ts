import { prisma } from '@/lib/db';
import { canonicalId, resolveLabel } from './match';
import { listPeople } from './portal';
import { createTerm, loadLinks } from './service';
import { coverageGaps, offboarding, type Gap } from './trace';

/**
 * Regras do procedimento interno de TI aplicadas pelo sistema:
 * - PR-TI-01 R1 (Procedimento de TI): o colaborador assina o AN-TI-002 no ato da admissão, presencial ou eletronicamente;
 * - AN-TI-002 (Termo de Responsabilidade): ao terminar o serviço ou na rescisão, devolve o equipamento completo;
 * - FR-GQ-SGQ-033 (Mapa de Processo – TI): o termo (FR-GA-TI-001) é arquivado em ordem cronológica, em pasta
 *   eletrônica/física da TI, por 5 anos; depois, destruir.
 */
export const RETENTION_YEARS = 5;

/**
 * Desligamento: quando o RH do Portal marca a pessoa como "Desligado" e a planilha ainda mostra com ela um equipamento
 * de um termo de entrega assinado, cria o rascunho de devolução (um por termo de entrega). Nunca duplica: se já houver
 * devolução em aberto para aquela entrega, não faz nada. Chamado de hora em hora e sob demanda.
 */
export async function draftReturnsForDismissed(by = 'Sistema (desligamento informado pelo RH)'): Promise<number> {
  const rows = (await offboarding()).filter((r) => r.state === 'DISMISSED' && r.hold === 'CURRENT' && r.termId && r.itemIndex !== null);
  const byTerm = new Map<string, typeof rows>();
  for (const r of rows) byTerm.set(r.termId!, [...(byTerm.get(r.termId!) ?? []), r]);
  let created = 0;
  for (const [parentId, list] of byTerm) {
    const open = await prisma.responsibilityTerm.count({ where: { parentId, kind: 'RETURN', status: { in: ['DRAFT', 'PENDING'] } } });
    if (open) continue;
    const when = list[0].dismissedAt ? new Date(`${list[0].dismissedAt}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '';
    try {
      await createTerm({
        kind: 'RETURN', parentId, parentItems: list.map((r) => r.itemIndex!), itemIds: [], source: 'AUTO', actor: { name: by },
        note: `Colaborador desligado${when ? ` em ${when}` : ''} (RH do Portal); a planilha ainda mostra o equipamento com ele.`,
      });
      created++;
    } catch (e) {
      console.error('[termos] rascunho de devolução por desligamento:', e instanceof Error ? e.message : e);
    }
  }
  return created;
}

export interface ActiveWithoutTerm { id: string; name: string; email: string; role: string; pending: boolean; sheetItems: number }

/** Admissão: colaboradores ativos no Portal sem termo de entrega assinado (novo ou antigo). */
export async function activeWithoutTerm(): Promise<ActiveWithoutTerm[]> {
  const [people, links, terms, inv] = await Promise.all([
    listPeople(), loadLinks(),
    prisma.responsibilityTerm.findMany({ where: { kind: 'DELIVERY', status: { in: ['SIGNED', 'PENDING', 'DRAFT'] } }, select: { portalUserId: true, status: true } }),
    prisma.inventoryItem.findMany({ where: { assignedTo: { not: '' } }, select: { assignedTo: true } }),
  ]);
  const signed = new Set(terms.filter((t) => t.status === 'SIGNED').map((t) => canonicalId(t.portalUserId, people)));
  const pending = new Set(terms.filter((t) => t.status !== 'SIGNED').map((t) => canonicalId(t.portalUserId, people)));
  const items = new Map<string, number>();
  for (const i of inv) { const r = resolveLabel(i.assignedTo, people, links); if (r.kind === 'person') items.set(r.person.id, (items.get(r.person.id) ?? 0) + 1); }
  return people
    .filter((p) => p.status === 'ACTIVE' && !p.aliasOf && !signed.has(p.id))
    .map((p) => ({ id: p.id, name: p.name, email: p.email, role: [p.position, p.department].filter(Boolean).join(' · '), pending: pending.has(p.id), sheetItems: items.get(p.id) ?? 0 }))
    .sort((a, b) => b.sheetItems - a.sheetItems || a.name.localeCompare(b.name, 'pt-BR'));
}

type Actor = { id?: string; name: string };

/**
 * Regulariza o que a planilha mostra com um funcionário ativo sem termo vigente. Para cada equipamento:
 * - se for troca (o termo da pessoa lista outro aparelho do mesmo tipo que não está mais com ela): rascunho de
 *   DEVOLUÇÃO do antigo, ligado ao termo de origem;
 * - e um único rascunho de ENTREGA com todos os equipamentos atuais (entra na entrega em aberto, se a pessoa já tiver).
 * A sugestão é recalculada aqui (não confia no que veio da tela); itens que já têm rascunho em aberto são pulados.
 * Os rascunhos da pessoa são liberados e assinados juntos, com uma assinatura só.
 */
export async function createSwapDrafts(personId: string, invItemIds: string[], actor: Actor) {
  const gaps = (await coverageGaps()).filter((g) => g.personId === personId && invItemIds.includes(g.id) && !g.pendingTermId);
  if (!gaps.length) throw new Error('Nada a regularizar: os equipamentos já têm termo ou rascunho em aberto');
  return swapDraftsFor(personId, gaps, actor);
}

/** Faz de uma vez o que `createSwapDrafts` faz por pessoa, para todo mundo da lista "Em uso sem termo". */
export async function createSwapDraftsForAll(actor: Actor) {
  const byPerson = new Map<string, Gap[]>();
  for (const g of (await coverageGaps()).filter((x) => !x.pendingTermId)) byPerson.set(g.personId, [...(byPerson.get(g.personId) ?? []), g]);
  const done = { people: 0, deliveries: 0, returns: 0, errors: [] as string[] };
  for (const [personId, gaps] of byPerson) {
    try {
      const r = await swapDraftsFor(personId, gaps, actor);
      done.people++; done.deliveries++; done.returns += r.returnIds.length;
    } catch (e) {
      done.errors.push(`${gaps[0].personName}: ${e instanceof Error ? e.message : e}`);
    }
  }
  return done;
}

async function swapDraftsFor(personId: string, gaps: Gap[], actor: Actor) {
  const swaps = gaps.filter((g) => g.replaces);
  const newText = gaps.map((g) => g.label).join('; ');
  const returns: string[] = [];
  const byParent = new Map<string, typeof swaps>();
  for (const g of swaps) byParent.set(g.replaces!.termId, [...(byParent.get(g.replaces!.termId) ?? []), g]);
  for (const [parentId, list] of byParent) {
    try {
      const t = await createTerm({
        kind: 'RETURN', parentId, parentItems: list.map((g) => g.replaces!.itemIndex), itemIds: [], source: 'MANUAL', actor,
        note: `Troca: devolvido ao receber ${list.map((g) => g.label).join('; ')}. Confira as condições antes de liberar.`,
      });
      returns.push(t.id);
    } catch (e) {
      // o aparelho antigo já está em outra devolução em aberto: segue para a entrega, sem duplicar
      if (!(e instanceof Error && e.message.includes('já constam'))) throw e;
    }
  }
  const delivery = await createTerm({
    kind: 'DELIVERY', personId, itemIds: gaps.map((g) => g.id), source: 'MANUAL', actor,
    note: swaps.length ? `Troca: substitui ${swaps.map((g) => g.replaces!.label).join('; ')}.` : undefined,
  });
  return { deliveryId: delivery.id, returnIds: returns, items: newText };
}
