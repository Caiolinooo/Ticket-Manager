import JSZip from 'jszip';

/**
 * Preenche o modelo AN-TI-002 (Termo de Responsabilidade) sem alterar o resto do documento:
 * só os campos em branco, os blocos de equipamento e (se houver) a imagem da assinatura mudam.
 */

export interface Equip { equipamento: string; marca: string; modelo: string; serie: string; outros: string; obs: string }

export interface EmployeeSnap {
  name: string; position: string; department: string;
  phonePersonal: string; phoneCorporate: string; emailPersonal: string; emailCorporate: string;
}

export interface Condition { perfeito: boolean; defeito: boolean; defeitoTexto: string; faltando: boolean; faltandoTexto: string }

export interface SignatureInfo { png: Buffer; name: string; at: Date; code: string }

export interface TermDoc {
  employee: EmployeeSnap;
  items: Equip[];
  delivery: { date: Date; obs?: string; signature?: SignatureInfo };
  /** só no termo de devolução */
  ret?: { date: Date; condition: Condition; signature?: SignatureInfo };
}

const TZ = 'America/Sao_Paulo';
const longDate = (d: Date) => d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ });
const stamp = (d: Date) => d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: TZ });

const esc = (s: string) => s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const P_RE = /<w:p(?: [^>]*)?>[\s\S]*?<\/w:p>/g;
const textOf = (p: string) => unesc((p.match(/<w:t(?: [^>]*)?>[^<]*<\/w:t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('')).replace(/\u00a0/g, ' ');
const pPrOf = (p: string) => p.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] ?? '';
const noBold = (rPr: string) => rPr.replace(/<w:b(?:Cs)?(?: [^>]*)?\/>/g, '');

/** rPr da primeira (ou última) execução com texto, ignorando o rPr da marca de parágrafo. */
function runProps(p: string, last = false): string {
  const body = p.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/, '');
  const runs = (body.match(/<w:r(?: [^>]*)?>[\s\S]*?<\/w:r>/g) ?? []).filter((r) => /<w:t[ >]/.test(r));
  const run = last ? runs[runs.length - 1] : runs[0];
  return run?.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? '';
}

/** Mantém o parágrafo na mesma página que o seguinte (evita cortar blocos e seções). */
function keepNext(p: string): string {
  if (/<w:keepNext\/>/.test(p)) return p;
  if (/<w:pPr>/.test(p)) return p.replace(/<w:pPr>(<w:pStyle [^>]*\/>)?/, (m) => `${m}<w:keepNext/>`);
  return p.replace(/^<w:p(?: [^>]*)?>/, (m) => `${m}<w:pPr><w:keepNext/></w:pPr>`);
}

const run = (rPr: string, text: string) => `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;

/** Reescreve o parágrafo inteiro com um único texto, preservando formatação do parágrafo e da fonte. */
const rewrite = (p: string, text: string) => `<w:p>${pPrOf(p)}${run(runProps(p), text)}</w:p>`;

/** Mantém o rótulo e acrescenta o valor (sem negrito) no fim do parágrafo. */
function withValue(p: string, value: string): string {
  const cleaned = p.replace(/<w:r(?: [^>]*)?>(?:(?!<\/w:r>)[\s\S])*?<w:tab\/>(?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g, (r) => (/<w:t[ >]/.test(r) ? r : ''));
  return cleaned.replace(/<\/w:p>$/, `${run(noBold(runProps(p, true)), ` ${value}`)}</w:p>`);
}

/* ───────────── imagem da assinatura ───────────── */

interface Media { zip: JSZip; rels: string; n: number }

function pngSize(buf: Buffer) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function imageParagraph(m: Media, png: Buffer): string {
  const n = ++m.n;
  const rid = `rIdSig${n}`;
  m.zip.file(`word/media/assinatura${n}.png`, png, { createFolders: false });
  m.rels = m.rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/assinatura${n}.png"/></Relationships>`);
  const { w, h } = pngSize(png);
  const maxW = 5.5 * 360000, maxH = 1.8 * 360000;
  const k = Math.min(maxW / w, maxH / h);
  const cx = Math.round(w * k), cy = Math.round(h * k);
  return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${9000 + n}" name="Assinatura ${n}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${9000 + n}" name="assinatura${n}.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

/* ───────────── blocos de equipamento ───────────── */

const FIELD: Record<string, keyof Equip> = {
  'Equipamento:': 'equipamento', 'Marca:': 'marca', 'Modelo:': 'modelo', 'Número de Série:': 'serie', 'Outros:': 'outros', 'Observações:': 'obs',
};

function fillTable(tbl: string, e: Equip): string {
  const total = (tbl.match(/<w:tr[ >]/g) ?? []).length;
  let row = 0;
  return tbl.replace(/<w:tr(?: [^>]*)?>[\s\S]*?<\/w:tr>/g, (tr0) => {
    const tr = ++row < total ? tr0.replace(P_RE, keepNext) : tr0;
    const cells = tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g);
    if (!cells || cells.length < 2) return tr;
    const field = FIELD[textOf(cells[0]).trim()];
    if (!field || !e[field]) return tr;
    const label = cells[0];
    const second = cells[1].replace(P_RE, (p) => `<w:p>${pPrOf(p)}${run(noBold(runProps(label)), e[field])}</w:p>`);
    return tr.replace(cells[1], second);
  });
}

