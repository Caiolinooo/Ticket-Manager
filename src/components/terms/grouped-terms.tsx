'use client';

import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, ChevronDown, Laptop } from 'lucide-react';
import { compareTerms } from '@/lib/terms/order';
import { PersonBadge } from './person-badge';
import { KIND_LABEL, STATUS, legacyOf, type Term } from './types';

const when = (t: Term) => new Date(t.signedAt ?? t.eventDate).getTime();
const day = (t: Term) => new Date(t.signedAt ?? t.eventDate).toLocaleDateString('pt-BR');
const itemText = (i: Term['items'][number]) => `${i.equipamento} ${[i.marca, i.modelo].filter(Boolean).join(' ')}`.trim();

/** Termos da pessoa em ordem de histórico: data da assinatura; no mesmo dia, entrega antes da própria devolução. */
export function historyOf(list: Term[]): Term[] {
  return [...list].sort((a, b) => compareTerms({ id: a.id, kind: a.kind, parentId: a.parentId, when: when(a) }, { id: b.id, kind: b.kind, parentId: b.parentId, when: when(b) }));
}

/** Entregas assinadas sem devolução registrada (o que a pessoa ainda tem pelos termos). */
function openDeliveries(list: Term[]): Term[] {
  const returned = new Set(list.filter((t) => t.kind === 'RETURN' && t.status !== 'CANCELED').map((t) => t.parentId));
  return list.filter((t) => t.kind === 'DELIVERY' && t.status === 'SIGNED' && !returned.has(t.id));
}

