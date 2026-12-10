'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { ReturnPicker, type ReturnChoice } from './return-picker';
import { api, normName, type Term } from './types';

interface PersonHit { id: string; name: string; email: string; position: string; department: string; active: boolean; status?: 'ACTIVE' | 'DISMISSED' | 'DEACTIVATED' }
interface InvItem { id: string; sheet: string; type: string; brand: string; model: string; serial: string; assetName: string; assignedTo: string }

const field = 'w-full rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-sm text-slate-100 outline-none focus:border-[var(--acc)]';
const label = (i: Pick<InvItem, 'type' | 'brand' | 'model' | 'serial' | 'assetName'>) => `${i.type || ''} ${[i.brand, i.model].filter(Boolean).join(' ')} · ${i.assetName || i.serial || 's/ id'}`.trim();

/** `start`: abre já com o tipo, a busca e os equipamentos escolhidos (ex.: sugestão vinda do estoque). */
export interface NewTermStart { kind: 'DELIVERY' | 'RETURN'; query?: string; itemIds?: string[] }

export function NewTermDialog({ terms, preset, start, onClose, onCreated }: { terms: Term[]; preset?: Term | null; start?: NewTermStart; onClose: () => void; onCreated: (t: Term) => void }) {
  const [kind, setKind] = useState<'DELIVERY' | 'RETURN'>(preset ? 'RETURN' : start?.kind ?? 'DELIVERY');
  const [ret, setRet] = useState<ReturnChoice | null>(null);
  const [q, setQ] = useState(start?.kind === 'DELIVERY' ? start.query ?? '' : '');
  const [hits, setHits] = useState<PersonHit[]>([]);
  const [person, setPerson] = useState<PersonHit | null>(null);
  const [manual, setManual] = useState(false);
  const [manualName, setManualName] = useState('');
  const [assigned, setAssigned] = useState<InvItem[]>([]);
  const [all, setAll] = useState<InvItem[]>([]);
  const [picked, setPicked] = useState<string[]>(start?.itemIds ?? []);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { api('/api/inventory').then((r) => setAll(r.items)).catch(() => undefined); }, []);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => api(`/api/terms/people?q=${encodeURIComponent(q)}`).then((r) => setHits(r.people)).catch(() => undefined), 250);
    return () => clearTimeout(t);
  }, [q]);

  const choose = async (p: PersonHit) => {
    setPerson(p); setHits([]); setQ(p.name);
    try {
      const r = await api(`/api/terms/people?personId=${p.id}`);
      setAssigned(r.items); setPicked([...new Set([...(start?.itemIds ?? []), ...r.items.map((i: InvItem) => i.id)])]);
    } catch { setAssigned([]); }
  };

  const extra = all.filter((i) => !assigned.some((a) => a.id === i.id) && search.trim().length >= 2 && `${label(i)} ${i.assignedTo}`.toLowerCase().includes(search.toLowerCase())).slice(0, 8);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const who = manual ? manualName.trim() : person?.name;
  const canCreate = kind === 'RETURN' ? !!ret : !!who && picked.length > 0;
  // a pessoa já tem entrega em aberto: o que for escolhido entra nela (um termo só)
  const holderId = manual ? `manual:${normName(manualName)}` : person?.id;
  const openDelivery = kind === 'DELIVERY' && !!holderId && terms.some((t) => t.kind === 'DELIVERY' && (t.status === 'DRAFT' || t.status === 'PENDING') && t.portalUserId === holderId);

  const submit = async () => {
    setBusy(true); setError('');
    try {
      const res = await api('/api/terms', { method: 'POST', body: JSON.stringify(kind === 'RETURN' ? { kind, parentId: ret!.parentId, parentItems: ret!.parentItems, itemIds: [] } : { kind, personId: manual ? undefined : person?.id, manualName: manual ? manualName : undefined, itemIds: picked }) });
      onCreated(res.term);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label="Novo termo" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#243049] bg-[#0c1220] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-slate-100">{preset ? 'Registrar devolução' : 'Novo termo de responsabilidade'}</h3>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
        </div>

        {!preset && <div className="mb-4 grid grid-cols-2 gap-2 text-sm">
          {([['DELIVERY', 'Entrega de equipamentos'], ['RETURN', 'Devolução de equipamentos']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setPicked(k === 'DELIVERY' ? assigned.map((i) => i.id) : []); }}
              className={`rounded-lg border px-3 py-2 transition ${kind === k ? 'border-[var(--acc)] bg-[color-mix(in_srgb,var(--acc)_16%,transparent)] text-slate-50' : 'border-[#243049] text-slate-400 hover:text-slate-200'}`}>{l}</button>
          ))}
        </div>}

        {kind === 'RETURN' && <ReturnPicker terms={terms} preset={preset} initialQuery={start?.kind === 'RETURN' ? start.query : undefined} onChange={setRet} />}

        {kind === 'DELIVERY' && <><label className="block text-xs text-slate-400">Funcionário
          {manual
            ? <input value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Nome completo" className={`${field} mt-1`} />
            : (
              <div className="relative">
                <input value={q} onChange={(e) => { setQ(e.target.value); setPerson(null); }} placeholder="Digite o nome ou e-mail (Portal)" className={`${field} mt-1`} />
                {!!hits.length && !person && (
                  <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-[#243049] bg-[#0f1627] shadow-xl">
                    {hits.map((p) => (
                      <li key={p.id}><button type="button" onClick={() => choose(p)} className="block w-full px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5">
                        {p.name} {!p.active && <span className="text-xs text-slate-500">({p.status === 'DISMISSED' ? 'desligado' : 'desativado'})</span>}<span className="block text-xs text-slate-500">{[p.position, p.department].filter(Boolean).join(' · ') || p.email}</span>
                      </button></li>
                    ))}
                  </ul>
                )}
              </div>
            )}
        </label>
        <label className="mt-1.5 flex items-center gap-2 text-xs text-slate-500"><input type="checkbox" checked={manual} onChange={(e) => { setManual(e.target.checked); setPerson(null); }} className="accent-[var(--acc)]" /> Pessoa que não está no Portal (digitar o nome)</label>

        {(person || manual) && (
          <section className="mt-4">
            <h4 className="mb-1.5 text-sm font-semibold text-slate-200">Equipamentos</h4>
            {openDelivery && <p className="mb-2 rounded-lg border border-sky-400/30 bg-sky-400/5 px-2.5 py-1.5 text-xs text-sky-200">Esta pessoa já tem um termo de entrega em aberto. O que você marcar entra nele; não é criado outro termo.</p>}
            {!openDelivery && assigned.length > 1 && <p className="mb-2 text-xs text-slate-500">Tudo o que a planilha mostra com a pessoa já vem marcado, para sair num termo só.</p>}
            <>
                {!!assigned.length && <p className="mb-1 text-xs text-slate-500">Atribuídos a esta pessoa na planilha:</p>}
                <ul className="space-y-1">
                  {assigned.map((i) => (
                    <li key={i.id}><label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={picked.includes(i.id)} onChange={() => toggle(i.id)} className="accent-[var(--acc)]" />{label(i)}</label></li>
                  ))}
                  {picked.filter((id) => !assigned.some((a) => a.id === id)).map((id) => {
                    const i = all.find((x) => x.id === id);
                    return i && <li key={id}><label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked onChange={() => toggle(id)} className="accent-[var(--acc)]" />{label(i)}</label></li>;
                  })}
                </ul>
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Incluir outro equipamento do estoque (serial, asset, modelo…)" className={`${field} mt-2`} />
                {!!extra.length && (
                  <ul className="mt-1 rounded-lg border border-[#243049] bg-[#0f1627]">
                    {extra.map((i) => <li key={i.id}><button type="button" onClick={() => { toggle(i.id); setSearch(''); }} className="block w-full px-3 py-1.5 text-left text-sm text-slate-300 hover:bg-white/5">{label(i)} {i.assignedTo && <span className="text-xs text-slate-500">· hoje com {i.assignedTo}</span>}</button></li>)}
                  </ul>
                )}
            </>
          </section>
        )}
        </>}

        {error && <p role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-[#243049] px-4 py-2 text-sm text-slate-300 hover:bg-white/5">Cancelar</button>
          <button type="button" disabled={!canCreate || busy} onClick={submit} className="rounded-lg bg-[var(--acc)] px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-40">{openDelivery ? 'Incluir no termo em aberto' : 'Criar termo'}</button>
        </div>
      </div>
    </div>
  );
}