function equipmentRegion(body: string, items: Equip[]): string {
  const tables = body.match(/<w:tbl>[\s\S]*?<\/w:tbl>/g);
  if (!tables?.length) return body;
  const first = body.indexOf(tables[0]);
  const lastT = tables[tables.length - 1];
  const end = body.lastIndexOf(lastT) + lastT.length;
  const spacer = body.slice(first + tables[0].length, body.indexOf(tables[1] ?? '', first + 1)).trim() || '<w:p/>';
  const template = tables[0].replace(/<w:bookmark(?:Start|End)[^>]*\/>/g, '');
  const blocks = (items.length ? items : [{ equipamento: '', marca: '', modelo: '', serie: '', outros: '', obs: '' }]).map((e) => fillTable(template, e));
  return body.slice(0, first) + blocks.join(spacer) + body.slice(end);
}

/* ───────────── corpo ───────────── */

const HEADER_FIELDS: [RegExp, (e: EmployeeSnap) => string][] = [
  [/^NOME COMPLETO:/i, (e) => e.name],
  [/^FUNÇÃO:/i, (e) => e.position],
  [/^SETOR:/i, (e) => e.department],
  [/^TELEFONE PESSOAL:/i, (e) => e.phonePersonal],
  [/^TELEFONE CORPORATIVO:/i, (e) => e.phoneCorporate],
  [/^E-MAIL PESSOAL/i, (e) => e.emailPersonal],
  [/^E-MAIL CORPORATIVO:/i, (e) => e.emailCorporate],
];

const mark = (on: boolean) => (on ? '( X )' : '(   )');

export async function renderTermDocx(template: Buffer, doc: TermDoc): Promise<Buffer> {
  const zip = await JSZip.loadAsync(template, { createFolders: false });
  const docFile = zip.file('word/document.xml');
  const relsFile = zip.file('word/_rels/document.xml.rels');
  if (!docFile || !relsFile) throw new Error('Modelo .docx inválido');
  let xml = await docFile.async('string');
  const media: Media = { zip, rels: await relsFile.async('string'), n: 0 };

  xml = equipmentRegion(xml, doc.items);

  let section: 'top' | 'delivery' | 'return' = 'top';

  const codeLine = (sig: SignatureInfo) =>
    `<w:p>${run('<w:rPr><w:color w:val="666666"/><w:sz w:val="14"/></w:rPr>', `Assinado eletronicamente por ${sig.name} em ${stamp(sig.at)} · código de verificação ${sig.code}`)}</w:p>`;

  const fill = (p: string): string => {
    const t = textOf(p).trim();
    if (/^PARA PREENCHIMENTO NO ATO DA ENTREGA/i.test(t)) { section = 'delivery'; return p; }
    if (/^PARA PREENCHIMENTO AP[ÓO]S DEVOLU/i.test(t)) { section = 'return'; return p; }

    if (section === 'top') {
      const f = HEADER_FIELDS.find(([re]) => re.test(t));
      if (f) { const v = f[1](doc.employee); return v ? withValue(p, v) : p; }
      return p;
    }

    const sec = section === 'delivery' ? doc.delivery : doc.ret;

    if (/^Macaé,/i.test(t)) return sec ? rewrite(p, `Macaé, ${longDate(sec.date)}.`) : p;

    if (section === 'delivery') {
      if (/^Observações:/i.test(t)) return doc.delivery.obs ? rewrite(p, `Observações: ${doc.delivery.obs}`) : p;
      if (/^\(\s*\)\s*Em perfeito estado/i.test(t)) return doc.delivery.signature ? rewrite(p, `${mark(true)} Em perfeito estado`) : p;
    }

    if (section === 'return' && doc.ret) {
      const c = doc.ret.condition;
      if (/^Atestamos que o bem foi devolvido/i.test(t)) return rewrite(p, `Atestamos que o bem foi devolvido em ${longDate(doc.ret.date)}, nas seguintes condições:`);
      if (/^\(\s*\)\s*Em perfeito estado/i.test(t)) return rewrite(p, `${mark(c.perfeito)} Em perfeito estado`);
      if (/^\(\s*\)\s*Apresentando defeito/i.test(t)) return rewrite(p, `${mark(c.defeito)} Apresentando defeito. Qual: ${c.defeito && c.defeitoTexto ? c.defeitoTexto : '____________________________________________'}`);
      if (/^\(\s*\)\s*Faltando pe/i.test(t)) return rewrite(p, `${mark(c.faltando)} Faltando peças/ acessórios. Qual(ais): ${c.faltando && c.faltandoTexto ? c.faltandoTexto : '___________________________________'}`);
    }

    // linha de assinatura: a imagem entra logo acima do traço; o rótulo ganha nome e data
    if (/^_{10,}$/.test(t) && sec?.signature) return `${imageParagraph(media, sec.signature.png)}${p}`;
    if (/^\(Nome \/ Assinatura\)/i.test(t) && sec?.signature) {
      return `${rewrite(p, `${sec.signature.name} (Nome / Assinatura)`)}${codeLine(sec.signature)}`;
    }
    return p;
  };

  // seções de entrega/devolução ficam inteiras na mesma página (a linha do nome/assinatura encerra o bloco)
  xml = xml.replace(P_RE, (p) => {
    const out = fill(p);
    return section === 'top' || /^\(Nome \/ Assinatura\)/i.test(textOf(p).trim()) ? out : out.replace(P_RE, keepNext);
  });

  zip.file('word/document.xml', xml, { createFolders: false });
  zip.file('word/_rels/document.xml.rels', media.rels, { createFolders: false });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
