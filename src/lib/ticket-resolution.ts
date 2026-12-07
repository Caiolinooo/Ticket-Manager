/** Marca que a IA põe no fim quando o relato não mostra o que foi feito. */
export const RESOLUTION_TO_CONFIRM = '[confirmar ação executada]';

/** Resolução vazia ou que não diz o que foi feito (texto padrão, relatório da IA cortado, marca "a confirmar"). */
export function isPlaceholderResolution(resolution: string | null | undefined): boolean {
  const text = (resolution || '').trim();
  return (
    !text ||
    text.startsWith('Sem descrição de resolução') ||
    text.startsWith('### Relatório técnico') ||
    text.includes(RESOLUTION_TO_CONFIRM)
  );
}

/** Chamado encerrado cuja resolução ainda precisa ser escrita. */
export function needsResolution(ticket: { status: string; resolution?: string | null }): boolean {
  return (ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') && isPlaceholderResolution(ticket.resolution);
}
