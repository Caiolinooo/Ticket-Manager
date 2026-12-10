import ExcelJS from 'exceljs';
import { colLetter, patchXlsx } from './xlsx-patch';

/** Uma linha de uma aba, com todas as colunas originais em `data`. */
export interface SheetRow {
  sheet: string;
  rowKey: string;
  rowNumber: number;
  data: Record<string, string>;
}

export interface Promoted {
  type: string; brand: string; model: string; serial: string;
  assetName: string; assignedTo: string; status: string; location: string;
}

const norm = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const ALIASES: Record<keyof Promoted, string[]> = {
  type: ['tipo'],
  brand: ['marca'],
  model: ['modelo'],
  serial: ['serial', 'sn'],
  assetName: ['assetname'],
  assignedTo: ['usuario'],
  status: ['status'],
  location: ['local'],
};

export function promote(data: Record<string, string>): Promoted {
  const out = {} as Promoted;
  for (const field of Object.keys(ALIASES) as (keyof Promoted)[]) {
    const header = Object.keys(data).find((h) => ALIASES[field].includes(norm(h)));
    out[field] = header ? data[header] : '';
  }
  return out;
}

export function isInStock(p: Pick<Promoted, 'status' | 'assignedTo'>): boolean {
  return /estoque/i.test(p.status) || /^estoque$/i.test(p.assignedTo.trim());
}

/**
 * Quem está com o equipamento, para fins de termo: vazio quando a linha diz que ele está no estoque, descartado
 * ou devolvido (mesmo que o nome do último usuário tenha ficado na coluna "Usuário").
 */
export function holderOf(p: Pick<Promoted, 'status' | 'assignedTo'>): string {
  return /estoque|descart|sucata|baixa|devolvid/i.test(`${p.status} ${p.assignedTo}`) ? '' : p.assignedTo.trim();
}

function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(cell.text ?? v).trim();
}

function headersOf(ws: ExcelJS.Worksheet): Map<number, string> {
  const map = new Map<number, string>();
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const h = cellText(cell);
    if (h) map.set(col, h);
  });
  return map;
}

function deriveKey(data: Record<string, string>, rowNumber: number, taken: Set<string>): string {
  const p = promote(data);
  let key = p.serial || p.assetName || `r${rowNumber}`;
  if (taken.has(key)) key = `${key}#${rowNumber}`;
  taken.add(key);
  return key;
}

export async function loadWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb;
}

export async function parseWorkbook(buffer: Buffer): Promise<SheetRow[]> {
  const wb = await loadWorkbook(buffer);
  const rows: SheetRow[] = [];
  for (const ws of wb.worksheets) {
    const headers = headersOf(ws);
    if (!headers.size) continue;
    const taken = new Set<string>();
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const data: Record<string, string> = {};
      for (const [col, h] of headers) data[h] = cellText(row.getCell(col));
      if (!Object.values(data).some((v) => v)) return;
      rows.push({ sheet: ws.name, rowKey: deriveKey(data, rowNumber, taken), rowNumber, data });
    });
  }
  return rows;
}

export type SheetOp =
  | { op: 'update'; sheet: string; rowKey: string; values: Record<string, string> }
  | { op: 'create'; sheet: string; values: Record<string, string> }
  | { op: 'delete'; sheet: string; rowKey: string };

function findRow(ws: ExcelJS.Worksheet, headers: Map<number, string>, rowKey: string): ExcelJS.Row | null {
  const taken = new Set<string>();
  let found: ExcelJS.Row | null = null;
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const data: Record<string, string> = {};
    for (const [col, h] of headers) data[h] = cellText(row.getCell(col));
    if (!Object.values(data).some((v) => v)) return;
    if (deriveKey(data, rowNumber, taken) === rowKey && !found) found = row;
  });
  return found;
}

/**
 * Aplica as operações no .xlsx. O ExcelJS só LÊ (para localizar a linha); a escrita é um
 * patch cirúrgico no XML (ver xlsx-patch.ts), preservando comentários, tabelas e estilos.
 * Exclusão = esvaziar a linha (sem deslocar as de baixo, para não quebrar comentários/tabelas);
 * um novo item reaproveita a primeira linha vazia.
 * `createdRow` é o número da linha ocupada por uma operação `create`.
 */
export async function applyOps(buffer: Buffer, ops: SheetOp[]): Promise<{ buffer: Buffer; createdRow?: number }> {
  let current = buffer;
  let createdRow: number | undefined;
  for (const op of ops) {
    const wb = await loadWorkbook(current);
    const ws = wb.getWorksheet(op.sheet);
    if (!ws) throw new Error(`Aba "${op.sheet}" não existe na planilha`);
    const headers = headersOf(ws);
    const toCells = (values: Record<string, string>) => {
      const cells: Record<string, string> = {};
      for (const [col, h] of headers) if (h in values) cells[colLetter(col)] = values[h];
      return cells;
    };

    if (op.op === 'create') {
      const res = await patchXlsx(current, ws.name, { kind: 'append', cells: toCells(op.values) });
      current = res.buffer; createdRow = res.row;
      continue;
    }

    const row = findRow(ws, headers, op.rowKey);
    if (!row) throw new Error(`Linha "${op.rowKey}" não encontrada na aba "${op.sheet}" — sincronize e tente de novo`);
    const res = await patchXlsx(current, ws.name, op.op === 'delete' ? { kind: 'clear', row: row.number } : { kind: 'set', row: row.number, cells: toCells(op.values) });
    current = res.buffer;
  }
  return { buffer: current, createdRow };
}

export async function listSheets(buffer: Buffer): Promise<{ name: string; headers: string[] }[]> {
  const wb = await loadWorkbook(buffer);
  return wb.worksheets.map((ws) => ({ name: ws.name, headers: [...headersOf(ws).values()] })).filter((s) => s.headers.length);
}

export function newKey(data: Record<string, string>, fallback: string): string {
  const p = promote(data);
  return p.serial || p.assetName || fallback;
}
