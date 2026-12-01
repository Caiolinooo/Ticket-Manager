'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Package, RefreshCw, Plus, Pencil, Trash2, X, Check, Search, History, ShieldCheck,
  Undo2, Wifi, WifiOff, Boxes, UserCheck, Clock, FileSpreadsheet,
} from 'lucide-react';

type Values = Record<string, string>;
type Diff = Record<string, { from: string; to: string }>;

interface Item {
  id: string; sheet: string; rowKey: string; type: string; brand: string; model: string; serial: string;
  assetName: string; assignedTo: string; status: string; location: string; data: Values; updatedAt: string;
}
interface Change {
  id: string; itemId: string | null; sheet: string; itemLabel: string; action: 'CREATE' | 'UPDATE' | 'DELETE';
  diff: Diff; source: 'DASHBOARD' | 'SPREADSHEET'; status: 'PENDING' | 'APPLIED' | 'REJECTED' | 'OVERRIDDEN';
  authorName: string; decidedBy?: string | null; decidedAt?: string | null; note?: string | null; createdAt: string;
}
interface SyncInfo { at: number; created: number; updated: number; deleted: number; total: number }

const inStock = (i: Item) => /estoque/i.test(i.status) || /^estoque$/i.test(i.assignedTo.trim());
const inUse = (i: Item) => !inStock(i) && /uso/i.test(i.status);
const fmt = (d: string | number) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const STATUS_BADGE: Record<string, string> = {
  PENDING: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  APPLIED: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  REJECTED: 'bg-rose-500/20 text-rose-300 border-rose-500/30',
  OVERRIDDEN: 'bg-violet-500/20 text-violet-300 border-violet-500/30',
};
const STATUS_LABEL: Record<string, string> = { PENDING: 'Pendente', APPLIED: 'Aplicada', REJECTED: 'Negada', OVERRIDDEN: 'Sobrescrita' };
const ACTION_LABEL = { CREATE: 'Novo item', UPDATE: 'Edição', DELETE: 'Exclusão' };

const PALETTE = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6', '#ef4444', '#84cc16'];

async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

/* ───────────── gráficos ───────────── */

