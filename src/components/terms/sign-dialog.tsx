'use client';

import React, { useState } from 'react';
import { PenLine, ShieldCheck, X } from 'lucide-react';
import { SignaturePad } from './signature-pad';
import { KIND_LABEL, api, type Term } from './types';

/**
 * `owner` = o próprio funcionário está assinando (pode usar a assinatura do Portal).
 * Caso contrário o TI coleta a assinatura do funcionário neste dispositivo.
 * `others` = outros termos em aberto da mesma pessoa: vêm marcados e são assinados juntos, com uma assinatura só.
 */
export function SignDialog({ term, others = [], owner, portalSignature, onClose, onSigned }: {
  term: Term; others?: Term[]; owner: boolean; portalSignature: boolean; onClose: () => void; onSigned: (t: Term, all: Term[]) => void;
}) {
  const [also, setAlso] = useState<string[]>(others.map((t) => t.id));
  const group = [term, ...others.filter((t) => also.includes(t.id))];
  const many = group.length > 1;
  const itemCount = group.reduce((n, t) => n + t.items.length, 0);
  const [mode, setMode] = useState<'portal' | 'draw'>(owner && portalSignature ? 'portal' : 'draw');
  const [png, setPng] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [savePortal, setSavePortal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ready = agree && (mode === 'portal' || !!png);
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const res = await api(`/api/terms/${term.id}/sign`, { method: 'POST', body: JSON.stringify({ mode, png, also: many ? also : [], saveToPortal: owner && !portalSignature && mode === 'draw' && savePortal }) });
      onSigned(res.term, res.terms ?? [res.term]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label="Assinar termo" onClick={(e) => e.stopPropagation()} className="max-h-[95vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[#243049] bg-[#0c1220] p-5 shadow-2xl sm:rounded-2xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-100"><PenLine className="h-5 w-5 text-[var(--acc)]" /> {many ? `Assinar ${group.length} termos de uma vez` : `Assinar termo de ${KIND_LABEL[term.kind].toLowerCase()}`}</h3>
            <p className="text-sm text-slate-400">{term.employee.name} · {itemCount} equipamento{itemCount > 1 ? 's' : ''}{many ? ' · uma assinatura só' : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1 text-slate-400 hover:bg-white/5"><X className="h-5 w-5" /></button>
        </div>

        <div className="mb-4 space-y-2">
          {[term, ...others].map((t) => {
            const on = t.id === term.id || also.includes(t.id);
            return (
              <section key={t.id} className={`rounded-xl border border-[#243049] bg-[#0f1627] p-3 text-sm text-slate-300 transition ${on ? '' : 'opacity-50'}`}>
                {others.length > 0 && (
                  <label className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <input type="checkbox" checked={on} disabled={t.id === term.id} onChange={() => setAlso((a) => (a.includes(t.id) ? a.filter((x) => x !== t.id) : [...a, t.id]))} className="accent-[var(--acc)]" />
                    {KIND_LABEL[t.kind]}{t.id === term.id ? ' · este termo' : ''}
                  </label>
                )}
                <ul className="space-y-1">
                  {t.items.map((i, n) => <li key={n}><b className="text-slate-100">{i.equipamento}</b> {[i.marca, i.modelo].filter(Boolean).join(' ')} {i.serie && <span className="font-mono text-xs text-slate-500">· {i.serie}</span>}</li>)}
                </ul>
              </section>
            );
          })}
          {others.length > 0 && <p className="text-xs text-slate-500">Os termos marcados são assinados juntos. Desmarque para assinar só este.</p>}
        </div>

        {owner && portalSignature && (
          <div className="mb-3 flex gap-2 text-sm">
            {([['portal', 'Minha assinatura do Portal'], ['draw', 'Desenhar agora']] as const).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}
                className={`flex-1 rounded-lg border px-3 py-1.5 transition ${mode === k ? 'border-[var(--acc)] bg-[color-mix(in_srgb,var(--acc)_16%,transparent)] text-slate-50' : 'border-[#243049] text-slate-400 hover:text-slate-200'}`}>{l}</button>
            ))}
          </div>
        )}

        {mode === 'draw' ? <SignaturePad onChange={setPng} /> : (
          <p className="rounded-xl border border-[#243049] bg-[#0f1627] p-3 text-sm text-slate-300"><ShieldCheck className="mr-1.5 inline h-4 w-4 text-emerald-400" />Vamos usar a assinatura que você cadastrou no Portal.</p>
        )}
        {owner && !portalSignature && mode === 'draw' && (
          <label className="mt-2 flex items-start gap-2 text-xs text-slate-400"><input type="checkbox" checked={savePortal} onChange={(e) => setSavePortal(e.target.checked)} className="mt-0.5 accent-[var(--acc)]" />
            <span>Salvar também como <b className="text-slate-300">minha assinatura no Portal</b>, para usar em outros documentos (só vale se eu ainda não tiver uma cadastrada).</span></label>
        )}
        {!owner && <p className="mt-2 text-xs text-amber-300">O funcionário assina na tela deste dispositivo. Fica registrado que a coleta foi feita pelo TI.</p>}

        <label className="mt-4 flex items-start gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-1 accent-[var(--acc)]" />
          <span>{owner ? 'Li o termo e concordo com as condições de uso e devolução dos equipamentos acima.' : 'O funcionário leu o termo e concorda com as condições de uso e devolução dos equipamentos acima.'}</span>
        </label>
        {error && <p role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
        <p className="mt-3 text-xs text-slate-500">Registramos data, hora, IP e um código de verificação junto com a assinatura.</p>

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-[#243049] px-4 py-2 text-sm text-slate-300 hover:bg-white/5">Cancelar</button>
          <button type="button" disabled={!ready || busy} onClick={submit} className="rounded-lg bg-[var(--acc)] px-4 py-2 text-sm font-semibold text-slate-950 transition hover:brightness-110 disabled:opacity-40">{busy ? 'Assinando…' : many ? `Assinar os ${group.length} termos` : 'Assinar termo'}</button>
        </div>
      </div>
    </div>
  );
}
