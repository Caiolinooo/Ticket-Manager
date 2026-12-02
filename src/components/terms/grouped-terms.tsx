'use client';

import React, { useMemo } from 'react';
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { compareTerms } from '@/lib/terms/order';
import { PersonBadge } from './person-badge';
import { KIND_LABEL, STATUS, legacyOf, type Term } from './types';

const when = (t: Term) => new Date(t.signedAt ?? t.eventDate).getTime();
const day = (t: Term) => new Date(t.signedAt ?? t.eventDate).toLocaleDateString('pt-BR');

/** Histórico por funcionário: entregas e devoluções em ordem cronológica (data da assinatura). */
export function GroupedTerms({ terms, onOpen }: { terms: Term[]; onOpen: (id: string) => void }) {
  const groups = useMemo(() => {
    const by = new Map<string, Term[]>();
    for (const t of terms) by.set(t.portalUserId, [...(by.get(t.portalUserId) ?? []), t]);
    return [...by.values()]
      .map((list) => {
        const sorted = [...list].sort((a, b) => compareTerms({ id: a.id, kind: a.kind, parentId: a.parentId, when: when(a) }, { id: b.id, kind: b.kind, parentId: b.parentId, when: when(b) }));
        const returned = new Set(sorted.filter((t) => t.kind === 'RETURN' && t.status !== 'CANCELED').map((t) => t.parentId));
        const open = sorted.filter((t) => t.kind === 'DELIVERY' && t.status === 'SIGNED' && !returned.has(t.id)).length;
        return { id: sorted[0].portalUserId, name: sorted[sorted.length - 1].employee.name, person: sorted[0].person, list: sorted, open };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [terms]);

  const parentDate = (t: Term) => terms.find((x) => x.id === t.parentId);

  return (
    <ul className="space-y-4">
      {groups.map((g) => (
        <li key={g.id} className="rounded-2xl border border-[#243049] bg-[#131b2e] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex flex-wrap items-center gap-2 font-semibold text-slate-100">{g.name}<PersonBadge person={g.person} /></h3>
            <p className="text-xs text-slate-500">
              {g.list.filter((t) => t.kind === 'DELIVERY').length} entrega(s) · {g.list.filter((t) => t.kind === 'RETURN').length} devolução(ões)
              {g.open > 0 && <span className={`ml-2 rounded-full border px-2 py-0.5 ${g.person && g.person.state !== 'ACTIVE' ? 'border-rose-400/50 text-rose-300' : 'border-emerald-400/40 text-emerald-300'}`}>{g.open} entrega(s) sem devolução</span>}
            </p>
          </div>
          <ol className="space-y-1 border-l border-[#243049] pl-4">
            {g.list.map((t) => {
              const st = STATUS[t.status];
              const ret = t.kind === 'RETURN';
              const p = ret ? parentDate(t) : null;
              return (
                <li key={t.id} className="relative">
                  <span className={`absolute -left-[22px] top-2.5 flex h-3 w-3 items-center justify-center rounded-full ${ret ? 'bg-slate-500' : 'bg-[var(--acc)]'}`} />
                  <button type="button" onClick={() => onOpen(t.id)} className="block w-full rounded-lg px-2 py-1.5 text-left transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--acc)]">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      <span className="w-20 shrink-0 text-xs text-slate-500">{day(t)}</span>
                      <span className="inline-flex items-center gap-1 font-medium text-slate-200">
                        {ret ? <ArrowUpFromLine className="h-3.5 w-3.5 text-slate-400" /> : <ArrowDownToLine className="h-3.5 w-3.5 text-[var(--acc)]" />}{KIND_LABEL[t.kind]}
                      </span>
                      <span className="rounded-full border px-2 py-0.5 text-[11px]" style={{ color: st.tone, borderColor: `${st.tone}55`, background: `${st.tone}1a` }}>{st.label}</span>
                      {legacyOf(t) && <span className="rounded border border-violet-400/40 px-1.5 text-[11px] text-violet-300">antigo · papel</span>}
                      {!!legacyOf(t)?.review.length && <span className="inline-flex items-center gap-1 text-[11px] text-amber-300"><AlertTriangle className="h-3 w-3" /> conferir</span>}
                      {ret && p && <span className="text-[11px] text-slate-500">da entrega de {day(p)}</span>}
                    </span>
                    <span className="mt-0.5 block truncate pl-[88px] text-xs text-slate-400">{t.items.map((i) => `${i.equipamento} ${i.modelo}${i.serie ? ` · ${i.serie}` : ''}`.trim()).join('  |  ') || 'Nenhum equipamento identificado — ver o PDF escaneado'}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ul>
  );
}
