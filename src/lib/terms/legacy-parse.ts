import JSZip from 'jszip';

/**
 * Lê um termo antigo (modelo FR-GA-TI-001 / AN-TI-002) em Word e devolve os campos preenchidos.
 * Função pura: não acessa rede nem banco.
 */

export interface LegacyEquip { equipamento: string; marca: string; modelo: string; serie: string; outros: string; obs: string }

export interface LegacyDoc {
  employee: { name: string; cpf: string; position: string; department: string; phonePersonal: string; phoneCorporate: string; emailPersonal: string; emailCorporate: string };
  items: LegacyEquip[];
  deliveryDate: Date | null;
  deliveryPerfeito: boolean;
  deliveryObs: string;
  /** só vem preenchido se alguém digitou a data de devolução no próprio Word */
  returnDate: Date | null;
}

const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export function paragraphsOf(xml: string): string[] {
  const out: string[] = [];
  for (const p of xml.match(/<w:p(?: [^>]*)?>[\s\S]*?<\/w:p>/g) ?? []) {
    const t = unesc((p.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/g) ?? []).map((x) => x.replace(/<[^>]+>/g, '')).join('')).replace(/[ \s]+/g, ' ').trim();
    if (t) out.push(t);
  }
  return out;
}

const MONTHS: Record<string, number> = { janeiro: 0, fevereiro: 1, marco: 2, abril: 3, maio: 4, junho: 5, julho: 6, agosto: 7, setembro: 8, outubro: 9, novembro: 10, dezembro: 11 };
const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function parsePtDate(s: string): Date | null {
  const m = s.match(/(\d{1,2})\s*(?:de|\/)\s*([A-Za-zçÇ]+|\d{1,2})\s*(?:de|\/)\s*(\d{4})/);
  if (!m) return null;
  const month = /^\d+$/.test(m[2]) ? Number(m[2]) - 1 : MONTHS[plain(m[2])];
  if (month === undefined || month < 0 || month > 11) return null;
  const d = new Date(Date.UTC(Number(m[3]), month, Number(m[1]), 12));
  return Number.isNaN(d.getTime()) || d.getUTCMonth() !== month ? null : d;
}

type Labeler = (line: string) => string | null;

/** Percorre as linhas: cada rótulo reconhecido abre um campo; o texto até o próximo rótulo é o valor. */
function collect(lines: string[], label: Labeler): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const line of lines) {
    const whole = label(line);
    if (whole) { out.push([whole, '']); continue; }
    const inline = line.match(/^([^:]{1,30}:)\s*(.*)$/);
    const key = inline ? label(inline[1]) : null;
    if (key && inline) { out.push([key, inline[2]]); continue; }
    if (out.length) out[out.length - 1][1] = `${out[out.length - 1][1]} ${line}`.trim();
  }
  return out;
}

const EMP_LABELS: Labeler = (l) => {
  const u = plain(l).replace(/\s+/g, ' ').trim();
  if (u === 'nome:') return 'name';
  if (u === 'tel corporativo:') return 'phoneCorporate';
  if (u === 'tel pessoal:') return 'phonePersonal';
  if (u === 'cpf:') return 'cpf';
  if (u === 'e-mail corporativo:' || u === 'email corporativo:') return 'emailCorporate';
  if (u === 'e-mail pessoal:' || u === 'email pessoal:') return 'emailPersonal';
  if (u === 'setor:') return 'department';
  if (u === 'funcao:') return 'position';
  return null;
};

const EQ_LABELS: Labeler = (l) => {
  const u = plain(l).replace(/\s+/g, ' ').trim();
  if (u === 'equipamento:') return 'equipamento';
  if (u === 'marca:') return 'marca';
  if (u === 'modelo:') return 'modelo';
  if (/^(numero de serie|n[o°º]\.? de serie|serie|serial):$/.test(u)) return 'serie';
  if (u === 'outros:') return 'outros';
  if (u === 'observacoes:' || u === 'observacao:') return 'obs';
  return null;
};

/** "TEL" + "CORPORATIVO:" vêm em parágrafos separados no modelo. */
function mergeSplitLabels(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i], b = lines[i + 1];
    if (b && /^(tel|e-?mail)$/i.test(a) && /^(corporativo|pessoal):$/i.test(b)) { out.push(`${a} ${b}`); i++; } else out.push(a);
  }
  return out;
}

const checked = (line: string) => /\(\s*[xX✓✔]\s*\)/.test(line);
const blanks = (s: string) => s.replace(/[_\s]+/g, ' ').trim();

export async function parseLegacyDocx(buf: Buffer): Promise<LegacyDoc> {
  const zip = await JSZip.loadAsync(buf, { createFolders: false });
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('Arquivo Word inválido');
  const lines = mergeSplitLabels(paragraphsOf(xml));

  const at = (re: RegExp, from = 0) => { for (let i = from; i < lines.length; i++) if (re.test(plain(lines[i]))) return i; return -1; };
  const iEmp = at(/^dados do colaborador/);
  const iRecebi = at(/^recebi da empresa/);
  const iEq = at(/^equipamentos recebidos/);
  const iAto = at(/^para preenchimento no ato/);
  const iApos = at(/^para preenchimento apos/);

  const e: Record<string, string> = {};
  for (const [k, v] of collect(lines.slice(iEmp + 1, iRecebi > iEmp ? iRecebi : undefined), EMP_LABELS)) e[k] = (e[k] ? `${e[k]} ${v}` : v).trim();
  if (!e.name) throw new Error('Nome do colaborador não encontrado no documento');

  const items: LegacyEquip[] = [];
  let cur: Record<string, string> | null = null;
  for (const [k, v] of collect(lines.slice(iEq + 1, iAto > iEq ? iAto : undefined), EQ_LABELS)) {
    if (k === 'equipamento') { if (cur) items.push(norm(cur)); cur = {}; }
    if (!cur) cur = {};
    cur[k] = v;
  }
  if (cur) items.push(norm(cur));

  const ato = lines.slice(iAto + 1, iApos > iAto ? iApos : undefined);
  const apos = iApos >= 0 ? lines.slice(iApos + 1) : [];
  const obsLine = ato.find((l) => /^observa/i.test(plain(l)));

  return {
    employee: {
      name: e.name, cpf: e.cpf ?? '', position: e.position ?? '', department: e.department ?? '',
      phonePersonal: e.phonePersonal ?? '', phoneCorporate: e.phoneCorporate ?? '', emailPersonal: e.emailPersonal ?? '', emailCorporate: e.emailCorporate ?? '',
    },
    items: items.filter((i) => i.equipamento || i.marca || i.modelo || i.serie),
    deliveryDate: ato.map(parsePtDate).find(Boolean) ?? null,
    deliveryPerfeito: ato.some(checked),
    deliveryObs: obsLine ? blanks(obsLine.replace(/^observa[^:]*:/i, '')) : '',
    returnDate: (() => { const l = apos.find((x) => /devolvido em/i.test(x)); return l ? parsePtDate(l.replace(/^.*devolvido em/i, '')) : null; })(),
  };
}

function norm(r: Record<string, string>): LegacyEquip {
  const g = (k: string) => (r[k] ?? '').replace(/\s+/g, ' ').trim();
  return { equipamento: g('equipamento'), marca: g('marca'), modelo: g('modelo'), serie: g('serie'), outros: g('outros'), obs: g('obs') };
}