/** Linha do tempo de entregas e devoluções de uma pessoa. `currentId` destaca o termo aberto. */
export function PersonTimeline({ list, all, onOpen, currentId }: { list: Term[]; all: Term[]; onOpen: (id: string) => void; currentId?: string }) {
  return (
    <ol className="space-y-0.5 border-l border-[#243049] pl-4">
      {list.map((t) => {
        const st = STATUS[t.status];
        const ret = t.kind === 'RETURN';
        const parent = ret ? all.find((x) => x.id === t.parentId) : null;
        const legacy = legacyOf(t);
        const here = t.id === currentId;
        return (
          <li key={t.id} className="relative">
            <span className={`absolute -left-[22px] top-3 h-3 w-3 rounded-full ring-4 ring-[#131b2e] ${ret ? 'bg-slate-500' : 'bg-[var(--acc)]'}`} />
            <button type="button" onClick={() => onOpen(t.id)} aria-current={here || undefined}
              className={`block w-full rounded-lg px-2 py-1.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--acc)] ${here ? 'bg-[color-mix(in_srgb,var(--acc)_14%,transparent)]' : 'hover:bg-white/5'}`}>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="w-[72px] shrink-0 text-xs tabular-nums text-slate-500">{day(t)}</span>
                <span className="inline-flex items-center gap-1 font-medium text-slate-200">
                  {ret ? <ArrowUpFromLine className="h-3.5 w-3.5 text-slate-400" /> : <ArrowDownToLine className="h-3.5 w-3.5 text-[var(--acc)]" />}{KIND_LABEL[t.kind]}
                </span>
                {t.status !== 'SIGNED' && <span className="rounded-full border px-2 py-0.5 text-[11px]" style={{ color: st.tone, borderColor: `${st.tone}55`, background: `${st.tone}1a` }}>{st.label}</span>}
                {legacy && <span className="rounded border border-violet-400/40 px-1.5 text-[11px] text-violet-300">papel</span>}
                {!!legacy?.review.length && <span className="inline-flex items-center gap-1 text-[11px] text-amber-300"><AlertTriangle className="h-3 w-3" /> conferir</span>}
                {legacy?.verified && !legacy.review.length && <span className="text-[11px] text-emerald-300">✓ conferido</span>}
                {ret && parent && <span className="text-[11px] text-slate-500">da entrega de {day(parent)}</span>}
                {here && <span className="text-[11px] text-[var(--acc)]">aberto</span>}
              </span>
              <span className="mt-0.5 block truncate pl-[80px] text-xs text-slate-400">{t.items.map((i) => `${itemText(i)}${i.serie ? ` · ${i.serie}` : ''}`).join('  |  ') || 'Nenhum equipamento identificado — ver o PDF escaneado'}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

const initials = (name: string) => name.split(/\s+/).filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
const PREVIEW = 3;

function PersonCard({ g, all, onOpen }: { g: Group; all: Term[]; onOpen: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const off = !!g.person && g.person.state !== 'ACTIVE';
  const hidden = g.list.length - PREVIEW;
  const shown = expanded || hidden <= 0 ? g.list : g.list.slice(-PREVIEW); // recolhido: os mais recentes
  return (
    <li className={`flex flex-col rounded-2xl border bg-[#131b2e] p-4 transition ${off && g.inHand.length ? 'border-rose-400/40' : 'border-[#243049]'}`}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--acc)_18%,transparent)] text-sm font-semibold text-[var(--acc)]">{initials(g.name)}</span>
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-2 font-semibold text-slate-100"><span className="truncate">{g.name}</span><PersonBadge person={g.person} /></h3>
          <p className="truncate text-xs text-slate-500">{g.role || 'Sem função/setor'}</p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
        <span className="rounded-full border border-[#2b3957] px-2 py-0.5 text-slate-300">{g.deliveries} entrega(s)</span>
        <span className="rounded-full border border-[#2b3957] px-2 py-0.5 text-slate-300">{g.returns} devolução(ões)</span>
        {g.review > 0 && <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-amber-300">{g.review} para conferir</span>}
      </div>

      <div className="mt-3 rounded-xl border border-[#243049] bg-[#0f1627] p-2.5">
        <p className={`mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide ${off && g.inHand.length ? 'text-rose-300' : 'text-slate-400'}`}>
          <Laptop className="h-3.5 w-3.5" /> Com a pessoa pelos termos {g.inHand.length > 0 && `(${g.inHand.length})`}
        </p>
        {g.inHand.length ? (
          <ul className="space-y-0.5 text-xs text-slate-300">
            {g.inHand.map((x, i) => <li key={i} className="truncate">{x}</li>)}
          </ul>
        ) : <p className="text-xs text-slate-500">Nada — todas as entregas têm devolução.</p>}
      </div>

      <div className="mt-3 flex-1">
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Histórico</p>
        {!expanded && hidden > 0 && <p className="mb-1 pl-4 text-[11px] text-slate-500">… {hidden} anterior(es)</p>}
        <PersonTimeline list={shown} all={all} onOpen={onOpen} />
      </div>
      {hidden > 0 && (
        <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="mt-2 inline-flex items-center gap-1 self-start rounded-lg px-2 py-1 text-xs text-[var(--acc)] hover:bg-white/5">
          <ChevronDown className={`h-3.5 w-3.5 transition ${expanded ? 'rotate-180' : ''}`} />{expanded ? 'Recolher' : `Ver histórico completo (${g.list.length})`}
        </button>
      )}
    </li>
  );
}

interface Group { id: string; name: string; role: string; person: Term['person']; list: Term[]; deliveries: number; returns: number; review: number; inHand: string[] }

/** Um card por funcionário, com o histórico de entregas e devoluções agrupado dentro dele. */
export function GroupedTerms({ terms, all, onOpen }: { terms: Term[]; all: Term[]; onOpen: (id: string) => void }) {
  const groups = useMemo<Group[]>(() => {
    const by = new Map<string, Term[]>();
    for (const t of terms) by.set(t.portalUserId, [...(by.get(t.portalUserId) ?? []), t]);
    return [...by.values()]
      .map((list) => {
        const sorted = historyOf(list);
        const last = sorted[sorted.length - 1];
        const everything = all.filter((t) => t.portalUserId === last.portalUserId); // "com a pessoa" não depende dos filtros
        return {
          id: last.portalUserId, name: last.employee.name, role: [last.employee.position, last.employee.department].filter(Boolean).join(' · '),
          person: last.person, list: sorted,
          deliveries: sorted.filter((t) => t.kind === 'DELIVERY').length, returns: sorted.filter((t) => t.kind === 'RETURN').length,
          review: sorted.filter((t) => !!legacyOf(t)?.review.length).length,
          inHand: openDeliveries(everything).flatMap((t) => t.items.map((i) => `${itemText(i)}${i.serie ? ` · ${i.serie}` : ''} — desde ${day(t)}`)),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [terms, all]);

  return (
    <>
      <p className="text-xs text-slate-500">{groups.length} funcionário(s) · clique num evento para abrir o termo</p>
      <ul className="grid items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {groups.map((g) => <PersonCard key={g.id} g={g} all={all} onOpen={onOpen} />)}
      </ul>
    </>
  );
}
