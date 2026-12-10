import { EventEmitter } from 'events';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import type { SessionUser } from '@/lib/auth';
import { isAdminRole } from '@/lib/permissions';
import { applyOps, holderOf, newKey, parseWorkbook, promote, type SheetOp } from './sheet';
import { readInventory, writeInventory, smbConfigured } from './smb';
import { afterAssignmentChange, type TermEffect } from '@/lib/terms/service';

export type FieldDiff = Record<string, { from: string; to: string }>;

const g = globalThis as unknown as {
  __invBus?: EventEmitter;
  __invLock?: Promise<unknown>;
  __invLast?: SyncInfo | null;
  __invWatcher?: NodeJS.Timeout;
};
export const bus = g.__invBus ?? (g.__invBus = new EventEmitter());
bus.setMaxListeners(200);
const notify = () => bus.emit('change');

export interface SyncInfo { at: number; hash: string; created: number; updated: number; deleted: number; total: number }
export const getLastSync = () => g.__invLast ?? null;

/** Serializa todas as escritas na planilha (uma por vez). */
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = (g.__invLock ?? Promise.resolve()).then(fn, fn);
  g.__invLock = run.catch(() => undefined);
  return run;
}

const label = (d: Record<string, string>) => {
  const p = promote(d);
  return [p.type, p.brand, p.model, p.assetName || p.serial].filter(Boolean).join(' ') || 'item';
};
const json = (v: unknown) => v as Prisma.InputJsonValue;

function diffOf(before: Record<string, string>, after: Record<string, string>): FieldDiff {
  const diff: FieldDiff = {};
  for (const k of Object.keys(after)) {
    if ((before[k] ?? '') !== (after[k] ?? '')) diff[k] = { from: before[k] ?? '', to: after[k] ?? '' };
  }
  return diff;
}

/* ───────────── planilha → banco ───────────── */

export const syncFromSheet = (): Promise<SyncInfo> => locked(syncInner);

async function syncInner(): Promise<SyncInfo> {
  const { buffer, hash } = await readInventory();
  const rows = await parseWorkbook(buffer);
  if (!rows.length) throw new Error('Planilha sem linhas — sincronização abortada para não apagar dados');

  const existing = await prisma.inventoryItem.findMany();
  const firstImport = existing.length === 0;
  const byKey = new Map(existing.map((i) => [`${i.sheet}|${i.rowKey}`, i]));
  const seen = new Set<string>();
  let created = 0, updated = 0, deleted = 0;

  for (const r of rows) {
    const k = `${r.sheet}|${r.rowKey}`;
    seen.add(k);
    const cur = byKey.get(k);
    const p = promote(r.data);
    if (!cur) {
      const item = await prisma.inventoryItem.create({ data: { sheet: r.sheet, rowKey: r.rowKey, ...p, data: json(r.data) } });
      created++;
      if (!firstImport && holderOf(p)) void afterAssignmentChange(item.id, '', holderOf(p), 'Planilha (edição direta)');
      if (!firstImport) {
        await prisma.inventoryChange.create({
          data: {
            itemId: item.id, sheet: r.sheet, rowKey: r.rowKey, itemLabel: label(r.data), action: 'CREATE',
            diff: json(diffOf({}, r.data)), source: 'SPREADSHEET', status: 'APPLIED', authorName: 'Planilha (edição direta)',
          },
        });
      }
    } else {
      const diff = diffOf(cur.data as Record<string, string>, r.data);
      if (Object.keys(diff).length) {
        await prisma.inventoryItem.update({ where: { id: cur.id }, data: { ...p, data: json(r.data) } });
        if (holderOf(p) !== holderOf(cur)) void afterAssignmentChange(cur.id, holderOf(cur), holderOf(p), 'Planilha (edição direta)');
        await prisma.inventoryChange.create({
          data: {
            itemId: cur.id, sheet: r.sheet, rowKey: r.rowKey, itemLabel: label(r.data), action: 'UPDATE',
            diff: json(diff), source: 'SPREADSHEET', status: 'APPLIED', authorName: 'Planilha (edição direta)',
          },
        });
        updated++;
      }
    }
  }

  for (const cur of existing) {
    if (seen.has(`${cur.sheet}|${cur.rowKey}`)) continue;
    const data = cur.data as Record<string, string>;
    await prisma.inventoryChange.create({
      data: {
        itemId: null, sheet: cur.sheet, rowKey: cur.rowKey, itemLabel: label(data), action: 'DELETE',
        diff: json(diffOf(data, Object.fromEntries(Object.keys(data).map((h) => [h, ''])))),
        source: 'SPREADSHEET', status: 'APPLIED', authorName: 'Planilha (edição direta)',
      },
    });
    await prisma.inventoryItem.delete({ where: { id: cur.id } });
    deleted++;
  }

  g.__invLast = { at: Date.now(), hash, created, updated, deleted, total: rows.length };
  if (created || updated || deleted) notify();
  return g.__invLast;
}