function Donut({ data }: { data: { label: string; value: number }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const R = 42, C = 2 * Math.PI * R;
  const offsets = data.map((_, i) => data.slice(0, i).reduce((s, d) => s + (d.value / total) * C, 0));
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className="h-28 w-28 -rotate-90 shrink-0">
        <circle cx="50" cy="50" r={R} fill="none" stroke="#1e293b" strokeWidth="14" />
        {data.map((d, i) => {
          const len = (d.value / total) * C;
          return (
            <circle key={d.label} cx="50" cy="50" r={R} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="14"
              strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offsets[i]} className="transition-all duration-700" />
          );
        })}
      </svg>
      <ul className="space-y-1 text-xs">
        {data.map((d, i) => (
          <li key={d.label} className="flex items-center gap-2 text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
            {d.label || '—'} <b className="text-slate-100">{d.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Bars({ data }: { data: { label: string; total: number; stock: number }[] }) {
  const max = Math.max(...data.map((d) => d.total), 1);
  return (
    <div className="space-y-2">
      {data.map((d) => (
        <div key={d.label}>
          <div className="mb-0.5 flex justify-between text-xs text-slate-300">
            <span>{d.label || '—'}</span><span><b className="text-slate-100">{d.total}</b> · {d.stock} em estoque</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-800">
            <div className="flex h-full transition-all duration-700" style={{ width: `${(d.total / max) * 100}%` }}>
              <div className="bg-emerald-500" style={{ width: `${d.total ? (d.stock / d.total) * 100 : 0}%` }} />
              <div className="flex-1 bg-indigo-500" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Kpi({ icon: Icon, label, value, tone }: { icon: React.ElementType; label: string; value: number | string; tone: string }) {
  return (
    <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4">
      <div className={`mb-2 inline-flex rounded-lg p-2 ${tone}`}><Icon className="h-4 w-4" /></div>
      <div className="text-2xl font-bold text-slate-100">{value}</div>
      <div className="text-xs text-slate-400">{label}</div>
    </div>
  );
}

/* ───────────── diff ───────────── */

function DiffList({ diff, current }: { diff: Diff; current?: Values }) {
  return (
    <ul className="space-y-0.5 text-xs">
      {Object.entries(diff).map(([k, d]) => (
        <li key={k} className="text-slate-300">
          <span className="text-slate-500">{k}:</span>{' '}
          <span className="rounded bg-rose-500/10 px-1 text-rose-300 line-through">{d.from || '∅'}</span>{' → '}
          <span className="rounded bg-emerald-500/10 px-1 text-emerald-300">{d.to || '∅'}</span>
          {current && (current[k] ?? '') !== d.from && (
            <span className="ml-2 text-amber-400">⚠ valor atual na planilha: {current[k] || '∅'}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ───────────── componente principal ───────────── */

export function InventoryDashboard() {
  const [items, setItems] = useState<Item[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [admin, setAdmin] = useState(false);
  const [lastSync, setLastSync] = useState<SyncInfo | null>(null);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [view, setView] = useState<'assets' | 'pending' | 'history'>('assets');
  const [sheet, setSheet] = useState('ALL');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'STOCK' | 'USE'>('ALL');
  const [modal, setModal] = useState<{ item: Item | null; sheet: string } | null>(null);
  const [form, setForm] = useState<Values>({});
  const [override, setOverride] = useState<{ id: string; values: Values } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [inv, ch] = await Promise.all([api('/api/inventory'), api('/api/inventory/changes?limit=200')]);
      setItems(inv.items); setAdmin(inv.admin); setLastSync(inv.lastSync); setChanges(ch.changes);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  // tempo real: SSE + refresh de segurança a cada 30 s
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const first = setTimeout(() => void refresh(), 0);
    const es = new EventSource('/api/inventory/stream');
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener('change', () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refresh(), 300);
    });
    const poll = setInterval(() => void refresh(), 30000);
    return () => { clearTimeout(first); es.close(); clearInterval(poll); if (timer.current) clearTimeout(timer.current); };
  }, [refresh]);

  const flash = (ok: boolean, text: string) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 6000); };
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try { flash(true, await fn()); await refresh(); } catch (e) { flash(false, (e as Error).message); } finally { setBusy(false); }
  };

  const sheets = useMemo(() => [...new Set(items.map((i) => i.sheet))], [items]);
  const pending = useMemo(() => changes.filter((c) => c.status === 'PENDING'), [changes]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const stats = useMemo(() => {
    const group = (key: (i: Item) => string) => {
      const m = new Map<string, { label: string; total: number; stock: number }>();
      for (const i of items) {
        const k = key(i).toUpperCase();
        const e = m.get(k) ?? { label: k, total: 0, stock: 0 };
        e.total++; if (inStock(i)) e.stock++;
        m.set(k, e);
      }
      return [...m.values()].sort((a, b) => b.total - a.total);
    };
    return {
      total: items.length,
      stock: items.filter(inStock).length,
      use: items.filter(inUse).length,
      byType: group((i) => i.type || i.sheet),
      bySheet: group((i) => i.sheet),
    };
  }, [items]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) =>
      (sheet === 'ALL' || i.sheet === sheet) &&
      (statusFilter === 'ALL' || (statusFilter === 'STOCK' ? inStock(i) : inUse(i))) &&
      (!q || Object.values(i.data).some((v) => v.toLowerCase().includes(q))));
  }, [items, sheet, search, statusFilter]);

  const openModal = (item: Item | null) => {
    const sh = item?.sheet ?? (sheet !== 'ALL' ? sheet : sheets[0]);
    const template = item?.data ?? items.find((i) => i.sheet === sh)?.data ?? {};
    setForm(Object.fromEntries(Object.keys(template).map((k) => [k, item ? item.data[k] ?? '' : ''])));
    setModal({ item, sheet: sh });
  };

  const submit = () => run(async () => {
    if (!modal) return '';
    const body = modal.item
      ? { values: Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== (modal.item!.data[k] ?? ''))) }
      : { sheet: modal.sheet, values: Object.fromEntries(Object.entries(form).filter(([, v]) => v)) };
    const res = await api(modal.item ? `/api/inventory/${modal.item.id}` : '/api/inventory', { method: modal.item ? 'PATCH' : 'POST', body: JSON.stringify(body) });
    setModal(null);
    return res.applied ? 'Alteração aplicada e gravada na planilha.' : 'Alteração enviada para aprovação do administrador.';
  });

  const remove = (i: Item) => {
    if (!confirm(`${admin ? 'Excluir' : 'Solicitar exclusão de'} "${i.assetName || i.serial || i.model}"?`)) return;
    void run(async () => {
      const res = await api(`/api/inventory/${i.id}`, { method: 'DELETE' });
      return res.applied ? 'Item excluído da planilha.' : 'Exclusão enviada para aprovação.';
    });
  };

  const decide = (id: string, decision: 'approve' | 'reject' | 'override', values?: Values) => run(async () => {
    await api(`/api/inventory/changes/${id}`, { method: 'POST', body: JSON.stringify({ decision, values }) });
    setOverride(null);
    return decision === 'reject' ? 'Alteração negada.' : 'Alteração aplicada na planilha.';
  });

  const revert = (c: Change) => {
    if (!c.itemId || !confirm('Reverter esta alteração para os valores anteriores?')) return;
    void run(async () => {
      const values = Object.fromEntries(Object.entries(c.diff).map(([k, d]) => [k, d.from]));
      await api(`/api/inventory/${c.itemId}`, { method: 'PATCH', body: JSON.stringify({ values }) });
      return 'Alteração revertida.';
    });
  };

  const syncNow = () => run(async () => {
    const r = await api('/api/inventory/sync', { method: 'POST' });
    return `Planilha sincronizada: ${r.total} itens (${r.created} novos, ${r.updated} alterados, ${r.deleted} removidos).`;
  });

  const input = 'w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-500';
  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50';

  if (loading) return <div className="p-10 text-center text-slate-400">Carregando estoque…</div>;

  return (
    <div className="space-y-5">
      {/* cabeçalho */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-100"><Package className="h-5 w-5 text-indigo-400" /> Estoque de TI</h2>
          <p className="flex items-center gap-2 text-xs text-slate-400">
            {live ? <Wifi className="h-3.5 w-3.5 text-emerald-400" /> : <WifiOff className="h-3.5 w-3.5 text-rose-400" />}
            {live ? 'Ao vivo' : 'Reconectando…'} · <FileSpreadsheet className="h-3.5 w-3.5" />
            {lastSync ? `planilha lida ${fmt(lastSync.at)}` : 'sincronização pendente'}
          </p>
        </div>
        <div className="flex gap-2">
          {admin && <button disabled={busy} onClick={syncNow} className={`${btn} border border-slate-700 text-slate-200 hover:bg-slate-800`}><RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Sincronizar</button>}
          <button onClick={() => openModal(null)} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-500`}><Plus className="h-3.5 w-3.5" /> Novo item</button>
        </div>
      </div>

      {msg && <div className={`rounded-lg border px-3 py-2 text-sm ${msg.ok ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-rose-500/30 bg-rose-500/10 text-rose-300'}`}>{msg.text}</div>}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={Boxes} label="Ativos no inventário" value={stats.total} tone="bg-indigo-500/20 text-indigo-300" />
        <Kpi icon={Package} label="Em estoque (disponíveis)" value={stats.stock} tone="bg-emerald-500/20 text-emerald-300" />
        <Kpi icon={UserCheck} label="Em uso" value={stats.use} tone="bg-sky-500/20 text-sky-300" />
        <Kpi icon={Clock} label="Aguardando aprovação" value={pending.length} tone="bg-amber-500/20 text-amber-300" />
      </div>

      {/* gráficos */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4">
          <h3 className="mb-3 text-sm font-semibold text-slate-200">Por tipo <span className="font-normal text-slate-500">(verde = em estoque)</span></h3>
          <Bars data={stats.byType.slice(0, 8)} />
        </div>
        <div className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-4">
          <h3 className="mb-3 text-sm font-semibold text-slate-200">Por planilha</h3>
          <Donut data={stats.bySheet.map((s) => ({ label: s.label, value: s.total }))} />
        </div>
      </div>

      {/* abas de visão */}
      <div className="flex gap-1 border-b border-slate-700/60">
        {([['assets', 'Ativos', Boxes], ['pending', `Aprovações${pending.length ? ` (${pending.length})` : ''}`, ShieldCheck], ['history', 'Histórico', History]] as const).map(([k, l, Icon]) => (
          <button key={k} onClick={() => setView(k)} className={`flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${view === k ? 'border-indigo-500 text-indigo-300' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>
            <Icon className="h-4 w-4" /> {l}
          </button>
        ))}
      </div>

      {/* ativos */}
      {view === 'assets' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por qualquer campo…" className={`${input} pl-9`} />
            </div>
            <select value={sheet} onChange={(e) => setSheet(e.target.value)} className={`${input} w-auto`}>
              <option value="ALL">Todas as planilhas</option>{sheets.map((s) => <option key={s}>{s}</option>)}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} className={`${input} w-auto`}>
              <option value="ALL">Todos</option><option value="STOCK">Em estoque</option><option value="USE">Em uso</option>
            </select>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-700/60">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/60 text-xs uppercase text-slate-400">
                <tr>{['Tipo', 'Marca / Modelo', 'Serial', 'Asset', 'Usuário', 'Status', 'Local', ''].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {visible.map((i) => (
                  <tr key={i.id} className="text-slate-300 transition hover:bg-slate-800/40">
                    <td className="px-3 py-2"><span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs">{i.type || i.sheet}</span></td>
                    <td className="px-3 py-2">{[i.brand, i.model].filter(Boolean).join(' ') || '—'}</td>
                    <td className="px-3 py-2 font-mono text-xs">{i.serial || '—'}</td>
                    <td className="px-3 py-2">{i.assetName || '—'}</td>
                    <td className="px-3 py-2">{i.assignedTo || '—'}</td>
                    <td className="px-3 py-2">
                      {i.status ? <span className={`rounded-full border px-2 py-0.5 text-xs ${inStock(i) ? STATUS_BADGE.APPLIED : 'border-slate-600 bg-slate-700/30'}`}>{i.status}</span> : inStock(i) ? <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_BADGE.APPLIED}`}>ESTOQUE</span> : '—'}
                    </td>
                    <td className="px-3 py-2">{i.location || '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <button onClick={() => openModal(i)} title="Editar" className="p-1 text-slate-400 hover:text-indigo-300"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => remove(i)} title="Excluir" className="p-1 text-slate-400 hover:text-rose-400"><Trash2 className="h-4 w-4" /></button>
                    </td>
                  </tr>
                ))}
                {!visible.length && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-500">Nenhum item encontrado.</td></tr>}
              </tbody>
            </table>
          </div>
          {!admin && <p className="text-xs text-slate-500">Suas alterações ficam pendentes até o administrador aprovar.</p>}
        </div>
      )}

      {/* aprovações */}
      {view === 'pending' && (
        <div className="space-y-3">
          {!pending.length && <p className="py-8 text-center text-sm text-slate-500">Nenhuma alteração aguardando aprovação.</p>}
          {pending.map((c) => {
            const cur = c.itemId ? itemById.get(c.itemId)?.data : undefined;
            const ov = override?.id === c.id ? override : null;
            return (
              <div key={c.id} className="rounded-xl border border-amber-500/20 bg-slate-900/60 p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="text-slate-200"><b>{c.authorName}</b> propôs <span className="text-indigo-300">{ACTION_LABEL[c.action]}</span> em <b>{c.itemLabel}</b> <span className="text-slate-500">({c.sheet} · {fmt(c.createdAt)})</span></div>
                  {admin && !ov && (
                    <div className="flex gap-1.5">
                      <button disabled={busy} onClick={() => decide(c.id, 'approve')} className={`${btn} bg-emerald-600 text-white hover:bg-emerald-500`}><Check className="h-3.5 w-3.5" /> Aprovar</button>
                      <button disabled={busy} onClick={() => setOverride({ id: c.id, values: Object.fromEntries(Object.entries(c.diff).map(([k, d]) => [k, d.to])) })} className={`${btn} bg-violet-600 text-white hover:bg-violet-500`}><Pencil className="h-3.5 w-3.5" /> Sobrescrever</button>
                      <button disabled={busy} onClick={() => decide(c.id, 'reject')} className={`${btn} bg-rose-600 text-white hover:bg-rose-500`}><X className="h-3.5 w-3.5" /> Negar</button>
                    </div>
                  )}
                </div>
                {ov ? (
                  <div className="space-y-2">
                    {Object.keys(ov.values).map((k) => (
                      <label key={k} className="block text-xs text-slate-400">{k}
                        <input value={ov.values[k]} onChange={(e) => setOverride({ id: c.id, values: { ...ov.values, [k]: e.target.value } })} className={`${input} mt-0.5`} />
                      </label>
                    ))}
                    <div className="flex gap-2">
                      <button disabled={busy} onClick={() => decide(c.id, 'override', ov.values)} className={`${btn} bg-violet-600 text-white`}>Aplicar meus valores</button>
                      <button onClick={() => setOverride(null)} className={`${btn} border border-slate-700 text-slate-300`}>Cancelar</button>
                    </div>
                  </div>
                ) : <DiffList diff={c.diff} current={cur} />}
              </div>
            );
          })}
        </div>
      )}

      {/* histórico */}
      {view === 'history' && (
        <div className="space-y-2">
          {!changes.length && <p className="py-8 text-center text-sm text-slate-500">Sem alterações registradas ainda.</p>}
          {changes.filter((c) => c.status !== 'PENDING').map((c) => (
            <div key={c.id} className="rounded-xl border border-slate-700/60 bg-slate-900/60 p-3">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
                <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_BADGE[c.status]}`}>{STATUS_LABEL[c.status]}</span>
                <span className="text-slate-200">{ACTION_LABEL[c.action]} · <b>{c.itemLabel}</b></span>
                <span className="text-xs text-slate-500">por {c.authorName}{c.decidedBy && c.decidedBy !== c.authorName ? ` · decidido por ${c.decidedBy}` : ''} · {fmt(c.createdAt)}{c.source === 'SPREADSHEET' ? ' · via planilha' : ''}</span>
                {admin && c.action === 'UPDATE' && c.itemId && (c.status === 'APPLIED' || c.status === 'OVERRIDDEN') && itemById.has(c.itemId) && (
                  <button disabled={busy} onClick={() => revert(c)} className={`${btn} ml-auto border border-slate-700 text-slate-300 hover:bg-slate-800`}><Undo2 className="h-3.5 w-3.5" /> Reverter</button>
                )}
              </div>
              <DiffList diff={c.diff} />
            </div>
          ))}
        </div>
      )}

      {/* modal editar/criar */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => setModal(null)}>
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-semibold text-slate-100">{modal.item ? `Editar ${modal.item.assetName || modal.item.serial || modal.item.model}` : 'Novo item'}</h3>
              <button onClick={() => setModal(null)} className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
            </div>
            {!modal.item && (
              <label className="mb-3 block text-xs text-slate-400">Planilha (aba)
                <select value={modal.sheet} onChange={(e) => {
                  const t = items.find((i) => i.sheet === e.target.value)?.data ?? {};
                  setForm(Object.fromEntries(Object.keys(t).map((k) => [k, ''])));
                  setModal({ item: null, sheet: e.target.value });
                }} className={`${input} mt-0.5`}>{sheets.map((s) => <option key={s}>{s}</option>)}</select>
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {Object.keys(form).map((k) => (
                <label key={k} className="block text-xs text-slate-400">{k}
                  <input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} className={`${input} mt-0.5`} />
                </label>
              ))}
            </div>
            {!admin && <p className="mt-3 text-xs text-amber-300">Sua alteração será enviada para aprovação do administrador.</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setModal(null)} className={`${btn} border border-slate-700 text-slate-300`}>Cancelar</button>
              <button disabled={busy} onClick={submit} className={`${btn} bg-indigo-600 text-white hover:bg-indigo-500`}>{admin ? 'Salvar na planilha' : 'Enviar para aprovação'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
