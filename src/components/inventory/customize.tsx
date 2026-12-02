'use client';

import React, { useState } from 'react';
import { Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { Prefs } from './prefs';
import { DEFAULT_PREFS } from './prefs';
import { ALERTS, TONES, toneHex, type CustomRule, type ToneName } from './tags';

const input = 'w-full rounded-lg border border-[#243049] bg-[#0f1627] px-2.5 py-1.5 text-sm text-slate-100 outline-none focus:border-[var(--acc)]';
const OPS: Record<CustomRule['op'], string> = { contains: 'contém', equals: 'é igual a', empty: 'está vazio', notempty: 'está preenchido' };

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div>
        <h4 className="text-sm font-semibold text-slate-100">{title}</h4>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export function CustomizePanel({ prefs, headers, alertCounts, onChange, onClose }: {
  prefs: Prefs; headers: string[]; alertCounts: Record<string, number>; onChange: (p: Partial<Prefs>) => void; onClose: () => void;
}) {
  const [draft, setDraft] = useState<CustomRule>({ id: '', label: '', tone: 'violet', field: '*', op: 'contains', value: '' });
  const needsValue = draft.op === 'contains' || draft.op === 'equals';
  const canAdd = !!draft.label.trim() && (!needsValue || !!draft.value.trim());

  const toggle = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]" onClick={onClose}>
      <aside role="dialog" aria-label="Personalizar painel" onClick={(e) => e.stopPropagation()} className="flex h-full w-full max-w-md flex-col border-l border-[#243049] bg-[#0c1220] shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#243049] p-5">
          <div>
            <h3 className="text-lg font-semibold text-slate-100">Personalizar</h3>
            <p className="text-xs text-slate-500">Vale só para você, neste navegador.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-100"><X className="h-5 w-5" /></button>
        </header>

        <div className="flex-1 space-y-7 overflow-y-auto p-5">
          <Section title="Aparência">
            <div className="flex flex-wrap items-center gap-2">
              {(Object.keys(TONES) as ToneName[]).filter((t) => t !== 'slate' && t !== 'amber' && t !== 'rose').map((t) => (
                <button key={t} type="button" aria-label={`Cor ${t}`} aria-pressed={prefs.accent === t} onClick={() => onChange({ accent: t })}
                  className="h-7 w-7 rounded-full transition hover:scale-110" style={{ background: TONES[t], boxShadow: prefs.accent === t ? `0 0 0 2px #0c1220, 0 0 0 4px ${TONES[t]}` : undefined }} />
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2 text-sm">
              {([['view', 'cards', 'Cartões'], ['view', 'table', 'Tabela'], ['density', 'comfortable', 'Confortável'], ['density', 'compact', 'Compacto']] as const).map(([k, v, l]) => (
                <button key={`${k}${v}`} type="button" onClick={() => onChange({ [k]: v } as Partial<Prefs>)} aria-pressed={prefs[k] === v}
                  className={`rounded-lg border px-3 py-1.5 transition ${prefs[k] === v ? 'border-[var(--acc)] bg-[color-mix(in_srgb,var(--acc)_16%,transparent)] text-slate-100' : 'border-[#243049] text-slate-400 hover:text-slate-200'}`}>{l}</button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={prefs.charts} onChange={(e) => onChange({ charts: e.target.checked })} className="accent-[var(--acc)]" /> Mostrar gráficos de visão geral
            </label>
          </Section>

          <Section title="Alertas automáticos" hint="O painel reconhece estes casos nos dados e marca cada item.">
            <ul className="space-y-1.5">
              {ALERTS.map((a) => (
                <li key={a.key}>
                  <label className="flex items-start gap-2 text-sm text-slate-300">
                    <input type="checkbox" className="mt-1 accent-[var(--acc)]" checked={!prefs.alertsOff.includes(a.key)} onChange={() => onChange({ alertsOff: toggle(prefs.alertsOff, a.key) })} />
                    <span>
                      <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: TONES[a.tone] }} />{a.label} <span className="text-xs text-slate-500">({alertCounts[a.key] ?? 0})</span></span>
                      <span className="block text-xs text-slate-500">{a.hint}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </Section>

          <Section title="Tags personalizadas" hint="Crie uma regra e todo item que combinar ganha a tag. Ex.: marca contém “Dell”.">
            <ul className="space-y-1.5">
              {prefs.rules.map((r) => (
                <li key={r.id} className="flex items-center gap-2 rounded-lg border border-[#243049] bg-[#0f1627] px-3 py-2 text-xs text-slate-300">
                  <span className="rounded-full border px-2 py-px font-medium" style={{ color: toneHex(r.tone), borderColor: `${toneHex(r.tone)}55`, background: `${toneHex(r.tone)}1a` }}>{r.label}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-500">{r.field === '*' ? 'qualquer campo' : r.field} {OPS[r.op]} {r.value && `“${r.value}”`}</span>
                  <button type="button" aria-label={`Remover tag ${r.label}`} onClick={() => onChange({ rules: prefs.rules.filter((x) => x.id !== r.id) })} className="text-slate-500 hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
                </li>
              ))}
              {!prefs.rules.length && <li className="text-xs text-slate-600">Nenhuma tag criada.</li>}
            </ul>
            <div className="space-y-2 rounded-xl border border-dashed border-[#2b3957] p-3">
              <input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="Nome da tag" maxLength={24} className={input} />
              <div className="grid grid-cols-2 gap-2">
                <select value={draft.field} onChange={(e) => setDraft({ ...draft, field: e.target.value })} className={input}>
                  <option value="*">Qualquer campo</option>{headers.map((h) => <option key={h}>{h}</option>)}
                </select>
                <select value={draft.op} onChange={(e) => setDraft({ ...draft, op: e.target.value as CustomRule['op'] })} className={input}>
                  {Object.entries(OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              {needsValue && <input value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} placeholder="Valor" className={input} />}
              <div className="flex items-center justify-between">
                <div className="flex gap-1.5">
                  {(Object.keys(TONES) as ToneName[]).map((t) => (
                    <button key={t} type="button" aria-label={`Cor ${t}`} aria-pressed={draft.tone === t} onClick={() => setDraft({ ...draft, tone: t })}
                      className="h-5 w-5 rounded-full" style={{ background: TONES[t], boxShadow: draft.tone === t ? `0 0 0 2px #0c1220, 0 0 0 3.5px ${TONES[t]}` : undefined }} />
                  ))}
                </div>
                <button type="button" disabled={!canAdd} onClick={() => { onChange({ rules: [...prefs.rules, { ...draft, label: draft.label.trim(), id: Math.random().toString(36).slice(2, 9) }] }); setDraft({ ...draft, label: '', value: '' }); }}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--acc)] px-3 py-1.5 text-xs font-semibold text-slate-950 disabled:opacity-40"><Plus className="h-3.5 w-3.5" /> Criar</button>
              </div>
            </div>
          </Section>

          <Section title="Colunas da tabela" hint="Escolha colunas da planilha para aparecer além das principais.">
            <div className="grid grid-cols-2 gap-1.5">
              {headers.map((h) => (
                <label key={h} className="flex items-center gap-2 text-sm text-slate-300">
                  <input type="checkbox" className="accent-[var(--acc)]" checked={prefs.columns.includes(h)} onChange={() => onChange({ columns: toggle(prefs.columns, h) })} />
                  <span className="truncate">{h}</span>
                </label>
              ))}
            </div>
          </Section>
        </div>

        <footer className="border-t border-[#243049] p-4">
          <button type="button" onClick={() => { if (confirm('Voltar a aparência, alertas e tags personalizadas ao padrão? Os destaques de itens são mantidos.')) onChange({ ...DEFAULT_PREFS, marks: prefs.marks }); }}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"><RotateCcw className="h-3.5 w-3.5" /> Restaurar padrão</button>
        </footer>
      </aside>
    </div>
  );
}
