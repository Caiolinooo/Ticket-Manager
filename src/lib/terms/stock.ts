import type { Prisma, ResponsibilityTerm } from '@prisma/client';
import { prisma } from '@/lib/db';
import { holderOf } from '@/lib/inventory/sheet';
import { namesCompatible, sameKind } from './equip-match';
import { canonicalId, norm, resolveLabel, tokens, type LinkInfo, type Person } from './match';
import { listPeople, PERSONAL_MAIL } from './portal';
import type { EmployeeSnap, Condition } from './docx';
import type { TermItem } from './service';

/**
 * Termo assinado → planilha do estoque.
 * Entrega assinada: o equipamento passa para a pessoa (Usuário = login dela, Status = USO, Último usuário = quem tinha).
 * Devolução assinada: volta para o estoque (Status = ESTOQUE ou, sem coluna Status, Usuário = ESTOQUE; "/defeito" se
 * a devolução marcou defeito). Nunca tira o equipamento de uma terceira pessoa numa devolução.
 */

interface Inv { id: string; sheet: string; type: string; brand: string; model: string; serial: string; assetName: string; assignedTo: string; status: string; data: unknown }

export interface StockStep { itemId: string | null; label: string; values: Record<string, string>; reason: string }

const headerOf = (data: Record<string, string>, keys: string[]) => Object.keys(data).find((h) => keys.includes(norm(h)));
const usable = (s: string) => norm(s).length >= 4 && /\d/.test(s);
const equipLabel = (i: TermItem) => `${i.equipamento} ${i.modelo}`.trim() + (i.serie ? ` (${i.serie})` : '');

const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/**
 * Texto do campo "Usuário" para a pessoa, no padrão da planilha: o login do e-mail corporativo ("ana.torres");
 * sem e-mail corporativo, nome e sobrenome ("Marcelo Silva"). Só usa o que a planilha reconhece de volta como a pessoa.
 */
export function sheetLabel(person: Person | null, name: string, people: Person[], links: Map<string, LinkInfo>): string {
  if (person) {
    const words = person.name.trim().split(/\s+/).filter((w) => !/^(de|da|do|dos|das|e)$/i.test(w));
    const login = PERSONAL_MAIL.test(person.email) ? '' : person.email.split('@')[0]?.trim() ?? '';
    for (const cand of [login, words.length > 1 ? `${title(words[0])} ${title(words[words.length - 1])}` : '', person.name.trim()]) {
      const r = cand ? resolveLabel(cand, people, links) : null;
      if (r?.kind === 'person' && r.person.id === person.id) return cand;
    }
  }
  return name.trim();
}

