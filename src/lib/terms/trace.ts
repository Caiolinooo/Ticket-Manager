import { prisma } from '@/lib/db';
import { distance, norm, resolveLabel, tokens, type Person } from './match';
import { listPeople } from './portal';
import { loadLinks, type TermItem } from './service';

/**
 * Cruza os termos (novos e antigos importados) com o estoque atual para responder:
 * "o que aconteceu com este equipamento?" e "o que aconteceu com esta pessoa?".
 * Nada aqui é gravado: a situação é recalculada a cada consulta.
 */

export type HoldState = 'RETURNED' | 'CURRENT' | 'PASSED' | 'MOVED' | 'IN_STOCK' | 'NOT_IN_STOCK';

export interface ItemStatus { state: HoldState; label: string; detail: string; invItemId: string | null }

export interface TraceTerm {
  id: string; kind: 'DELIVERY' | 'RETURN'; status: string; legacy: boolean; signedVia: string | null;
  date: string; personId: string; personName: string; parentId: string | null; review: string[];
  items: Array<TermItem & { status: ItemStatus | null }>;
}

interface Inv { id: string; sheet: string; type: string; brand: string; model: string; serial: string; assetName: string; assignedTo: string; data: Record<string, string> }
interface Row {
  id: string; kind: string; status: string; source: string; parentId: string | null; portalUserId: string; eventDate: Date; signedVia: string | null;
  employee: { name: string }; items: TermItem[]; signedMeta: { legacy?: { review?: string[] } } | null;
}

const usable = (s: string) => norm(s).length >= 4;
const fmtDay = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

async function load() {
  const [terms, inv, people, links] = await Promise.all([
    prisma.responsibilityTerm.findMany({
      where: { status: { not: 'CANCELED' } }, orderBy: { eventDate: 'asc' },
      select: { id: true, kind: true, status: true, source: true, parentId: true, portalUserId: true, eventDate: true, signedVia: true, employee: true, items: true, signedMeta: true },
    }),
    prisma.inventoryItem.findMany({ select: { id: true, sheet: true, type: true, brand: true, model: true, serial: true, assetName: true, assignedTo: true, data: true } }),
    listPeople(), loadLinks(),
  ]);
  const rows = terms as unknown as Row[];
  const invs: Inv[] = inv.map((r) => ({ ...r, data: (r.data ?? {}) as Record<string, string> }));
  const bySerial = new Map<string, Inv[]>();
  const add = (k: string, r: Inv) => { if (!usable(k)) return; const key = norm(k); const l = bySerial.get(key) ?? []; if (!l.includes(r)) l.push(r); bySerial.set(key, l); };
  for (const r of invs) {
    add(r.serial, r); add(r.assetName, r);
    for (const [h, v] of Object.entries(r.data)) if (/imei|serie|serial/.test(norm(h)) && v) for (const part of String(v).split(/[\/,;]+/)) add(part.trim(), r);
  }
  const byId = new Map(invs.map((r) => [r.id, r]));
  return { rows, invs, byId, bySerial, people, links };
}
type Ctx = Awaited<ReturnType<typeof load>>;

/** Linha do estoque que corresponde ao equipamento do termo (por vínculo ou por série única). */
function invOf(it: TermItem, c: Ctx): Inv | null {
  if (it.itemId && c.byId.has(it.itemId)) return c.byId.get(it.itemId)!;
  const hit = [it.serie, ...it.serie.split(/[\/,;\s]+/)].filter(usable).map((s) => c.bySerial.get(norm(s))).find((l) => l?.length === 1);
  return hit ? hit[0] : null;
}

/** Chave de identidade do equipamento: linha do estoque, ou o número de série. */
function equipKey(it: TermItem, c: Ctx): string | null {
  const inv = invOf(it, c);
  if (inv) return `inv:${inv.id}`;
  return usable(it.serie) ? `ser:${norm(it.serie)}` : null;
}

const tokenEq = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && distance(a, b) <= 1);

/** O texto do campo "Usuário" da planilha é a pessoa do termo? */
function holderIs(label: string, personId: string, personName: string, c: Ctx): boolean {
  if (!label.trim()) return false;
  const r = resolveLabel(label, c.people, c.links);
  if (r.kind === 'person') return r.person.id === personId;
  if (r.kind === 'ignored') return false;
  const lt = tokens(label), nt = tokens(personName);
  return lt.length >= 2 && lt.every((t) => nt.some((n) => tokenEq(t, n)));
}

