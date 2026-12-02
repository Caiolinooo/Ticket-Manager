/**
 * Ordem do histórico de uma pessoa: pela data (da assinatura, quando assinado; senão a do termo), do mais antigo
 * para o mais novo. No mesmo dia a entrega vem antes da sua própria devolução; numa troca (devolve o antigo e
 * recebe o novo no mesmo dia) a devolução vem antes da nova entrega.
 */
export interface Orderable { id: string; kind: 'DELIVERY' | 'RETURN'; parentId: string | null; when: number }

export function compareTerms(a: Orderable, b: Orderable): number {
  const day = (n: number) => Math.floor(n / 86_400_000);
  if (day(a.when) !== day(b.when)) return a.when - b.when;
  if (b.parentId === a.id) return -1;
  if (a.parentId === b.id) return 1;
  if (a.kind !== b.kind) return a.kind === 'RETURN' ? -1 : 1;
  return a.when - b.when;
}