/** O que a assinatura do termo pede para mudar na planilha, item a item (não grava nada). */
export async function planStock(t: ResponsibilityTerm): Promise<StockStep[]> {
  const [people, links] = await Promise.all([listPeople(), prisma.assigneeLink.findMany()]);
  const linkMap = new Map(links.map((r) => [r.label, { portalUserId: r.portalUserId, ignored: r.ignored }]));
  const emp = t.employee as unknown as EmployeeSnap;
  const personId = canonicalId(t.portalUserId, people);
  const person = people.find((p) => p.id === personId) ?? null;
  const items = (t.items as unknown as TermItem[]) ?? [];
  const cond = t.condition as unknown as Condition | null;

  const isHolder = (label: string) => {
    if (!label.trim()) return false;
    const r = resolveLabel(label, people, linkMap);
    if (r.kind === 'person') return canonicalId(r.person.id, people) === personId;
    if (r.kind === 'ignored') return false;
    return namesCompatible(label, emp.name) && tokens(label).length >= 2;
  };

  const all: Inv[] = await prisma.inventoryItem.findMany({ select: { id: true, sheet: true, type: true, brand: true, model: true, serial: true, assetName: true, assignedTo: true, status: true, data: true } });
  const byId = new Map(all.map((r) => [r.id, r]));
  // sem vínculo com a linha (termo antigo) ou linha recriada: acha pelo número de série/asset, se for único e do mesmo tipo
  const bySerial = (it: TermItem) => {
    const hit = all.filter((r) => usable(it.serie) && [r.serial, r.assetName].some((x) => norm(x) === norm(it.serie)));
    return hit.length === 1 && sameKind(it, hit[0]) ? hit[0] : null;
  };

  const steps: StockStep[] = [];
  for (const it of items) {
    const label = equipLabel(it);
    const inv = (it.itemId ? byId.get(it.itemId) : undefined) ?? bySerial(it);
    if (!inv) { steps.push({ itemId: null, label, values: {}, reason: 'não encontrado na planilha' }); continue; }
    const data = (inv.data ?? {}) as Record<string, string>;
    const userH = headerOf(data, ['usuario']);
    const statusH = headerOf(data, ['status']);
    const lastH = headerOf(data, ['lastuser', 'ultimousuario']);
    if (!userH) { steps.push({ itemId: inv.id, label, values: {}, reason: `a aba ${inv.sheet} não tem coluna de usuário` }); continue; }
    const current = inv.assignedTo.trim();
    const holder = holderOf(inv);
    const mine = isHolder(holder);
    const values: Record<string, string> = {};

    if (t.kind === 'DELIVERY') {
      if (!mine) {
        values[userH] = sheetLabel(person, emp.name, people, linkMap);
        if (lastH && holder && norm(data[lastH] ?? '') !== norm(holder)) values[lastH] = holder;
      }
      if (statusH && !/^\s*uso\b/i.test(inv.status)) values[statusH] = 'USO';
      steps.push({ itemId: inv.id, label, values, reason: Object.keys(values).length ? (holder && !mine ? `estava com ${current}` : '') : `já está com ${current}` });
      continue;
    }

    // devolução
    if (holder && !mine) { steps.push({ itemId: inv.id, label, values: {}, reason: `a planilha mostra com ${current}; não alterado` }); continue; }
    if (!holder && /estoque|descart|sucata|baixa|devolvid/i.test(`${inv.status} ${current}`)) { steps.push({ itemId: inv.id, label, values: {}, reason: 'já está no estoque' }); continue; }
    const stock = cond?.defeito ? 'ESTOQUE/defeito' : 'ESTOQUE';
    if (statusH) { values[statusH] = stock; values[userH] = ''; } else values[userH] = stock;
    if (lastH && holder) values[lastH] = current;
    steps.push({ itemId: inv.id, label, values, reason: '' });
  }
  return steps;
}

const KIND = { DELIVERY: 'entrega', RETURN: 'devolução' } as const;

/**
 * Aplica na planilha o que o termo assinado diz. Idempotente: o que já está de acordo não é regravado.
 * Devolve as linhas registradas no histórico do termo. Falha de gravação (ex.: Excel aberto) fica no histórico.
 */
export async function syncStockFromTerm(termId: string, log: (id: string, by: string, text: string, extra?: Prisma.ResponsibilityTermUpdateInput) => Promise<void>): Promise<string[]> {
  const t = await prisma.responsibilityTerm.findUnique({ where: { id: termId }, omit: { signaturePng: true } }) as ResponsibilityTerm | null;
  if (!t || t.status !== 'SIGNED' || t.source === 'LEGACY') return [];
  const { applySystemUpdate } = await import('@/lib/inventory/service');
  const emp = t.employee as unknown as EmployeeSnap;
  const author = `Termo de ${KIND[t.kind as keyof typeof KIND]} assinado (${emp.name})`;
  const lines: string[] = [];
  for (const s of await planStock(t)) {
    if (!s.itemId || !Object.keys(s.values).length) { lines.push(`${s.label}: ${s.reason || 'nada a alterar'}`); continue; }
    try {
      const res = await applySystemUpdate(s.itemId, s.values, author, `termo ${t.id}`);
      const diff = Object.entries(res.diff).map(([k, d]) => `${k}: ${d.from || '(vazio)'} → ${d.to || '(vazio)'}`).join('; ');
      lines.push(`${s.label}: ${diff || 'nada a alterar'}`);
    } catch (e) {
      lines.push(`${s.label}: FALHA ao gravar na planilha (${e instanceof Error ? e.message : e}) — use "Atualizar estoque" no termo para tentar de novo`);
    }
  }
  if (lines.length) await log(termId, 'Sistema', `Estoque (planilha): ${lines.join(' · ')}`);
  return lines;
}
