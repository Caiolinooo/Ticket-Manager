'use client';

import React, { useState } from 'react';
import { Check, Sparkles, X } from 'lucide-react';
import { RESOLUTION_TO_CONFIRM, isPlaceholderResolution } from '@/lib/ticket-resolution';
import { errMsg } from '@/lib/errors';

export interface BackfillTicket {
  id: string;
  title: string;
  status: string;
  category: string;
  resolution?: string | null;
  createdAt: string;
  creator: { name: string };
}

interface Draft {
  text: string;
  busy: boolean;
  note: string;
}

const EMPTY: Draft = { text: '', busy: false, note: '' };
/** Chamadas simultâneas à IA: o bastante para não demorar, sem estourar o limite do provedor. */
const AI_PARALLEL = 2;

/**
 * Chamados já encerrados sem resolução de verdade: a IA sugere o texto, o técnico revisa e salva.
 * Nada é gravado sem o clique em Salvar; texto ainda com a marca "a confirmar" não é aceito.
 */
export function ResolutionBackfill({
  tickets,
  onSaved,
  onClose,
}: {
  tickets: BackfillTicket[];
  onSaved: (ticketId: string, resolution: string) => void;
  onClose: () => void;
}) {
  // A lista é fixada ao abrir: chamado salvo continua na tela, marcado como salvo.
  const [rows] = useState(tickets);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saved, setSaved] = useState<string[]>([]);
  const [running, setRunning] = useState(false);

  const draftOf = (id: string) => drafts[id] || EMPTY;
  const patch = (id: string, change: Partial<Draft>) =>
    setDrafts((all) => ({ ...all, [id]: { ...(all[id] || EMPTY), ...change } }));

  const suggest = async (id: string, notes: string) => {
    patch(id, { busy: true, note: '' });
    try {
      const res = await fetch('/api/ai/suggest-resolution', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticketId: id, notes }),
      });
      const data = await res.json();
      if (res.ok && data.fromAi && data.suggestion) {
        const unclear = data.suggestion.includes(RESOLUTION_TO_CONFIRM);
        patch(id, {
          text: data.suggestion,
          busy: false,
          note: unclear ? 'O chamado não registra o que foi feito: escreva a ação e clique em Redigir com IA.' : '',
        });
      } else {
        patch(id, { busy: false, note: 'A IA não respondeu agora. Tente de novo ou escreva a resolução.' });
      }
    } catch {
      patch(id, { busy: false, note: 'A IA não respondeu agora. Tente de novo ou escreva a resolução.' });
    }
  };

  const suggestAll = async () => {
    setRunning(true);
    const queue = rows.filter((t) => !saved.includes(t.id) && !draftOf(t.id).text.trim()).map((t) => t.id);
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift()) await suggest(id, '');
    };
    await Promise.all(Array.from({ length: AI_PARALLEL }, worker));
    setRunning(false);
  };

  const canSave = (id: string) => {
    const d = draftOf(id);
    return !d.busy && !saved.includes(id) && !isPlaceholderResolution(d.text);
  };

  const save = async (id: string) => {
    const resolution = draftOf(id).text.trim();
    patch(id, { busy: true, note: '' });
    try {
      const res = await fetch(`/api/tickets/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolution }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha ao salvar');
      setSaved((ids) => [...ids, id]);
      patch(id, { busy: false });
      onSaved(id, resolution);
    } catch (err) {
      patch(id, { busy: false, note: 'Não salvou: ' + errMsg(err) });
    }
  };

  const ready = rows.filter((t) => canSave(t.id));
  const saveAll = async () => {
    for (const t of ready) await save(t.id);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="glass-card rounded-2xl border border-indigo-500/20 max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl">
        <div className="p-5 border-b border-white/5 flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-white">Chamados encerrados sem resolução</h3>
            <p className="text-xs text-slate-400 leading-relaxed mt-1">
              {rows.length} chamado(s) fechado(s) com a resolução vazia ou genérica. A IA sugere o texto a partir do relato e da
              conversa; confira cada um antes de salvar. Onde o chamado não mostra o que foi feito, a sugestão termina com{' '}
              <span className="text-amber-300">{RESOLUTION_TO_CONFIRM}</span> e só salva depois que você escrever a ação.
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer" title="Fechar">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {rows.map((t) => {
            const d = draftOf(t.id);
            const isSaved = saved.includes(t.id);
            return (
              <div key={t.id} className="rounded-xl border border-white/5 bg-slate-950/40 p-4 space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-200">{t.title}</p>
                  <p className="text-[10px] text-slate-500">
                    {t.creator.name} · {t.category} · {new Date(t.createdAt).toLocaleDateString('pt-BR')}
                  </p>
                </div>
                {t.resolution?.trim() && (
                  <p className="text-[10px] text-slate-500 leading-relaxed line-clamp-2">
                    Resolução atual: {t.resolution.trim()}
                  </p>
                )}
                <textarea
                  value={d.text}
                  onChange={(e) => patch(t.id, { text: e.target.value })}
                  disabled={isSaved}
                  rows={3}
                  className="block w-full px-3 py-2 bg-slate-950 border border-white/10 rounded-lg text-white text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500 resize-y disabled:opacity-60"
                  placeholder={d.busy ? 'IA redigindo…' : 'Escreva o que foi feito (ex.: "troquei o toner") ou peça a sugestão da IA.'}
                />
                <div className="flex items-center justify-between gap-3">
                  <p className={`text-[10px] leading-relaxed ${isSaved ? 'text-emerald-400' : 'text-amber-300/90'}`}>
                    {isSaved ? 'Salvo.' : d.busy ? 'Aguarde…' : d.note}
                  </p>
                  {!isSaved && (
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => suggest(t.id, d.text.includes(RESOLUTION_TO_CONFIRM) ? '' : d.text.trim())}
                        disabled={d.busy}
                        className="flex items-center gap-1 px-3 py-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 border border-indigo-500/20 rounded-lg text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="h-3 w-3" />
                        {d.text.trim() && !d.text.includes(RESOLUTION_TO_CONFIRM) ? 'Redigir com IA' : 'Sugerir com IA'}
                      </button>
                      <button
                        onClick={() => save(t.id)}
                        disabled={!canSave(t.id)}
                        className="flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-[10px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Check className="h-3 w-3" /> Salvar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="p-5 border-t border-white/5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[10px] text-slate-500">
            {saved.length} de {rows.length} salvo(s)
          </p>
          <div className="flex gap-2">
            <button
              onClick={suggestAll}
              disabled={running}
              className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Sparkles className={`h-3.5 w-3.5 ${running ? 'animate-pulse' : ''}`} />
              {running ? 'IA sugerindo…' : 'Sugerir todas com IA'}
            </button>
            <button
              onClick={saveAll}
              disabled={ready.length === 0 || running}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Salvar as {ready.length} prontas
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
