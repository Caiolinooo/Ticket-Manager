'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { KIND_LABEL, api, fmtDate } from './types';

interface Summary {
  words: number; deliveryPdfs: number; returnPdfs: number; deliveries: number; returns: number; alreadyImported: number;
  withScan: number; withoutScan: number; orphanScans: number; people: number; peopleNotInPortal: string[]; items: number; itemsLinked: number; toReview: number;
}
interface Row { key: string; kind: 'DELIVERY' | 'RETURN'; name: string; inPortal: boolean; date: string; approxDate: boolean; items: number; linked: number; word: string | null; pdf: string | null; review: string[]; existing: boolean }

export function LegacyDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [onlyReview, setOnlyReview] = useState(false);

  useEffect(() => {
    api('/api/terms/legacy').then((r) => { setSummary(r.summary); setRows(r.rows); }).catch((e) => setError(e.message));
  }, []);

  const pending = rows.filter((r) => !r.existing).length;
  const shown = useMemo(() => rows.filter((r) => !onlyReview || (r.review.length && !r.existing)), [rows, onlyReview]);

  const run = async () => {
    setBusy(true); setError('');
    try { const r = await api('/api/terms/legacy', { method: 'POST', body: '{}' }); setDone(r.result.created); onImported(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const stat = (n: number | string, l: string) => <div className="rounded-lg border border-[#243049] bg-[#131b2e] px-3 py-2"><p className="text-lg font-semibold text-slate-100">{n}</p><p className="text-[11px] text-slate-500">{l}</p></div>;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label="Importar termos antigos" onClick={(e) => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-2xl border border-[#243049] bg-[#0c1220] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#243049] p-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-100">Importar termos antigos</h3>
            <p className="text-xs text-slate-500">Lê os Words e PDFs da pasta de rede e cria o histórico. Nada é alterado nos arquivos.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
          {!summary && !error && <p className="py-10 text-center text-sm text-slate-500">Lendo os arquivos da pasta de rede… (pode levar alguns segundos)</p>}

          {summary && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {stat(summary.deliveries, 'entregas (Word + PDF)')}{stat(summary.returns, 'devoluções (PDF manuscrito)')}
                {stat(summary.people, 'pessoas')}{stat(`${summary.itemsLinked}/${summary.items}`, 'equipamentos achados no estoque')}
              </div>
              <ul className="space-y-1 text-xs text-slate-400">
                <li><b className="text-slate-200">{summary.withScan}</b> entregas com Word e PDF escaneado · <b className="text-slate-200">{summary.withoutScan}</b> só com Word (sem PDF assinado na pasta) · <b className="text-slate-200">{summary.orphanScans}</b> só com PDF (sem dados para ler)</li>
                <li>Cada termo entra como <b className="text-slate-200">assinado em papel</b>; o PDF escaneado fica anexado. Devoluções usam a data do arquivo e itens deduzidos, por isso vêm marcadas para conferência.</li>
                {!!summary.alreadyImported && <li><CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-400" />{summary.alreadyImported} já importados antes (não serão repetidos).</li>}
              </ul>
              {!!summary.peopleNotInPortal.length && (
                <details className="rounded-lg border border-[#243049] p-3 text-xs text-slate-400">
                  <summary className="cursor-pointer text-slate-300">{summary.peopleNotInPortal.length} pessoas não estão mais (ou com outro nome) no Portal — ficam pelo nome</summary>
                  <p className="mt-2">{summary.peopleNotInPortal.join(' · ')}</p>
                </details>
              )}

              <div>
                <label className="mb-2 flex items-center gap-2 text-xs text-slate-400"><input type="checkbox" checked={onlyReview} onChange={(e) => setOnlyReview(e.target.checked)} className="accent-[var(--acc)]" /> Mostrar só os que precisam de conferência ({summary.toReview})</label>
                <ul className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-[#243049] p-2">
                  {shown.map((r) => (
                    <li key={r.key} className="rounded-lg px-2 py-1.5 text-xs hover:bg-white/5">
                      <span className="text-slate-500">{fmtDate(r.date)}{r.approxDate ? '~' : ''}</span> <b className="text-slate-200">{KIND_LABEL[r.kind]}</b> <span className="text-slate-300">{r.name}</span>
                      <span className="text-slate-500"> · {r.items} equip. ({r.linked} no estoque) · {r.word ? 'Word' : ''}{r.word && r.pdf ? ' + ' : ''}{r.pdf ? 'PDF' : ''}{r.existing ? ' · já importado' : ''}</span>
                      {!r.existing && r.review.length > 0 && <span className="mt-0.5 flex items-start gap-1 text-amber-300"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{r.review[0]}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
          {done !== null && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">{done} termos importados. Consulte o histórico em “Rastrear”.</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-[#243049] p-4">
          <button type="button" onClick={onClose} className="rounded-lg border border-[#243049] px-4 py-2 text-sm text-slate-300 hover:bg-white/5">{done !== null ? 'Fechar' : 'Cancelar'}</button>
          {done === null && <button type="button" disabled={busy || !summary || !pending} onClick={run} className="rounded-lg bg-[var(--acc)] px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-40">{busy ? 'Importando…' : `Importar ${pending} termos`}</button>}
        </div>
      </div>
    </div>
  );
}
