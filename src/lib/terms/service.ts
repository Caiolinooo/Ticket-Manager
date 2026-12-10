import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import path from 'path';
import type { Prisma, ResponsibilityTerm } from '@prisma/client';
import { prisma } from '@/lib/db';
import type { SessionUser } from '@/lib/auth';
import { isAdminRole, isOperatorRole } from '@/lib/permissions';
import { kindOf } from '@/components/inventory/tags';
import { putFileUnique } from '@/lib/inventory/smb';
import { renderTermDocx, type Condition, type EmployeeSnap, type Equip, type TermDoc } from './docx';
import { docxToPdf } from './pdf';
import { canonicalId, norm, portalState, resolveLabel, suggest, type LinkInfo, type Person, type PortalState, type Resolution } from './match';
import { fetchPortalSignature, findPersonByEmail, getPerson, listPeople, savePortalSignature } from './portal';

export type TermKind = 'DELIVERY' | 'RETURN';
export type TermStatus = 'DRAFT' | 'PENDING' | 'SIGNED' | 'CANCELED';
export interface TermItem extends Equip { itemId: string | null }
export interface TermEvent { at: string; by: string; text: string }

const json = (v: unknown) => v as Prisma.InputJsonValue;
const TZ = 'America/Sao_Paulo';
const TEMPLATE = process.env.TERMO_TEMPLATE_PATH || path.join(process.cwd(), 'templates', 'AN-TI-002-R0.docx');

/* ───────────── vínculos e dados do inventário ───────────── */

export async function loadLinks(): Promise<Map<string, LinkInfo>> {
  const rows = await prisma.assigneeLink.findMany();
  return new Map(rows.map((r) => [r.label, { portalUserId: r.portalUserId, ignored: r.ignored }]));
}

export async function resolveAssignee(label: string): Promise<Resolution> {
  return resolveLabel(label, await listPeople(), await loadLinks());
}

const KIND_LABEL = { laptop: 'Notebook', desktop: 'Desktop', server: 'Servidor', monitor: 'Monitor', phone: 'Celular', printer: 'Impressora', other: '' } as const;

interface ItemLike { id: string; sheet: string; type: string; brand: string; model: string; serial: string; assetName: string; data: unknown }

export function equipFromItem(i: ItemLike): TermItem {
  const data = (i.data ?? {}) as Record<string, string>;
  const pick = (re: RegExp) => Object.entries(data).filter(([h]) => re.test(norm(h))).map(([, v]) => v).filter(Boolean);
  const outros: string[] = [];
  if (i.assetName && i.assetName !== i.serial) outros.push(`Asset: ${i.assetName}`);
  const so = pick(/^so$/)[0];
  if (so) outros.push(`SO: ${so}`);
  const imei = pick(/^imei/);
  if (imei.length) outros.push(`IMEI: ${imei.join(' / ')}`);
  return {
    itemId: i.id,
    equipamento: KIND_LABEL[kindOf(i)] || i.type || i.sheet,
    marca: i.brand, modelo: i.model, serie: i.serial, outros: outros.join(' · '), obs: '',
  };
}

export const snapshotEmployee = (p: Person): EmployeeSnap => ({
  name: p.name, position: p.position, department: p.department,
  phonePersonal: p.phone, phoneCorporate: '', emailPersonal: '', emailCorporate: p.email,
});

/* ───────────── consultas ───────────── */

const itemsOf = (t: Pick<ResponsibilityTerm, 'items'>) => (t.items as unknown as TermItem[]) ?? [];
const eventsOf = (t: Pick<ResponsibilityTerm, 'events'>) => (t.events as unknown as TermEvent[]) ?? [];
const NO_PNG = { signaturePng: false } as const;

export type TermView = Omit<ResponsibilityTerm, 'signaturePng'> & { hasSignature: boolean };

export function toView(t: ResponsibilityTerm | (Omit<ResponsibilityTerm, 'signaturePng'> & { signaturePng?: undefined })): TermView {
  const { signaturePng, ...rest } = t as ResponsibilityTerm;
  return { ...rest, hasSignature: !!rest.signedAt || !!signaturePng };
}

