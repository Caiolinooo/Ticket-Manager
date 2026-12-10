'use client';

import React from 'react';
import { X } from 'lucide-react';

const STEPS: Array<{ title: string; rule: string; system: string }> = [
  {
    title: '1. Admissão',
    rule: 'O colaborador lê e assina o Termo de Responsabilidade – TI (AN-TI-002) no ato da admissão, presencial ou eletronicamente (PR-TI-01).',
    system: 'Ao colocar o nome dele no campo "Usuário" da planilha (ou pelo painel), nasce o rascunho de entrega com os dados do Portal e do estoque. A TI confere, libera, e ele assina no Portal (assinatura cadastrada ou desenhada) ou a TI coleta no próprio dispositivo. Pelo painel do estoque, o termo preparado aparece logo depois de salvar. Ao assinar, a planilha passa o equipamento para a pessoa (Usuário e Status USO) sozinha. "Rastrear → Ativos sem termo" mostra quem ainda falta.',
  },
  {
    title: '2. Troca, reparo ou novo equipamento',
    rule: 'O equipamento antigo volta com termo de devolução (condições registradas) e o novo sai com novo termo de entrega.',
    system: 'Trocar o "Usuário" na planilha gera os dois rascunhos: devolução ligada à entrega original (inclusive termos antigos em papel) e a nova entrega. Cada pessoa tem um só termo de entrega em aberto: equipamento novo entra nele, sem abrir outro. A devolução do antigo e a entrega do novo são liberadas juntas e assinadas com uma assinatura só. No histórico, a devolução aparece antes da nova entrega.',
  },
  {
    title: '3. Desligamento',
    rule: 'Na rescisão, o colaborador devolve todo o equipamento, completo e em bom estado, considerando o tempo de uso (AN-TI-002). Dano por mau uso ou extravio pode ser cobrado.',
    system: 'Quando o RH marca "Desligado" no Portal e a planilha ainda mostra equipamento com a pessoa, o sistema cria de hora em hora o rascunho de devolução e lista tudo em "Rastrear → Desligados com equipamento". Ao assinar a devolução, a planilha volta o equipamento para o ESTOQUE sozinha (ESTOQUE/defeito se a devolução marcou defeito) e guarda a pessoa em "Último usuário".',
  },
  {
    title: '4. Arquivo e guarda',
    rule: 'O termo (FR-GA-TI-001) é arquivado em ordem cronológica, em pasta eletrônica/física da TI, por 5 anos; depois, destruir (FR-GQ-SGQ-033).',
    system: 'Termo assinado vai sozinho para a rede: PDF de entrega em "1 - …(pdf)", Word em "2 - …(word)", devolução em "3 - …Devolução (pdf)", sem sobrescrever. Cada termo mostra até quando deve ser guardado (5 anos após a devolução ou o desligamento).',
  },
  {
    title: '5. Termos antigos (papel)',
    rule: 'Os termos assinados antes do sistema continuam valendo e são a origem das devoluções.',
    system: 'Foram importados da pasta de rede com o PDF escaneado anexado. O que foi lido por IA ou deduzido fica marcado "conferir" até alguém confirmar com o original.',
  },
];

/** Resumo do procedimento interno (PR-TI-01, AN-TI-002, FR-GQ-SGQ-033) e do que o sistema faz em cada etapa. */
export function ProcedureDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]" onClick={onClose}>
      <div role="dialog" aria-label="Como funciona" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#243049] bg-[#0c1220] p-5 shadow-2xl">
        <div className="mb-1 flex items-start justify-between gap-3">
          <h3 className="text-lg font-semibold text-slate-100">Como funciona o Termo de Responsabilidade</h3>
          <button type="button" onClick={onClose} aria-label="Fechar" className="text-slate-400 hover:text-slate-200"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-4 text-xs text-slate-500">Procedimento de TI PR-TI-01 R1, formulário AN-TI-002 e Mapa de Processo – TI (FR-GQ-SGQ-033).</p>
        <ol className="space-y-3">
          {STEPS.map((s) => (
            <li key={s.title} className="rounded-xl border border-[#243049] bg-[#131b2e] p-3">
              <p className="text-sm font-semibold text-slate-100">{s.title}</p>
              <p className="mt-1 text-xs text-slate-300"><b className="text-slate-400">Regra:</b> {s.rule}</p>
              <p className="mt-1 text-xs text-slate-300"><b className="text-[var(--acc)]">No sistema:</b> {s.system}</p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
