'use client';

import React, { useEffect, useState } from 'react';
import { ArrowRight, Boxes, Search, User, X } from 'lucide-react';
import { HOLD_TONE, KIND_LABEL, api, fmtDate, type ItemStatus } from './types';

interface TItem { equipamento: string; marca: string; modelo: string; serie: string; status: ItemStatus | null }
interface TTerm { id: string; kind: 'DELIVERY' | 'RETURN'; status: string; legacy: boolean; signedVia: string | null; date: string; personId: string; personName: string; review: string[]; items: TItem[] }
interface PersonTrace { personId: string; name: string; inPortal: boolean; active: boolean | null; terms: TTerm[]; current: Array<{ id: string; label: string; covered: boolean }> }
interface EquipTrace { key: string; label: string; holder: string; inStock: boolean; terms: TTerm[]; moves: Array<{ at: string; by: string; from: string; to: string; source: string }> }
interface Gap { id: string; label: string; holder: string; personId: string; personName: string }

const field = 'w-full rounded-lg border border-[#243049] bg-[#0f1627] py-2 pl-9 pr-3 text-sm text-slate-100 outline-none focus:border-[var(--acc)]';
const itemText = (i: TItem) => `${i.equipamento} ${[i.marca, i.modelo].filter(Boolean).join(' ')}${i.serie ? ` · ${i.serie}` : ''}`.trim();

function Line({ t, who, onOpen }: { t: TTerm; who: boolean; onOpen: (id: string) => void }) {
  const ret = t.kind === 'RETURN';
  return (
    <li className="relative">
      <span className={`absolute -left-[21px] top-1.5 h-2 w-2 rounded-full ${ret ? 'bg-slate-400' : 'bg-[var(--acc)]'}`} />
      <button type="button" onClick={() => onOpen(t.id)} className="block w-full rounded-lg px-2 py-1 text-left transition hover:bg-white/5">
        <span className="text-xs text-slate-500">{fmtDate(t.date)}</span>{' '}
        <b className="text-sm text-slate-200">{KIND_LABEL[t.kind]}</b>
        {who && <span className="text-sm text-slate-300"> · {t.personName}</span>}
        {t.legacy && <span className="ml-1.5 rounded border border-violet-400/40 px-1 text-[10px] text-violet-300">antigo</span>}
        {t.review.length > 0 && <span className="ml-1.5 rounded border border-amber-400/40 px-1 text-[10px] text-amber-300">conferir</span>}
        <span className="block text-xs text-slate-400">{t.items.map((i) => (
          <span key={itemText(i)} className="mr-2 inline-block">{itemText(i)}{i.status && <b className="ml-1 font-medium" style={{ color: HOLD_TONE[i.status.state] }}>({i.status.label.toLowerCase()})</b>}</span>
        ))}</span>
      </button>
    </li>
  );
}