export async function getTermRow(id: string) {
  const t = await prisma.responsibilityTerm.findUnique({ where: { id } });
  if (!t) throw new Error('Termo não encontrado');
  return t;
}

export async function listTerms(filter: { status?: string; kind?: string; personId?: string; excludeDraft?: boolean }): Promise<Array<TermView & { person: PortalState }>> {
  const people = await listPeople();
  const pid = filter.personId ? canonicalId(filter.personId, people) : '';
  const ids = pid ? [pid, ...people.filter((p) => p.aliasOf === pid).map((p) => p.id)] : [];
  const rows = await prisma.responsibilityTerm.findMany({
    where: {
      ...(filter.status ? { status: filter.status } : filter.excludeDraft ? { status: { in: ['PENDING', 'SIGNED'] } } : {}),
      ...(filter.kind ? { kind: filter.kind } : {}),
      ...(filter.personId ? { portalUserId: { in: ids } } : {}),
    },
    omit: NO_PNG,
    orderBy: [{ eventDate: 'desc' }, { createdAt: 'desc' }],
    take: 500,
  });
  // termos gravados com uma conta duplicada aparecem na conta principal da pessoa
  return rows.map((r) => ({ ...toView(r), portalUserId: canonicalId(r.portalUserId, people), person: portalState(r.portalUserId, people) }));
}

/** O usuário logado é o funcionário dono do termo? (pelo cadastro do Portal, nunca pelo e-mail digitado no termo) */
export async function isOwner(user: SessionUser, term: Pick<ResponsibilityTerm, 'portalUserId'>): Promise<boolean> {
  const people = await listPeople();
  const owner = canonicalId(term.portalUserId, people);
  if (user.portalUserId && canonicalId(user.portalUserId, people) === owner) return true;
  const p = await findPersonByEmail(user.email);
  return !!p && p.id === owner;
}

async function log(id: string, by: string, text: string, extra: Prisma.ResponsibilityTermUpdateInput = {}) {
  const t = await prisma.responsibilityTerm.findUnique({ where: { id }, omit: NO_PNG });
  if (!t) return;
  await prisma.responsibilityTerm.update({ where: { id }, data: { ...extra, events: json([...eventsOf(t), { at: new Date().toISOString(), by, text }]) } });
}

/* ───────────── um termo aberto por pessoa ───────────── */

const OPEN = ['DRAFT', 'PENDING'];
const itemLabel = (i: TermItem) => `${i.equipamento} ${[i.marca, i.modelo].filter(Boolean).join(' ')}${i.serie ? ` · ${i.serie}` : ''}`.trim();
const joinNotes = (a: string | null, b?: string) => (!b || a?.includes(b) ? a : [a, b].filter(Boolean).join(' '));

/** Todas as contas da mesma pessoa no Portal (principal + duplicadas); nomes digitados à mão ficam como estão. */
async function accountsOf(portalUserId: string): Promise<string[]> {
  const people = await listPeople();
  const main = canonicalId(portalUserId, people);
  return [...new Set([portalUserId, main, ...people.filter((p) => p.aliasOf === main).map((p) => p.id)])];
}

/** Termos ainda não assinados da pessoa (rascunhos e liberados), o rascunho primeiro. */
async function openTermsOf(portalUserId: string) {
  return prisma.responsibilityTerm.findMany({
    where: { portalUserId: { in: await accountsOf(portalUserId) }, status: { in: OPEN } },
    orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
  });
}

/** Junta equipamentos num termo que ainda está aberto, em vez de abrir outro. */
async function mergeInto(term: Pick<ResponsibilityTerm, 'id' | 'items' | 'note'>, add: TermItem[], input: Pick<CreateInput, 'note' | 'actor'>) {
  if (add.length) {
    await log(term.id, input.actor.name, `Incluído neste termo (um termo aberto por pessoa): ${add.map(itemLabel).join('; ')}`, {
      items: json([...itemsOf(term), ...add]), note: joinNotes(term.note, input.note),
    });
  }
  return toView(await getTermRow(term.id));
}

/* ───────────── criação ───────────── */

