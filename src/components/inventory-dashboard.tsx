'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Package, RefreshCw, Plus, X, Check, Search, History, ShieldCheck, Undo2, Wifi, WifiOff, Boxes, UserCheck,
  Clock, FileSpreadsheet, LayoutGrid, Rows3, SlidersHorizontal, Star, AlertTriangle, Pencil, CheckCircle2,
} from 'lucide-react';
import { CustomizePanel } from './inventory/customize';
import { TermPrompt, needsPrompt, type TermEffect } from './terms/term-prompt';
import { ItemDrawer } from './inventory/drawer';
import { usePrefs } from './inventory/prefs';
import { ALERTS, buildCtx, kindOf, toneHex, TONES, tagsOf, type Tag } from './inventory/tags';
import type { Change, Item, SyncInfo, Values } from './inventory/types';
import { AssetCard, Bars, Chip, DiffList, Donut, fmt, Glyph, KINDS, titleOf, Avatar } from './inventory/ui';

const STATUS_TONE: Record<string, string> = { PENDING: TONES.amber, APPLIED: TONES.emerald, REJECTED: TONES.rose, OVERRIDDEN: TONES.violet };
const STATUS_LABEL: Record<string, string> = { PENDING: 'Pendente', APPLIED: 'Aplicada', REJECTED: 'Negada', OVERRIDDEN: 'Sobrescrita' };
const ACTION_LABEL = { CREATE: 'Novo item', UPDATE: 'Edição', DELETE: 'Exclusão' };
const KIND_ORDER = { state: 0, alert: 1, custom: 2, info: 3 } as const;

async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

type Sort = 'recent' | 'name' | 'user' | 'type';
const SORTS: Record<Sort, string> = { recent: 'Mais recentes', name: 'Nome / asset', user: 'Usuário', type: 'Tipo' };
const cmp = (a: string, b: string) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true });

