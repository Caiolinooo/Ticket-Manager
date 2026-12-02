'use client';

import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Pencil, Star, Trash2, X } from 'lucide-react';
import { isSensitive, kindOf, TONES, type Tag, type ToneName } from './tags';
import type { Change, Item } from './types';
import { Chip, DiffList, fmt, Glyph, KINDS, titleOf } from './ui';

const STATUS_LABEL: Record<string, string> = { PENDING: 'Pendente', APPLIED: 'Aplicada', REJECTED: 'Negada', OVERRIDDEN: 'Sobrescrita' };

function Field({ label, value }: { label: string; value: string }) {
  const secret = isSensitive(label) && !!value;
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sem permissão de área de transferência */ }
  };
  return (
    <div className="rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="flex items-center justify-between gap-2">
        <span className={`min-w-0 break-words text-sm ${value ? 'text-slate-100' : 'text-slate-600'} ${secret ? 'font-mono' : ''}`}>
          {!value ? '—' : secret && !shown ? '••••••••••••' : value}
        </span>
        {value && (
          <span className="flex shrink-0 gap-0.5">
            {secret && <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Ocultar' : 'Mostrar'} className="rounded p-1 text-slate-500 hover:text-slate-200">{shown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}</button>}
            <button type="button" onClick={copy} aria-label={`Copiar ${label}`} className="rounded p-1 text-slate-500 hover:text-slate-200">{copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}</button>
          </span>
        )}
      </div>
    </div>
  );
}

export function ItemDrawer({ item, tags, mark, history, busy, onClose, onEdit, onDelete, onMark }: {
  item: Item; tags: Tag[]; mark?: string; history: Change[]; busy: boolean;
  onClose: () => void; onEdit: () => void; onDelete: () => void; onMark: (tone: string | null) => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const kind = KINDS[kindOf(item)];
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]" onClick={onClose}>
      <aside role="dialog" aria-label={`Detalhes de ${titleOf(item)}`} onClick={(e) => e.stopPropagation()} className="flex h-full w-full max-w-md flex-col border-l border-[#243049] bg-[#0c1220] shadow-2xl">
        <header className="flex items-start gap-3 border-b border-[#243049] p-5">
          <Glyph item={item} size="lg" />
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-mono text-lg font-semibold text-slate-100">{titleOf(item)}</h3>
            <p className="truncate text-sm text-slate-400">{[kind.label, item.brand, item.model].filter(Boolean).join(' · ')}</p>
            <p className="mt-0.5 text-xs text-slate-500">Aba {item.sheet} · atualizado {fmt(item.updatedAt)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-100"><X className="h-5 w-5" /></button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {!!tags.length && <div className="flex flex-wrap gap-1.5">{tags.map((t) => <Chip key={t.key} tag={t} />)}</div>}

          <section>
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Destaque</h4>
            <div className="flex flex-wrap items-center gap-2">
              {(Object.keys(TONES) as ToneName[]).filter((t) => t !== 'slate').map((t) => (
                <button key={t} type="button" onClick={() => onMark(mark === t ? null : t)} aria-label={`Destacar em ${t}`} aria-pressed={mark === t}
                  className="h-6 w-6 rounded-full transition hover:scale-110" style={{ background: TONES[t], boxShadow: mark === t ? `0 0 0 2px #0c1220, 0 0 0 4px ${TONES[t]}` : undefined }} />
              ))}
              {mark && <button type="button" onClick={() => onMark(null)} className="ml-1 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"><Star className="h-3.5 w-3.5" /> Remover</button>}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">Seu destaque fica só neste navegador e sobe para o topo da lista.</p>
          </section>

          <section>
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Dados da planilha</h4>
            <div className="grid gap-2 sm:grid-cols-2">{Object.entries(item.data).map(([k, v]) => <Field key={k} label={k} value={v} />)}</div>
          </section>

          <section>
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Histórico deste item</h4>
            {!history.length && <p className="text-xs text-slate-500">Nenhuma alteração registrada desde a primeira sincronização.</p>}
            <ol className="space-y-3 border-l border-[#243049] pl-4">
              {history.map((c) => (
                <li key={c.id} className="relative">
                  <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-[var(--acc)]" />
                  <p className="text-xs text-slate-400"><b className="text-slate-200">{STATUS_LABEL[c.status]}</b> · {c.authorName}{c.source === 'SPREADSHEET' ? ' (planilha)' : ''} · {fmt(c.createdAt)}</p>
                  <DiffList diff={c.diff} />
                </li>
              ))}
            </ol>
          </section>
        </div>

        <footer className="flex gap-2 border-t border-[#243049] p-4">
          <button type="button" disabled={busy} onClick={onEdit} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--acc)] px-3 py-2 text-sm font-semibold text-slate-950 transition hover:brightness-110 disabled:opacity-50"><Pencil className="h-4 w-4" /> Editar</button>
          <button type="button" disabled={busy} onClick={onDelete} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-sm text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-50"><Trash2 className="h-4 w-4" /> Excluir</button>
        </footer>
      </aside>
    </div>
  );
}