export interface CreateInput {
  kind: TermKind;
  personId?: string;
  manualName?: string;
  itemIds: string[];
  /** devolução: posições dos equipamentos no termo de entrega (serve para itens que não estão no estoque) */
  parentItems?: number[];
  parentId?: string;
  eventDate?: Date;
  note?: string;
  condition?: Condition;
  source: 'AUTO' | 'MANUAL';
  actor: { id?: string; name: string };
}

export async function createTerm(input: CreateInput) {
  if (input.kind === 'RETURN') return createReturn(input);
  if (!input.itemIds.length) throw new Error('Escolha ao menos um equipamento');
  let portalUserId: string;
  let employee: EmployeeSnap;
  if (input.personId) {
    const p = await getPerson(input.personId);
    if (!p) throw new Error('Funcionário não encontrado no Portal');
    portalUserId = p.id; employee = snapshotEmployee(p);
  } else if (input.manualName?.trim()) {
    portalUserId = `manual:${norm(input.manualName)}`;
    employee = { name: input.manualName.trim(), position: '', department: '', phonePersonal: '', phoneCorporate: '', emailPersonal: '', emailCorporate: '' };
  } else {
    throw new Error('Informe o funcionário');
  }

  const rows = await prisma.inventoryItem.findMany({ where: { id: { in: input.itemIds } } });
  if (!rows.length) throw new Error('Equipamentos não encontrados no estoque');

  // a pessoa já tem entrega em aberto: os equipamentos entram nela (um termo só, uma assinatura só)
  const current = (await openTermsOf(portalUserId)).find((t) => t.kind === 'DELIVERY');
  if (current) {
    const have = new Set(itemsOf(current).map((i) => i.itemId));
    return mergeInto(current, rows.filter((r) => !have.has(r.id)).map(equipFromItem), input);
  }

  const term = await prisma.responsibilityTerm.create({
    data: {
      kind: 'DELIVERY', status: 'DRAFT', source: input.source, parentId: null, portalUserId,
      employee: json(employee), items: json(rows.map(equipFromItem)),
      eventDate: input.eventDate ?? new Date(), note: input.note || null,
      createdById: input.actor.id ?? null, createdByName: input.actor.name,
      events: json([{ at: new Date().toISOString(), by: input.actor.name, text: input.source === 'AUTO' ? 'Rascunho criado automaticamente' : 'Termo criado' }]),
    },
    omit: NO_PNG,
  });
  return toView(term);
}

/** Devolução: sempre parte de um termo de entrega assinado (novo ou importado do arquivo antigo). */
async function createReturn(input: CreateInput) {
  if (!input.parentId) throw new Error('A devolução precisa apontar para o termo de entrega');
  const parent = await getTermRow(input.parentId);
  if (parent.kind !== 'DELIVERY' || parent.status !== 'SIGNED') throw new Error('A devolução só pode partir de um termo de entrega assinado');
  const delivered = itemsOf(parent);
  const picked = delivered.filter((it, n) => input.parentItems?.includes(n) || (it.itemId && input.itemIds.includes(it.itemId)));
  if (!picked.length) throw new Error('Escolha ao menos um equipamento');

  const earlier = await prisma.responsibilityTerm.findMany({ where: { parentId: parent.id, status: { not: 'CANCELED' } }, omit: NO_PNG });
  const gone = new Set(earlier.flatMap((r) => itemsOf(r)).map((i) => (i.itemId ? `id:${i.itemId}` : `s:${norm(i.serie)}:${norm(i.equipamento)}`)));
  const fresh = picked.filter((i) => !gone.has(i.itemId ? `id:${i.itemId}` : `s:${norm(i.serie)}:${norm(i.equipamento)}`));
  if (!fresh.length) throw new Error('Esses equipamentos já constam em outro termo de devolução');

  // já existe devolução em aberto para esta entrega: os equipamentos entram nela
  const current = earlier.filter((r) => OPEN.includes(r.status)).sort((a, b) => a.status.localeCompare(b.status))[0];
  if (current) return mergeInto(current, fresh, input);

  // termo antigo: usa os dados que estavam no papel; termo novo: dados atuais do Portal
  const person = parent.source === 'LEGACY' ? null : await getPerson(parent.portalUserId);
  const employee = person ? snapshotEmployee(person) : (parent.employee as unknown as EmployeeSnap);
  const term = await prisma.responsibilityTerm.create({
    data: {
      kind: 'RETURN', status: 'DRAFT', source: input.source, parentId: parent.id, portalUserId: parent.portalUserId,
      employee: json(employee), items: json(fresh),
      condition: json(input.condition ?? { perfeito: true, defeito: false, defeitoTexto: '', faltando: false, faltandoTexto: '' }),
      eventDate: input.eventDate ?? new Date(), note: input.note || null,
      createdById: input.actor.id ?? null, createdByName: input.actor.name,
      events: json([{ at: new Date().toISOString(), by: input.actor.name, text: `${input.source === 'AUTO' ? 'Rascunho criado automaticamente' : 'Termo criado'}${parent.source === 'LEGACY' ? ' a partir do termo antigo' : ''} (entrega de ${parent.eventDate.toLocaleDateString('pt-BR', { timeZone: TZ })})` }]),
    },
    omit: NO_PNG,
  });
  return toView(term);
}

