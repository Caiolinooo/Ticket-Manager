'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { HOLD_TONE, api, fmtDate, legacyOf, type ItemStatus, type Term } from './types';

const field = 'w-full rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-sm text-slate-100 outline-none focus:border-[var(--acc)]';

export interface ReturnChoice { parentId: string; parentItems: number[] }

/** Escolha do termo de entrega (novo ou antigo importado) e dos equipamentos que estão sendo devolvidos. */
export function ReturnPicker({ terms, preset, initialQuery, onChange }: { terms: Term[]; preset?: Term | null; initialQuery?: string; onChange: (c: ReturnChoice | null) => void }) {
  const [q, setQ] = useState(initialQuery ?? '');
  const [parent, setParent] = useState<Term | null>(preset ?? null);
  const [statuses, setStatuses] = useState<Array<ItemStatus | null>>([]);
  const [picked, setPicked] = useState<number[]>([]);

  const deliveries = useMemo(() => {
    const t = q.trim().toLowerCase();
    return terms.filter((x) => x.kind === 'DELIVERY' && x.status === 'SIGNED' && x.items.length
      && (!t || `${x.employee.name} ${x.items.map((i) => `${i.serie} ${i.equipamento} ${i.modelo}`).join(' ')}`.toLowerCase().includes(t))).slice(0, 8);
  }, [terms, q]);

  useEffect(() => {
    if (!parent) return;
    let alive = true;
    api(`/api/terms/trace?termId=${parent.id}`).then((r) => {
      if (!alive) return;
      const st: Array<ItemStatus | null> = r.statuses;
      setStatuses(st);
      setPicked(parent.items.map((_, n) => n).filter((n) => st[n]?.state !== 'RETURNED'));
    }).catch(() => { if (alive) setPicked(parent.items.map((_, n) => n)); });
    return () => { alive = false; };
  }, [parent]);

  useEffect(() => { onChange(parent && picked.length ? { parentId: parent.id, parentItems: picked } : null); }, [parent, picked, onChange]);

  const toggle = (n: number) => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));

  return (
    <div className="space-y-3">
      {!preset && (
        <label className="block text-xs text-slate-400">Termo de entrega de origem
          <input value={q} onChange={(e) => { setQ(e.target.value); setParent(null); setStatuses([]); setPicked([]); }} placeholder="Nome do funcionário ou número de série" className={`${field} mt-1`} />
        </label>
      )}
      {!preset && !parent && (
        <ul className="max-h-56 overflow-y-auto rounded-lg border border-[#243049] bg-[#0f1627]">
          {deliveries.map((d) => (
            <li key={d.id}><button type="button" onClick={() => { setParent(d); setQ(d.employee.name); }} className="block w-full px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5">
              {d.employee.name} <span className="text-xs text-slate-500">· {fmtDate(d.eventDate)} · {d.items.length} equipamento(s){legacyOf(d) ? ' · termo antigo' : ''}</span>
              <span className="block truncate text-xs text-slate-500">{d.items.map((i) => `${i.equipamento} ${i.serie}`.trim()).join(' · ')}</span>
            </button></li>
          ))}
          {!deliveries.length && <li className="px-3 py-2 text-xs text-slate-500">Nenhum termo de entrega assinado encontrado.</li>}
        </ul>
      )}
      {parent && (
        <section>
          <p className="mb-1.5 text-sm text-slate-200"><b>{parent.employee.name}</b> <span className="text-xs text-slate-500">· entrega de {fmtDate(parent.eventDate)}{legacyOf(parent) ? ' · termo antigo (papel)' : ''}</span></p>
          <ul className="space-y-1.5">
            {parent.items.map((it, n) => {
              const st = statuses[n];
              const returned = st?.state === 'RETURNED';
              return (
                <li key={n}>
                  <label className={`flex items-start gap-2 rounded-lg border border-[#243049] bg-[#131b2e] p-2 text-sm ${returned ? 'opacity-50' : 'text-slate-300'}`}>
                    <input type="checkbox" disabled={returned} checked={picked.includes(n)} onChange={() => toggle(n)} className="mt-1 accent-[var(--acc)]" />
                    <span className="min-w-0">
                      {it.equipamento} {[it.marca, it.modelo].filter(Boolean).join(' ')} <span className="text-xs text-slate-500">· {it.serie || 's/ série'}</span>
                      {st && <span className="mt-0.5 block text-xs" style={{ color: HOLD_TONE[st.state] }}>{st.label} <span className="text-slate-500">— {st.detail}</span></span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
