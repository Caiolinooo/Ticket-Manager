'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, FileSignature, PenLine } from 'lucide-react';
import { SignDialog } from './sign-dialog';
import { KIND_LABEL, api, fmt, legacyOf, type Term } from './types';

/** Área do funcionário: termos liberados para assinatura e os já assinados. */
export function MyTerms() {
  const [terms, setTerms] = useState<Term[]>([]);
  const [portalSignature, setPortalSignature] = useState(false);
  const [signing, setSigning] = useState<Term | null>(null);

  const load = useCallback(async () => {
    try { const r = await api('/api/terms?mine=1'); setTerms(r.terms); setPortalSignature(!!r.portalSignature); } catch { /* sem termos ou sem cadastro no Portal */ }
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const pending = terms.filter((t) => t.status === 'PENDING');
  const signed = terms.filter((t) => t.status === 'SIGNED');
  if (!pending.length && !signed.length) return null;

  return (
    <section aria-label="Meus termos de responsabilidade" className="mb-6 rounded-2xl border border-[#243049] bg-[#131b2e] p-4" style={{ '--acc': '#22d3ee' } as React.CSSProperties}>
      <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-slate-100"><FileSignature className="h-5 w-5 text-[var(--acc)]" /> Termos de responsabilidade</h2>
      {pending.length > 1 && <p className="mb-2 text-xs text-slate-400">Você tem {pending.length} termos aguardando. Ao clicar em <b className="text-slate-200">Assinar</b>, todos vêm marcados e são assinados de uma vez.</p>}
      {!!pending.length && (
        <ul className="space-y-2">
          {pending.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="min-w-0 text-sm">
                <p className="font-medium text-slate-100">Termo de {KIND_LABEL[t.kind].toLowerCase()} aguardando sua assinatura</p>
                <p className="truncate text-xs text-slate-400">{t.items.map((i) => `${i.equipamento} ${i.modelo}`.trim()).join(' · ')}</p>
              </div>
              <div className="flex gap-2">
                <a href={`/api/terms/${t.id}/file?format=pdf&signature=0`} className="inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-3 py-1.5 text-xs text-slate-200 hover:bg-white/5"><Download className="h-3.5 w-3.5" /> Ler termo (PDF)</a>
                <button type="button" onClick={() => setSigning(t)} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--acc)] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:brightness-110"><PenLine className="h-3.5 w-3.5" /> Assinar</button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!!signed.length && (
        <ul className={`space-y-1.5 text-sm ${pending.length ? 'mt-3' : ''}`}>
          {signed.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 text-slate-300">
              <span className="flex min-w-0 items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" /><span className="truncate">{KIND_LABEL[t.kind]} · {t.items.map((i) => i.equipamento).join(', ')} · {legacyOf(t) ? 'em papel' : 'assinado'} {t.signedAt ? (legacyOf(t) ? new Date(t.signedAt).toLocaleDateString('pt-BR') : fmt(t.signedAt)) : ''}</span></span>
              {(!legacyOf(t) || legacyOf(t)?.pdf) && <a href={`/api/terms/${t.id}/file?format=pdf&signature=1`} className="inline-flex items-center gap-1 text-xs text-[var(--acc)] hover:underline"><Download className="h-3.5 w-3.5" /> {legacyOf(t) ? 'PDF escaneado' : 'PDF assinado'}</a>}
            </li>
          ))}
        </ul>
      )}
      {signing && <SignDialog term={signing} others={pending.filter((t) => t.id !== signing.id)} owner portalSignature={portalSignature} onClose={() => setSigning(null)} onSigned={() => { setSigning(null); void load(); }} />}
    </section>
  );
}