/* ───────────── criação automática a partir da atribuição ───────────── */

const open = (t: ResponsibilityTerm) => t.status === 'DRAFT' || t.status === 'PENDING';

/** O que a mudança de responsável fez nos termos — a tela do estoque usa isto para sugerir o próximo passo. */
export interface TermEffect {
  itemId: string;
  /** rascunhos de entrega/devolução criados ou alterados por esta mudança */
  termIds: string[];
  /** a entrega já está coberta por um termo assinado */
  coveredBy: string | null;
  /** quem ficou com o equipamento não foi reconhecido no Portal: o operador escolhe a pessoa */
  unresolved: { label: string; candidates: Array<{ id: string; name: string }> } | null;
  /** quem devolveu não tinha entrega assinada deste equipamento (não há devolução a registrar) */
  releasedWithoutTerm: string | null;
}

/** "ESTOQUE", "ESTOQUE/defeito", "DESCARTE"… no campo Usuário não são pessoas. */
export const notAPerson = (label: string) => /estoque|descart|sucata|baixa|devolvid|^-+$/i.test(label.trim());

async function onRelease(itemId: string, person: Person, by: string): Promise<{ ids: string[]; hadTerm: boolean }> {
  const ids: string[] = [];
  const terms = await prisma.responsibilityTerm.findMany({ where: { portalUserId: { in: await accountsOf(person.id) }, status: { not: 'CANCELED' } }, orderBy: { eventDate: 'desc' } });
  // ainda não assinado: tira o item do rascunho de entrega
  for (const t of terms.filter((x) => x.kind === 'DELIVERY' && open(x) && itemsOf(x).some((i) => i.itemId === itemId))) {
    const left = itemsOf(t).filter((i) => i.itemId !== itemId);
    if (left.length) await log(t.id, by, 'Equipamento removido: deixou de estar com o funcionário', { items: json(left) });
    else await log(t.id, by, 'Cancelado: nenhum equipamento restante', { items: json(left), status: 'CANCELED' });
    if (left.length) ids.push(t.id);
  }
  // termo antigo sem vínculo com a linha do estoque: reconhece o equipamento pelo número de série/asset
  const inv = await prisma.inventoryItem.findUnique({ where: { id: itemId }, select: { serial: true, assetName: true } });
  const keys = new Set([inv?.serial ?? '', inv?.assetName ?? ''].filter((k) => norm(k).length >= 4 && /\d/.test(k)).map(norm));
  const same = (i: TermItem) => (i.itemId ? i.itemId === itemId : !!i.serie && keys.has(norm(i.serie)));
  const covered = terms.some((x) => x.kind === 'DELIVERY' && itemsOf(x).some(same));
  // já assinado e ainda não devolvido: cria o rascunho de devolução (ou entra no que já está aberto)
  const delivery = terms.find((x) => x.kind === 'DELIVERY' && x.status === 'SIGNED' && itemsOf(x).some(same)
    && !terms.some((r) => r.kind === 'RETURN' && r.parentId === x.id && itemsOf(r).some(same)));
  if (delivery) {
    const parentItems = itemsOf(delivery).flatMap((i, n) => (same(i) ? [n] : []));
    const ret = await createTerm({ kind: 'RETURN', personId: person.id, itemIds: [itemId], parentItems, parentId: delivery.id, source: 'AUTO', actor: { name: by } })
      .catch((e) => { console.error('[termos] devolução automática:', e instanceof Error ? e.message : e); return null; });
    if (ret) ids.push(ret.id);
  }
  return { ids, hadTerm: covered };
}

