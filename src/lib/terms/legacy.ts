import { readdir, readFile, stat } from 'fs/promises';
import path from 'path';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { downloadDir, getFile, listDir } from '@/lib/inventory/smb';
import type { Condition, EmployeeSnap } from './docx';
import { parseLegacyDocx, type LegacyDoc } from './legacy-parse';
import { canonical, distance, norm, resolveLabel, tokens, type LinkInfo, type Person } from './match';
import { listPeople } from './portal';
import { loadLinks, type TermItem } from './service';
import { namesCompatible, sameKind } from './equip-match';

/**
 * Importação dos termos antigos (Word + PDF escaneado) que a TI já guarda na pasta de rede.
 *
 * - O Word é lido campo a campo (colaborador, equipamentos, data) e vira um termo de ENTREGA
 *   "assinado em papel"; o PDF escaneado fica anexado como comprovante.
 * - Os PDFs de devolução são manuscritos (sem texto): viram termos de DEVOLUÇÃO ligados à entrega,
 *   com data aproximada (data do arquivo) e itens deduzidos — sempre marcados para conferência.
 * - Reexecutar é seguro: cada arquivo tem uma chave e nada é duplicado.
 */

const BASE = () => process.env.SMB_TERMOS_DIR || '11. TI/16 - Termos de Responsabilidade/Termo de Responsabilidade';
export const LEGACY_FOLDERS = { word: '2 - Termo de Responsabilidade (word)', delivery: '1 - Termo de Responsabilidade (pdf)', return: '3 - Termo de Responsabilidade - Devolução (pdf)' } as const;
type Folder = keyof typeof LEGACY_FOLDERS;

export interface FileRef { folder: Folder; name: string; mtime: Date; size: number }

export interface LegacyMeta {
  key: string;
  word?: string; pdf?: string; extraPdfs?: string[];
  scan: boolean; approxDate: boolean; review: string[];
  /** conferência humana contra o PDF escaneado (o que está no termo foi lido do papel) */
  verified?: { at: string; by: string; how: string };
  /** pasta do PDF quando não é a padrão do tipo (ex.: devolução preenchida dentro do PDF de entrega) */
  pdfFolder?: 'delivery' | 'return';
}

/* ───────────── origem dos arquivos (rede ou, em testes, uma pasta local) ───────────── */

interface Source {
  list(): Promise<FileRef[]>;
  words(): Promise<Map<string, Buffer>>;
}

const LOCAL_DIRS: Record<Folder, string> = { word: 'word', delivery: 'pdf1', return: 'pdf3' };

function localSource(root: string): Source {
  return {
    async list() {
      const out: FileRef[] = [];
      for (const f of Object.keys(LOCAL_DIRS) as Folder[]) {
        for (const name of await readdir(path.join(root, LOCAL_DIRS[f]))) {
          const s = await stat(path.join(root, LOCAL_DIRS[f], name));
          if (s.isFile() && !name.startsWith('~$')) out.push({ folder: f, name, mtime: s.mtime, size: s.size });
        }
      }
      return out;
    },
    async words() {
      const m = new Map<string, Buffer>();
      for (const name of await readdir(path.join(root, 'word'))) if (/\.docx$/i.test(name) && !name.startsWith('~$')) m.set(name, await readFile(path.join(root, 'word', name)));
      return m;
    },
  };
}

const smbSource: Source = {
  async list() {
    const out: FileRef[] = [];
    for (const f of Object.keys(LEGACY_FOLDERS) as Folder[]) {
      const ext = f === 'word' ? /\.docx$/i : /\.pdf$/i;
      for (const e of await listDir(`${BASE()}/${LEGACY_FOLDERS[f]}`)) if (!e.dir && ext.test(e.name)) out.push({ folder: f, name: e.name, mtime: e.mtime, size: e.size });
    }
    return out;
  },
  words: () => downloadDir(`${BASE()}/${LEGACY_FOLDERS.word}`, 'docx'),
};

const source = (): Source => (process.env.TERMOS_LEGACY_LOCAL_DIR ? localSource(process.env.TERMOS_LEGACY_LOCAL_DIR) : smbSource);

