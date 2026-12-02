'use client';

import React from 'react';
import { Cpu, Laptop, MapPin, Monitor, Package, Printer, Server, Smartphone, Star } from 'lucide-react';
import { kindOf, toneHex, type AssetKind, type Tag } from './tags';
import type { Diff, Item, Values } from './types';

export const fmt = (d: string | number) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export const KINDS: Record<AssetKind, { icon: React.ElementType; color: string; label: string }> = {
  laptop: { icon: Laptop, color: '#818cf8', label: 'Notebook' },
  desktop: { icon: Cpu, color: '#a78bfa', label: 'Desktop' },
  server: { icon: Server, color: '#fb923c', label: 'Servidor' },
  monitor: { icon: Monitor, color: '#22d3ee', label: 'Monitor' },
  phone: { icon: Smartphone, color: '#34d399', label: 'Celular' },
  printer: { icon: Printer, color: '#fbbf24', label: 'Impressora' },
  other: { icon: Package, color: '#94a3b8', label: 'Outro' },
};

export const titleOf = (i: Item) => i.assetName || i.serial || [i.brand, i.model].filter(Boolean).join(' ') || i.rowKey;

export function Glyph({ item, size = 'md' }: { item: Pick<Item, 'type' | 'sheet'>; size?: 'sm' | 'md' | 'lg' }) {
  const k = KINDS[kindOf(item)];
  const Icon = k.icon;
  const box = size === 'lg' ? 'h-12 w-12 rounded-xl' : size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-10 w-10 rounded-xl';
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${box}`} style={{ background: `${k.color}1f`, color: k.color, boxShadow: `inset 0 0 0 1px ${k.color}40` }} title={k.label}>
      <Icon className={size === 'lg' ? 'h-6 w-6' : size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />
    </span>
  );
}

export function Chip({ tag, active, count, onClick, small }: { tag: Tag; active?: boolean; count?: number; onClick?: () => void; small?: boolean }) {
  const style: React.CSSProperties = { color: tag.tone, background: active ? `${tag.tone}38` : `${tag.tone}1a`, borderColor: active ? tag.tone : `${tag.tone}40` };
  const cls = `inline-flex items-center gap-1 whitespace-nowrap rounded-full border font-medium ${small ? 'px-2 py-px text-[11px]' : 'px-2.5 py-0.5 text-xs'}`;
  const body = <>{tag.label}{count !== undefined && <span className="opacity-70">{count}</span>}</>;
  return onClick
    ? <button type="button" onClick={onClick} title={tag.hint} aria-pressed={active} className={`${cls} transition hover:brightness-125 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2`} style={style}>{body}</button>
    : <span title={tag.hint} className={cls} style={style}>{body}</span>;
}

const HUES = ['#818cf8', '#34d399', '#fbbf24', '#f472b6', '#22d3ee', '#a78bfa', '#fb923c', '#a3e635'];
export function Avatar({ name }: { name: string }) {
  const parts = name.split(/[.\s_-]+/).filter(Boolean);
  const initials = ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  const hue = HUES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length];
  return <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold" style={{ background: `${hue}26`, color: hue }}>{initials}</span>;
}

/** Cartão no estilo "etiqueta de patrimônio". */
export function AssetCard({ item, tags, mark, compact, onOpen, onStar }: {
  item: Item; tags: Tag[]; mark?: string; compact: boolean; onOpen: () => void; onStar: () => void;
}) {
  const stateTag = tags.find((t) => t.kind === 'state');
  const edge = mark ? toneHex(mark) : tags.find((t) => t.kind === 'alert' && t.key !== 'alert:recent')?.tone ?? stateTag?.tone ?? '#334155';
  const sub = [item.brand, item.model].filter(Boolean).join(' ');
  const shown = tags.filter((t) => t.key !== 'mark');
  return (
    <article
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
      tabIndex={0}
      role="button"
      className="group relative cursor-pointer overflow-hidden rounded-2xl border border-[#243049] bg-[#131b2e] transition hover:-translate-y-0.5 hover:border-[color-mix(in_srgb,var(--acc)_55%,#243049)] hover:shadow-[0_8px_28px_-12px_var(--acc)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--acc)]"
    >
      <span className="absolute inset-y-0 left-0 w-1" style={{ background: edge }} />
      <div className={`flex items-start gap-3 ${compact ? 'p-3 pl-4' : 'p-4 pl-5'}`}>
        <Glyph item={item} />
        <div className="min-w-0 flex-1">
          <h4 className="truncate font-mono text-sm font-semibold tracking-tight text-slate-100">{titleOf(item)}</h4>
          <p className="truncate text-xs text-slate-400">{sub || KINDS[kindOf(item)].label}</p>
        </div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onStar(); }}
          aria-label={mark ? 'Remover destaque' : 'Destacar item'}
          className={`rounded-md p-1 transition ${mark ? '' : 'text-slate-600 opacity-0 hover:text-amber-300 group-hover:opacity-100 focus-visible:opacity-100'}`}
          style={mark ? { color: toneHex(mark) } : undefined}
        >
          <Star className="h-4 w-4" fill={mark ? 'currentColor' : 'none'} />
        </button>
      </div>
      <div className={`border-t border-dashed border-[#2b3957] ${compact ? 'px-4 py-2' : 'px-5 py-3'}`}>
        <div className="flex items-center justify-between gap-2 text-xs text-slate-300">
          <span className="flex min-w-0 items-center gap-1.5">
            {item.assignedTo ? <><Avatar name={item.assignedTo} /><span className="truncate">{item.assignedTo}</span></> : <span className="text-slate-500">Sem usuário</span>}
          </span>
          {item.location && <span className="flex min-w-0 items-center gap-1 text-slate-500"><MapPin className="h-3 w-3 shrink-0" /><span className="truncate">{item.location}</span></span>}
        </div>
        {!!shown.length && <div className={`flex flex-wrap gap-1 ${compact ? 'mt-1.5' : 'mt-2.5'}`}>{shown.slice(0, 4).map((t) => <Chip key={t.key} tag={t} small />)}{shown.length > 4 && <span className="text-[11px] text-slate-500">+{shown.length - 4}</span>}</div>}
      </div>
    </article>
  );
}