async function onAssign(itemId: string, person: Person, by: string): Promise<{ id: string; covered: boolean }> {
  const terms = await prisma.responsibilityTerm.findMany({ where: { portalUserId: { in: await accountsOf(person.id) }, kind: 'DELIVERY', status: { not: 'CANCELED' } }, orderBy: { createdAt: 'desc' } });
  const returned = async (d: ResponsibilityTerm) => (await prisma.responsibilityTerm.findMany({ where: { parentId: d.id, status: { not: 'CANCELED' } }, omit: NO_PNG })).some((r) => itemsOf(r).some((i) => i.itemId === itemId));
  for (const d of terms) if (itemsOf(d).some((i) => i.itemId === itemId) && !(d.status === 'SIGNED' && (await returned(d)))) return { id: d.id, covered: d.status === 'SIGNED' }; // já coberto
  const t = await createTerm({ kind: 'DELIVERY', personId: person.id, itemIds: [itemId], source: 'AUTO', actor: { name: by } }); // entra na entrega em aberto, se houver
  return { id: t.id, covered: false };
}

/**
 * Chamado quando o campo "Usuário" de um equipamento muda: prepara o rascunho de entrega para quem recebeu e o de
 * devolução para quem tinha entrega assinada. Nunca lança: falha aqui não pode travar a planilha.
 */
export async function afterAssignmentChange(itemId: string, before: string, after: string, by = 'Sistema'): Promise<TermEffect | null> {
  try {
    if (norm(before) === norm(after)) return null;
    const [people, links] = [await listPeople(), await loadLinks()];
    const prev = before.trim() && !notAPerson(before) ? resolveLabel(before, people, links) : null;
    const next = after.trim() && !notAPerson(after) ? resolveLabel(after, people, links) : null;
    const prevP = prev?.kind === 'person' ? prev.person : null;
    const nextP = next?.kind === 'person' ? next.person : null;
    const effect: TermEffect = { itemId, termIds: [], coveredBy: null, unresolved: null, releasedWithoutTerm: null };
    if (prevP && prevP.id !== nextP?.id) {
      const r = await onRelease(itemId, prevP, by);
      effect.termIds.push(...r.ids);
      if (!r.hadTerm) effect.releasedWithoutTerm = prevP.name;
    }
    if (nextP && nextP.id !== prevP?.id) {
      const r = await onAssign(itemId, nextP, by);
      if (r.covered) effect.coveredBy = r.id; else effect.termIds.push(r.id);
    }
    if (next && (next.kind === 'ambiguous' || next.kind === 'none')) {
      const cands = next.kind === 'ambiguous' ? next.candidates : suggest(after, people);
      effect.unresolved = { label: after.trim(), candidates: cands.map((p) => ({ id: p.id, name: p.name })) };
    }
    effect.termIds = [...new Set(effect.termIds)];
    return effect;
  } catch (e) {
    console.error('[termos] falha ao criar termo automático:', e instanceof Error ? e.message : e);
    return null;
  }
}

/* ───────────── edição ───────────── */

export interface PatchInput {
  employee?: Partial<EmployeeSnap>;
  items?: Array<Partial<TermItem> & { itemId: string | null }>;
  condition?: Partial<Condition>;
  eventDate?: string;
  note?: string;
  release?: boolean;
}

