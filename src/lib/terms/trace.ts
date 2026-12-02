import { prisma } from '@/lib/db';
import { canonicalId, distance, norm, portalState, resolveLabel, tokens, type Person, type PortalState } from './match';
import { listPeople } from './portal';
import { loadLinks, type TermItem } from './service';
import { equipClass, namesCompatible, sameKind } from './equip-match';
import { compareTerms } from './order';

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
  id: string; kind: string; status: string; source: string; parentId: string | null; portalUserId: string; eventDate: Date; signedAt: Date | null; signedVia: string | null;
  employee: { name: string }; items: TermItem[]; signedMeta: { legacy?: { review?: string[] } } | null;
}

const whenOf = (r: Row) => (r.signedAt ?? r.eventDate).getTime();
const byHistory = (a: Row, b: Row) => compareTerms({ id: a.id, kind: a.kind as 'DELIVERY' | 'RETURN', parentId: a.parentId, when: whenOf(a) }, { id: b.id, kind: b.kind as 'DELIVERY' | 'RETURN', parentId: b.parentId, when: whenOf(b) });
/** Parece um número de série/IMEI/asset de verdade? (tem dígito; "Entrada TAG" ou "s/ id" não contam) */
const usable = (s: string) => norm(s).length >= 4 && /\d/.test(s);
const sameModel = (a: string, b: string) => { const x = norm(a), y = norm(b); return x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x)); };
const fmtDay = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

async function load() {
  const [terms, inv, people, links] = await Promise.all([
    prisma.responsibilityTerm.findMany({
      where: { status: { not: 'CANCELED' } }, orderBy: { eventDate: 'asc' },
      select: { id: true, kind: true, status: true, source: true, parentId: true, portalUserId: true, eventDate: true, signedAt: true, signedVia: true, employee: true, items: true, signedMeta: true },
    }),
    prisma.inventoryItem.findMany({ select: { id: true, sheet: true, type: true, brand: true, model: true, serial: true, assetName: true, assignedTo: true, data: true } }),
    listPeople(), loadLinks(),
  ]);
  const rows = terms as unknown as Row[];
  for (const r of rows) r.portalUserId = canonicalId(r.portalUserId, people); // conta duplicada → conta principal
  const invs: Inv[] = inv.map((r) => ({ ...r, data: (r.data ?? {}) as Record<string, string> }));
  const bySerial = new Map<string, Inv[]>();
  const add = (k: string, r: Inv) => { if (!usable(k)) return; const key = norm(k); const l = bySerial.get(key) ?? []; if (!l.includes(r)) l.push(r); bySerial.set(key, l); };
  for (const r of invs) {
    add(r.serial, r); add(r.assetName, r);
    for (const [h, v] of Object.entries(r.data)) if (/imei|serie|serial/.test(norm(h)) && v) for (const part of String(v).split(/[\/,;]+/)) add(part.trim(), r);
  }
  const byId = new Map(invs.map((r) => [r.id, r]));
  const ctx = { rows, invs, byId, bySerial, people, links, fallback: new Map<TermItem, Inv>() };
  // Sem número de série num dos lados: casa pela mesma pessoa + mesmo tipo + mesmo modelo, se houver um único candidato.
  // Dois números de série diferentes nunca casam (são aparelhos diferentes).
  for (const r of rows) {
    if (r.kind !== 'DELIVERY' || r.status === 'CANCELED') continue;
    for (const it of r.items) {
      if (it.itemId || serialHit(it, ctx)) continue;
      const cands = invs.filter((v) => sameKind(it, v) && sameModel(it.modelo, v.model) && holderIs(v.assignedTo, r.portalUserId, r.employee.name, ctx)
        && !(usable(it.serie) && [v.serial, v.assetName].some((x) => usable(x)) && ![v.serial, v.assetName].some((x) => norm(x) === norm(it.serie))));
      if (cands.length === 1) ctx.fallback.set(it, cands[0]);
    }
  }
  return ctx;
}
type Ctx = Awaited<ReturnType<typeof load>>;

/** Linha do estoque que corresponde ao equipamento do termo (por vínculo ou por série única). */
function serialHit(it: TermItem, c: Pick<Ctx, 'bySerial'>): Inv | null {
  const hit = [it.serie, ...it.serie.split(/[\/,;\s]+/)].filter(usable).map((s) => c.bySerial.get(norm(s))).find((l) => l?.length === 1);
  return hit && sameKind(it, hit[0]) ? hit[0] : null;
}

