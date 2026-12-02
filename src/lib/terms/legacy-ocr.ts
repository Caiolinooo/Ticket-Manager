import { prisma } from '@/lib/db';
import type { Prisma } from '@prisma/client';
import type { Condition } from './docx';
import { norm } from './match';
import type { LegacyMeta } from './legacy';
import type { TermItem } from './service';
import { sameKind } from './equip-match';

/**
 * Aplica ao histórico importado a leitura (OCR por IA local) dos PDFs escaneados que não têm texto:
 * - devoluções: condições, defeitos e peças faltando escritos à mão (a data só entra se for coerente);
 * - entregas só com PDF: equipamentos e data.
 * Tudo vem marcado "lido por IA — conferir"; o administrador corrige o que estiver errado.
 */

export interface OcrPage {
  tem_secao_devolucao?: boolean; data_devolucao?: string | null; perfeito_estado?: boolean; defeito?: boolean; defeito_texto?: string;
  faltando?: boolean; faltando_texto?: string; observacoes_manuscritas?: string;
  nome?: string; funcao?: string; setor?: string; data_entrega?: string | null;
  equipamentos?: Array<{ equipamento?: string; marca?: string; modelo?: string; numero_serie?: string; outros?: string; observacoes?: string }>;
}
export interface OcrResult { kind: 'DELIVERY' | 'RETURN'; name: string; pdf: string; pages: OcrPage[] }

const MODEL = 'Qwen3.6-35B (IA local da VM)';
const DAY = 86_400_000;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const asDate = (s?: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : null);
const clean = (s?: string | null) => (s ?? '').replace(/\s+/g, ' ').trim();
const IA_FLAG = 'Lido por IA a partir do PDF escaneado — conferir com o original';