export function statusOf(term: Row, it: TermItem, c: Ctx): ItemStatus {
  const key = equipKey(it, c);
  const inv = invOf(it, c);
  const invItemId = inv?.id ?? null;
  const t0 = term.eventDate.getTime();

  const ret = c.rows.find((r) => r.kind === 'RETURN' && r.parentId === term.id && r.items.some((x) => { const k = equipKey(x, c); return k && k === key; }));
  if (ret) return { state: 'RETURNED', label: 'Devolvido', detail: `Devolução registrada em ${fmtDay(ret.eventDate)}`, invItemId };

  if (inv && holderIs(inv.assignedTo, term.portalUserId, term.employee.name, c)) return { state: 'CURRENT', label: 'Com a pessoa hoje', detail: `A planilha mostra o equipamento com ${inv.assignedTo}`, invItemId };

  const later = key ? c.rows.find((r) => r.kind === 'DELIVERY' && r.id !== term.id && r.portalUserId !== term.portalUserId && r.eventDate.getTime() > t0 && r.items.some((x) => equipKey(x, c) === key)) : null;
  if (later) return { state: 'PASSED', label: 'Passou para outra pessoa', detail: `Entregue a ${later.employee.name} em ${fmtDay(later.eventDate)}`, invItemId };

  if (inv?.assignedTo.trim()) return { state: 'MOVED', label: 'Hoje com outra pessoa', detail: `A planilha mostra o equipamento com ${inv.assignedTo}`, invItemId };
  if (inv) return { state: 'IN_STOCK', label: 'No estoque', detail: 'Sem usuário na planilha', invItemId };
  return { state: 'NOT_IN_STOCK', label: 'Fora do estoque atual', detail: 'Não consta na planilha (baixado, trocado ou número de série diferente)', invItemId: null };
}

function toTrace(r: Row, c: Ctx, withStatus: boolean): TraceTerm {
  return {
    id: r.id, kind: r.kind as 'DELIVERY' | 'RETURN', status: r.status, legacy: r.source === 'LEGACY', signedVia: r.signedVia,
    date: r.eventDate.toISOString(), personId: r.portalUserId, personName: r.employee.name, parentId: r.parentId, review: r.signedMeta?.legacy?.review ?? [],
    items: r.items.map((i) => ({ ...i, status: withStatus && r.kind === 'DELIVERY' && r.status === 'SIGNED' ? statusOf(r, i, c) : null })),
  };
}

/** Situação atual de cada equipamento de um termo de entrega (para a gaveta do termo). */
export async function termStatuses(termId: string): Promise<Array<ItemStatus | null>> {
  const c = await load();
  const t = c.rows.find((r) => r.id === termId);
  if (!t || t.kind !== 'DELIVERY' || t.status !== 'SIGNED') return [];
  return t.items.map((i) => statusOf(t, i, c));
}

/* ───────────── busca ───────────── */

export interface EquipTrace {
  key: string; label: string; invItemId: string | null; holder: string; inStock: boolean;
  terms: TraceTerm[];
  moves: Array<{ at: string; by: string; from: string; to: string; source: string }>;
}
export interface PersonTrace { personId: string; name: string; inPortal: boolean; active: boolean | null; terms: TraceTerm[]; current: Array<{ id: string; label: string; covered: boolean }> }

const invLabel = (i: Pick<Inv, 'type' | 'brand' | 'model' | 'serial' | 'assetName'>) => `${i.type || 'Equipamento'} ${[i.brand, i.model].filter(Boolean).join(' ')} · ${i.assetName || i.serial || 's/ id'}`.trim();

async function movesOf(ids: string[]): Promise<Map<string, EquipTrace['moves']>> {
  const out = new Map<string, EquipTrace['moves']>();
  if (!ids.length) return out;
  const ch = await prisma.inventoryChange.findMany({ where: { itemId: { in: ids }, status: { in: ['APPLIED', 'OVERRIDDEN'] } }, orderBy: { createdAt: 'asc' }, select: { itemId: true, diff: true, authorName: true, source: true, createdAt: true } });
  for (const x of ch) {
    const diff = (x.diff ?? {}) as Record<string, { from: string; to: string }>;
    const k = Object.keys(diff).find((h) => norm(h) === 'usuario');
    if (!k || !x.itemId) continue;
    out.set(x.itemId, [...(out.get(x.itemId) ?? []), { at: x.createdAt.toISOString(), by: x.authorName, from: diff[k].from, to: diff[k].to, source: x.source }]);
  }
  return out;
}