function invOf(it: TermItem, c: Ctx): Inv | null {
  if (it.itemId && c.byId.has(it.itemId)) return c.byId.get(it.itemId)!;
  if (it.itemId) return null;
  return serialHit(it, c) ?? c.fallback.get(it) ?? null;
}

/** Chave de identidade do equipamento: linha do estoque, ou o número de série. */
function equipKey(it: TermItem, c: Ctx): string | null {
  const inv = invOf(it, c);
  if (inv) return `inv:${inv.id}`;
  return usable(it.serie) ? `ser:${norm(it.serie)}` : null;
}

const equipClassOf = (x: TermItem) => equipClass(`${x.equipamento} ${x.modelo}`);
const tokenEq = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && distance(a, b) <= 1);

/** O texto do campo "Usuário" da planilha é a pessoa do termo? */
function holderIs(label: string, personId: string, personName: string, c: Pick<Ctx, 'people' | 'links'>): boolean {
  if (!label.trim()) return false;
  const r = resolveLabel(label, c.people, c.links);
  if (r.kind === 'person') return r.person.id === personId;
  if (r.kind === 'ignored') return false;
  return namesCompatible(label, personName) && tokens(label).length >= 2;
}

export function statusOf(term: Row, it: TermItem, c: Ctx): ItemStatus {
  const key = equipKey(it, c);
  const inv = invOf(it, c);
  const invItemId = inv?.id ?? null;
  const t0 = term.eventDate.getTime();

  const ret = c.rows.find((r) => r.kind === 'RETURN' && r.status === 'SIGNED' && r.parentId === term.id && r.items.some((x) => { const k = equipKey(x, c); return k && k === key; }));
  if (ret) return { state: 'RETURNED', label: 'Devolvido', detail: `Devolução registrada em ${fmtDay(ret.eventDate)}`, invItemId };

  // a mesma pessoa recebeu o mesmo equipamento num termo posterior: este termo foi renovado, o posterior é que vale
  const renewed = key ? c.rows.find((r) => r.kind === 'DELIVERY' && r.status === 'SIGNED' && r.id !== term.id && r.portalUserId === term.portalUserId && r.eventDate.getTime() > t0 && r.items.some((x) => equipKey(x, c) === key)) : null;
  if (renewed) return { state: 'PASSED', label: 'Renovado em termo posterior', detail: `Consta também na entrega de ${fmtDay(renewed.eventDate)}`, invItemId };

  if (inv && holderIs(inv.assignedTo, term.portalUserId, term.employee.name, c)) return { state: 'CURRENT', label: 'Com a pessoa hoje', detail: `A planilha mostra o equipamento com ${inv.assignedTo}`, invItemId };

  const later = key ? c.rows.find((r) => r.kind === 'DELIVERY' && r.id !== term.id && r.portalUserId !== term.portalUserId && r.eventDate.getTime() > t0 && r.items.some((x) => equipKey(x, c) === key)) : null;
  if (later) return { state: 'PASSED', label: 'Passou para outra pessoa', detail: `Entregue a ${later.employee.name} em ${fmtDay(later.eventDate)}`, invItemId };

  if (inv?.assignedTo.trim()) return { state: 'MOVED', label: 'Divergência: planilha mostra outra pessoa', detail: `Sem devolução nem novo termo, mas a planilha mostra o equipamento com ${inv.assignedTo}`, invItemId };
  if (inv) return { state: 'IN_STOCK', label: 'Divergência: planilha mostra no estoque', detail: 'Não há devolução registrada, mas a planilha mostra o equipamento sem usuário', invItemId };
  return { state: 'NOT_IN_STOCK', label: 'Fora do estoque atual', detail: 'Não consta na planilha (baixado, trocado ou número de série diferente)', invItemId: null };
}

