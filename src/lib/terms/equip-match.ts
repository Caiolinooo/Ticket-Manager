import { distance } from './match';

/** Regras compartilhadas para decidir se duas coisas são "a mesma" — usadas na importação e no rastreio. */

const tokenize = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const STOP = new Set(['de', 'da', 'do', 'dos', 'das', 'e']);
const tokenEq = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && distance(a, b) <= 1);

/**
 * Dois nomes podem ser da mesma pessoa? Todas as palavras do nome mais curto precisam estar no mais longo
 * ("Anna Silva" ⊂ "Anna Claudia Meireles Soares da Silva"). "Marcelo Quirino da Silva" × "Marcelo Afonso Silva"
 * NÃO são compatíveis: cada um tem um nome do meio que o outro não tem.
 */
export function namesCompatible(a: string, b: string): boolean {
  const A = tokenize(a).filter((t) => !STOP.has(t) && t.length > 1);
  const B = tokenize(b).filter((t) => !STOP.has(t) && t.length > 1);
  if (!A.length || !B.length) return false;
  const [short, long] = A.length <= B.length ? [A, B] : [B, A];
  return short.every((s) => long.some((l) => tokenEq(s, l)));
}

export type EquipClass = 'laptop' | 'desktop' | 'monitor' | 'phone' | 'printer' | null;

export function equipClass(text: string): EquipClass {
  const t = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/notebook|laptop|latitude|inspiron|thinkpad|macbook/.test(t)) return 'laptop';
  if (/monitor|display/.test(t)) return 'monitor';
  if (/celular|smartphone|telefone|galaxy|iphone|\bmoto\b/.test(t)) return 'phone';
  if (/desktop|torre|optiplex/.test(t)) return 'desktop';
  if (/impressora|printer|multifuncional/.test(t)) return 'printer';
  return null;
}

/** O equipamento do termo e a linha do estoque são do mesmo tipo? (um número de série repetido entre tipos é coincidência) */
export function sameKind(doc: { equipamento: string; modelo?: string }, inv: { type: string; model?: string }): boolean {
  const a = equipClass(`${doc.equipamento} ${doc.modelo ?? ''}`);
  const b = equipClass(`${inv.type} ${inv.model ?? ''}`);
  return !a || !b || a === b;
}
