'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api, fmtDate, type Term } from './types';

interface PersonHit { id: string; name: string; email: string; position: string; department: string; active: boolean }
interface InvItem { id: string; sheet: string; type: string; brand: string; model: string; serial: string; assetName: string; assignedTo: string }

const field = 'w-full rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-sm text-slate-100 outline-none focus:border-[var(--acc)]';
const label = (i: Pick<InvItem, 'type' | 'brand' | 'model' | 'serial' | 'assetName'>) => `${i.type || ''} ${[i.brand, i.model].filter(Boolean).join(' ')} · ${i.assetName || i.serial || 's/ id'}`.trim();

export function NewTermDialog({ terms, onClose, onCreated }: { terms: Term[]; onClose: () => void; onCreated: (t: Term) => void }) {
  const [kind, setKind] = useState<'DELIVERY' | 'RETURN'>('DELIVERY');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PersonHit[]>([]);
  const [person, setPerson] = useState<PersonHit | null>(null);
  const [manual, setManual] = useState(false);
  const [manualName, setManualName] = useState('');
  const [assigned, setAssigned] = useState<InvItem[]>([]);
  const [all, setAll] = useState<InvItem[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [parentId, setParentId] = useState('');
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
      setAssigned(r.items); setPicked(r.items.map((i: InvItem) => i.id));
    } catch { setAssigned([]); }
  };

  const deliveries = terms.filter((t) => t.kind === 'DELIVERY' && t.status === 'SIGNED' && person && t.portalUserId === person.id);
  const parent = deliveries.find((d) => d.id === parentId);
  const candidates = kind === 'RETURN' ? (parent?.items.filter((i) => i.itemId).map((i) => ({ id: i.itemId!, text: `${i.equipamento} ${[i.marca, i.modelo].filter(Boolean).join(' ')} · ${i.serie}` })) ?? []) : [];
  const extra = all.filter((i) => !assigned.some((a) => a.id === i.id) && search.trim().length >= 2 && `${label(i)} ${i.assignedTo}`.toLowerCase().includes(search.toLowerCase())).slice(0, 8);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const who = manual ? manualName.trim() : person?.name;
  const canCreate = !!who && picked.length > 0 && (kind === 'DELIVERY' || !!parentId);

  const submit = async () => {
    setBusy(true); setError('');
    try {
      const res = await api('/api/terms', { method: 'POST', body: JSON.stringify({ kind, personId: manual ? undefined : person?.id, manualName: manual ? manualName : undefined, itemIds: picked, parentId: kind === 'RETURN' ? parentId : undefined }) });
      onCreated(res.term);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label="Novo termo" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#243049] bg-[#0c1220] p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-slate-100">Novo termo de responsabilidade</h3>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2 text-sm">
          {([['DELIVERY', 'Entrega de equipamentos'], ['RETURN', 'Devolução de equipamentos']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setPicked(k === 'DELIVERY' ? assigned.map((i) => i.id) : []); setParentId(''); }}
              className={`rounded-lg border px-3 py-2 transition ${kind === k ? 'border-[var(--acc)] bg-[color-mix(in_srgb,var(--acc)_16%,transparent)] text-slate-50' : 'border-[#243049] text-slate-400 hover:text-slate-200'}`}>{l}</button>
          ))}
        </div>

        <label className="block text-xs text-slate-400">Funcionário
          {manual
            ? <input value={manualName} onChange={(e) => setManualName(e.target.value)} placeholder="Nome completo" className={`${field} mt-1`} />
            : (
              <div className="relative">
                <input value={q} onChange={(e) => { setQ(e.target.value); setPerson(null); }} placeholder="Digite o nome ou e-mail (Portal)" className={`${field} mt-1`} />
                {!!hits.length && !person && (
                  <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-[#243049] bg-[#0f1627] shadow-xl">
                    {hits.map((p) => (
                      <li key={p.id}><button type="button" onClick={() => choose(p)} className="block w-full px-3 py-2 text-left text-sm text-slate-200 hover:bg-white/5">
                        {p.name} {!p.active && <span className="text-xs text-slate-500">(inativo)</span>}<span className="block text-xs text-slate-500">{[p.position, p.department].filter(Boolean).join(' · ') || p.email}</span>
                      </button></li>
                    ))}
                  </ul>
                )}
              </div>
            )}
        </label>
        <label className="mt-1.5 flex items-center gap-2 text-xs text-slate-500"><input type="checkbox" checked={manual} onChange={(e) => { setManual(e.target.checked); setPerson(null); }} className="accent-[var(--acc)]" /> Pessoa que não está no Portal (digitar o nome)</label>

        {kind === 'RETURN' && !manual && person && (
          <label className="mt-4 block text-xs text-slate-400">Termo de entrega original
            <select value={parentId} onChange={(e) => { setParentId(e.target.value); setPicked([]); }} className={`${field} mt-1`}>
              <option value="">{deliveries.length ? 'Escolha o termo assinado…' : 'Este funcionário não tem termo de entrega assinado'}</option>
              {deliveries.map((d) => <option key={d.id} value={d.id}>{fmtDate(d.eventDate)} · {d.items.length} equipamento(s)</option>)}
            </select>
          </label>
        )}

        {(person || manual) && (
          <section className="mt-4">
            <h4 className="mb-1.5 text-sm font-semibold text-slate-200">Equipamentos</h4>
            {kind === 'DELIVERY' ? (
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
            ) : (
              <ul className="space-y-1">
                {candidates.map((c) => <li key={c.id}><label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} className="accent-[var(--acc)]" />{c.text}</label></li>)}
                {!candidates.length && <li className="text-xs text-slate-500">Escolha o termo de entrega para ver os equipamentos.</li>}
              </ul>
            )}
          </section>
        )}

        {error && <p role="alert" className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-[#243049] px-4 py-2 text-sm text-slate-300 hover:bg-white/5">Cancelar</button>
          <button type="button" disabled={!canCreate || busy} onClick={submit} className="rounded-lg bg-[var(--acc)] px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-40">Criar termo</button>
        </div>
      </div>
    </div>
  );
}