function toTrace(r: Row, c: Ctx, withStatus: boolean): TraceTerm {
  return {
    id: r.id, kind: r.kind as 'DELIVERY' | 'RETURN', status: r.status, legacy: r.source === 'LEGACY', signedVia: r.signedVia,
    date: (r.signedAt ?? r.eventDate).toISOString(), personId: r.portalUserId, personName: r.employee.name, parentId: r.parentId, review: r.signedMeta?.legacy?.review ?? [],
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
export interface PersonTrace { personId: string; name: string; inPortal: boolean; active: boolean | null; portal: PortalState; terms: TraceTerm[]; current: Array<{ id: string; label: string; covered: boolean }> }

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
    const terms = c.rows.filter((r) => r.portalUserId === id).sort(byHistory).map((r) => toTrace(r, c, true));
    const current = c.invs.filter((i) => holderIs(i.assignedTo, id, v.name, c)).map((i) => ({
      id: i.id, label: invLabel(i),
      covered: c.rows.some((r) => r.kind === 'DELIVERY' && r.status === 'SIGNED' && r.portalUserId === id && r.items.some((x) => invOf(x, c)?.id === i.id) && statusOf(r, r.items.find((x) => invOf(x, c)?.id === i.id)!, c).state !== 'RETURNED'),
    }));
    people.push({ personId: id, name: v.name, inPortal: !!v.person, active: v.person ? v.person.active : null, portal: portalState(id, c.people), terms, current });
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
    terms: g.terms.sort(byHistory).map((r) => toTrace(r, c, false)).map((t) => ({ ...t, items: t.items.filter((i) => equipKey(i, c) === key) })),
    moves: g.inv ? moves.get(g.inv.id) ?? [] : [],
  }));
  return { people: people.slice(0, 25), equipment };
}

/** Equipamentos que a planilha mostra com uma pessoa do Portal e que não têm termo de entrega vigente. */
export interface Gap {
  id: string; label: string; holder: string; personId: string; personName: string; hint: string;
  /** item do termo assinado que este equipamento provavelmente substituiu (troca sem termo novo) */
  replaces: { termId: string; itemIndex: number; label: string; termDate: string } | null;
  /** já existe rascunho/termo aguardando assinatura com este equipamento */
  pendingTermId: string | null;
}

/**
 * Funcionários ATIVOS com equipamento na planilha sem termo de entrega vigente que cubra o item (quem saiu da empresa
 * fica na aba de desligados). Quando o termo da pessoa lista outro aparelho do mesmo tipo que não está mais com ela,
 * o par vira sugestão de **termo de troca** (devolução do antigo + entrega do atual); cada item antigo é usado uma vez.
 */
export async function coverageGaps(): Promise<Gap[]> {
  const c = await load();
  const out: Gap[] = [];
  const itemText = (x: TermItem) => `${x.equipamento} ${[x.marca, x.modelo].filter(Boolean).join(' ')}${x.serie ? ` · ${x.serie}` : ''}`.trim();
  const used = new Set<string>();
  for (const i of c.invs) {
    if (!i.assignedTo.trim()) continue;
    const res = resolveLabel(i.assignedTo, c.people, c.links);
    if (res.kind !== 'person' || res.person.status !== 'ACTIVE') continue;
    const mine = c.rows.filter((r) => r.kind === 'DELIVERY' && r.status === 'SIGNED' && r.portalUserId === res.person.id);
    const covered = mine.some((r) => r.items.some((x) => invOf(x, c)?.id === i.id && statusOf(r, x, c).state === 'CURRENT'));
    if (covered) continue;
    const pending = c.rows.find((r) => r.kind === 'DELIVERY' && (r.status === 'DRAFT' || r.status === 'PENDING') && r.portalUserId === res.person.id && r.items.some((x) => x.itemId === i.id));
    // itens do mesmo tipo que o termo da pessoa lista e que não estão com ela na planilha (o mais recente primeiro)
    const cls = equipClass(`${i.type} ${i.model}`);
    const olds = [...mine].sort((a, b) => b.eventDate.getTime() - a.eventDate.getTime())
      .flatMap((r) => r.items.map((x, n) => ({ r, x, n })))
      .filter(({ r, x }) => !!cls && equipClassOf(x) === cls && ['MOVED', 'IN_STOCK', 'NOT_IN_STOCK'].includes(statusOf(r, x, c).state));
    const pick = olds.find(({ r, n }) => !used.has(`${r.id}:${n}`));
    if (pick) used.add(`${pick.r.id}:${pick.n}`);
    const hint = olds.length ? `O termo da pessoa lista no lugar: ${[...new Set(olds.map(({ r, x }) => `${itemText(x)} (termo de ${fmtDay(r.eventDate)})`))].join('; ')} — provável troca sem termo novo`
      : mine.length ? 'Os termos da pessoa não incluem este equipamento' : 'A pessoa não tem termo de entrega assinado';
    out.push({
      id: i.id, label: invLabel(i), holder: i.assignedTo, personId: res.person.id, personName: res.person.name, hint,
      replaces: pick ? { termId: pick.r.id, itemIndex: pick.n, label: itemText(pick.x), termDate: pick.r.eventDate.toISOString() } : null,
      pendingTermId: pending?.id ?? null,
    });
  }
  return out.sort((a, b) => a.personName.localeCompare(b.personName, 'pt-BR'));
}