export async function applyOcr(results: Record<string, OcrResult>): Promise<{ returns: number; deliveries: number; skipped: number; dateRejected: string[] }> {
  const inv = await prisma.inventoryItem.findMany({ select: { id: true, serial: true, assetName: true, data: true, type: true, model: true } });
  const invById = new Map(inv.map((r) => [r.id, r]));
  const idx = new Map<string, string[]>();
  const add = (k: string, id: string) => { const key = norm(k); if (key.length < 4) return; idx.set(key, [...new Set([...(idx.get(key) ?? []), id])]); };
  for (const r of inv) {
    add(r.serial, r.id); add(r.assetName, r.id);
    for (const [h, v] of Object.entries((r.data ?? {}) as Record<string, string>)) if (/imei|serie|serial/.test(norm(h)) && v) for (const p of String(v).split(/[\/,;]+/)) add(p.trim(), r.id);
  }
  const link = (serie: string, e: { equipamento: string; modelo: string }) => {
    const hit = [serie, ...serie.split(/[\/,;\s]+/)].map((s) => idx.get(norm(s))).find((l) => l?.length === 1);
    const row = hit ? invById.get(hit[0]) : null;
    return row && sameKind(e, row) ? row.id : null;
  };

  const out = { returns: 0, deliveries: 0, skipped: 0, dateRejected: [] as string[] };
  for (const [id, res] of Object.entries(results)) {
    const t = await prisma.responsibilityTerm.findUnique({ where: { id }, omit: { signaturePng: true } });
    const meta = t ? ((t.signedMeta ?? {}) as { legacy?: LegacyMeta & { ocr?: unknown } }) : null;
    if (!t || t.source !== 'LEGACY' || !meta?.legacy || meta.legacy.ocr) { out.skipped++; continue; }
    const legacy = meta.legacy;
    const stamp = { at: new Date().toISOString(), model: MODEL };
    const events = [...((t.events ?? []) as Array<{ at: string; by: string; text: string }>)];
    const data: Prisma.ResponsibilityTermUpdateInput = {};
    let review = [...legacy.review];

    if (res.kind === 'RETURN') {
      const page = [...res.pages].reverse().find((p) => p.tem_secao_devolucao && (p.data_devolucao || p.perfeito_estado || p.defeito || p.faltando));
      if (!page) { out.skipped++; continue; }
      const cond: Condition = {
        perfeito: !!page.perfeito_estado, defeito: !!page.defeito, defeitoTexto: page.defeito ? clean(page.defeito_texto) : '',
        faltando: !!page.faltando, faltandoTexto: page.faltando ? clean(page.faltando_texto) : '',
      };
      data.condition = json(cond);
      const obs = clean(page.observacoes_manuscritas);
      data.note = `Condições lidas por IA do documento escaneado.${obs ? ` Anotação: ${obs}` : ''}`;

      // a data escrita à mão só vale se não for anterior à entrega nem posterior ao escaneamento
      const parent = t.parentId ? await prisma.responsibilityTerm.findUnique({ where: { id: t.parentId }, select: { eventDate: true } }) : null;
      const d = asDate(page.data_devolucao);
      const ok = d && d.getTime() <= t.eventDate.getTime() + DAY && (!parent || d.getTime() >= parent.eventDate.getTime() - DAY);
      review = review.filter((r) => !r.startsWith('Data (data do arquivo)'));
      if (ok) {
        data.eventDate = d; data.signedAt = d;
        review.push(`Data lida do papel por IA (${d!.toLocaleDateString('pt-BR', { timeZone: 'UTC' })}); dígitos manuscritos podem ser confundidos — conferir`);
        legacy.approxDate = false;
      } else {
        if (page.data_devolucao) out.dateRejected.push(`${res.name}: IA leu ${page.data_devolucao}, incoerente com o arquivo — mantida a data do arquivo`);
        review.push('Data = data do arquivo (a leitura da data manuscrita não foi confiável)');
      }
      review.push('Equipamentos deduzidos a partir do termo de entrega', IA_FLAG);
      events.push({ at: stamp.at, by: 'Leitura por IA', text: `Condições lidas do PDF escaneado: ${[cond.perfeito && 'perfeito estado', cond.defeito && `defeito (${cond.defeitoTexto || 's/ texto'})`, cond.faltando && `faltando (${cond.faltandoTexto || 's/ texto'})`].filter(Boolean).join('; ') || 'nada marcado'}` });
      out.returns++;
    } else {
      const eq = res.pages.flatMap((p) => p.equipamentos ?? []).filter((e) => clean(e.equipamento) || clean(e.modelo) || clean(e.numero_serie));
      if (!eq.length || (t.items as unknown[]).length) { out.skipped++; continue; }
      const seen = new Set<string>();
      const items: TermItem[] = eq.map((e) => ({
        itemId: link(clean(e.numero_serie), { equipamento: clean(e.equipamento), modelo: clean(e.modelo) }), equipamento: clean(e.equipamento), marca: clean(e.marca), modelo: clean(e.modelo),
        serie: clean(e.numero_serie), outros: clean(e.outros), obs: clean(e.observacoes),
      })).filter((i) => { const k = `${norm(i.equipamento)}|${norm(i.serie)}|${norm(i.modelo)}`; if (seen.has(k)) return false; seen.add(k); return true; });
      data.items = json(items);
      const d = res.pages.map((p) => asDate(p.data_entrega)).find(Boolean);
      if (d && d.getTime() <= Date.now()) { data.eventDate = d; data.signedAt = d; legacy.approxDate = false; }
      const emp = t.employee as { position?: string; department?: string };
      const nm = res.pages.find((p) => p.funcao || p.setor);
      if (nm && (!emp.position || !emp.department)) data.employee = json({ ...(t.employee as object), position: emp.position || clean(nm.funcao), department: emp.department || clean(nm.setor) });
      review = review.filter((r) => !r.startsWith('Só existe o PDF'));
      review.push(IA_FLAG);
      events.push({ at: stamp.at, by: 'Leitura por IA', text: `${items.length} equipamento(s) lido(s) do PDF escaneado${d ? ` · data ${d.toLocaleDateString('pt-BR', { timeZone: 'UTC' })}` : ''}` });
      out.deliveries++;
    }

    await prisma.responsibilityTerm.update({
      where: { id },
      data: { ...data, signedMeta: json({ ...(t.signedMeta as object), legacy: { ...legacy, review, ocr: stamp } }), events: json(events) },
    });
  }
  return out;
}