export function TraceDialog({ onClose, onOpenTerm }: { onClose: () => void; onOpenTerm: (id: string) => void }) {
  const [tab, setTab] = useState<'search' | 'gaps'>('search');
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<PersonTrace[]>([]);
  const [equipment, setEquipment] = useState<EquipTrace[]>([]);
  const [gaps, setGaps] = useState<Gap[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => {
      setLoading(true);
      api(`/api/terms/trace?q=${encodeURIComponent(q)}`).then((r) => { setPeople(r.people); setEquipment(r.equipment); setError(''); }).catch((e) => setError(e.message)).finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (tab !== 'gaps' || gaps) return;
    api('/api/terms/trace?gaps=1').then((r) => setGaps(r.gaps)).catch((e) => setError(e.message));
  }, [tab, gaps]);

  const searched = q.trim().length >= 2;
  const byPerson = (gaps ?? []).reduce<Record<string, Gap[]>>((m, g) => { (m[g.personName] ??= []).push(g); return m; }, {});

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label="Rastrear equipamentos e pessoas" onClick={(e) => e.stopPropagation()} className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-2xl border border-[#243049] bg-[#0c1220] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#243049] p-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-100">Rastrear equipamentos e pessoas</h3>
            <p className="text-xs text-slate-500">Cruza todos os termos (inclusive os antigos) com o estoque de hoje.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex gap-1.5 border-b border-[#243049] px-4 pt-3">
          {([['search', 'Buscar'], ['gaps', 'Em uso sem termo']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={`rounded-t-lg border-b-2 px-3 pb-2 text-sm transition ${tab === k ? 'border-[var(--acc)] text-slate-50' : 'border-transparent text-slate-500 hover:text-slate-200'}`}>
              {l}{k === 'gaps' && gaps ? <span className="ml-1.5 rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-slate-950">{gaps.length}</span> : null}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {error && <p role="alert" className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}

          {tab === 'search' && (
            <>
              <div className="relative mb-4">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome da pessoa, número de série, asset, IMEI ou modelo…" className={field} />
              </div>
              {!searched && <p className="py-8 text-center text-sm text-slate-500">Digite ao menos 2 letras. Ex.: <i>Anna</i>, <i>CNGBK03</i>, <i>Latitude 3400</i>.</p>}
              {searched && !loading && !people.length && !equipment.length && <p className="py-8 text-center text-sm text-slate-500">Nada encontrado para “{q}”.</p>}

              {people.map((p) => (
                <section key={p.personId} className="mb-5 rounded-xl border border-[#243049] bg-[#131b2e] p-3">
                  <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100"><User className="h-4 w-4 text-[var(--acc)]" /> {p.name}
                    {!p.inPortal && <span className="rounded border border-[#2b3957] px-1.5 text-[10px] font-normal text-slate-400">fora do Portal</span>}
                    {p.active === false && <span className="rounded border border-[#2b3957] px-1.5 text-[10px] font-normal text-slate-400">inativo</span>}
                  </h4>
                  {!!p.current.length && (
                    <p className="mt-2 text-xs text-slate-400">Hoje com a pessoa (planilha): {p.current.map((c) => <span key={c.id} className={`mr-2 inline-block ${c.covered ? '' : 'text-amber-300'}`}>{c.label}{c.covered ? '' : ' — sem termo'}</span>)}</p>
                  )}
                  <ol className="mt-3 space-y-1 border-l border-[#243049] pl-4">
                    {p.terms.map((t) => <Line key={t.id} t={t} who={false} onOpen={onOpenTerm} />)}
                    {!p.terms.length && <li className="text-xs text-slate-500">Nenhum termo.</li>}
                  </ol>
                </section>
              ))}

              {equipment.map((e) => (
                <section key={e.key} className="mb-5 rounded-xl border border-[#243049] bg-[#131b2e] p-3">
                  <h4 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100"><Boxes className="h-4 w-4 text-[var(--acc)]" /> {e.label}</h4>
                  <p className="mt-1 text-xs text-slate-400">{e.holder ? <>Hoje com <b className="text-slate-200">{e.holder}</b> (planilha)</> : e.inStock ? 'Hoje no estoque, sem usuário' : 'Não consta no estoque atual'}</p>
                  <ol className="mt-3 space-y-1 border-l border-[#243049] pl-4">
                    {e.terms.map((t) => <Line key={t.id} t={t} who onOpen={onOpenTerm} />)}
                    {!e.terms.length && <li className="text-xs text-slate-500">Nenhum termo cita este equipamento.</li>}
                  </ol>
                  {!!e.moves.length && (
                    <div className="mt-3 border-t border-[#243049] pt-2">
                      <p className="mb-1 text-[11px] uppercase tracking-wide text-slate-500">Mudanças de usuário registradas na planilha</p>
                      <ul className="space-y-0.5 text-xs text-slate-400">
                        {e.moves.map((m, i) => <li key={i}>{fmtDate(m.at)} · {m.from || '(vazio)'} <ArrowRight className="inline h-3 w-3" /> {m.to || '(vazio)'} <span className="text-slate-500">· {m.by}</span></li>)}
                      </ul>
                    </div>
                  )}
                </section>
              ))}
            </>
          )}

          {tab === 'gaps' && (
            !gaps ? <p className="py-8 text-center text-sm text-slate-500">Cruzando planilha e termos…</p>
              : !gaps.length ? <p className="py-8 text-center text-sm text-slate-300">Todo equipamento em uso por um funcionário do Portal tem termo de entrega vigente.</p>
                : (
                  <>
                    <p className="mb-3 text-xs text-slate-400">Equipamentos que a planilha mostra com um funcionário do Portal, mas sem termo de entrega assinado (novo ou antigo) que cubra o item. Use <b>Novo termo</b> para regularizar.</p>
                    <ul className="space-y-3">
                      {Object.entries(byPerson).map(([name, list]) => (
                        <li key={name} className="rounded-xl border border-[#243049] bg-[#131b2e] p-3">
                          <p className="text-sm font-semibold text-slate-100">{name} <span className="text-xs font-normal text-slate-500">· {list.length}</span></p>
                          <ul className="mt-1 space-y-0.5 text-xs text-slate-400">{list.map((g) => <li key={g.id}>{g.label}</li>)}</ul>
                        </li>
                      ))}
                    </ul>
                  </>
                )
          )}
        </div>
      </div>
    </div>
  );
}