export async function patchTerm(id: string, patch: PatchInput, actor: SessionUser) {
  const t = await getTermRow(id);
  const legacyAdmin = t.source === 'LEGACY' && t.status === 'SIGNED' && isAdminRole(actor.role);
  if (!open(t) && !legacyAdmin) throw new Error('Termo já assinado ou cancelado não pode ser editado');
  const data: Prisma.ResponsibilityTermUpdateInput = {};
  if (patch.employee) data.employee = json({ ...(t.employee as object), ...patch.employee });
  if (patch.items) {
    const cur = itemsOf(t);
    const merged = patch.items.map((p) => ({ ...(cur.find((c) => c.itemId === p.itemId) ?? { itemId: p.itemId, equipamento: '', marca: '', modelo: '', serie: '', outros: '', obs: '' }), ...p }));
    if (!merged.length) throw new Error('O termo precisa ter ao menos um equipamento');
    data.items = json(merged);
  }
  if (patch.condition) data.condition = json({ ...(t.condition as object | null), ...patch.condition });
  if (patch.eventDate) {
    const d = new Date(patch.eventDate);
    if (Number.isNaN(d.getTime())) throw new Error('Data inválida');
    data.eventDate = d;
  }
  if (patch.note !== undefined) data.note = patch.note || null;
  if (patch.release) {
    if (legacyAdmin) throw new Error('Termo antigo já está assinado');
    if (t.status !== 'DRAFT') throw new Error('Só rascunhos podem ser liberados para assinatura');
    data.status = 'PENDING';
  }
  await log(id, actor.name, patch.release ? 'Liberado para assinatura do funcionário' : legacyAdmin ? 'Dados do termo antigo corrigidos' : 'Dados editados', data);
  return toView(await getTermRow(id));
}

/** Libera de uma vez os outros rascunhos da mesma pessoa (ex.: a devolução e a entrega de uma troca). */
export async function releaseSiblings(id: string, actor: SessionUser): Promise<TermView[]> {
  const t = await getTermRow(id);
  const drafts = (await openTermsOf(t.portalUserId)).filter((x) => x.id !== id && x.status === 'DRAFT');
  for (const d of drafts) await log(d.id, actor.name, 'Liberado para assinatura do funcionário (junto com os outros termos em aberto)', { status: 'PENDING' });
  return Promise.all(drafts.map(async (d) => toView(await getTermRow(d.id))));
}

export async function cancelTerm(id: string, actor: SessionUser, note?: string) {
  if (!isAdminRole(actor.role)) throw new Error('Somente o administrador cancela termos');
  const t = await getTermRow(id);
  if (t.status === 'CANCELED') return toView(t);
  if (t.status === 'SIGNED') throw new Error('Termo assinado não pode ser cancelado');
  await log(id, actor.name, `Cancelado${note ? `: ${note}` : ''}`, { status: 'CANCELED' });
  return toView(await getTermRow(id));
}

/* ───────────── assinatura ───────────── */

function checkPng(buf: Buffer) {
  if (buf.length < 100 || buf.length > 1_000_000 || buf.subarray(0, 4).toString('hex') !== '89504e47') throw new Error('Assinatura inválida (PNG esperado, até 1 MB)');
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w < 50 || h < 20 || w > 3000 || h > 1500) throw new Error('Assinatura com dimensões inválidas');
}

const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');

function contentHash(t: Pick<ResponsibilityTerm, 'id' | 'kind' | 'employee' | 'items' | 'condition' | 'eventDate' | 'note'>, png: Buffer): string {
  return sha(JSON.stringify({ id: t.id, kind: t.kind, employee: t.employee, items: t.items, condition: t.condition, eventDate: new Date(t.eventDate).toISOString(), note: t.note }) + sha(png));
}

export interface SignInput { mode: 'draw' | 'portal'; png?: Buffer; ip?: string; userAgent?: string; /** o funcionário pediu para guardar a assinatura desenhada no Portal */ saveToPortal?: boolean }

