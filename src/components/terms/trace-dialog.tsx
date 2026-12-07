'use client';

import React, { useEffect, useState } from 'react';
import { ArrowRight, Boxes, Search, Undo2, User, X } from 'lucide-react';
import { PersonBadge } from './person-badge';
import { HOLD_TONE, KIND_LABEL, api, fmtDate, type ItemStatus, type PortalState } from './types';

interface TItem { equipamento: string; marca: string; modelo: string; serie: string; status: ItemStatus | null }
interface TTerm { id: string; kind: 'DELIVERY' | 'RETURN'; status: string; legacy: boolean; signedVia: string | null; date: string; personId: string; personName: string; review: string[]; items: TItem[] }
interface PersonTrace { personId: string; name: string; inPortal: boolean; active: boolean | null; portal: PortalState; terms: TTerm[]; current: Array<{ id: string; label: string; covered: boolean }> }
interface EquipTrace { key: string; label: string; holder: string; inStock: boolean; terms: TTerm[]; moves: Array<{ at: string; by: string; from: string; to: string; source: string }> }
interface OffRow { personId: string; personName: string; state: 'DISMISSED' | 'DEACTIVATED' | 'ABSENT'; dismissedAt: string | null; termId: string | null; label: string; hold: string; detail: string }
interface ActivePerson { id: string; name: string; email: string; role: string; pending: boolean; sheetItems: number }
interface Gap {
  id: string; label: string; holder: string; personId: string; personName: string; hint: string;
  replaces: { termId: string; itemIndex: number; label: string; termDate: string } | null; pendingTermId: string | null;
}

