'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, FilePlus2, FileSignature, Send, Undo2, UserPlus, X } from 'lucide-react';
import { NewTermDialog, type NewTermStart } from './new-term-dialog';
import { SignDialog } from './sign-dialog';
import { TermDrawer } from './term-drawer';
import { STATUS, api, fmtDate, type Term } from './types';

/** O que a mudança de responsável no estoque fez nos termos (ver `TermEffect` em lib/terms/service.ts). */
export interface TermEffect {
  itemId: string;
  termIds: string[];
  coveredBy: string | null;
  unresolved: { label: string; candidates: Array<{ id: string; name: string }> } | null;
  releasedWithoutTerm: string | null;
}

/** Vale abrir a sugestão? (só "já coberto por termo assinado" não precisa) */
export const needsPrompt = (e: TermEffect | null | undefined): e is TermEffect => !!e && (e.termIds.length > 0 || !!e.unresolved || !!e.releasedWithoutTerm);

const card = 'rounded-xl border border-[#243049] bg-[#131b2e] p-3';
const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50';

/**
 * Depois de dar entrada/baixa de um equipamento no estoque: mostra o termo preparado (entrega para quem recebeu,
 * devolução para quem devolveu) e leva direto a liberar ou coletar a assinatura — sem trocar de aba.
 */