/** `archive: false` quando quem chama cuida da cópia para a rede (assinatura de vários termos de uma vez). */
export async function signTerm(id: string, input: SignInput, signer: SessionUser, archive = true) {
  const t = await getTermRow(id);
  const owner = await isOwner(signer, t);
  const operator = isOperatorRole(signer.role);
  if (!owner && !operator) throw new Error('Você não pode assinar este termo');
  if (t.status === 'SIGNED') throw new Error('Este termo já foi assinado');
  if (t.status === 'CANCELED') throw new Error('Termo cancelado');
  if (t.status === 'DRAFT' && owner && !operator) throw new Error('Este termo ainda não foi liberado para assinatura');

  let png: Buffer | null = input.png ?? null;
  let via: 'DRAW' | 'PORTAL' | 'ASSISTED';
  if (input.mode === 'portal') {
    if (!owner) throw new Error('A assinatura cadastrada no Portal só pode ser usada pelo próprio funcionário');
    png = await fetchPortalSignature(t.portalUserId);
    if (!png) throw new Error('Não foi possível obter a assinatura cadastrada no Portal. Desenhe a assinatura na tela.');
    via = 'PORTAL';
  } else {
    if (!png) throw new Error('Desenhe a assinatura');
    via = owner ? 'DRAW' : 'ASSISTED';
  }
  checkPng(png);

  const hash = contentHash(t, png);
  await log(id, signer.name, via === 'ASSISTED' ? `Assinado pelo funcionário em dispositivo do TI (${signer.name})` : `Assinado por ${signer.name} (${via === 'PORTAL' ? 'assinatura do Portal' : 'desenhada na tela'})`, {
    status: 'SIGNED', signaturePng: new Uint8Array(png), signedAt: new Date(), signedVia: via, contentHash: hash,
    signedMeta: json({ ip: input.ip ?? null, userAgent: (input.userAgent ?? '').slice(0, 200), signerEmail: signer.email, assistedBy: via === 'ASSISTED' ? signer.name : null }),
  });
  if (input.saveToPortal && via === 'DRAW' && owner) {
    const saved = await savePortalSignature(canonicalId(t.portalUserId, await listPeople()), png).catch(() => false);
    await log(id, signer.name, saved ? 'Assinatura desenhada salva como assinatura do funcionário no Portal (a pedido dele)' : 'Assinatura não foi salva no Portal (já existe uma cadastrada ou o Portal não respondeu)');
  }
  if (archive) void afterSigned(id); // estoque + cópia em PDF na pasta de rede; não bloqueia nem derruba a assinatura
  return toView(await getTermRow(id));
}

/**
 * Uma assinatura para vários termos em aberto da mesma pessoa (ex.: devolução do aparelho antigo + entrega do novo).
 * Cada termo continua com registro, código de verificação e PDF próprios. Devoluções são assinadas antes das entregas.
 */
export async function signTogether(ids: string[], input: SignInput, signer: SessionUser): Promise<TermView[]> {
  const list = [...new Set(ids)];
  if (list.length > 20) throw new Error('Termos demais para assinar de uma vez');
  const rows = await Promise.all(list.map(getTermRow));
  const people = await listPeople();
  if (new Set(rows.map((r) => canonicalId(r.portalUserId, people))).size > 1) throw new Error('Só dá para assinar juntos os termos da mesma pessoa');
  const operator = isOperatorRole(signer.role);
  for (const r of rows) {
    if (r.status === 'SIGNED' || r.status === 'CANCELED') throw new Error('Um dos termos já foi assinado ou cancelado. Atualize a página.');
    if (r.status === 'DRAFT' && !operator) throw new Error('Um dos termos ainda não foi liberado para assinatura');
  }
  const out: TermView[] = [];
  for (const r of [...rows].sort((a, b) => Number(b.kind === 'RETURN') - Number(a.kind === 'RETURN'))) {
    out.push(await signTerm(r.id, { ...input, saveToPortal: input.saveToPortal && !out.length }, signer, false));
  }
  // um termo de cada vez (devoluções primeiro): duas devoluções da mesma pessoa têm o mesmo nome de arquivo na rede,
  // e a devolução do aparelho antigo libera a linha da planilha antes de a entrega do novo ser gravada
  void (async () => { for (const t of out) await afterSigned(t.id); })();
  return out;
}

/** Depois da assinatura: atualiza o estoque (planilha) e guarda a cópia na pasta de rede. Nada aqui derruba a assinatura. */
async function afterSigned(id: string) {
  await updateStockFromTerm(id).catch((e) => console.error('[termos] estoque:', e instanceof Error ? e.message : e));
  await archiveToSmb(id);
}

