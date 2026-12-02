import JSZip from 'jszip';

/**
 * Edição cirúrgica do .xlsx: só o XML da aba (e, ao ocupar a linha logo abaixo da
 * tabela, o intervalo da tabela) é alterado. Todo o resto do arquivo — comentários
 * encadeados, estilos, tabelas, configurações de impressão — permanece idêntico.
 * (Regravar o workbook inteiro com ExcelJS perdia comentários encadeados e
 * desfigurava as Tabelas do Excel.)
 */

export type SheetEdit =
  | { kind: 'set'; row: number; cells: Record<string, string> }
  | { kind: 'clear'; row: number }
  | { kind: 'append'; cells: Record<string, string> };

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

export function colLetter(n: number): string {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const xmlDecode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const xmlEscape = (s: string) => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const resolve = (base: string, target: string) => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
};

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];

async function text(zip: JSZip, path: string): Promise<string> {
  const f = zip.file(path);
  if (!f) throw new Error(`Parte "${path}" não encontrada no .xlsx`);
  return f.async('string');
}

async function sheetParts(zip: JSZip, sheetName: string): Promise<{ path: string; tables: string[] }> {
  const wb = await text(zip, 'xl/workbook.xml');
  const sheetTag = [...wb.matchAll(/<sheet\s[^>]*>/g)].map((m) => m[0]).find((t) => xmlDecode(attr(t, 'name') ?? '') === sheetName);
  const rid = sheetTag && sheetTag.match(/\sr:id="([^"]*)"/)?.[1];
  if (!rid) throw new Error(`Aba "${sheetName}" não existe na planilha`);

  const rels = await text(zip, 'xl/_rels/workbook.xml.rels');
  const target = [...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((t) => attr(t, 'Id') === rid);
  if (!target) throw new Error(`Relação da aba "${sheetName}" não encontrada`);
  const path = resolve('xl/workbook.xml', attr(target, 'Target') ?? '');

  const relsPath = path.replace(/([^/]+)$/, '_rels/$1.rels');
  const tables: string[] = [];
  const relsFile = zip.file(relsPath);
  if (relsFile) {
    for (const m of (await relsFile.async('string')).matchAll(/<Relationship\s[^>]*>/g)) {
      if (/\/table$/.test(attr(m[0], 'Type') ?? '')) tables.push(resolve(path, attr(m[0], 'Target') ?? ''));
    }
  }
  return { path, tables };
}

interface Cell { col: string; attrs: string; raw: string }
interface RowSlice { start: number; end: number; open: string; cells: Cell[] }