/** Caminho completo (na rede) de um arquivo antigo. Só aceita nomes simples, sem subpastas. */
export function legacyRemotePath(folder: Folder, name: string): string {
  if (!(folder in LEGACY_FOLDERS) || /[\\/;"]/.test(name) || name.includes('..')) throw new Error('Arquivo inválido');
  return `${BASE()}/${LEGACY_FOLDERS[folder]}/${name}`;
}

export async function readLegacyFile(folder: Folder, name: string): Promise<Buffer> {
  if (process.env.TERMOS_LEGACY_LOCAL_DIR) return readFile(path.join(process.env.TERMOS_LEGACY_LOCAL_DIR, LOCAL_DIRS[folder], path.basename(name)));
  return getFile(legacyRemotePath(folder, name));
}

/* ───────────── nomes ───────────── */

const NOISE = new Set(['termo', 'de', 'da', 'do', 'dos', 'das', 'e', 'responsabilidade', 'devolucao', 'entrega', 'equipamento', 'equipamentos', 'inicial', 'troca', 'notebook', 'telefone', 'celular',
  'old', 'copy', 'sem', 'assinatura', 'comassinatura', 'com', 'fr', 'ga', 'ti', '001', 'tr', 'pdf', 'docx']);

/** Nome da pessoa tirado do nome do arquivo (tira prefixo, marcas de versão, extensão). */
export function nameFromFile(file: string): string {
  const base = file.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').replace(/([a-zà-ú])old$/i, '$1');
  const kept = base.split(/[\s.\-–()]+/).filter((w) => w && !/^\d+$/.test(w) && !NOISE.has(norm(w)));
  return kept.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

const meaningful = (name: string) => tokens(name).filter((t) => !NOISE.has(t) && t.length > 1);
const tokenEq = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && distance(a, b) <= 1);

/** Todos os termos do nome do arquivo aparecem no nome completo? Devolve uma nota (maior = melhor) ou 0. */
function nameScore(fileTokens: string[], fullName: string): number {
  const t = meaningful(fullName);
  if (!fileTokens.length || !t.length) return 0;
  if (!fileTokens.every((f) => t.some((x) => tokenEq(f, x)))) return 0;
  return fileTokens.length / t.length + (fileTokens.length >= 2 ? 0.5 : 0);
}

/* ───────────── estoque ───────────── */

interface InvRow { id: string; serial: string; assetName: string; assignedTo: string; data: Record<string, string>; type: string; brand: string; model: string }

const keyOf = (s: string) => norm(s);
const usableKey = (s: string) => keyOf(s).length >= 4;

function buildInvIndex(rows: InvRow[]) {
  const idx = new Map<string, InvRow[]>();
  const add = (k: string, r: InvRow) => { if (!usableKey(k)) return; const key = keyOf(k); const l = idx.get(key) ?? []; if (!l.includes(r)) l.push(r); idx.set(key, l); };
  for (const r of rows) {
    add(r.serial, r); add(r.assetName, r);
    for (const [h, v] of Object.entries(r.data)) if (/imei|serie|serial/.test(norm(h)) && v) for (const part of String(v).split(/[\/,;]+/)) add(part.trim(), r);
  }
  return idx;
}

/* ───────────── plano ───────────── */

export interface PlanRow {
  key: string;
  kind: 'DELIVERY' | 'RETURN';
  portalUserId: string;
  inPortal: boolean;
  employee: EmployeeSnap;
  eventDate: Date;
  items: TermItem[];
  condition: Condition | null;
  note: string | null;
  parentKey: string | null;
  meta: LegacyMeta;
  existing: boolean;
}

export interface PlanSummary {
  words: number; deliveryPdfs: number; returnPdfs: number;
  deliveries: number; returns: number; alreadyImported: number;
  withScan: number; withoutScan: number; orphanScans: number;
  people: number; peopleNotInPortal: string[];
  items: number; itemsLinked: number;
  toReview: number;
}

const EMPTY_COND: Condition = { perfeito: false, defeito: false, defeitoTexto: '', faltando: false, faltandoTexto: '' };
const day = (d: Date) => d.toISOString().slice(0, 10);
const DAY_MS = 86_400_000;

interface ParsedWord { ref: FileRef; doc: LegacyDoc; person: { id: string; inPortal: boolean; person: Person | null }; date: Date; approx: boolean }

function personFromDoc(doc: LegacyDoc, people: Person[], links: Map<string, LinkInfo>): ParsedWord['person'] & { conflict?: string } {
  const paper = doc.employee.name;
  let conflict: string | undefined;
  // o nome do papel confere com alguma das contas da pessoa no Portal (principal ou duplicada)?
  const sameName = (p: Person) => people.some((x) => (x.id === p.id || x.aliasOf === p.id) && namesCompatible(paper, x.name));
  // 1) e-mail do documento → só vale se o nome também for compatível (o papel pode ter e-mail de outra pessoa)
  const email = doc.employee.emailCorporate.trim().toLowerCase();
  const byEmail = email ? people.filter((p) => p.email === email).map((p) => canonical(p, people)) : [];
  if (byEmail.length === 1) {
    if (sameName(byEmail[0])) return { id: byEmail[0].id, inPortal: true, person: byEmail[0] };
    conflict = `O e-mail do documento (${email}) pertence a "${byEmail[0].name}" no Portal, outro nome — vínculo não feito`;
  }
  // 2) nome completo ou primeiro+último nome → também exige nomes compatíveis (evita "Marcelo Silva" = "Marcelo Silva")
  const t = tokens(paper);
  const labels = [paper, t.length > 1 ? `${t[0]} ${t[t.length - 1]}` : ''].filter(Boolean);
  for (const l of labels) {
    const r = resolveLabel(l, people, links);
    if (r.kind !== 'person') continue;
    if (sameName(r.person)) return { id: r.person.id, inPortal: true, person: r.person };
    conflict = conflict ?? `O nome parece o de "${r.person.name}" no Portal, mas os nomes não conferem — vínculo não feito`;
  }
  return { id: `manual:${norm(paper)}`, inPortal: false, person: null, conflict };
}

function snapshot(doc: LegacyDoc['employee'], p: Person | null): EmployeeSnap {
  return {
    name: doc.name || p?.name || '', position: doc.position || p?.position || '', department: doc.department || p?.department || '',
    phonePersonal: doc.phonePersonal || p?.phone || '', phoneCorporate: doc.phoneCorporate,
    emailPersonal: doc.emailPersonal, emailCorporate: doc.emailCorporate || p?.email || '',
  };
}

export async function buildPlan(src: Source = source()): Promise<{ rows: PlanRow[]; summary: PlanSummary }> {
  const [files, wordBufs, people, links, inv, existingRows] = await Promise.all([
    src.list(), src.words(), listPeople(), loadLinks(),
    prisma.inventoryItem.findMany({ select: { id: true, serial: true, assetName: true, assignedTo: true, data: true, type: true, brand: true, model: true } }),
    prisma.responsibilityTerm.findMany({ where: { source: 'LEGACY' }, select: { id: true, signedMeta: true } }),
  ]);
  const invRows: InvRow[] = inv.map((r) => ({ ...r, data: (r.data ?? {}) as Record<string, string> }));
  const invIdx = buildInvIndex(invRows);
  const done = new Set(existingRows.map((r) => ((r.signedMeta ?? {}) as { legacy?: LegacyMeta }).legacy?.key).filter(Boolean) as string[]);
  // arquivos que só aparecem como cópia extra de um termo antigo (ex.: cópia achada na pasta errada) nunca viram termo novo
  const legacyMetas = existingRows.map((r) => ((r.signedMeta ?? {}) as { legacy?: LegacyMeta }).legacy).filter(Boolean) as LegacyMeta[];
  const primary = new Set(legacyMetas.flatMap((l) => [l.word, l.pdf]).filter(Boolean) as string[]);
  const extrasOnly = new Set(legacyMetas.flatMap((l) => l.extraPdfs ?? []).filter((n) => !primary.has(n)));
  // arquivos que o próprio sistema salvou na rede (termos assinados no portal) não são termos antigos
  const ours = new Set((await prisma.responsibilityTerm.findMany({ where: { source: { not: 'LEGACY' } }, select: { smbPath: true, events: true } }))
    .flatMap((t) => [t.smbPath ?? '', ...((t.events ?? []) as Array<{ text: string }>).filter((e) => e.text.startsWith('Cópia salva na pasta de rede:')).flatMap((e) => e.text.replace('Cópia salva na pasta de rede:', '').split(' · '))])
    .map((p) => p.trim().split('/').pop() ?? '').filter(Boolean));

  /* quem tem hoje cada equipamento (pela planilha) */
  const holder = new Map<string, string>();
  for (const r of invRows) {
    if (!r.assignedTo.trim()) continue;
    const res = resolveLabel(r.assignedTo, people, links);
    if (res.kind === 'person') holder.set(r.id, res.person.id);
  }

  /* 1. Words → entregas */
  const words: ParsedWord[] = [];
  const problems: string[] = [];
  for (const ref of files.filter((f) => f.folder === 'word' && !ours.has(f.name))) {
    const buf = wordBufs.get(ref.name);
    if (!buf) continue;
    try {
      const doc = await parseLegacyDocx(buf);
      words.push({ ref, doc, person: personFromDoc(doc, people, links), date: doc.deliveryDate ?? ref.mtime, approx: !doc.deliveryDate });
    } catch (e) { problems.push(`${ref.name}: ${(e as Error).message}`); }
  }

  const link = (e: LegacyDoc['items'][number]): TermItem => {
    const hit = [e.serie, ...e.serie.split(/[\/,;\s]+/)].filter(usableKey).map((s) => invIdx.get(keyOf(s))).find((l) => l?.length === 1);
    const inv = hit?.[0];
    return { ...e, itemId: inv && sameKind(e, inv) ? inv.id : null };
  };

  const rows: PlanRow[] = [];
  const seenSig = new Set<string>();
  const byPerson = new Map<string, PlanRow[]>();
  const pushRow = (r: PlanRow) => { rows.push(r); if (r.kind === 'DELIVERY') byPerson.set(r.portalUserId, [...(byPerson.get(r.portalUserId) ?? []), r]); };

  const wordRows = new Map<ParsedWord, PlanRow>();
  for (const w of words) {
    const items = w.doc.items.map(link);
    const sig = `${w.person.id}|${day(w.date)}|${items.map((i) => norm(i.serie)).sort().join(',')}`;
    if (seenSig.has(sig)) {
      const first = rows.find((r) => r.kind === 'DELIVERY' && r.portalUserId === w.person.id && day(r.eventDate) === day(w.date) && r.meta.word);
      if (first) first.meta.review.push(`Arquivo idêntico ignorado: ${w.ref.name}`);
      continue;
    }
    seenSig.add(sig);
    const review: string[] = [];
    if (w.approx) review.push('Sem data no documento — usada a data do arquivo');
    if (!w.person.inPortal) review.push('Funcionário não encontrado no Portal (vínculo só pelo nome)');
    if ((w.person as { conflict?: string }).conflict) review.push((w.person as { conflict?: string }).conflict!);
    const fileTokens = meaningful(nameFromFile(w.ref.name));
    if (fileTokens.length && !nameScore(fileTokens, w.doc.employee.name)) review.push(`O nome do arquivo (${nameFromFile(w.ref.name)}) não bate com o nome dentro do documento — o arquivo provavelmente foi reaproveitado`);
    if (!items.length) review.push('Nenhum equipamento preenchido no documento');
    const row: PlanRow = {
      key: `word:${norm(w.ref.name)}`, kind: 'DELIVERY', portalUserId: w.person.id, inPortal: w.person.inPortal,
      employee: snapshot(w.doc.employee, w.person.person), eventDate: w.date, items, condition: null,
      note: w.doc.deliveryObs || null, parentKey: null,
      meta: { key: `word:${norm(w.ref.name)}`, word: w.ref.name, scan: false, approxDate: w.approx, review },
      existing: done.has(`word:${norm(w.ref.name)}`),
    };
    wordRows.set(w, row); pushRow(row);
  }

  /* 2. quem é a pessoa de um PDF? (nomes dos Words primeiro, depois o cadastro do Portal) */
  const known = new Map<string, { names: string[]; inPortal: boolean; emp: EmployeeSnap }>();
  for (const w of words) {
    const k = known.get(w.person.id) ?? { names: [], inPortal: w.person.inPortal, emp: snapshot(w.doc.employee, w.person.person) };
    k.names.push(w.doc.employee.name); known.set(w.person.id, k);
  }
  const personOfFile = (file: string): { id: string; inPortal: boolean; emp: EmployeeSnap; guess: boolean } => {
    const ft = meaningful(nameFromFile(file));
    const rank = (cands: Array<{ id: string; score: number }>) => {
      const best = cands.filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
      return best.length && (best.length === 1 || best[0].score > best[1].score) ? best[0] : null;
    };
    const fromWords = rank([...known.entries()].map(([id, k]) => ({ id, score: Math.max(...k.names.map((n) => nameScore(ft, n))) })));
    if (fromWords) { const k = known.get(fromWords.id)!; return { id: fromWords.id, inPortal: k.inPortal, emp: k.emp, guess: false }; }
    const fromPortal = rank(people.map((p) => ({ id: p.id, score: nameScore(ft, p.name) })));
    if (fromPortal) {
      const p = people.find((x) => x.id === fromPortal.id)!;
      return { id: p.id, inPortal: true, emp: snapshot({ name: p.name, cpf: '', position: '', department: '', phonePersonal: '', phoneCorporate: '', emailPersonal: '', emailCorporate: '' }, p), guess: false };
    }
    const name = nameFromFile(file) || file;
    return { id: `manual:${norm(name)}`, inPortal: false, emp: snapshot({ name, cpf: '', position: '', department: '', phonePersonal: '', phoneCorporate: '', emailPersonal: '', emailCorporate: '' }, null), guess: true };
  };

  /* 3. PDFs de entrega → pareia com o Word da mesma pessoa mais próximo em data */
  const pdfs = files.filter((f) => f.folder !== 'word' && !ours.has(f.name) && !extrasOnly.has(f.name));
  // um PDF na pasta de devolução cujo nome diz "entrega" é, na verdade, uma entrega
  const isDelivery = (f: FileRef) => f.folder === 'delivery' || /entrega/i.test(f.name);
  const deliveryPdfs = pdfs.filter(isDelivery).map((f) => ({ f, who: personOfFile(f.name) }));
  const bySize = new Map<string, FileRef>();
  const extras = new Map<FileRef, string[]>();
  const uniquePdfs: typeof deliveryPdfs = [];
  for (const p of deliveryPdfs.sort((a, b) => a.f.name.length - b.f.name.length)) {
    const sizeKey = `${p.who.id}|${p.f.size}`;
    const first = bySize.get(sizeKey);
    if (first) { extras.set(first, [...(extras.get(first) ?? []), p.f.name]); continue; }
    bySize.set(sizeKey, p.f); uniquePdfs.push(p);
  }

  const usedWords = new Set<PlanRow>();
  const pairs: Array<{ p: (typeof uniquePdfs)[number]; row: PlanRow; gap: number }> = [];
  for (const p of uniquePdfs) for (const row of byPerson.get(p.who.id) ?? []) pairs.push({ p, row, gap: Math.abs(p.f.mtime.getTime() - row.eventDate.getTime()) / DAY_MS });
  pairs.sort((a, b) => a.gap - b.gap);
  const pdfDone = new Set<FileRef>();
  for (const { p, row, gap } of pairs) {
    if (pdfDone.has(p.f) || usedWords.has(row) || gap > 400) continue;
    pdfDone.add(p.f); usedWords.add(row);
    row.meta.pdf = p.f.name; row.meta.scan = true;
    if (extras.get(p.f)) row.meta.extraPdfs = extras.get(p.f);
    row.existing = row.existing || done.has(row.key);
    if (p.f.folder === 'return') { row.meta.review.push('PDF de entrega encontrado na pasta de devolução'); row.meta.pdfFolder = 'return'; }
  }
  // PDFs sem Word correspondente: só o comprovante, sem dados estruturados
  for (const p of uniquePdfs.filter((x) => !pdfDone.has(x.f))) {
    const key = `pdf:${norm(p.f.name)}`;
    const review = ['Só existe o PDF escaneado — preencha os equipamentos a partir dele'];
    if (!p.who.inPortal) review.push('Funcionário não encontrado no Portal (vínculo só pelo nome)');
    pushRow({
      key, kind: 'DELIVERY', portalUserId: p.who.id, inPortal: p.who.inPortal, employee: p.who.emp, eventDate: p.f.mtime, items: [], condition: null, note: null, parentKey: null,
      meta: { key, pdf: p.f.name, extraPdfs: extras.get(p.f), scan: true, approxDate: true, review, ...(p.f.folder === 'return' ? { pdfFolder: 'return' as const } : {}) }, existing: done.has(key),
    });
  }
  const noScanNote = 'Sem PDF assinado na pasta de entrega — conferir o papel';
  for (const r of rows) if (r.kind === 'DELIVERY' && !r.meta.scan) r.meta.review.push(noScanNote);

  /* 4. PDFs de devolução (manuscritos) → devolução ligada à entrega anterior */
  const returnPdfs = pdfs.filter((f) => !isDelivery(f)).map((f) => ({ f, who: personOfFile(f.name) })).sort((a, b) => a.f.mtime.getTime() - b.f.mtime.getTime());
  const usedItems = new Map<string, Set<number>>();
  for (const { f, who } of returnPdfs) {
    const key = `ret:${norm(f.name)}`;
    const mine = (byPerson.get(who.id) ?? []).filter((r) => r.items.length).sort((a, b) => a.eventDate.getTime() - b.eventDate.getTime());
    const before = mine.filter((r) => day(r.eventDate) < day(f.mtime));
    const parent = before.at(-1) ?? mine.filter((r) => day(r.eventDate) <= day(f.mtime)).at(-1) ?? mine.at(-1) ?? null;
    const review = ['Data (data do arquivo) e equipamentos deduzidos — confira no PDF escaneado'];
    if (!who.inPortal) review.push('Funcionário não encontrado no Portal (vínculo só pelo nome)');
    let items: TermItem[] = [];
    if (parent) {
      const taken = usedItems.get(parent.key) ?? new Set<number>();
      let idx = parent.items.map((_, i) => i).filter((i) => !taken.has(i));
      idx = idx.filter((i) => { const id = parent.items[i].itemId; return !(id && holder.get(id) === who.id); }); // ainda está com a pessoa → não foi devolvido
      const only = /notebook/i.test(f.name) ? /notebook|laptop/i : /telefone|celular/i.test(f.name) ? /celular|telefone|smartphone/i : null;
      const filtered = only ? idx.filter((i) => only.test(parent.items[i].equipamento)) : [];
      if (filtered.length) idx = filtered;
      items = idx.map((i) => parent.items[i]);
      for (const i of idx) taken.add(i);
      usedItems.set(parent.key, taken);
      if (!items.length) review.push('Nenhum equipamento deste termo de entrega parece ter sido devolvido');
    } else review.push('Não há termo de entrega desta pessoa — devolução sem origem');
    pushRow({
      key, kind: 'RETURN', portalUserId: who.id, inPortal: who.inPortal, employee: parent?.employee ?? who.emp, eventDate: f.mtime, items, condition: EMPTY_COND,
      note: 'Condições conforme o documento escaneado.', parentKey: parent?.key ?? null,
      meta: { key, pdf: f.name, scan: true, approxDate: true, review }, existing: done.has(key),
    });
  }

  // arquivo que já é documento de algum termo antigo (inclusive depois de corrigido à mão) nunca gera termo novo
  const citedAll = new Set([...primary, ...legacyMetas.flatMap((l) => l.extraPdfs ?? [])]);
  for (const r of rows) if (!r.existing && [r.meta.pdf, r.meta.word].some((f) => f && citedAll.has(f))) r.existing = true;

  const deliveries = rows.filter((r) => r.kind === 'DELIVERY');
  const peopleKeys = new Map(rows.map((r) => [r.portalUserId, r]));
  return {
    rows,
    summary: {
      words: words.length, deliveryPdfs: deliveryPdfs.length, returnPdfs: returnPdfs.length,
      deliveries: deliveries.length, returns: rows.length - deliveries.length, alreadyImported: rows.filter((r) => r.existing).length,
      withScan: deliveries.filter((r) => r.meta.scan && r.meta.word).length, withoutScan: deliveries.filter((r) => !r.meta.scan).length,
      orphanScans: deliveries.filter((r) => !r.meta.word).length,
      people: peopleKeys.size, peopleNotInPortal: [...peopleKeys.values()].filter((r) => !r.inPortal).map((r) => r.employee.name).sort(),
      items: deliveries.reduce((n, r) => n + r.items.length, 0), itemsLinked: deliveries.reduce((n, r) => n + r.items.filter((i) => i.itemId).length, 0),
      toReview: rows.filter((r) => r.meta.review.length && !r.existing).length,
    },
  };
}

/* ───────────── importação ───────────── */

const json = (v: unknown) => v as Prisma.InputJsonValue;

export async function importLegacy(actorName: string): Promise<PlanSummary & { created: number }> {
  const { rows, summary } = await buildPlan();
  const ids = new Map<string, string>();
  const existing = await prisma.responsibilityTerm.findMany({ where: { source: 'LEGACY' }, select: { id: true, signedMeta: true } });
  for (const r of existing) { const k = ((r.signedMeta ?? {}) as { legacy?: LegacyMeta }).legacy?.key; if (k) ids.set(k, r.id); }

  let created = 0;
  for (const kind of ['DELIVERY', 'RETURN'] as const) {
    for (const r of rows.filter((x) => x.kind === kind && !x.existing)) {
      const parentId = r.parentKey ? ids.get(r.parentKey) ?? null : null;
      const file = r.meta.pdf ?? r.meta.word;
      const folder: Folder = r.meta.pdf ? r.meta.pdfFolder ?? (r.kind === 'RETURN' ? 'return' : 'delivery') : 'word';
      const t = await prisma.responsibilityTerm.create({
        data: {
          kind: r.kind, status: 'SIGNED', source: 'LEGACY', parentId, portalUserId: r.portalUserId,
          employee: json(r.employee), items: json(r.items), condition: r.condition ? json(r.condition) : undefined,
          eventDate: r.eventDate, note: r.note, signedAt: r.eventDate, signedVia: 'PAPER',
          signedMeta: json({ legacy: r.meta }), smbPath: file ? legacyRemotePath(folder, file) : null,
          createdByName: actorName,
          events: json([{ at: new Date().toISOString(), by: actorName, text: `Importado do arquivo antigo: ${[r.meta.word, r.meta.pdf].filter(Boolean).join(' + ')}` }]),
        },
        select: { id: true },
      });
      ids.set(r.key, t.id); created++;
    }
  }
  return { ...summary, created };
}

/** Arquivo original (PDF escaneado ou Word) de um termo importado. */
export async function legacyOriginal(term: { kind: string; signedMeta: unknown }, format: 'pdf' | 'docx'): Promise<{ body: Buffer; name: string; type: string } | null> {
  const meta = ((term.signedMeta ?? {}) as { legacy?: LegacyMeta }).legacy;
  if (!meta) return null;
  const name = format === 'pdf' ? meta.pdf : meta.word;
  if (!name) return null;
  const folder: Folder = format === 'docx' ? 'word' : meta.pdfFolder ?? (term.kind === 'RETURN' ? 'return' : 'delivery');
  const body = await readLegacyFile(folder, name);
  return { body, name, type: format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
}
