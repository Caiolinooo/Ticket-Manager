export interface Equip { itemId: string | null; equipamento: string; marca: string; modelo: string; serie: string; outros: string; obs: string }
export interface Employee { name: string; position: string; department: string; phonePersonal: string; phoneCorporate: string; emailPersonal: string; emailCorporate: string }
export interface Condition { perfeito: boolean; defeito: boolean; defeitoTexto: string; faltando: boolean; faltandoTexto: string }
export interface PortalState { state: 'ACTIVE' | 'DISMISSED' | 'DEACTIVATED' | 'ABSENT'; dismissedAt: string | null }
export interface LegacyMeta { word?: string; pdf?: string; extraPdfs?: string[]; scan: boolean; approxDate: boolean; review: string[]; verified?: { at: string; by: string; how: string } }
export interface TermEvent { at: string; by: string; text: string }

export interface Term {
  id: string; kind: 'DELIVERY' | 'RETURN'; status: 'DRAFT' | 'PENDING' | 'SIGNED' | 'CANCELED'; source: 'AUTO' | 'MANUAL' | 'LEGACY';
  parentId: string | null; portalUserId: string; employee: Employee; items: Equip[]; condition: Condition | null;
  eventDate: string; note: string | null; signedAt: string | null; signedVia: string | null; contentHash: string | null;
  smbPath: string | null; signedMeta?: { legacy?: LegacyMeta } | null; person?: PortalState; events: TermEvent[]; createdByName: string | null; createdAt: string; hasSignature: boolean;
}

export const STATUS: Record<Term['status'], { label: string; tone: string }> = {
  DRAFT: { label: 'Rascunho', tone: '#94a3b8' },
  PENDING: { label: 'Aguardando assinatura', tone: '#fbbf24' },
  SIGNED: { label: 'Assinado', tone: '#34d399' },
  CANCELED: { label: 'Cancelado', tone: '#fb7185' },
};
export const KIND_LABEL = { DELIVERY: 'Entrega', RETURN: 'Devolução' } as const;

export async function api(url: string, init?: RequestInit) {
  const res = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) throw new Error(body.error || `Erro ${res.status}`);
  return body;
}

export const fmt = (d: string | number) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
export const fmtDate = (d: string) => new Date(d).toLocaleDateString('pt-BR');
export const toInputDate = (d: string) => new Date(d).toISOString().slice(0, 10);

export const legacyOf = (t: Term) => (t.source === 'LEGACY' ? t.signedMeta?.legacy ?? null : null);

export type HoldState = 'RETURNED' | 'CURRENT' | 'PASSED' | 'MOVED' | 'IN_STOCK' | 'NOT_IN_STOCK';
export interface ItemStatus { state: HoldState; label: string; detail: string; invItemId: string | null }

export const HOLD_TONE: Record<HoldState, string> = {
  CURRENT: '#34d399', RETURNED: '#94a3b8', PASSED: '#a78bfa', MOVED: '#fbbf24', IN_STOCK: '#38bdf8', NOT_IN_STOCK: '#fb7185',
};

export const normName = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