export function InventoryDashboard() {
  const [prefs, setPrefs] = usePrefs();
  const [items, setItems] = useState<Item[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [admin, setAdmin] = useState(false);
  const [lastSync, setLastSync] = useState<SyncInfo | null>(null);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [view, setView] = useState<'assets' | 'pending' | 'history'>('assets');
  const [sheet, setSheet] = useState('ALL');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>('recent');
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [modal, setModal] = useState<{ item: Item | null; sheet: string } | null>(null);
  const [form, setForm] = useState<Values>({});
  const [override, setOverride] = useState<{ id: string; values: Values } | null>(null);
  const [termPrompt, setTermPrompt] = useState<{ effect: TermEffect; label: string; serial: string } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const [inv, ch] = await Promise.all([api('/api/inventory'), api('/api/inventory/changes?limit=200')]);
      setItems(inv.items); setAdmin(inv.admin); setLastSync(inv.lastSync); setChanges(ch.changes); setNow(Date.now());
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

  // "/" foca a busca
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const flash = (ok: boolean, text: string) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 6000); };
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    try { flash(true, await fn()); await refresh(); } catch (e) { flash(false, (e as Error).message); } finally { setBusy(false); }
  };

  /* ───────────── dados derivados ───────────── */

  const sheets = useMemo(() => [...new Set(items.map((i) => i.sheet))], [items]);
  const headers = useMemo(() => [...new Set(items.flatMap((i) => Object.keys(i.data)))], [items]);
  const pending = useMemo(() => changes.filter((c) => c.status === 'PENDING'), [changes]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const accent = toneHex(prefs.accent);

  const ctx = useMemo(() => buildCtx(items, changes, now), [items, changes, now]);
  const tagged = useMemo(
    () => items.map((item) => ({ item, tags: tagsOf(item, ctx, { rules: prefs.rules, alertsOff: prefs.alertsOff, marks: prefs.marks }) })),
    [items, ctx, prefs.rules, prefs.alertsOff, prefs.marks],
  );

  const count = (key: string) => tagged.filter((t) => t.tags.some((x) => x.key === key)).length;
  const alertCounts = useMemo(() => Object.fromEntries(ALERTS.map((a) => [a.key, tagged.filter((t) => t.tags.some((x) => x.key === `alert:${a.key}`)).length])), [tagged]);
  const markedCount = tagged.filter((t) => t.tags.some((x) => x.key === 'mark')).length;

  const stats = useMemo(() => {
    const group = (key: (i: Item) => string) => {
      const m = new Map<string, { label: string; total: number; stock: number }>();
      for (const { item, tags } of tagged) {
        const k = key(item).toUpperCase();
        const e = m.get(k) ?? { label: k, total: 0, stock: 0 };
        e.total++; if (tags.some((t) => t.key === 'state:stock')) e.stock++;
        m.set(k, e);
      }
      return [...m.values()].sort((a, b) => b.total - a.total);
    };
    return { byType: group((i) => i.type || i.sheet), bySheet: group((i) => i.sheet) };
  }, [tagged]);

  // itens da aba + busca (base para contar as tags)
  const pool = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tagged.filter(({ item, tags }) =>
      (sheet === 'ALL' || item.sheet === sheet) &&
      (!q || Object.values(item.data).some((v) => v.toLowerCase().includes(q)) || tags.some((t) => t.label.toLowerCase().includes(q))));
  }, [tagged, sheet, search]);

  const chips = useMemo(() => {
    const m = new Map<string, { tag: Tag; n: number }>();
    for (const { tags } of pool) for (const t of tags) { const e = m.get(t.key); if (e) e.n++; else m.set(t.key, { tag: t, n: 1 }); }
    return [...m.values()].sort((a, b) => KIND_ORDER[a.tag.kind] - KIND_ORDER[b.tag.kind] || b.n - a.n);
  }, [pool]);

  const visible = useMemo(() => {
    const list = pool.filter(({ tags }) => activeTags.every((k) => tags.some((t) => t.key === k)));
    const key = (i: Item) => (sort === 'name' ? titleOf(i) : sort === 'user' ? i.assignedTo || '￿' : sort === 'type' ? `${i.type} ${i.brand} ${i.model}` : '');
    list.sort((a, b) => (sort === 'recent' ? +new Date(b.item.updatedAt) - +new Date(a.item.updatedAt) : cmp(key(a.item), key(b.item))));
    return [...list.filter((x) => prefs.marks[x.item.id]), ...list.filter((x) => !prefs.marks[x.item.id])];
  }, [pool, activeTags, sort, prefs.marks]);

  const groups = useMemo(() => {
    if (sheet !== 'ALL') return [{ name: '', rows: visible }];
    return sheets.map((s) => ({ name: s, rows: visible.filter((r) => r.item.sheet === s) })).filter((g) => g.rows.length);
  }, [visible, sheet, sheets]);

  /* ───────────── ações ───────────── */

  const toggleTag = (key: string) => setActiveTags((a) => (a.includes(key) ? a.filter((k) => k !== key) : [...a, key]));
  const clearFilters = () => { setActiveTags([]); setSearch(''); setSheet('ALL'); };
  const filterTo = (key: string) => { setView('assets'); setSheet('ALL'); setSearch(''); setActiveTags([key]); };
  const setMark = (id: string, tone: string | null) => {
    const marks = { ...prefs.marks };
    if (tone) marks[id] = tone; else delete marks[id];
    setPrefs({ marks });
  };

  const openModal = (item: Item | null) => {
    const sh = item?.sheet ?? (sheet !== 'ALL' ? sheet : sheets[0]);
    const template = item?.data ?? items.find((i) => i.sheet === sh)?.data ?? {};
    setForm(Object.fromEntries(Object.keys(template).map((k) => [k, item ? item.data[k] ?? '' : ''])));
    setOpenId(null);
    setModal({ item, sheet: sh });
  };

  const submit = () => run(async () => {
    if (!modal) return '';
    const body = modal.item
      ? { values: Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== (modal.item!.data[k] ?? ''))) }
      : { sheet: modal.sheet, values: Object.fromEntries(Object.entries(form).filter(([, v]) => v)) };
    const res = await api(modal.item ? `/api/inventory/${modal.item.id}` : '/api/inventory', { method: modal.item ? 'PATCH' : 'POST', body: JSON.stringify(body) });
    setModal(null);
    // entrada/baixa de equipamento com alguém: sugere o termo de entrega/devolução já preparado
    if (needsPrompt(res.terms)) setTermPrompt({ effect: res.terms, label: res.change?.itemLabel || (modal.item ? titleOf(modal.item) : ''), serial: modal.item?.serial ?? '' });
    return res.applied ? 'Alteração aplicada e gravada na planilha.' : 'Alteração enviada para aprovação do administrador.';
  });

  const remove = (i: Item) => {
    if (!confirm(`${admin ? 'Excluir' : 'Solicitar exclusão de'} "${titleOf(i)}"?`)) return;
    setOpenId(null);
    void run(async () => {
      const res = await api(`/api/inventory/${i.id}`, { method: 'DELETE' });
      return res.applied ? 'Item excluído da planilha.' : 'Exclusão enviada para aprovação.';
    });
  };

  const decide = (id: string, decision: 'approve' | 'reject' | 'override', values?: Values) => run(async () => {
    const res = await api(`/api/inventory/changes/${id}`, { method: 'POST', body: JSON.stringify({ decision, values }) });
    setOverride(null);
    if (needsPrompt(res.terms)) setTermPrompt({ effect: res.terms, label: res.change?.itemLabel ?? '', serial: '' });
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

  /* ───────────── apresentação ───────────── */

  const fieldBase = 'rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-[var(--acc)]';
  const field = `${fieldBase} w-full`;
  const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--acc)]';
  const ghost = `${btn} border border-[#243049] text-slate-300 hover:bg-white/5`;
  const compact = prefs.density === 'compact';
  const rootStyle = { '--acc': accent } as React.CSSProperties;

  if (loading) return <div className="p-10 text-center text-slate-400" style={rootStyle}>Carregando estoque…</div>;

  const total = items.length;
  const stockN = count('state:stock');
  const useN = count('state:use');
  const openItem = openId ? itemById.get(openId) : undefined;
  const openTags = openItem ? tagged.find((t) => t.item.id === openItem.id)?.tags ?? [] : [];
  const attention = ALERTS.filter((a) => !prefs.alertsOff.includes(a.key) && a.key !== 'recent' && alertCounts[a.key] > 0);
  const filtering = !!search || sheet !== 'ALL' || !!activeTags.length;

  const kpis = [
    { icon: Boxes, label: 'Ativos no inventário', value: total, tone: accent, part: 1, onClick: clearFilters },
    { icon: Package, label: 'Em estoque', value: stockN, tone: TONES.emerald, part: total ? stockN / total : 0, onClick: () => filterTo('state:stock') },
    { icon: UserCheck, label: 'Em uso', value: useN, tone: TONES.sky, part: total ? useN / total : 0, onClick: () => filterTo('state:use') },
    { icon: Clock, label: 'Aguardando aprovação', value: pending.length, tone: TONES.amber, part: total ? Math.min(pending.length / total, 1) : 0, onClick: () => setView('pending') },
  ];

  return (
    <div className="space-y-6" style={rootStyle}>
      {/* cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Estoque de TI</h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              {live ? <Wifi className="h-3.5 w-3.5 text-emerald-400" /> : <WifiOff className="h-3.5 w-3.5 text-rose-400" />}
              {live ? 'Ao vivo' : 'Reconectando…'}
            </span>
            <span className="inline-flex items-center gap-1.5"><FileSpreadsheet className="h-3.5 w-3.5" />{lastSync ? `Planilha lida ${fmt(lastSync.at)}` : 'Sincronização pendente'}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setCustomizing(true)} className={ghost}><SlidersHorizontal className="h-3.5 w-3.5" /> Personalizar</button>
          {admin && <button disabled={busy} onClick={syncNow} className={ghost}><RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} /> Sincronizar</button>}
          <button onClick={() => openModal(null)} className={`${btn} bg-[var(--acc)] font-semibold text-slate-950 hover:brightness-110`}><Plus className="h-3.5 w-3.5" /> Novo item</button>
        </div>
      </div>

      {/* indicadores */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((k) => (
          <button key={k.label} type="button" onClick={k.onClick} className="group rounded-2xl border border-[#243049] bg-[#131b2e] p-4 text-left transition hover:border-[#3a4c74] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--acc)]">
            <div className="flex items-center justify-between">
              <span className="text-3xl font-bold tabular-nums text-slate-50">{k.value}</span>
              <span className="rounded-lg p-2" style={{ background: `${k.tone}1f`, color: k.tone }}><k.icon className="h-4 w-4" /></span>
            </div>
            <div className="mt-1 text-xs text-slate-400">{k.label}</div>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-[#1b2540]"><div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.round(k.part * 100)}%`, background: k.tone }} /></div>
          </button>
        ))}
      </div>

      {/* precisa de atenção */}
      <section aria-label="Precisa de atenção">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-200"><AlertTriangle className="h-4 w-4 text-amber-400" /> Precisa de atenção</h3>
        {attention.length || markedCount ? (
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {attention.map((a) => (
              <button key={a.key} type="button" onClick={() => filterTo(`alert:${a.key}`)} title={a.hint}
                className="min-w-40 shrink-0 rounded-xl border bg-[#131b2e] p-3 text-left transition hover:brightness-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--acc)]"
                style={{ borderColor: `${TONES[a.tone]}55`, background: `linear-gradient(180deg, ${TONES[a.tone]}14, #131b2e 70%)` }}>
                <div className="text-2xl font-bold tabular-nums" style={{ color: TONES[a.tone] }}>{alertCounts[a.key]}</div>
                <div className="text-xs text-slate-300">{a.label}</div>
              </button>
            ))}
            {!!markedCount && (
              <button type="button" onClick={() => filterTo('mark')} className="min-w-40 shrink-0 rounded-xl border border-[#243049] bg-[#131b2e] p-3 text-left transition hover:brightness-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--acc)]">
                <div className="flex items-center gap-1.5 text-2xl font-bold tabular-nums text-slate-100"><Star className="h-5 w-5 text-amber-300" fill="currentColor" />{markedCount}</div>
                <div className="text-xs text-slate-300">Seus destaques</div>
              </button>
            )}
          </div>
        ) : (
          <p className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300"><CheckCircle2 className="h-4 w-4" /> Nada pendente: todos os itens têm responsável, serial e sistema atualizado.</p>
        )}
      </section>

      {/* visão geral */}
      {prefs.charts && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#243049] bg-[#131b2e] p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-200">Por tipo <span className="font-normal text-slate-500">(verde = em estoque)</span></h3>
            <Bars data={stats.byType.slice(0, 8)} />
          </div>
          <div className="rounded-2xl border border-[#243049] bg-[#131b2e] p-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-200">Por aba da planilha</h3>
            <Donut data={stats.bySheet.map((s) => ({ label: s.label, value: s.total }))} />
          </div>
        </div>
      )}

      {/* abas */}
      <div className="flex gap-1 border-b border-[#243049]" role="tablist">
        {([['assets', 'Ativos', Boxes], ['pending', `Aprovações${pending.length ? ` (${pending.length})` : ''}`, ShieldCheck], ['history', 'Histórico', History]] as const).map(([k, l, Icon]) => (
          <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition ${view === k ? 'border-[var(--acc)] text-slate-50' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>
            <Icon className="h-4 w-4" /> {l}
          </button>
        ))}
      </div>

      {/* ativos */}
      {view === 'assets' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input ref={searchRef} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nome, serial, usuário, tag…   ( / )" className={`${field} pl-9`} />
            </div>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Ordenar" className={fieldBase}>
              {Object.entries(SORTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
            <div className="flex rounded-lg border border-[#243049] p-0.5" role="group" aria-label="Modo de exibição">
              {([['cards', LayoutGrid, 'Cartões'], ['table', Rows3, 'Tabela']] as const).map(([k, Icon, l]) => (
                <button key={k} type="button" aria-pressed={prefs.view === k} onClick={() => setPrefs({ view: k })} title={l}
                  className={`rounded-md p-1.5 transition ${prefs.view === k ? 'bg-[color-mix(in_srgb,var(--acc)_22%,transparent)] text-[var(--acc)]' : 'text-slate-500 hover:text-slate-200'}`}><Icon className="h-4 w-4" /></button>
              ))}
            </div>
          </div>

          {/* abas da planilha */}
          <div className="flex flex-wrap gap-1.5">
            {[['ALL', 'Todas', items.length] as const, ...sheets.map((s) => [s, s, items.filter((i) => i.sheet === s).length] as const)].map(([k, l, n]) => (
              <button key={k} type="button" aria-pressed={sheet === k} onClick={() => setSheet(k)}
                className={`rounded-lg border px-3 py-1 text-xs transition ${sheet === k ? 'border-[var(--acc)] bg-[color-mix(in_srgb,var(--acc)_16%,transparent)] text-slate-50' : 'border-[#243049] text-slate-400 hover:text-slate-200'}`}>
                {l} <span className="opacity-60">{n}</span>
              </button>
            ))}
          </div>

          {/* tags reconhecidas */}
          {!!chips.length && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Filtrar por tag">
              {chips.map(({ tag, n }) => <Chip key={tag.key} tag={tag} count={n} active={activeTags.includes(tag.key)} onClick={() => toggleTag(tag.key)} />)}
              {filtering && <button type="button" onClick={clearFilters} className="ml-1 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100"><X className="h-3.5 w-3.5" /> Limpar filtros</button>}
            </div>
          )}

          <p className="text-xs text-slate-500">{visible.length} de {items.length} itens</p>

          {!visible.length && (
            <div className="rounded-2xl border border-dashed border-[#2b3957] py-12 text-center">
              <p className="text-sm text-slate-300">Nenhum item com esses filtros.</p>
              {filtering && <button onClick={clearFilters} className={`${ghost} mt-3`}>Limpar filtros</button>}
            </div>
          )}

          {prefs.view === 'cards' ? groups.map((g) => (
            <section key={g.name || 'all'} className="space-y-2.5">
              {g.name && <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-200"><Glyph item={{ type: g.rows[0].item.type, sheet: g.name }} size="sm" />{g.name}<span className="font-normal text-slate-500">{g.rows.length}</span></h3>}
              <div className={`grid sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 ${compact ? 'gap-2' : 'gap-3'}`}>
                {g.rows.map(({ item, tags }) => (
                  <AssetCard key={item.id} item={item} tags={tags} mark={prefs.marks[item.id]} compact={compact}
                    onOpen={() => setOpenId(item.id)} onStar={() => setMark(item.id, prefs.marks[item.id] ? null : 'amber')} />
                ))}
              </div>
            </section>
          )) : !!visible.length && (
            <div className="overflow-x-auto rounded-2xl border border-[#243049]">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#131b2e] text-xs text-slate-400">
                  <tr>{['', 'Item', 'Serial', 'Usuário', 'Local', ...prefs.columns.filter((c) => headers.includes(c)), 'Tags'].map((h, i) => <th key={`${h}${i}`} className="px-3 py-2.5 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-[#1b2540]">
                  {visible.map(({ item, tags }) => {
                    const mark = prefs.marks[item.id];
                    return (
                      <tr key={item.id} onClick={() => setOpenId(item.id)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(item.id); }}
                        className="cursor-pointer text-slate-300 transition hover:bg-white/[0.03] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--acc)]"
                        style={mark ? { boxShadow: `inset 3px 0 0 ${toneHex(mark)}` } : undefined}>
                        <td className={`px-3 ${compact ? 'py-1.5' : 'py-2.5'}`} title={KINDS[kindOf(item)].label}><Glyph item={item} size="sm" /></td>
                        <td className="px-3"><div className="font-mono text-[13px] font-semibold text-slate-100">{titleOf(item)}</div><div className="text-xs text-slate-500">{[item.brand, item.model].filter(Boolean).join(' ') || '—'}</div></td>
                        <td className="px-3 font-mono text-xs">{item.serial || <span className="text-slate-600">—</span>}</td>
                        <td className="px-3">{item.assignedTo ? <span className="flex items-center gap-2"><Avatar name={item.assignedTo} />{item.assignedTo}</span> : <span className="text-slate-600">—</span>}</td>
                        <td className="px-3">{item.location || <span className="text-slate-600">—</span>}</td>
                        {prefs.columns.filter((c) => headers.includes(c)).map((c) => <td key={c} className="px-3 text-xs">{item.data[c] || <span className="text-slate-600">—</span>}</td>)}
                        <td className="px-3"><div className="flex flex-wrap gap-1">{tags.filter((t) => t.key !== 'mark').slice(0, 3).map((t) => <Chip key={t.key} tag={t} small />)}</div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!admin && <p className="text-xs text-slate-500">Suas alterações ficam pendentes até o administrador aprovar.</p>}
        </div>
      )}

      {/* aprovações */}
      {view === 'pending' && (
        <div className="space-y-3">
          {!pending.length && <p className="rounded-2xl border border-dashed border-[#2b3957] py-12 text-center text-sm text-slate-400">Nenhuma alteração aguardando aprovação.</p>}
          {pending.map((c) => {
            const cur = c.itemId ? itemById.get(c.itemId)?.data : undefined;
            const ov = override?.id === c.id ? override : null;
            return (
              <div key={c.id} className="rounded-2xl border border-amber-500/25 bg-[#131b2e] p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="text-slate-200"><b>{c.authorName}</b> propôs <span className="text-[var(--acc)]">{ACTION_LABEL[c.action]}</span> em <b>{c.itemLabel}</b> <span className="text-slate-500">({c.sheet} · {fmt(c.createdAt)})</span></div>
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
                        <input value={ov.values[k]} onChange={(e) => setOverride({ id: c.id, values: { ...ov.values, [k]: e.target.value } })} className={`${field} mt-0.5`} />
                      </label>
                    ))}
                    <div className="flex gap-2">
                      <button disabled={busy} onClick={() => decide(c.id, 'override', ov.values)} className={`${btn} bg-violet-600 text-white`}>Aplicar meus valores</button>
                      <button onClick={() => setOverride(null)} className={ghost}>Cancelar</button>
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
          {!changes.length && <p className="rounded-2xl border border-dashed border-[#2b3957] py-12 text-center text-sm text-slate-400">Sem alterações registradas ainda. Elas aparecem aqui quando alguém edita pelo painel ou direto na planilha.</p>}
          {changes.filter((c) => c.status !== 'PENDING').map((c) => (
            <div key={c.id} className="rounded-2xl border border-[#243049] bg-[#131b2e] p-3.5">
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-sm">
                <span className="rounded-full border px-2 py-0.5 text-xs font-medium" style={{ color: STATUS_TONE[c.status], borderColor: `${STATUS_TONE[c.status]}55`, background: `${STATUS_TONE[c.status]}1a` }}>{STATUS_LABEL[c.status]}</span>
                <span className="text-slate-200">{ACTION_LABEL[c.action]} · <b>{c.itemLabel}</b></span>
                <span className="text-xs text-slate-500">por {c.authorName}{c.decidedBy && c.decidedBy !== c.authorName ? ` · decidido por ${c.decidedBy}` : ''} · {fmt(c.createdAt)}{c.source === 'SPREADSHEET' ? ' · via planilha' : ''}</span>
                {admin && c.action === 'UPDATE' && c.itemId && (c.status === 'APPLIED' || c.status === 'OVERRIDDEN') && itemById.has(c.itemId) && (
                  <button disabled={busy} onClick={() => revert(c)} className={`${ghost} ml-auto`}><Undo2 className="h-3.5 w-3.5" /> Reverter</button>
                )}
              </div>
              <DiffList diff={c.diff} />
            </div>
          ))}
        </div>
      )}

      {/* detalhes do item */}
      {openItem && (
        <ItemDrawer item={openItem} tags={openTags} mark={prefs.marks[openItem.id]} busy={busy}
          history={changes.filter((c) => c.itemId === openItem.id).slice(0, 8)}
          onClose={() => setOpenId(null)} onEdit={() => openModal(openItem)} onDelete={() => remove(openItem)} onMark={(t) => setMark(openItem.id, t)} />
      )}

      {customizing && <CustomizePanel prefs={prefs} headers={headers} alertCounts={alertCounts} onChange={setPrefs} onClose={() => setCustomizing(false)} />}

      {/* criar / editar */}
      {modal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={() => setModal(null)}>
          <div role="dialog" aria-label={modal.item ? 'Editar item' : 'Novo item'} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#243049] bg-[#0c1220] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-semibold text-slate-100">{modal.item ? `Editar ${titleOf(modal.item)}` : 'Novo item'}</h3>
              <button onClick={() => setModal(null)} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
            </div>
            {!modal.item && (
              <label className="mb-3 block text-xs text-slate-400">Aba da planilha
                <select value={modal.sheet} onChange={(e) => {
                  const t = items.find((i) => i.sheet === e.target.value)?.data ?? {};
                  setForm(Object.fromEntries(Object.keys(t).map((k) => [k, ''])));
                  setModal({ item: null, sheet: e.target.value });
                }} className={`${field} mt-0.5`}>{sheets.map((s) => <option key={s}>{s}</option>)}</select>
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {Object.keys(form).map((k) => (
                <label key={k} className="block text-xs text-slate-400">{k}
                  <input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} className={`${field} mt-0.5`} />
                </label>
              ))}
            </div>
            <p className={`mt-3 text-xs ${admin ? 'text-slate-500' : 'text-amber-300'}`}>{admin ? 'A alteração é gravada na planilha e fica no histórico.' : 'Sua alteração será enviada para aprovação do administrador.'}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setModal(null)} className={ghost}>Cancelar</button>
              <button disabled={busy} onClick={submit} className={`${btn} bg-[var(--acc)] font-semibold text-slate-950 hover:brightness-110`}>{admin ? 'Salvar na planilha' : 'Enviar para aprovação'}</button>
            </div>
          </div>
        </div>
      )}

      {termPrompt && <TermPrompt effect={termPrompt.effect} itemLabel={termPrompt.label} serial={termPrompt.serial} admin={admin} onClose={() => { setTermPrompt(null); void refresh(); }} />}

      {msg && (
        <div role="status" className={`fixed bottom-5 left-1/2 z-[60] max-w-[90vw] -translate-x-1/2 rounded-xl border px-4 py-2.5 text-sm shadow-xl backdrop-blur ${msg.ok ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200' : 'border-rose-500/40 bg-rose-950/90 text-rose-200'}`}>{msg.text}</div>
      )}
    </div>
  );
}
