'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Link2, Trash2, UserX, X } from 'lucide-react';
import { api } from './types';

interface Hit { id: string; name: string; email: string; position: string; active: boolean; status?: 'ACTIVE' | 'DISMISSED' | 'DEACTIVATED' }
interface Unresolved { label: string; count: number; suggestions: Hit[] }
interface Saved { id: string; label: string; ignored: boolean; person: Hit | null }

const field = 'w-full rounded-lg border border-[#243049] bg-[#0f1627] px-2.5 py-1.5 text-sm text-slate-100 outline-none focus:border-[var(--acc)]';

function Row({ u, onSave }: { u: Unresolved; onSave: (label: string, body: object) => Promise<void> }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => api(`/api/terms/people?q=${encodeURIComponent(q)}`).then((r) => setHits(r.people)).catch(() => undefined), 250);
    return () => clearTimeout(t);
  }, [q]);
  const options = q.trim().length >= 2 ? hits : u.suggestions;
  return (
    <li className="rounded-xl border border-[#243049] bg-[#131b2e] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-sm text-slate-100"><b>{u.label}</b> <span className="text-xs text-slate-500">· {u.count} equipamento{u.count > 1 ? 's' : ''}</span></span>
        <button type="button" onClick={() => onSave(u.label, { ignored: true })} title="Este texto não é uma pessoa (ex.: estoque, área)" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-200"><UserX className="h-3.5 w-3.5" /> Não é pessoa</button>
      </div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar funcionário no Portal…" className={field} />
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {options.map((p) => (
          <li key={p.id}><button type="button" onClick={() => onSave(u.label, { portalUserId: p.id })} className="inline-flex items-center gap-1 rounded-full border border-[#2b3957] px-2.5 py-1 text-xs text-slate-200 transition hover:border-[var(--acc)]">
            <Link2 className="h-3 w-3" /> {p.name}{!p.active && <span className="text-slate-500"> ({p.status === 'DISMISSED' ? 'desligado' : 'desativado'})</span>}</button></li>
        ))}
        {!options.length && <li className="text-xs text-slate-500">{q.trim().length >= 2 ? 'Ninguém encontrado.' : 'Sem sugestão automática — busque pelo nome.'}</li>}
      </ul>
    </li>
  );
}

export function LinksDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [unresolved, setUnresolved] = useState<Unresolved[]>([]);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(() => api('/api/terms/links').then((r) => { setUnresolved(r.unresolved); setSaved(r.links); }).catch((e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  const save = async (label: string, body: object) => {
    try { await api('/api/terms/links', { method: 'PUT', body: JSON.stringify({ label, ...body }) }); await load(); onChanged(); } catch (e) { setError((e as Error).message); }
  };
  const remove = async (label: string) => { await api('/api/terms/links', { method: 'PUT', body: JSON.stringify({ label, remove: true }) }); await load(); onChanged(); };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label="Vínculos de usuários" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#243049] bg-[#0c1220] p-5 shadow-2xl">
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-lg font-semibold text-slate-100">Nomes da planilha sem funcionário vinculado</h3>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-4 text-sm text-slate-400">O campo “Usuário” do estoque é texto livre. Aqui você diz quem é cada nome; a escolha fica salva e os termos passam a ser criados sozinhos para essas pessoas.</p>
        {error && <p role="alert" className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
        <ul className="space-y-2.5">
          {unresolved.map((u) => <Row key={u.label} u={u} onSave={save} />)}
          {!unresolved.length && <li className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">Todos os nomes do estoque estão vinculados.</li>}
        </ul>
        {!!saved.length && (
          <section className="mt-6">
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Vínculos salvos</h4>
            <ul className="space-y-1 text-sm text-slate-300">
              {saved.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#243049] px-3 py-1.5">
                  <span><b>{l.label}</b> → {l.ignored ? <span className="text-slate-500">não é pessoa</span> : l.person?.name ?? <span className="text-amber-300">cadastro não encontrado</span>}</span>
                  <button type="button" onClick={() => remove(l.label)} aria-label={`Remover vínculo de ${l.label}`} className="text-slate-500 hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