/* ───────────── banco → planilha ───────────── */

interface ChangeLike {
  id?: string; action: string; sheet: string; rowKey: string; itemId: string | null; diff: FieldDiff;
}

/** Troca de responsável causada pela gravação: os termos são tratados depois, fora da trava da planilha. */
interface Assignment { itemId: string; before: string; after: string }
interface Applied { itemId: string | null; rowKey: string; assignment: Assignment | null }

/** Grava a alteração na planilha e depois no banco. Lança erro se a gravação no SMB falhar. */
async function applyToSheetAndDb(ch: ChangeLike): Promise<Applied> {
  return locked(async () => {
    const { buffer } = await readInventory();
    const values = Object.fromEntries(Object.entries(ch.diff).map(([k, d]) => [k, d.to]));
    let op: SheetOp;
    if (ch.action === 'CREATE') op = { op: 'create', sheet: ch.sheet, values };
    else if (ch.action === 'DELETE') op = { op: 'delete', sheet: ch.sheet, rowKey: ch.rowKey };
    else op = { op: 'update', sheet: ch.sheet, rowKey: ch.rowKey, values };

    const { buffer: out, createdRow } = await applyOps(buffer, [op]);
    await writeInventory(out, buffer);

    if (ch.action === 'DELETE') {
      if (ch.itemId) await prisma.inventoryItem.delete({ where: { id: ch.itemId } }).catch(() => undefined);
      return { itemId: null, rowKey: ch.rowKey, assignment: null };
    }

    const parsed = await parseWorkbook(out);
    if (ch.action === 'CREATE') {
      const row = parsed.find((r) => r.sheet === ch.sheet && r.rowNumber === createdRow);
      if (!row) throw new Error('Linha criada não encontrada após gravar a planilha');
      const item = await prisma.inventoryItem.create({
        data: { sheet: ch.sheet, rowKey: row.rowKey, ...promote(row.data), data: json(row.data) },
      });
      return { itemId: item.id, rowKey: row.rowKey, assignment: holderOf(item) ? { itemId: item.id, before: '', after: holderOf(item) } : null };
    }

    const item = await prisma.inventoryItem.findUniqueOrThrow({ where: { id: ch.itemId! } });
    const data = { ...(item.data as Record<string, string>), ...values };
    const candidate = newKey(data, ch.rowKey);
    const rowKey = parsed.some((r) => r.sheet === ch.sheet && r.rowKey === candidate) ? candidate : ch.rowKey;
    await prisma.inventoryItem.update({ where: { id: item.id }, data: { rowKey, ...promote(data), data: json(data) } });
    const [before, after] = [holderOf(item), holderOf(promote(data))];
    return { itemId: item.id, rowKey, assignment: after !== before ? { itemId: item.id, before, after } : null };
  });
}

/** Rascunhos de termo para a troca de responsável (entrega para quem recebeu, devolução para quem tinha termo assinado). */
const termsFor = (a: Assignment | null, actor: string): Promise<TermEffect | null> =>
  a ? afterAssignmentChange(a.itemId, a.before, a.after, actor) : Promise.resolve(null);

/* ───────────── propostas / decisões ───────────── */

export interface ProposeInput {
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  itemId?: string;
  sheet?: string;
  values?: Record<string, string>;
}

/** Admin aplica na hora; os demais geram uma alteração PENDENTE para o admin decidir. */
export async function propose(user: SessionUser, input: ProposeInput) {
  let sheet = input.sheet || '';
  let rowKey = '';
  let itemLabel = '';
  let diff: FieldDiff = {};
  let itemId: string | null = null;

  if (input.action === 'CREATE') {
    if (!sheet) throw new Error('Informe a aba (sheet) do novo item');
    const values = input.values || {};
    diff = diffOf({}, values);
    if (!Object.keys(diff).length) throw new Error('Preencha ao menos um campo');
    itemLabel = label(values);
  } else {
    const item = await prisma.inventoryItem.findUnique({ where: { id: input.itemId || '' } });
    if (!item) throw new Error('Item não encontrado');
    const cur = item.data as Record<string, string>;
    sheet = item.sheet; rowKey = item.rowKey; itemId = item.id; itemLabel = label(cur);
    diff = input.action === 'DELETE'
      ? diffOf(cur, Object.fromEntries(Object.keys(cur).map((h) => [h, ''])))
      : diffOf(cur, { ...cur, ...(input.values || {}) });
    if (input.action === 'UPDATE') {
      for (const k of Object.keys(diff)) if (!(k in cur)) delete diff[k];
      if (!Object.keys(diff).length) throw new Error('Nenhuma alteração detectada');
    }
  }

  const base = { itemId, sheet, rowKey, itemLabel, action: input.action, diff: json(diff), source: 'DASHBOARD', authorId: user.id, authorName: user.name };

  if (!isAdminRole(user.role)) {
    const change = await prisma.inventoryChange.create({ data: { ...base, status: 'PENDING' } });
    notify();
    return { change, applied: false };
  }

  const res = await applyToSheetAndDb({ action: input.action, sheet, rowKey, itemId, diff });
  const change = await prisma.inventoryChange.create({
    data: { ...base, itemId: res.itemId ?? itemId, rowKey: res.rowKey, status: 'APPLIED', decidedById: user.id, decidedBy: user.name, decidedAt: new Date() },
  });
  notify();
  return { change, applied: true, terms: await termsFor(res.assignment, user.name) };
}