function parseCells(inner: string): Cell[] {
  return [...inner.matchAll(/<c\s+r="([A-Z]+)\d+"([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g)].map((m) => ({ col: m[1], attrs: m[2], raw: m[0] }));
}

function findRow(xml: string, n: number): RowSlice | null {
  const m = new RegExp(`<row\\s+r="${n}"[^>]*?(\\/?)>`).exec(xml);
  if (!m) return null;
  const start = m.index;
  if (m[1] === '/') return { start, end: start + m[0].length, open: m[0].replace(/\/>$/, '>'), cells: [] };
  const close = xml.indexOf('</row>', start);
  if (close < 0) throw new Error(`Linha ${n} malformada no XML`);
  return { start, end: close + 6, open: m[0], cells: parseCells(xml.slice(start + m[0].length, close)) };
}

const hasValue = (c: Cell) => /<v>|<is>/.test(c.raw);

function rowNumbers(xml: string) {
  const all = [...xml.matchAll(/<row\s+r="(\d+)"/g)].map((m) => Number(m[1]));
  return { all, last: all.length ? Math.max(...all) : 1 };
}

function buildCell(n: number, col: string, old: Cell | undefined, value: string): string {
  const s = old ? attr(old.attrs + ' ', 's') : undefined;
  const sAttr = s !== undefined ? ` s="${s}"` : '';
  const ref = `${col}${n}`;
  if (value === '') return `<c r="${ref}"${sAttr}/>`;
  const oldType = old ? attr(old.attrs + ' ', 't') : undefined;
  const wasNumber = old && (oldType === undefined || oldType === 'n') && /<v>/.test(old.raw);
  if (wasNumber && /^-?\d{1,15}$/.test(value)) return `<c r="${ref}"${sAttr}><v>${value}</v></c>`;
  return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

const withoutSpans = (open: string) => open.replace(/\sspans="[^"]*"/, '');

function renderRow(open: string, n: number, cells: string[]): string {
  const tag = withoutSpans(open).replace(/(<row\s+r=")\d+(")/, `$1${n}$2`).replace(/\/?>$/, '>');
  return cells.length ? `${tag}${cells.join('')}</row>` : `${tag}</row>`;
}

function setCells(row: RowSlice, n: number, edits: Record<string, string>): string {
  const byCol = new Map<string, string>(row.cells.map((c) => [c.col, c.raw]));
  const old = new Map(row.cells.map((c) => [c.col, c]));
  for (const [col, value] of Object.entries(edits)) byCol.set(col, buildCell(n, col, old.get(col), value));
  const ordered = [...byCol.entries()].sort((a, b) => colIndex(a[0]) - colIndex(b[0])).map(([, raw]) => raw);
  return renderRow(row.open, n, ordered);
}

/** Aplica uma edição numa aba e devolve o novo .xlsx (e a linha afetada). */
export async function patchXlsx(buffer: Buffer, sheetName: string, edit: SheetEdit): Promise<{ buffer: Buffer; row: number }> {
  const zip = await JSZip.loadAsync(buffer, { createFolders: false });
  const { path, tables } = await sheetParts(zip, sheetName);
  let xml = await text(zip, path);
  let target: number;

  if (edit.kind === 'set' || edit.kind === 'clear') {
    target = edit.row;
    const row = findRow(xml, target);
    if (!row) throw new Error(`Linha ${target} não existe na aba "${sheetName}"`);
    const edits = edit.kind === 'set'
      ? edit.cells
      : Object.fromEntries(row.cells.filter(hasValue).map((c) => [c.col, '']));
    xml = xml.slice(0, row.start) + setCells(row, target, edits) + xml.slice(row.end);
  } else {
    // Reaproveita a primeira linha totalmente vazia (ex.: deixada por uma exclusão); senão, acrescenta ao final.
    const { all, last } = rowNumbers(xml);
    let blank: number | undefined;
    let template: RowSlice | null = null;
    for (const n of all.sort((a, b) => a - b)) {
      if (n < 2) continue;
      const r = findRow(xml, n);
      if (!r) continue;
      if (r.cells.some(hasValue)) template = r;
      else if (blank === undefined && r.cells.length) blank = n;
    }
    if (!template) throw new Error(`Aba "${sheetName}" não tem nenhuma linha de dados para servir de modelo`);

    const lastData = Number(/r="(\d+)"/.exec(template.open)?.[1]);
    if (blank !== undefined) {
      target = blank;
      const row = findRow(xml, blank)!;
      xml = xml.slice(0, row.start) + setCells(row, blank, edit.cells) + xml.slice(row.end);
    } else {
      target = Math.max(last, lastData) + 1;
      const empty = template.cells.map((c) => buildCell(target, c.col, c, ''));
      const fresh = renderRow(template.open, target, empty);
      const tmp = findRow(fresh, target)!;
      const filled = setCells(tmp, target, edit.cells);
      xml = xml.replace('</sheetData>', `${filled}</sheetData>`);
      xml = xml.replace(/(<dimension\s+ref="[A-Z]+\d+:[A-Z]+)(\d+)(")/, (_m, a, b, c) => `${a}${Math.max(Number(b), target)}${c}`);
    }

    // se a linha ocupada é a seguinte ao fim de uma Tabela do Excel, a tabela passa a incluí-la
    for (const t of tables) {
      let tx = await text(zip, t);
      const end = Number(/<table\s[^>]*\sref="[A-Z]+\d+:[A-Z]+(\d+)"/.exec(tx)?.[1]);
      if (end && end + 1 === target) {
        tx = tx.replace(/ref="([A-Z]+\d+:[A-Z]+)(\d+)"/g, (m, a, b) => (Number(b) === end ? `ref="${a}${target}"` : m));
        zip.file(t, tx, { createFolders: false });
      }
    }
  }

  zip.file(path, xml, { createFolders: false });
  const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { buffer: out, row: target };
}