/* ───────────── gráficos ───────────── */

const PALETTE = ['#22d3ee', '#818cf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#a3e635'];

export function Donut({ data }: { data: { label: string; value: number }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  const R = 42, C = 2 * Math.PI * R;
  const offsets = data.map((_, i) => data.slice(0, i).reduce((s, d) => s + (d.value / total) * C, 0));
  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 100 100" className="h-28 w-28 shrink-0 -rotate-90" role="img" aria-label="Distribuição por aba">
        <circle cx="50" cy="50" r={R} fill="none" stroke="#1b2540" strokeWidth="13" />
        {data.map((d, i) => {
          const len = (d.value / total) * C;
          return <circle key={d.label} cx="50" cy="50" r={R} fill="none" stroke={PALETTE[i % PALETTE.length]} strokeWidth="13" strokeDasharray={`${Math.max(len - 1, 0)} ${C - Math.max(len - 1, 0)}`} strokeDashoffset={-offsets[i]} className="transition-all duration-700" />;
        })}
      </svg>
      <ul className="space-y-1.5 text-xs">
        {data.map((d, i) => (
          <li key={d.label} className="flex items-center gap-2 text-slate-300">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: PALETTE[i % PALETTE.length] }} />
            <span className="max-w-32 truncate">{d.label || '—'}</span> <b className="text-slate-100">{d.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Bars({ data }: { data: { label: string; total: number; stock: number }[] }) {
  const max = Math.max(...data.map((d) => d.total), 1);
  return (
    <div className="space-y-2.5">
      {data.map((d) => (
        <div key={d.label}>
          <div className="mb-1 flex justify-between text-xs text-slate-300">
            <span>{d.label || '—'}</span><span><b className="text-slate-100">{d.total}</b> <span className="text-slate-500">· {d.stock} em estoque</span></span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[#1b2540]">
            <div className="flex h-full transition-all duration-700" style={{ width: `${(d.total / max) * 100}%` }}>
              <div className="bg-emerald-400" style={{ width: `${d.total ? (d.stock / d.total) * 100 : 0}%` }} />
              <div className="flex-1 bg-[var(--acc)]" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function DiffList({ diff, current }: { diff: Diff; current?: Values }) {
  return (
    <ul className="space-y-0.5 text-xs">
      {Object.entries(diff).filter(([, d]) => d.from || d.to).map(([k, d]) => (
        <li key={k} className="text-slate-300">
          <span className="text-slate-500">{k}:</span>{' '}
          <span className="rounded bg-rose-500/10 px-1 text-rose-300 line-through">{d.from || '∅'}</span>{' → '}
          <span className="rounded bg-emerald-500/10 px-1 text-emerald-300">{d.to || '∅'}</span>
          {current && (current[k] ?? '') !== d.from && <span className="ml-2 text-amber-400">⚠ valor atual na planilha: {current[k] || '∅'}</span>}
        </li>
      ))}
    </ul>
  );
}