export async function decide(admin: SessionUser, changeId: string, decision: 'approve' | 'reject' | 'override', values?: Record<string, string>, note?: string) {
  if (!isAdminRole(admin.role)) throw new Error('Somente o administrador decide alterações');
  const ch = await prisma.inventoryChange.findUnique({ where: { id: changeId } });
  if (!ch) throw new Error('Alteração não encontrada');
  if (ch.status !== 'PENDING') throw new Error('Esta alteração já foi decidida');

  const decided = { decidedById: admin.id, decidedBy: admin.name, decidedAt: new Date(), note: note || null };

  if (decision === 'reject') {
    const updated = await prisma.inventoryChange.update({ where: { id: ch.id }, data: { status: 'REJECTED', ...decided } });
    notify();
    return { change: updated, terms: null };
  }

  let diff = ch.diff as unknown as FieldDiff;
  if (decision === 'override') {
    if (!values) throw new Error('Informe os valores que substituem a proposta');
    diff = Object.fromEntries(Object.entries(diff).map(([k, d]) => [k, { from: d.from, to: values[k] ?? d.to }]));
    for (const [k, v] of Object.entries(values)) if (!(k in diff)) diff[k] = { from: '', to: v };
  }

  const res = await applyToSheetAndDb({ action: ch.action, sheet: ch.sheet, rowKey: ch.rowKey, itemId: ch.itemId, diff });
  const updated = await prisma.inventoryChange.update({
    where: { id: ch.id },
    data: { status: decision === 'override' ? 'OVERRIDDEN' : 'APPLIED', diff: json(diff), itemId: res.itemId, rowKey: res.rowKey, ...decided },
  });
  notify();
  return { change: updated, terms: await termsFor(res.assignment, ch.authorName || admin.name) };
}

/**
 * Alteração feita pelo sistema a partir de um termo assinado: grava direto na planilha (sem aprovação) e fica no
 * histórico do item com a origem "TERM". Só mexe nas colunas que a aba já tem.
 */
export async function applySystemUpdate(itemId: string, values: Record<string, string>, author: string, note?: string) {
  const item = await prisma.inventoryItem.findUnique({ where: { id: itemId } });
  if (!item) throw new Error('Equipamento não está mais na planilha');
  const cur = item.data as Record<string, string>;
  const diff = diffOf(cur, { ...cur, ...values });
  for (const k of Object.keys(diff)) if (!(k in cur)) delete diff[k];
  if (!Object.keys(diff).length) return { change: null, diff, terms: null };
  const res = await applyToSheetAndDb({ action: 'UPDATE', sheet: item.sheet, rowKey: item.rowKey, itemId, diff });
  const change = await prisma.inventoryChange.create({
    data: {
      itemId, sheet: item.sheet, rowKey: res.rowKey, itemLabel: label(cur), action: 'UPDATE', diff: json(diff),
      source: 'TERM', status: 'APPLIED', authorName: author, decidedBy: 'Sistema', decidedAt: new Date(), note: note ?? null,
    },
  });
  notify();
  return { change, diff, terms: await termsFor(res.assignment, author) };
}

/* ───────────── watcher ───────────── */

export function startInventoryWatcher() {
  if (g.__invWatcher || !smbConfigured()) return;
  const every = Number(process.env.SMB_POLL_SECONDS || 20) * 1000;
  let lastHash = '';
  const tick = async () => {
    try {
      const { hash } = await readInventory();
      if (hash !== lastHash) {
        const info = await syncFromSheet();
        lastHash = info.hash;
      }
    } catch (e) {
      console.error('[inventory-watcher]', (e as Error).message);
    }
  };
  g.__invWatcher = setInterval(tick, every);
  void tick();
  // procedimento de desligamento: rascunho de devolução para quem o RH marcou como desligado (de hora em hora)
  const dismissals = () => import('@/lib/terms/procedure').then((m) => m.draftReturnsForDismissed()).then((n) => { if (n) console.log(`[termos] ${n} rascunho(s) de devolução por desligamento`); }).catch((e) => console.error('[termos] desligamentos:', (e as Error).message));
  setTimeout(dismissals, 60_000);
  setInterval(dismissals, 3_600_000);
}