/** Sugestão de regularização por pessoa: termo de troca (devolve o antigo + entrega o atual) ou termo de entrega. */
function GapPerson({ list, onOpenTerm, onDrafts }: { list: Gap[]; onOpenTerm: (id: string) => void; onDrafts: (deliveryId: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const todo = list.filter((g) => !g.pendingTermId);
  const swaps = todo.filter((g) => g.replaces);
  const noTerm = list.every((g) => g.hint.startsWith('A pessoa não tem termo'));
  const create = async () => {
    setBusy(true); setError('');
    try {
      const r = await api('/api/terms/trace?swap=1', { method: 'POST', body: JSON.stringify({ personId: list[0].personId, invItemIds: todo.map((g) => g.id) }) });
      onDrafts(r.deliveryId);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <li className="rounded-xl border border-[#243049] bg-[#131b2e] p-3">
      <p className="text-sm font-semibold text-slate-100">{list[0].personName} <span className="text-xs font-normal text-slate-500">· {list.length}</span></p>
      <ul className="mt-1 space-y-1 text-xs text-slate-300">
        {list.map((g) => (
          <li key={g.id}>{g.label}
            {g.pendingTermId
              ? <button type="button" onClick={() => onOpenTerm(g.pendingTermId!)} className="ml-2 text-[11px] text-sky-300 hover:underline">já tem rascunho em aberto — abrir</button>
              : <span className="block text-[11px] text-amber-300/90">{g.hint}</span>}
          </li>
        ))}
      </ul>
      {!!todo.length && (
        <div className="mt-2.5 rounded-lg border border-[var(--acc)]/30 bg-[var(--acc)]/5 p-2.5 text-xs text-slate-300">
          <p className="mb-1 font-semibold text-[var(--acc)]">{swaps.length ? 'Sugestão: termo de troca' : noTerm ? 'Sugestão: termo de entrega' : 'Sugestão: termo de entrega dos itens novos'}</p>
          {swaps.length > 0 && (
            <p><b className="text-slate-200">Devolução</b> de {swaps.map((g) => `${g.replaces!.label} (termo de ${fmtDate(g.replaces!.termDate)})`).join('; ')}</p>
          )}
          <p><b className="text-slate-200">Entrega</b> de {todo.map((g) => g.label).join('; ')}</p>
          <p className="mt-1 text-[11px] text-slate-500">Cria os rascunhos; a TI confere as condições, libera tudo junto e o funcionário assina uma vez só.</p>
          <button type="button" disabled={busy} onClick={create} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[var(--acc)] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50">
            {busy ? 'Criando…' : swaps.length ? 'Criar termo de troca' : 'Criar termo de entrega'}
          </button>
          {error && <p role="alert" className="mt-1 text-[11px] text-rose-300">{error}</p>}
        </div>
      )}
    </li>
  );
}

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

export function TraceDialog({ onClose, onOpenTerm, onReturn, onDrafts, onBulk }: { onClose: () => void; onOpenTerm: (id: string) => void; onReturn: (termId: string) => void; onDrafts: (deliveryId: string) => void; onBulk?: () => void }) {
  const [bulk, setBulk] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [tab, setTab] = useState<'search' | 'gaps' | 'off' | 'active'>('search');
  const [off, setOff] = useState<OffRow[] | null>(null);
  const [active, setActive] = useState<ActivePerson[] | null>(null);
  const [drafting, setDrafting] = useState('');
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

  useEffect(() => {
    if (tab !== 'off' || off) return;
    api('/api/terms/trace?offboarding=1').then((r) => setOff(r.rows)).catch((e) => setError(e.message));
  }, [tab, off]);

  useEffect(() => {
    if (tab !== 'active' || active) return;
    api('/api/terms/trace?active=1').then((r) => setActive(r.people)).catch((e) => setError(e.message));
  }, [tab, active]);

  const draftNow = async () => {
    setDrafting('Gerando…');
    try { const r = await api('/api/terms/trace?draftDismissed=1', { method: 'POST', body: '{}' }); setDrafting(r.created ? `${r.created} rascunho(s) de devolução criado(s) — veja em Rascunhos.` : 'Nenhum rascunho novo: todos já têm devolução em aberto ou não estão mais com a pessoa.'); }
    catch (e) { setDrafting((e as Error).message); }
  };

  const offByPerson = (off ?? []).reduce<Record<string, OffRow[]>>((m, r) => { (m[r.personId] ??= []).push(r); return m; }, {});
  const HOLD_NOTE: Record<string, { label: string; tone: string }> = {
    CURRENT: { label: 'Ainda com a pessoa (planilha)', tone: '#fb7185' }, SHEET_ONLY: { label: 'Planilha mostra com a pessoa, sem termo', tone: '#fb7185' }, SHEET_STALE: { label: 'Devolvido — planilha desatualizada', tone: '#38bdf8' },
    MOVED: { label: 'Sem devolução registrada', tone: '#fbbf24' }, IN_STOCK: { label: 'Voltou ao estoque sem termo de devolução', tone: '#38bdf8' }, NOT_IN_STOCK: { label: 'Fora do estoque atual', tone: '#94a3b8' },
  };
  const searched = q.trim().length >= 2;
  const byPerson = (gaps ?? []).reduce<Record<string, Gap[]>>((m, g) => { (m[g.personId] ??= []).push(g); return m; }, {});
  const toDraft = Object.values(byPerson).filter((list) => list.some((g) => !g.pendingTermId)).length;
  const draftAll = async () => {
    if (!confirm(`Criar de uma vez os rascunhos de ${toDraft} pessoa(s)? Nada é liberado para assinatura antes de a TI conferir.`)) return;
    setBulkBusy(true); setBulk('Criando os rascunhos…');
    try {
      const r = await api('/api/terms/trace?swap=all', { method: 'POST', body: '{}' });
      setBulk(`Rascunhos criados para ${r.people} pessoa(s): ${r.deliveries} entrega(s) e ${r.returns} devolução(ões). Veja em Rascunhos.${r.errors.length ? ` Não deu para criar: ${r.errors.join(' · ')}` : ''}`);
      setGaps(null); onBulk?.();
    } catch (e) { setBulk((e as Error).message); } finally { setBulkBusy(false); }
  };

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
          {([['search', 'Buscar'], ['off', 'Desligados com equipamento'], ['gaps', 'Em uso sem termo'], ['active', 'Ativos sem termo']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={`rounded-t-lg border-b-2 px-3 pb-2 text-sm transition ${tab === k ? 'border-[var(--acc)] text-slate-50' : 'border-transparent text-slate-500 hover:text-slate-200'}`}>
              {l}{k === 'gaps' && gaps ? <span className="ml-1.5 rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-slate-950">{gaps.length}</span> : null}{k === 'off' && off ? <span className="ml-1.5 rounded-full bg-rose-400 px-1.5 text-[10px] font-bold text-slate-950">{off.length}</span> : null}{k === 'active' && active ? <span className="ml-1.5 rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-slate-950">{active.length}</span> : null}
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
                    <PersonBadge person={p.portal} />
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

          {tab === 'off' && (
            !off ? <p className="py-8 text-center text-sm text-slate-500">Cruzando Portal, planilha e termos…</p>
              : !off.length ? <p className="py-8 text-center text-sm text-slate-300">Nenhum equipamento consta com pessoas desligadas ou desativadas.</p>
                : (
                  <>
                    <p className="mb-3 text-xs text-slate-400">Pessoas <b>desligadas</b> (situação do RH no Portal), <b>desativadas</b> ou fora do Portal que ainda aparecem com equipamento, na planilha de hoje ou num termo de entrega assinado sem devolução. Os mais urgentes (ainda com a pessoa) vêm primeiro. O sistema cria sozinho, de hora em hora, o rascunho de devolução quando o RH marca o desligamento e a planilha ainda mostra o equipamento com a pessoa.</p>
                    <div className="mb-3 flex flex-wrap items-center gap-2"><button type="button" onClick={draftNow} className="rounded-lg border border-[var(--acc)]/50 px-3 py-1.5 text-xs text-[var(--acc)] hover:bg-[var(--acc)]/10">Gerar rascunhos de devolução agora</button>{drafting && <span role="status" className="text-xs text-slate-400">{drafting}</span>}</div>
                    <ul className="space-y-3">
                      {Object.values(offByPerson).map((list) => (
                        <li key={list[0].personId} className="rounded-xl border border-[#243049] bg-[#131b2e] p-3">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-100">{list[0].personName}<PersonBadge person={{ state: list[0].state, dismissedAt: list[0].dismissedAt }} /></p>
                          <ul className="mt-2 space-y-1.5">
                            {list.map((r, i) => (
                              <li key={i} className="flex flex-wrap items-start justify-between gap-2 text-xs">
                                <span className="min-w-0"><span className="text-slate-200">{r.label}</span><span className="ml-2 font-medium" style={{ color: HOLD_NOTE[r.hold]?.tone }}>{HOLD_NOTE[r.hold]?.label}</span><span className="block text-slate-500">{r.detail}</span></span>
                                {r.termId && <button type="button" onClick={() => onReturn(r.termId!)} className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--acc)]/50 px-2 py-1 text-[var(--acc)] hover:bg-[var(--acc)]/10"><Undo2 className="h-3 w-3" /> Registrar devolução</button>}
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  </>
                )
          )}

          {tab === 'active' && (
            !active ? <p className="py-8 text-center text-sm text-slate-500">Cruzando Portal e termos…</p>
              : !active.length ? <p className="py-8 text-center text-sm text-slate-300">Todos os colaboradores ativos têm termo assinado.</p>
                : (
                  <>
                    <p className="mb-3 text-xs text-slate-400">Pelo PR-TI-01, todo colaborador assina o Termo de Responsabilidade (AN-TI-002) no ato da admissão, presencial ou eletronicamente. Estes estão ativos no Portal e ainda não têm termo de entrega assinado — primeiro os que já têm equipamento na planilha. Use <b>Novo termo</b>.</p>
                    <ul className="divide-y divide-[#243049] rounded-xl border border-[#243049] bg-[#131b2e]">
                      {active.map((p) => (
                        <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                          <span className="min-w-0"><b className="text-sm text-slate-100">{p.name}</b><span className="block text-slate-500">{p.role || p.email}</span></span>
                          <span className="flex flex-wrap gap-1.5">
                            {p.sheetItems > 0 && <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-amber-300">{p.sheetItems} equipamento(s) na planilha</span>}
                            {p.pending && <span className="rounded-full border border-sky-400/40 px-2 py-0.5 text-sky-300">termo em andamento</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )
          )}

          {tab === 'gaps' && (
            !gaps ? <p className="py-8 text-center text-sm text-slate-500">Cruzando planilha e termos…</p>
              : !gaps.length ? <p className="py-8 text-center text-sm text-slate-300">Todo equipamento em uso por um funcionário do Portal tem termo de entrega vigente.</p>
                : (
                  <>
                    <p className="mb-3 text-xs text-slate-400">Equipamentos que a planilha mostra com um funcionário <b>ativo</b>, sem termo de entrega assinado (novo ou antigo) que cubra o item. Quando o termo da pessoa lista outro aparelho do mesmo tipo que não está mais com ela, é uma troca feita sem termo novo: use <b>Criar termo de troca</b> (devolução do antigo + entrega do atual). Quem já saiu está em <b>Desligados com equipamento</b>.</p>
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      {toDraft > 0 && <button type="button" disabled={bulkBusy} onClick={draftAll} className="rounded-lg border border-[var(--acc)]/50 px-3 py-1.5 text-xs text-[var(--acc)] hover:bg-[var(--acc)]/10 disabled:opacity-50">Criar rascunhos de todos ({toDraft} pessoa{toDraft > 1 ? 's' : ''})</button>}
                      {bulk && <span role="status" className="text-xs text-slate-400">{bulk}</span>}
                    </div>
                    <ul className="space-y-3">
                      {Object.entries(byPerson).map(([id, list]) => <GapPerson key={id} list={list} onOpenTerm={onOpenTerm} onDrafts={onDrafts} />)}
                    </ul>
                  </>
                )
          )}
        </div>
      </div>
    </div>
  );
}