/* ───────────── equipamentos com quem já saiu da empresa ───────────── */

export interface OffboardRow {
  personId: string; personName: string; state: 'DISMISSED' | 'DEACTIVATED' | 'ABSENT'; dismissedAt: string | null;
  termId: string | null; itemIndex: number | null; label: string; hold: HoldState | 'SHEET_ONLY' | 'SHEET_STALE'; detail: string;
}

const URGENCY: Record<OffboardRow['hold'], number> = { CURRENT: 0, SHEET_ONLY: 1, SHEET_STALE: 2, MOVED: 3, IN_STOCK: 4, NOT_IN_STOCK: 5, PASSED: 6, RETURNED: 7 };

/**
 * Pessoas desligadas (RH do Portal), desativadas ou que não constam mais no Portal e que ainda aparecem com
 * equipamento: pela planilha de hoje ou por um termo de entrega assinado sem devolução registrada.
 * Quem não consta no Portal só entra quando a planilha ainda mostra o equipamento com a pessoa.
 */
export async function offboarding(): Promise<OffboardRow[]> {
  const c = await load();
  const out: OffboardRow[] = [];
  const covered = new Set<string>();
  const itemText = (i: TermItem) => `${i.equipamento} ${[i.marca, i.modelo].filter(Boolean).join(' ')}${i.serie ? ` · ${i.serie}` : ''}`.trim();

  for (const r of c.rows) {
    if (r.kind !== 'DELIVERY' || r.status !== 'SIGNED') continue;
    const ps = portalState(r.portalUserId, c.people);
    if (ps.state === 'ACTIVE') continue;
    for (const [itemIndex, it] of r.items.entries()) {
      const st = statusOf(r, it, c);
      if (st.state === 'RETURNED' || st.state === 'PASSED') continue;
      if (ps.state === 'ABSENT' && st.state !== 'CURRENT') continue;
      if (st.invItemId) covered.add(`${r.portalUserId}|${st.invItemId}`);
      out.push({ personId: r.portalUserId, personName: r.employee.name, state: ps.state, dismissedAt: ps.dismissedAt, termId: r.id, itemIndex, label: itemText(it), hold: st.state, detail: st.detail });
    }
  }

  // planilha mostra o equipamento com alguém desligado, mas não há termo de entrega no sistema
  for (const i of c.invs) {
    if (!i.assignedTo.trim()) continue;
    const res = resolveLabel(i.assignedTo, c.people, c.links);
    if (res.kind !== 'person' || res.person.status === 'ACTIVE') continue;
    if (covered.has(`${res.person.id}|${i.id}`)) continue;
    // já devolvido por termo assinado, mas a planilha não foi atualizada?
    const ret = c.rows.find((r) => r.kind === 'RETURN' && r.status === 'SIGNED' && r.portalUserId === res.person.id && r.items.some((x) => invOf(x, c)?.id === i.id));
    const base = { personId: res.person.id, personName: res.person.name, state: res.person.status, dismissedAt: res.person.dismissedAt, termId: null, itemIndex: null, label: invLabel(i) } as const;
    if (ret) out.push({ ...base, hold: 'SHEET_STALE', detail: `Devolução assinada em ${fmtDay(ret.signedAt ?? ret.eventDate)}, mas a planilha ainda mostra com ${i.assignedTo} — atualize o "Usuário" na planilha` });
    else out.push({ ...base, hold: 'SHEET_ONLY', detail: `A planilha mostra o equipamento com ${i.assignedTo}, sem termo de entrega no sistema` });
  }

  return out.sort((a, b) => URGENCY[a.hold] - URGENCY[b.hold] || (a.dismissedAt ?? '9').localeCompare(b.dismissedAt ?? '9') || a.personName.localeCompare(b.personName, 'pt-BR'));
}
