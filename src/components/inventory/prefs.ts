import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { CustomRule } from './tags';

/** Preferências de visualização — ficam no navegador de cada usuário. */
export interface Prefs {
  view: 'cards' | 'table';
  density: 'comfortable' | 'compact';
  accent: string; // nome do tom
  columns: string[]; // colunas extras da tabela (cabeçalhos originais); vazio = padrão
  charts: boolean;
  alertsOff: string[];
  rules: CustomRule[];
  marks: Record<string, string>; // id do item → tom do destaque
}

export const DEFAULT_PREFS: Prefs = { view: 'cards', density: 'comfortable', accent: 'cyan', columns: [], charts: true, alertsOff: [], rules: [], marks: {} };

const KEY = 'tm.inventory.prefs.v1';
let mem = '';
const listeners = new Set<() => void>();

const read = () => {
  try { return localStorage.getItem(KEY) ?? mem; } catch { return mem; }
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  window.addEventListener('storage', cb);
  return () => { listeners.delete(cb); window.removeEventListener('storage', cb); };
};
const parse = (raw: string): Prefs => {
  try { return { ...DEFAULT_PREFS, ...(raw ? JSON.parse(raw) : {}) }; } catch { return DEFAULT_PREFS; }
};

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const raw = useSyncExternalStore(subscribe, read, () => '');
  const prefs = useMemo(() => parse(raw), [raw]);
  const update = useCallback((patch: Partial<Prefs>) => {
    mem = JSON.stringify({ ...parse(read()), ...patch });
    try { localStorage.setItem(KEY, mem); } catch { /* sem armazenamento: vale só nesta sessão */ }
    listeners.forEach((l) => l());
  }, []);
  return [prefs, update];
}