export async function searchTrace(q: string): Promise<{ people: PersonTrace[]; equipment: EquipTrace[] }> {
  const query = q.trim();
  if (query.length < 2) return { people: [], equipment: [] };
  const c = await load();
  const qk = norm(query), qt = tokens(query);

  /* pessoas: quem tem termo (ou cadastro no Portal) cujo nome contém todos os termos buscados */
  const names = new Map<string, { name: string; person: Person | null }>();
  for (const r of c.rows) if (!names.has(r.portalUserId)) names.set(r.portalUserId, { name: r.employee.name, person: c.people.find((p) => p.id === r.portalUserId) ?? null });
  const match = (name: string) => { const nt = tokens(name); return qt.length > 0 && qt.every((t) => nt.some((n) => n.startsWith(t) || tokenEq(t, n))); };
  const people: PersonTrace[] = [];
  for (const [id, v] of names) {
    if (!match(v.name) && !(v.person && norm(v.person.email).includes(qk))) continue;
    const terms = c.rows.filter((r) => r.portalUserId === id).map((r) => toTrace(r, c, true));
    const current = c.invs.filter((i) => holderIs(i.assignedTo, id, v.name, c)).map((i) => ({
      id: i.id, label: invLabel(i),
      covered: c.rows.some((r) => r.kind === 'DELIVERY' && r.status === 'SIGNED' && r.portalUserId === id && r.items.some((x) => invOf(x, c)?.id === i.id) && statusOf(r, r.items.find((x) => invOf(x, c)?.id === i.id)!, c).state !== 'RETURNED'),
    }));
    people.push({ personId: id, name: v.name, inPortal: !!v.person, active: v.person ? v.person.active : null, terms, current });
  }

  /* equipamentos: série, asset, IMEI, modelo ou nome do usuário atual */
  const groups = new Map<string, { inv: Inv | null; serial: string; label: string; terms: Row[] }>();
  const touch = (key: string, inv: Inv | null, it: TermItem | null) => {
    const g = groups.get(key) ?? { inv, serial: it?.serie ?? inv?.serial ?? '', label: inv ? invLabel(inv) : `${it?.equipamento ?? 'Equipamento'} ${[it?.marca, it?.modelo].filter(Boolean).join(' ')} · ${it?.serie ?? ''}`.trim(), terms: [] };
    groups.set(key, g); return g;
  };
  const hay = (s: string) => norm(s).includes(qk);
  for (const i of c.invs.filter(() => qk.length >= 3)) {
    if (hay(i.serial) || hay(i.assetName) || hay(`${i.type}${i.brand}${i.model}`)) touch(`inv:${i.id}`, i, null);
  }
  for (const i of c.bySerial.get(qk) ?? []) touch(`inv:${i.id}`, i, null); // IMEI e outros números
  for (const r of c.rows) for (const it of r.items) {
    const key = equipKey(it, c);
    if (!key) continue;
    if (qk.length >= 4 && (hay(it.serie) || hay(`${it.equipamento}${it.marca}${it.modelo}`))) { const inv = invOf(it, c); touch(key, inv, it); }
  }
  for (const r of c.rows) for (const it of r.items) { const key = equipKey(it, c); const g = key ? groups.get(key) : null; if (g && !g.terms.includes(r)) g.terms.push(r); }

  const list = [...groups.entries()].slice(0, 25);
  const moves = await movesOf(list.map(([, g]) => g.inv?.id).filter(Boolean) as string[]);
  const equipment: EquipTrace[] = list.map(([key, g]) => ({
    key, label: g.label, invItemId: g.inv?.id ?? null, holder: g.inv?.assignedTo ?? '', inStock: !!g.inv && !g.inv.assignedTo.trim(),
    terms: g.terms.map((r) => toTrace(r, c, false)).map((t) => ({ ...t, items: t.items.filter((i) => equipKey(i, c) === key) })),
    moves: g.inv ? moves.get(g.inv.id) ?? [] : [],
  }));
  return { people: people.slice(0, 25), equipment };
}

/** Equipamentos que a planilha mostra com uma pessoa do Portal e que não têm termo de entrega vigente. */
export async function coverageGaps(): Promise<Array<{ id: string; label: string; holder: string; personId: string; personName: string }>> {
  const c = await load();
  const out: Array<{ id: string; label: string; holder: string; personId: string; personName: string }> = [];
  for (const i of c.invs) {
    if (!i.assignedTo.trim()) continue;
    const res = resolveLabel(i.assignedTo, c.people, c.links);
    if (res.kind !== 'person') continue;
    const covered = c.rows.some((r) => r.kind === 'DELIVERY' && r.status === 'SIGNED' && r.portalUserId === res.person.id
      && r.items.some((x) => invOf(x, c)?.id === i.id) && statusOf(r, r.items.find((x) => invOf(x, c)?.id === i.id)!, c).state === 'CURRENT');
    if (!covered) out.push({ id: i.id, label: invLabel(i), holder: i.assignedTo, personId: res.person.id, personName: res.person.name });
  }
  return out.sort((a, b) => a.personName.localeCompare(b.personName));
}