/** Aplica no estoque o que o termo assinado diz (também usado para tentar de novo pela tela do termo). */
export async function updateStockFromTerm(id: string): Promise<string[]> {
  const { syncStockFromTerm } = await import('./stock');
  return syncStockFromTerm(id, log);
}

/* ───────────── documentos ───────────── */

export async function buildDoc(termId: string, opts: { signature: boolean }): Promise<{ docx: Buffer; fileName: string }> {
  const t = await getTermRow(termId);
  const emp = t.employee as unknown as EmployeeSnap;
  const sigOf = (x: ResponsibilityTerm) => (opts.signature && x.signaturePng && x.signedAt && x.contentHash
    ? { png: Buffer.from(x.signaturePng), name: (x.employee as unknown as EmployeeSnap).name, at: x.signedAt, code: x.contentHash.slice(0, 8).toUpperCase() }
    : undefined);

  let doc: TermDoc;
  if (t.kind === 'RETURN') {
    const parent = t.parentId ? await prisma.responsibilityTerm.findUnique({ where: { id: t.parentId } }) : null;
    doc = {
      employee: emp, items: itemsOf(t),
      delivery: { date: parent?.eventDate ?? t.eventDate, signature: parent ? sigOf(parent) : undefined },
      ret: { date: t.eventDate, condition: (t.condition as unknown as Condition) ?? { perfeito: true, defeito: false, defeitoTexto: '', faltando: false, faltandoTexto: '' }, signature: sigOf(t) },
    };
  } else {
    doc = { employee: emp, items: itemsOf(t), delivery: { date: t.eventDate, obs: t.note ?? undefined, signature: sigOf(t) } };
  }
  const docx = await renderTermDocx(await readFile(TEMPLATE), doc);
  const day = t.eventDate.toISOString().slice(0, 10);
  const who = emp.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return { docx, fileName: `Termo-${t.kind === 'RETURN' ? 'Devolucao' : 'Entrega'}-${who}-${day}` };
}

export async function buildPdf(termId: string, opts: { signature: boolean }) {
  const { docx, fileName } = await buildDoc(termId, opts);
  return { pdf: await docxToPdf(docx), fileName };
}

/** Pastas de rede (mesma convenção de nomes já usada pela TI): PDF de entrega, Word e PDF de devolução. */
const TERMOS_BASE = () => process.env.SMB_TERMOS_DIR || '11. TI/16 - Termos de Responsabilidade/Termo de Responsabilidade';
const FOLDERS = { deliveryPdf: '1 - Termo de Responsabilidade (pdf)', word: '2 - Termo de Responsabilidade (word)', returnPdf: '3 - Termo de Responsabilidade - Devolução (pdf)' } as const;
const safeName = (n: string) => n.replace(/[\\/:*?"<>|;]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Copia o termo assinado para a pasta de rede, sem sobrescrever arquivos existentes. Falhas ficam no histórico do termo. */
export async function archiveToSmb(termId: string): Promise<void> {
  try {
    const t = await getTermRow(termId);
    if (t.status !== 'SIGNED') return;
    const who = safeName((t.employee as unknown as EmployeeSnap).name);
    const { docx } = await buildDoc(termId, { signature: true });
    const { pdf } = await buildPdf(termId, { signature: true });
    const base = TERMOS_BASE();
    const saved: string[] = [];
    if (t.kind === 'RETURN') {
      saved.push(await putFileUnique(pdf, `${base}/${FOLDERS.returnPdf}`, `Termo de Responsabilidade - Devolução - ${who}`, 'pdf'));
    } else {
      saved.push(await putFileUnique(pdf, `${base}/${FOLDERS.deliveryPdf}`, `Termo de Responsabilidade - ${who}`, 'pdf'));
      saved.push(await putFileUnique(docx, `${base}/${FOLDERS.word}`, `FR-GA-TI-001 - TR - ${who}`, 'docx'));
    }
    await log(termId, 'Sistema', `Cópia salva na pasta de rede: ${saved.join(' · ')}`, { smbPath: saved[0] });
  } catch (e) {
    await log(termId, 'Sistema', `Falha ao salvar na pasta de rede: ${e instanceof Error ? e.message : e}`).catch(() => undefined);
  }
}