export function TermPrompt({ effect, itemLabel, serial, admin, onClose }: { effect: TermEffect; itemLabel: string; serial: string; admin: boolean; onClose: () => void }) {
  const [terms, setTerms] = useState<Term[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [signing, setSigning] = useState<{ term: Term; others: Term[] } | null>(null);
  const [creating, setCreating] = useState<NewTermStart | null>(null);
  const [extra, setExtra] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setTerms((await api('/api/terms')).terms); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const replace = (t: Term) => setTerms((l) => (l.some((x) => x.id === t.id) ? l.map((x) => (x.id === t.id ? t : x)) : [t, ...l]));
  const ids = [...effect.termIds, ...extra];
  const touched = ids.map((id) => terms.find((t) => t.id === id)).filter((t): t is Term => !!t && t.status !== 'CANCELED');
  const covered = effect.coveredBy ? terms.find((t) => t.id === effect.coveredBy) : undefined;
  const openOf = (t: Term) => terms.filter((x) => x.id !== t.id && x.portalUserId === t.portalUserId && (x.status === 'DRAFT' || x.status === 'PENDING'));
  const open = terms.find((t) => t.id === openId);

  const release = async (t: Term) => {
    setBusy(true); setError('');
    try {
      const res = await api(`/api/terms/${t.id}`, { method: 'PATCH', body: JSON.stringify({ release: true, releaseAll: true }) });
      [res.term, ...(res.others ?? [])].forEach(replace);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  /** Pessoa sugerida para um nome que a planilha não reconheceu: grava o vínculo (vale para as próximas vezes) e prepara a entrega. */
  const linkAndCreate = async (personId: string) => {
    if (!effect.unresolved) return;
    setBusy(true); setError('');
    try {
      await api('/api/terms/links', { method: 'PUT', body: JSON.stringify({ label: effect.unresolved.label, portalUserId: personId }) });
      const res = await api('/api/terms', { method: 'POST', body: JSON.stringify({ kind: 'DELIVERY', personId, itemIds: [effect.itemId] }) });
      replace(res.term); setExtra((x) => [...x, res.term.id]);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
        <div role="dialog" aria-label="Termo de responsabilidade" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#243049] bg-[#0c1220] p-5 shadow-2xl" style={{ '--acc': '#22d3ee' } as React.CSSProperties}>
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100"><FileSignature className="h-5 w-5 text-[var(--acc)]" /> Termo de responsabilidade</h3>
              <p className="truncate text-xs text-slate-400">{itemLabel}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
          </div>

          {loading ? <p className="py-6 text-center text-sm text-slate-400">Carregando termos…</p> : (
            <div className="space-y-2.5">
              {touched.map((t) => {
                const st = STATUS[t.status];
                return (
                  <div key={t.id} className={card}>
                    <p className="text-sm text-slate-200">
                      <b>{t.kind === 'RETURN' ? 'Devolução' : 'Entrega'}</b> de <b>{t.employee.name}</b>
                      <span className="ml-2 rounded-full border px-2 py-0.5 text-[11px]" style={{ color: st.tone, borderColor: `${st.tone}55` }}>{st.label}</span>
                    </p>
                    <p className="mt-1 text-xs text-slate-400">{t.items.map((i) => `${i.equipamento} ${i.modelo}`.trim()).join(' · ')}</p>
                    <p className="mt-1 text-xs text-slate-500">{t.kind === 'RETURN' ? 'Quem devolveu precisa assinar a devolução.' : 'Quem recebeu precisa assinar a entrega.'} Ao assinar, a planilha é atualizada sozinha.</p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button type="button" disabled={busy} onClick={() => setOpenId(t.id)} className={`${btn} bg-[var(--acc)] font-semibold text-slate-950 hover:brightness-110`}><FileSignature className="h-3.5 w-3.5" /> Abrir e coletar assinatura</button>
                      {t.status === 'DRAFT' && <button type="button" disabled={busy} onClick={() => void release(t)} className={`${btn} border border-amber-500/40 text-amber-300 hover:bg-amber-500/10`}><Send className="h-3.5 w-3.5" /> Liberar para o funcionário assinar</button>}
                    </div>
                  </div>
                );
              })}

              {covered && (
                <p className={`${card} flex items-start gap-2 text-sm text-slate-300`}><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{covered.employee.name} já tem termo de entrega {covered.status === 'SIGNED' ? `assinado em ${fmtDate(covered.signedAt ?? covered.eventDate)}` : 'em aberto'} com este equipamento.</span></p>
              )}

              {effect.unresolved && !extra.length && (
                <div className={`${card} border-amber-500/30`}>
                  <p className="text-sm text-amber-200">“{effect.unresolved.label}” não foi reconhecido no Portal, então o termo de entrega não foi preparado.</p>
                  {!!effect.unresolved.candidates.length && <p className="mt-2 text-xs text-slate-400">É uma destas pessoas? O vínculo fica salvo para as próximas vezes.</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {effect.unresolved.candidates.map((c) => (
                      <button key={c.id} type="button" disabled={busy} onClick={() => void linkAndCreate(c.id)} className={`${btn} border border-[#2b3957] text-slate-200 hover:bg-white/5`}><UserPlus className="h-3.5 w-3.5" /> {c.name}</button>
                    ))}
                    <button type="button" disabled={busy} onClick={() => setCreating({ kind: 'DELIVERY', query: effect.unresolved!.label.replace(/[._]+/g, ' '), itemIds: [effect.itemId] })} className={`${btn} border border-[#2b3957] text-slate-300 hover:bg-white/5`}><FilePlus2 className="h-3.5 w-3.5" /> Escolher a pessoa e criar o termo</button>
                  </div>
                </div>
              )}

              {effect.releasedWithoutTerm && !touched.some((t) => t.kind === 'RETURN') && (
                <div className={card}>
                  <p className="text-sm text-slate-300">{effect.releasedWithoutTerm} não tem termo de entrega assinado com este equipamento no sistema, então não há devolução preparada.</p>
                  <p className="mt-1 text-xs text-slate-500">Se a entrega foi assinada em papel com outro número de série, registre a devolução escolhendo o termo.</p>
                  <button type="button" disabled={busy} onClick={() => setCreating({ kind: 'RETURN', query: effect.releasedWithoutTerm! })} className={`${btn} mt-2 border border-[var(--acc)]/50 text-[var(--acc)] hover:bg-[var(--acc)]/10`}><Undo2 className="h-3.5 w-3.5" /> Registrar devolução</button>
                </div>
              )}

              {!touched.length && !covered && !effect.unresolved && !effect.releasedWithoutTerm && <p className="py-4 text-center text-sm text-slate-400">Nenhum termo pendente para esta alteração.</p>}
              {serial && <p className="text-[11px] text-slate-500">Equipamento: {serial}</p>}
            </div>
          )}

          {error && <p role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
          <div className="mt-4 flex justify-end">
            <button type="button" onClick={onClose} className="rounded-lg border border-[#243049] px-4 py-2 text-sm text-slate-300 hover:bg-white/5">{touched.some((t) => t.status !== 'SIGNED') ? 'Depois (fica na aba Termos)' : 'Fechar'}</button>
          </div>
        </div>
      </div>

      {open && <div style={{ '--acc': '#22d3ee' } as React.CSSProperties}><TermDrawer key={`${open.id}:${open.events.length}:${open.status}`} term={open} admin={admin} related={terms} onClose={() => setOpenId(null)} onChanged={replace} onOpen={setOpenId}
        onSign={(t, together) => setSigning({ term: t, others: together ? openOf(t) : [] })} onReturn={(t) => { setOpenId(null); setCreating({ kind: 'RETURN', query: t.employee.name }); }} /></div>}
      {signing && <div style={{ '--acc': '#22d3ee' } as React.CSSProperties}><SignDialog term={signing.term} others={signing.others} owner={false} portalSignature={false} onClose={() => setSigning(null)}
        onSigned={(_t, all) => { all.forEach(replace); setSigning(null); setOpenId(null); void load(); }} /></div>}
      {creating && <div style={{ '--acc': '#22d3ee' } as React.CSSProperties}><NewTermDialog terms={terms} start={creating} onClose={() => setCreating(null)}
        onCreated={(t) => { replace(t); setExtra((x) => [...x, t.id]); setCreating(null); setOpenId(t.id); }} /></div>}
    </>
  );
}
