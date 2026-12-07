'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, DatabaseBackup, FilePlus2, FileSignature, Link2, Route, Search } from 'lucide-react';
import { ProcedureDialog } from './terms/procedure-dialog';
import { GroupedTerms } from './terms/grouped-terms';
import { LegacyDialog } from './terms/legacy-dialog';
import { PersonBadge } from './terms/person-badge';
import { TraceDialog } from './terms/trace-dialog';
import { LinksDialog } from './terms/links-dialog';
import { NewTermDialog } from './terms/new-term-dialog';
import { SignDialog } from './terms/sign-dialog';
import { TermDrawer } from './terms/term-drawer';
import { KIND_LABEL, STATUS, api, fmt, legacyOf, type Term } from './terms/types';

const FILTERS: [Term['status'] | 'ALL', string][] = [['ALL', 'Todos'], ['DRAFT', 'Rascunhos'], ['PENDING', 'Aguardando assinatura'], ['SIGNED', 'Assinados'], ['CANCELED', 'Cancelados']];

export function TermsDashboard() {
  const [terms, setTerms] = useState<Term[]>([]);
  const [admin, setAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Term['status'] | 'ALL'>('ALL');
  const [kind, setKind] = useState<'ALL' | Term['kind']>('ALL');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [signing, setSigning] = useState<{ term: Term; others: Term[] } | null>(null);
  const [creating, setCreating] = useState(false);
  const [returning, setReturning] = useState<Term | null>(null);
  const [tracing, setTracing] = useState(false);
  const [helping, setHelping] = useState(false);
  const [importing, setImporting] = useState(false);
  const [view, setView] = useState<'LIST' | 'PERSON'>('LIST');
  const [who, setWho] = useState<'ALL' | 'OFF' | 'ABSENT' | 'ACTIVE'>('ALL');
  const [offCount, setOffCount] = useState(0);
  const [origin, setOrigin] = useState<'ALL' | 'NEW' | 'LEGACY' | 'REVIEW'>('ALL');
  const [linking, setLinking] = useState(false);
  const [unresolved, setUnresolved] = useState(0);

  const load = useCallback(async () => {
    try {
      const [t, l, o] = await Promise.all([api('/api/terms'), api('/api/terms/links'), api('/api/terms/trace?offboarding=1').catch(() => ({ rows: [] }))]);
      setTerms(t.terms); setAdmin(t.admin); setUnresolved(l.unresolved.length); setError('');
      setOffCount((o.rows as Array<{ hold: string }>).filter((r) => r.hold === 'CURRENT' || r.hold === 'SHEET_ONLY').length);
    } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const poll = setInterval(() => void load(), 30000);
    return () => { clearTimeout(first); clearInterval(poll); };
  }, [load]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([k]) => [k, k === 'ALL' ? terms.length : terms.filter((t) => t.status === k).length])), [terms]);
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return terms.filter((t) => (filter === 'ALL' || t.status === filter) && (kind === 'ALL' || t.kind === kind)
      && (who === 'ALL' || (who === 'OFF' ? t.person?.state === 'DISMISSED' || t.person?.state === 'DEACTIVATED' : who === 'ABSENT' ? t.person?.state === 'ABSENT' : t.person?.state === 'ACTIVE'))
      && (origin === 'ALL' || (origin === 'NEW' ? t.source !== 'LEGACY' : origin === 'LEGACY' ? t.source === 'LEGACY' : !!legacyOf(t)?.review.length))
      && (!q || `${t.employee.name} ${t.employee.department} ${t.items.map((i) => `${i.equipamento} ${i.marca} ${i.modelo} ${i.serie}`).join(' ')}`.toLowerCase().includes(q)));
  }, [terms, filter, kind, origin, who, search]);

  const open = terms.find((t) => t.id === openId);
  /** Outros termos ainda não assinados da mesma pessoa: são liberados e assinados juntos. */
  const openOf = (t: Term) => terms.filter((x) => x.id !== t.id && x.portalUserId === t.portalUserId && (x.status === 'DRAFT' || x.status === 'PENDING'));
  const replace = (t: Term) => setTerms((list) => (list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? t : x)) : [t, ...list]));

  if (loading) return <div className="p-10 text-center text-slate-400">Carregando termos…</div>;

  return (
    <div className="space-y-5" style={{ '--acc': '#22d3ee' } as React.CSSProperties}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Termos de responsabilidade</h2>
          <p className="mt-1 text-xs text-slate-400">Entrega e devolução de equipamentos (AN-TI-002), preenchidos com os dados do Portal e do estoque.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setHelping(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/5"><BookOpen className="h-3.5 w-3.5" /> Como funciona</button>
          <button onClick={() => setTracing(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/5"><Route className="h-3.5 w-3.5" /> Rastrear
            {offCount > 0 && <span title="Equipamentos ainda com pessoas desligadas" className="rounded-full bg-rose-400 px-1.5 text-[10px] font-bold text-slate-950">{offCount}</span>}</button>
          {admin && <button onClick={() => setImporting(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/5"><DatabaseBackup className="h-3.5 w-3.5" /> Importar termos antigos</button>}
          <button onClick={() => setLinking(true)} className="relative inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/5">
            <Link2 className="h-3.5 w-3.5" /> Vínculos de usuários
            {unresolved > 0 && <span className="rounded-full bg-amber-400 px-1.5 text-[10px] font-bold text-slate-950">{unresolved}</span>}
          </button>
          <button onClick={() => setCreating(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--acc)] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:brightness-110"><FilePlus2 className="h-3.5 w-3.5" /> Novo termo</button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por funcionário, setor ou equipamento…" className="w-full rounded-lg border border-[#243049] bg-[#0f1627] py-2 pl-9 pr-3 text-sm text-slate-100 outline-none focus:border-[var(--acc)]" />
        </div>
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Tipo" className="rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-sm text-slate-100">
          <option value="ALL">Entrega e devolução</option><option value="DELIVERY">Só entregas</option><option value="RETURN">Só devoluções</option>
        </select>
        <select value={origin} onChange={(e) => setOrigin(e.target.value as typeof origin)} aria-label="Origem" className="rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-sm text-slate-100">
          <option value="ALL">Novos e antigos</option><option value="NEW">Só novos (portal)</option><option value="LEGACY">Só antigos (papel)</option><option value="REVIEW">Antigos para conferir</option>
        </select>
        <select value={who} onChange={(e) => setWho(e.target.value as typeof who)} aria-label="Funcionário" className="rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-sm text-slate-100">
          <option value="ALL">Todos os funcionários</option><option value="OFF">Desligados / desativados</option><option value="ABSENT">Fora do Portal</option><option value="ACTIVE">Só ativos</option>
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <div role="group" aria-label="Visualização" className="mr-2 inline-flex overflow-hidden rounded-lg border border-[#243049] text-xs">
          {([['LIST', 'Lista'], ['PERSON', 'Por funcionário']] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`px-3 py-1 transition ${view === k ? 'bg-[color-mix(in_srgb,var(--acc)_20%,transparent)] text-slate-50' : 'text-slate-400 hover:text-slate-200'}`}>{l}</button>
          ))}
        </div>
        {FILTERS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
            className={`rounded-lg border px-3 py-1 text-xs transition ${filter === k ? 'border-[var(--acc)] bg-[color-mix(in_srgb,var(--acc)_16%,transparent)] text-slate-50' : 'border-[#243049] text-slate-400 hover:text-slate-200'}`}>{l} <span className="opacity-60">{counts[k]}</span></button>
        ))}
      </div>

      {!visible.length ? (
        <div className="rounded-2xl border border-dashed border-[#2b3957] py-14 text-center">
          <FileSignature className="mx-auto mb-2 h-8 w-8 text-slate-600" />
          <p className="text-sm text-slate-300">{terms.length ? 'Nenhum termo com esses filtros.' : 'Ainda não há termos.'}</p>
          <p className="mt-1 text-xs text-slate-500">{terms.length ? '' : 'Quando um equipamento for atribuído a um funcionário no estoque, o rascunho aparece aqui. Você também pode criar um à mão.'}</p>
        </div>
      ) : view === 'PERSON' ? (
        <GroupedTerms terms={visible} all={terms} onOpen={setOpenId} />
      ) : (
        <ul className="grid gap-2.5 md:grid-cols-2">
          {visible.map((t) => {
            const st = STATUS[t.status];
            return (
              <li key={t.id}>
                <button type="button" onClick={() => setOpenId(t.id)} className="group block w-full overflow-hidden rounded-2xl border border-[#243049] bg-[#131b2e] p-4 text-left transition hover:border-[color-mix(in_srgb,var(--acc)_55%,#243049)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--acc)]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold text-slate-100">{t.employee.name}</h3>
                      <p className="truncate text-xs text-slate-500">{[t.employee.position, t.employee.department].filter(Boolean).join(' · ') || 'Sem função/setor no Portal'}</p>
                    </div>
                    <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium" style={{ color: st.tone, borderColor: `${st.tone}55`, background: `${st.tone}1a` }}>{st.label}</span>
                  </div>
                  {t.person && t.person.state !== 'ACTIVE' && <p className="mt-1.5"><PersonBadge person={t.person} /></p>}
                  <p className="mt-2 truncate text-sm text-slate-300">{t.items.map((i) => `${i.equipamento} ${i.modelo}`.trim()).join(' · ')}</p>
                  <p className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                    <span className="rounded border border-[#2b3957] px-1.5 text-slate-300">{KIND_LABEL[t.kind]}</span>
                    {t.source === 'AUTO' && <span>automático</span>}
                    {t.source === 'LEGACY' && <span className="rounded border border-violet-400/40 px-1.5 text-violet-300">antigo · papel</span>}
                    {!!legacyOf(t)?.review.length && <span className="inline-flex items-center gap-1 text-amber-300"><AlertTriangle className="h-3 w-3" /> conferir</span>}
                    <span>{t.source === 'LEGACY' ? new Date(t.eventDate).toLocaleDateString('pt-BR') : fmt(t.signedAt ?? t.createdAt)}</span>
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {open && <TermDrawer key={`${open.id}:${open.events.length}:${open.status}`} term={open} admin={admin} related={terms} onClose={() => setOpenId(null)} onChanged={replace} onOpen={setOpenId} onSign={(t, together) => setSigning({ term: t, others: together ? openOf(t) : [] })} onReturn={(t) => { setOpenId(null); setReturning(t); }} />}
      {signing && <SignDialog term={signing.term} others={signing.others} owner={false} portalSignature={false} onClose={() => setSigning(null)} onSigned={(_t, all) => { all.forEach(replace); setSigning(null); void load(); }} />}
      {(creating || returning) && <NewTermDialog terms={terms} preset={returning} onClose={() => { setCreating(false); setReturning(null); }} onCreated={(t) => { replace(t); setCreating(false); setReturning(null); setOpenId(t.id); }} />}
      {tracing && <TraceDialog onClose={() => setTracing(false)} onOpenTerm={(id) => { setTracing(false); setOpenId(id); }} onReturn={(id) => { const t = terms.find((x) => x.id === id); if (t) { setTracing(false); setReturning(t); } }} onDrafts={(id) => { setTracing(false); void load().then(() => setOpenId(id)); }} onBulk={() => void load()} />}
      {helping && <ProcedureDialog onClose={() => setHelping(false)} />}
      {importing && <LegacyDialog onClose={() => setImporting(false)} onImported={() => void load()} />}
      {linking && <LinksDialog onClose={() => setLinking(false)} onChanged={() => void load()} />}
    </div>
  );
}
