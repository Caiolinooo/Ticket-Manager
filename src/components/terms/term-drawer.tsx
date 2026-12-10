'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Ban, Download, FileText, PackageCheck, Paperclip, PenLine, Save, Send, Undo2, X } from 'lucide-react';
import { PersonBadge } from './person-badge';
import { HOLD_TONE, KIND_LABEL, STATUS, api, fmt, legacyOf, toInputDate, type Condition, type Employee, type Equip, type ItemStatus, type Term } from './types';

const field = 'w-full rounded-lg border border-[#243049] bg-[#0f1627] px-2.5 py-1.5 text-sm text-slate-100 outline-none transition focus:border-[var(--acc)] disabled:opacity-60';
const EMP_FIELDS: [keyof Employee, string][] = [
  ['name', 'Nome completo'], ['position', 'Função'], ['department', 'Setor'], ['phonePersonal', 'Telefone pessoal'],
  ['phoneCorporate', 'Telefone corporativo'], ['emailPersonal', 'E-mail pessoal'], ['emailCorporate', 'E-mail corporativo'],
];
const EMPTY_COND: Condition = { perfeito: true, defeito: false, defeitoTexto: '', faltando: false, faltandoTexto: '' };

export function TermDrawer({ term, admin, related = [], onClose, onChanged, onOpen, onSign, onReturn }: {
  term: Term; admin: boolean; related?: Term[]; onClose: () => void; onChanged: (t: Term) => void; onOpen?: (id: string) => void;
  /** `together`: assinar junto os outros termos em aberto da mesma pessoa */
  onSign: (t: Term, together: boolean) => void; onReturn: (t: Term) => void;
}) {
  const open = term.status === 'DRAFT' || term.status === 'PENDING';
  // outros termos em aberto da mesma pessoa (ex.: devolução + entrega de uma troca): liberar e assinar valem para todos
  const siblings = open ? related.filter((t) => t.id !== term.id && t.portalUserId === term.portalUserId && (t.status === 'DRAFT' || t.status === 'PENDING')) : [];
  const draftSiblings = siblings.filter((t) => t.status === 'DRAFT').length;
  const [together, setTogether] = useState(true);
  const all = together && siblings.length > 0;
  const legacy = legacyOf(term);
  const editable = open || (!!legacy && admin && term.status === 'SIGNED'); // o admin corrige dados de termos antigos importados
  const [statuses, setStatuses] = useState<Array<ItemStatus | null>>([]);
  // guarda: 5 anos após a devolução ou o desligamento (FR-GQ-SGQ-033)
  const plus5 = (d: string) => { const x = new Date(d); x.setFullYear(x.getFullYear() + 5); return x.toLocaleDateString('pt-BR'); };
  const lastReturn = related.filter((t) => t.kind === 'RETURN' && t.parentId === term.id && t.status === 'SIGNED').map((t) => t.signedAt ?? t.eventDate).sort().at(-1);
  const retention = term.status !== 'SIGNED' ? null
    : term.kind === 'RETURN' ? `Guardar até ${plus5(term.signedAt ?? term.eventDate)} (5 anos após a devolução)`
      : lastReturn ? `Guardar até ${plus5(lastReturn)} (5 anos após a devolução)`
        : term.person?.state === 'DISMISSED' && term.person.dismissedAt ? `Guardar até ${plus5(`${term.person.dismissedAt}T12:00:00`)} (5 anos após o desligamento)`
          : 'Guardar enquanto estiver vigente e por 5 anos após a devolução';
  const [employee, setEmployee] = useState<Employee>(term.employee);
  const [items, setItems] = useState<Equip[]>(term.items);
  const [cond, setCond] = useState<Condition>(term.condition ?? EMPTY_COND);
  const [date, setDate] = useState(toInputDate(term.eventDate));
  const [note, setNote] = useState(term.note ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (term.kind !== 'DELIVERY' || term.status !== 'SIGNED') return;
    let alive = true;
    api(`/api/terms/trace?termId=${term.id}`).then((r) => { if (alive) setStatuses(r.statuses); }).catch(() => undefined);
    return () => { alive = false; };
  }, [term.id, term.kind, term.status, term.events.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (fn: () => Promise<Term | { term: Term; others?: Term[] }>) => {
    setBusy(true); setError('');
    try {
      const res = await fn();
      if ('term' in res) { (res.others ?? []).forEach(onChanged); onChanged(res.term); } else onChanged(res);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  /** `release`: libera este termo; com "tudo junto" ligado, libera também os outros rascunhos da pessoa. */
  const save = (release = false) => run(async () => {
    const res = await api(`/api/terms/${term.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        employee, items, eventDate: date, note, ...(term.kind === 'RETURN' ? { condition: cond } : {}),
        ...(release && term.status === 'DRAFT' ? { release: true } : {}), ...(release && all && draftSiblings ? { releaseAll: true } : {}),
      }),
    });
    return { term: res.term as Term, others: res.others as Term[] | undefined };
  });

  /** Reaplica na planilha o que o termo assinado diz (é automático na assinatura; aqui serve para tentar de novo). */
  const [stockLines, setStockLines] = useState<string[] | null>(null);
  const syncStock = () => run(async () => {
    const plan = await api(`/api/terms/${term.id}/stock?dry=1`, { method: 'POST', body: '{}' });
    const changes = plan.changes as Array<{ label: string; values: Record<string, string>; reason: string }>;
    if (!changes.length) { setStockLines(plan.lines); return term; }
    const text = changes.map((c) => `• ${c.label}${c.reason ? ` (${c.reason})` : ''}\n   ${Object.entries(c.values).map(([k, v]) => `${k} = ${v || '(vazio)'}`).join('; ')}`).join('\n');
    if (!confirm(`Gravar na planilha do estoque?\n\n${text}`)) return term;
    const res = await api(`/api/terms/${term.id}/stock`, { method: 'POST', body: '{}' });
    setStockLines(res.lines);
    return res.term as Term;
  });

  const cancel = () => {
    if (!confirm('Cancelar este termo? Essa ação não pode ser desfeita.')) return;
    void run(async () => (await api(`/api/terms/${term.id}/cancel`, { method: 'POST', body: '{}' })).term);
  };

  const setItem = (n: number, patch: Partial<Equip>) => setItems(items.map((x, i) => (i === n ? { ...x, ...patch } : x)));
  const st = STATUS[term.status];
  const dl = (format: 'docx' | 'pdf', signature: boolean) => `/api/terms/${term.id}/file?format=${format}&signature=${signature ? 1 : 0}`;
  const dlBtn = 'inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/5';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]" onClick={onClose}>
      <aside role="dialog" aria-label="Detalhes do termo" onClick={(e) => e.stopPropagation()} className="flex h-full w-full max-w-xl flex-col border-l border-[#243049] bg-[#0c1220] shadow-2xl">
        <header className="flex items-start gap-3 border-b border-[#243049] p-5">
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border px-2 py-0.5 font-medium" style={{ color: st.tone, borderColor: `${st.tone}55`, background: `${st.tone}1a` }}>{st.label}</span>
              <span className="rounded-full border border-[#2b3957] px-2 py-0.5 text-slate-300">{KIND_LABEL[term.kind]}</span>
              {term.source === 'AUTO' && <span className="rounded-full border border-[#2b3957] px-2 py-0.5 text-slate-400">Criado automaticamente</span>}
              {legacy && <span className="rounded-full border border-violet-400/40 bg-violet-400/10 px-2 py-0.5 text-violet-300">Termo antigo · em papel</span>}
              {legacy?.verified && <span title={`${legacy.verified.how} — ${legacy.verified.by}, ${new Date(legacy.verified.at).toLocaleDateString('pt-BR')}`} className="rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2 py-0.5 text-emerald-300">Conferido com o original</span>}
            </div>
            <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-slate-100"><span className="truncate">{term.employee.name}</span><PersonBadge person={term.person} /></h3>
            <p className="text-xs text-slate-500">{legacy ? `Importado do arquivo em ${fmt(term.createdAt)}` : `Criado ${fmt(term.createdAt)}${term.createdByName ? ` por ${term.createdByName}` : ''}`}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-slate-400 hover:bg-white/5 hover:text-slate-100"><X className="h-5 w-5" /></button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {siblings.length > 0 && (
            <div role="note" className="rounded-xl border border-[var(--acc)]/30 bg-[var(--acc)]/5 p-3 text-xs text-slate-300">
              <p className="mb-1 font-semibold text-[var(--acc)]">{term.employee.name.split(' ')[0]} tem mais {siblings.length} termo{siblings.length > 1 ? 's' : ''} em aberto</p>
              <ul className="space-y-0.5">
                {siblings.map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => onOpen?.(t.id)} className="text-left hover:underline">
                      <b className="text-slate-100">{KIND_LABEL[t.kind]}</b> · {t.items.map((i) => `${i.equipamento} ${i.modelo}`.trim()).join(' · ')} <span className="text-slate-500">({STATUS[t.status].label.toLowerCase()})</span>
                    </button>
                  </li>
                ))}
              </ul>
              <label className="mt-2 flex items-center gap-2 text-slate-200">
                <input type="checkbox" checked={together} onChange={(e) => setTogether(e.target.checked)} className="accent-[var(--acc)]" />
                Liberar e assinar tudo junto, com uma assinatura só
              </label>
            </div>
          )}
          {legacy && !!legacy.review.length && (
            <div role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-200">
              <p className="mb-1 flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" /> Conferir com o documento original</p>
              <ul className="list-disc space-y-0.5 pl-5">{legacy.review.map((r, i) => <li key={i}>{r}</li>)}</ul>
            </div>
          )}

          <section>
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Dados do colaborador</h4>
            <div className="grid gap-2 sm:grid-cols-2">
              {EMP_FIELDS.map(([k, label]) => (
                <label key={k} className="block text-[11px] text-slate-500">{label}
                  <input disabled={!editable} value={employee[k]} onChange={(e) => setEmployee({ ...employee, [k]: e.target.value })} className={`${field} mt-0.5 text-sm`} />
                </label>
              ))}
              <label className="block text-[11px] text-slate-500">Data da {term.kind === 'RETURN' ? 'devolução' : 'entrega'}
                <input type="date" disabled={!editable} value={date} onChange={(e) => setDate(e.target.value)} className={`${field} mt-0.5`} />
              </label>
            </div>
            {open && !legacy && (!employee.phonePersonal || !employee.emailPersonal) && <p className="mt-2 text-xs text-amber-300">Telefone e e-mail pessoais não estão no Portal. Preencha aqui se quiser que saiam no documento.</p>}
          </section>

          <section>
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Equipamentos {term.kind === 'RETURN' ? 'devolvidos' : 'recebidos'}</h4>
            <div className="space-y-3">
              {items.map((it, n) => (
                <div key={n} className="rounded-xl border border-[#243049] bg-[#131b2e] p-3">
                  {statuses[n] && (
                    <p className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full border px-2 py-0.5 font-medium" style={{ color: HOLD_TONE[statuses[n]!.state], borderColor: `${HOLD_TONE[statuses[n]!.state]}55`, background: `${HOLD_TONE[statuses[n]!.state]}1a` }}>{statuses[n]!.label}</span>
                      <span className="text-slate-500">{statuses[n]!.detail}</span>
                    </p>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {([['equipamento', 'Equipamento'], ['marca', 'Marca'], ['modelo', 'Modelo'], ['serie', 'Número de série']] as const).map(([k, l]) => (
                      <label key={k} className="block text-[11px] text-slate-500">{l}<input disabled={!editable} value={it[k]} onChange={(e) => setItem(n, { [k]: e.target.value })} className={`${field} mt-0.5`} /></label>
                    ))}
                    <label className="block text-[11px] text-slate-500">Outros<input disabled={!editable} value={it.outros} onChange={(e) => setItem(n, { outros: e.target.value })} className={`${field} mt-0.5`} /></label>
                    <label className="block text-[11px] text-slate-500">Observações<input disabled={!editable} value={it.obs} onChange={(e) => setItem(n, { obs: e.target.value })} className={`${field} mt-0.5`} /></label>
                  </div>
                  {editable && items.length > 1 && <button type="button" onClick={() => setItems(items.filter((_, i) => i !== n))} className="mt-2 text-xs text-slate-500 hover:text-rose-400">Tirar do termo</button>}
                </div>
              ))}
            </div>
          </section>

          {term.kind === 'DELIVERY' ? (
            <label className="block text-[11px] text-slate-500">Observações da entrega (opcional)
              <textarea disabled={!editable} value={note} onChange={(e) => setNote(e.target.value)} rows={2} className={`${field} mt-0.5`} />
            </label>
          ) : (
            <section>
              <h4 className="mb-2 text-sm font-semibold text-slate-200">Condições na devolução</h4>
              <div className="space-y-2 text-sm text-slate-300">
                <label className="flex items-center gap-2"><input type="checkbox" disabled={!editable} checked={cond.perfeito} onChange={(e) => setCond({ ...cond, perfeito: e.target.checked })} className="accent-[var(--acc)]" /> Em perfeito estado</label>
                <label className="flex items-center gap-2"><input type="checkbox" disabled={!editable} checked={cond.defeito} onChange={(e) => setCond({ ...cond, defeito: e.target.checked })} className="accent-[var(--acc)]" /> Apresentando defeito</label>
                {cond.defeito && <input disabled={!editable} value={cond.defeitoTexto} onChange={(e) => setCond({ ...cond, defeitoTexto: e.target.value })} placeholder="Qual defeito?" className={field} />}
                <label className="flex items-center gap-2"><input type="checkbox" disabled={!editable} checked={cond.faltando} onChange={(e) => setCond({ ...cond, faltando: e.target.checked })} className="accent-[var(--acc)]" /> Faltando peças / acessórios</label>
                {cond.faltando && <input disabled={!editable} value={cond.faltandoTexto} onChange={(e) => setCond({ ...cond, faltandoTexto: e.target.value })} placeholder="Quais peças ou acessórios?" className={field} />}
              </div>
            </section>
          )}

          <section>
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Exportar</h4>
            <div className="flex flex-wrap gap-2">
              {legacy ? (
                <>
                  {legacy.pdf && <a className={dlBtn} href={dl('pdf', true)}><Paperclip className="h-3.5 w-3.5 text-violet-300" /> PDF escaneado (original)</a>}
                  {legacy.word && <a className={dlBtn} href={dl('docx', true)}><FileText className="h-3.5 w-3.5 text-violet-300" /> Word original</a>}
                  {!legacy.pdf && !legacy.word && <span className="text-xs text-slate-500">Sem arquivo original na pasta de rede.</span>}
                </>
              ) : (
                <>
                  <a className={dlBtn} href={dl('docx', false)}><FileText className="h-3.5 w-3.5" /> Word sem assinatura</a>
                  <a className={dlBtn} href={dl('pdf', false)}><Download className="h-3.5 w-3.5" /> PDF sem assinatura</a>
                  {term.status === 'SIGNED' && <>
                    <a className={dlBtn} href={dl('docx', true)}><FileText className="h-3.5 w-3.5 text-emerald-400" /> Word assinado</a>
                    <a className={dlBtn} href={dl('pdf', true)}><Download className="h-3.5 w-3.5 text-emerald-400" /> PDF assinado</a>
                  </>}
                </>
              )}
              {term.kind === 'DELIVERY' && term.status === 'SIGNED' && (
                <button type="button" onClick={() => onReturn(term)} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--acc)]/50 px-2.5 py-1.5 text-xs font-medium text-[var(--acc)] transition hover:bg-[var(--acc)]/10"><Undo2 className="h-3.5 w-3.5" /> Registrar devolução</button>
              )}
              {!legacy && term.status === 'SIGNED' && (
                <button type="button" disabled={busy} onClick={() => void syncStock()} title="A planilha é atualizada sozinha quando o termo é assinado; use para conferir ou tentar de novo" className={`${dlBtn} disabled:opacity-50`}><PackageCheck className="h-3.5 w-3.5" /> {busy ? 'Gravando na planilha…' : 'Atualizar estoque'}</button>
              )}
            </div>
            {stockLines && <ul className="mt-2 space-y-0.5 rounded-lg border border-[#243049] bg-[#0f1627] p-2 text-xs text-slate-300">{stockLines.length ? stockLines.map((l, i) => <li key={i}>{l}</li>) : <li>Nada a alterar no estoque.</li>}</ul>}
            {editable && !legacy && <p className="mt-1.5 text-xs text-slate-500">Salve as alterações antes de exportar para sair com os dados atuais.</p>}
            {retention && <p className="mt-2 text-xs text-slate-500">Arquivo: {retention}.</p>}
            {legacy && term.signedAt && <p className="mt-2 text-xs text-slate-400">Assinado em papel em {new Date(term.signedAt).toLocaleDateString('pt-BR')}{legacy.approxDate ? ' (data aproximada)' : ''}{legacy.extraPdfs?.length ? ` · ${legacy.extraPdfs.length} cópia(s) idêntica(s) na pasta` : ''}</p>}
            {!legacy && term.status === 'SIGNED' && term.signedAt && (
              <p className="mt-2 text-xs text-slate-400">Assinado em {fmt(term.signedAt)} · {term.signedVia === 'PORTAL' ? 'assinatura do Portal' : term.signedVia === 'ASSISTED' ? 'coletada pelo TI' : 'desenhada na tela'} · código <span className="font-mono">{term.contentHash?.slice(0, 8).toUpperCase()}</span>
                {term.smbPath && <><br />Cópia na rede: <span className="break-all font-mono">{term.smbPath}</span></>}</p>
            )}
          </section>

          <section>
            <h4 className="mb-2 text-sm font-semibold text-slate-200">Histórico</h4>
            <ol className="space-y-2 border-l border-[#243049] pl-4 text-xs text-slate-400">
              {[...term.events].reverse().map((e, i) => (
                <li key={i} className="relative"><span className="absolute -left-[21px] top-1 h-2 w-2 rounded-full bg-[var(--acc)]" /><b className="text-slate-300">{e.by}</b> · {fmt(e.at)}<br />{e.text}</li>
              ))}
            </ol>
          </section>
        </div>

        {error && <p role="alert" className="mx-5 mb-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{error}</p>}
        {legacy && editable && (
          <footer className="flex flex-wrap gap-2 border-t border-[#243049] p-4">
            <button type="button" disabled={busy} onClick={() => save(false)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-3 py-2 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-50"><Save className="h-4 w-4" /> Salvar correções</button>
            <p className="self-center text-xs text-slate-500">Só o administrador corrige termos antigos; a alteração fica no histórico.</p>
          </footer>
        )}
        {open && (
          <footer className="flex flex-wrap gap-2 border-t border-[#243049] p-4">
            <button type="button" disabled={busy} onClick={() => save(false)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#243049] px-3 py-2 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-50"><Save className="h-4 w-4" /> Salvar</button>
            {(term.status === 'DRAFT' || (all && draftSiblings > 0)) && (
              <button type="button" disabled={busy} onClick={() => save(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 px-3 py-2 text-sm text-amber-300 hover:bg-amber-500/10 disabled:opacity-50"><Send className="h-4 w-4" />
                {all && draftSiblings + Number(term.status === 'DRAFT') > 1 ? `Liberar os ${draftSiblings + Number(term.status === 'DRAFT')} termos para o funcionário assinar` : term.status === 'DRAFT' ? 'Liberar para o funcionário assinar' : 'Liberar o outro rascunho também'}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => onSign(term, all)} className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--acc)] px-3 py-2 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50"><PenLine className="h-4 w-4" /> {all ? `Coletar assinatura dos ${siblings.length + 1} termos` : 'Coletar assinatura aqui'}</button>
            {admin && <button type="button" disabled={busy} onClick={cancel} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 px-3 py-2 text-sm text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"><Ban className="h-4 w-4" /> Cancelar termo</button>}
          </footer>
        )}
      </aside>
    </div>
  );
}
