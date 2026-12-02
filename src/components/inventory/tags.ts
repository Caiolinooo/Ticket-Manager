import type { Change, Item } from './types';

/** Paleta de tons usada por tags, destaques e acento. */
export const TONES = {
  cyan: '#22d3ee', sky: '#38bdf8', indigo: '#818cf8', violet: '#a78bfa', pink: '#f472b6',
  rose: '#fb7185', orange: '#fb923c', amber: '#fbbf24', lime: '#a3e635', emerald: '#34d399', slate: '#94a3b8',
} as const;
export type ToneName = keyof typeof TONES;
export const toneHex = (t: string) => TONES[t as ToneName] ?? TONES.slate;

export interface Tag {
  key: string;
  label: string;
  tone: string; // hex
  kind: 'state' | 'alert' | 'custom' | 'info';
  hint?: string;
}

export interface CustomRule {
  id: string;
  label: string;
  tone: ToneName;
  field: string; // '*' = qualquer campo
  op: 'contains' | 'equals' | 'empty' | 'notempty';
  value: string;
}

const norm = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export const inStock = (i: Pick<Item, 'status' | 'assignedTo'>) => /estoque/i.test(i.status) || /^estoque$/i.test(i.assignedTo.trim());
const retired = (i: Item) => /descart|baixa|sucata/i.test(`${i.status} ${i.assignedTo} ${i.location}`);
const rented = (i: Item) => /alugad/i.test(i.status);

export type AssetKind = 'laptop' | 'desktop' | 'server' | 'monitor' | 'phone' | 'printer' | 'other';
export function kindOf(i: Pick<Item, 'type' | 'sheet'>): AssetKind {
  for (const s of [i.type, i.sheet]) {
    const t = s.toLowerCase();
    if (/laptop|notebook/.test(t)) return 'laptop';
    if (/desktop|\bpc\b|all.?in.?one/.test(t)) return 'desktop';
    if (/servidor|server/.test(t)) return 'server';
    if (/monitor|display|tela/.test(t)) return 'monitor';
    if (/smartphone|celular|phone|iphone/.test(t)) return 'phone';
    if (/printer|impress/.test(t)) return 'printer';
  }
  return 'other';
}

export interface Ctx { dupSerials: Set<string>; dupAssets: Set<string>; pendingIds: Set<string>; recentIds: Set<string> }

const RECENT_MS = 7 * 24 * 3600 * 1000;

export function buildCtx(items: Item[], changes: Change[], now: number): Ctx {
  const dups = (get: (i: Item) => string) => {
    const seen = new Map<string, number>();
    for (const i of items) {
      const s = get(i).trim().toUpperCase();
      if (s) seen.set(s, (seen.get(s) ?? 0) + 1);
    }
    return new Set([...seen].filter(([, n]) => n > 1).map(([s]) => s));
  };
  const pendingIds = new Set<string>();
  const recentIds = new Set<string>();
  for (const c of changes) {
    if (!c.itemId) continue;
    if (c.status === 'PENDING') pendingIds.add(c.itemId);
    else if ((c.status === 'APPLIED' || c.status === 'OVERRIDDEN') && now - new Date(c.createdAt).getTime() < RECENT_MS) recentIds.add(c.itemId);
  }
  return { dupSerials: dups((i) => i.serial), dupAssets: dups((i) => i.assetName), pendingIds, recentIds };
}

export interface AlertDef { key: string; label: string; tone: ToneName; hint: string; test: (i: Item, c: Ctx) => boolean }

/** Alertas reconhecidos automaticamente a partir dos dados da planilha. */
export const ALERTS: AlertDef[] = [
  { key: 'pending', label: 'Aguardando aprovação', tone: 'amber', hint: 'Há uma alteração proposta para este item', test: (i, c) => c.pendingIds.has(i.id) },
  { key: 'noOwner', label: 'Sem responsável', tone: 'amber', hint: 'Não está em estoque e não tem usuário', test: (i) => !inStock(i) && !retired(i) && !i.assignedTo.trim() },
  { key: 'noSerial', label: 'Sem serial', tone: 'amber', hint: 'Campo de serial vazio', test: (i) => !i.serial.trim() },
  { key: 'noAsset', label: 'Sem asset-name', tone: 'amber', hint: 'A aba tem asset-name, mas este item está sem', test: (i) => Object.keys(i.data).some((h) => norm(h) === 'assetname') && !i.assetName.trim() },
  { key: 'win10', label: 'Windows 10', tone: 'rose', hint: 'Sistema sem suporte da Microsoft', test: (i) => Object.values(i.data).some((v) => /windows\s*10/i.test(v)) },
  { key: 'dupSerial', label: 'Serial ou asset repetido', tone: 'rose', hint: 'O mesmo serial ou asset-name aparece em mais de um item', test: (i, c) => c.dupSerials.has(i.serial.trim().toUpperCase()) || c.dupAssets.has(i.assetName.trim().toUpperCase()) },
  { key: 'recent', label: 'Alterado em 7 dias', tone: 'cyan', hint: 'Teve alteração aplicada na última semana', test: (i, c) => c.recentIds.has(i.id) },
];

function ruleMatches(r: CustomRule, i: Item): boolean {
  const vals = r.field === '*' ? Object.values(i.data) : [i.data[r.field] ?? ''];
  const needle = r.value.trim().toLowerCase();
  switch (r.op) {
    case 'empty': return vals.every((v) => !v.trim());
    case 'notempty': return vals.some((v) => v.trim());
    case 'equals': return !!needle && vals.some((v) => v.trim().toLowerCase() === needle);
    default: return !!needle && vals.some((v) => v.toLowerCase().includes(needle));
  }
}

export interface TagOptions { rules: CustomRule[]; alertsOff: string[]; marks: Record<string, string> }

export function tagsOf(i: Item, ctx: Ctx, o: TagOptions): Tag[] {
  const tags: Tag[] = [];
  if (inStock(i)) tags.push({ key: 'state:stock', label: 'Em estoque', tone: TONES.emerald, kind: 'state' });
  else if (retired(i)) tags.push({ key: 'state:retired', label: 'Baixado', tone: TONES.slate, kind: 'state' });
  else if (rented(i)) tags.push({ key: 'state:rented', label: 'Alugado', tone: TONES.violet, kind: 'state' });
  else if (i.assignedTo.trim() || /uso/i.test(i.status)) tags.push({ key: 'state:use', label: 'Em uso', tone: TONES.sky, kind: 'state' });

  for (const a of ALERTS) {
    if (!o.alertsOff.includes(a.key) && a.test(i, ctx)) tags.push({ key: `alert:${a.key}`, label: a.label, tone: TONES[a.tone], kind: 'alert', hint: a.hint });
  }

  const os = Object.entries(i.data).find(([h]) => norm(h) === 'so')?.[1]?.match(/windows\s*(\d+)|macos|linux|ubuntu|android|ios/i);
  if (os && !(os[1] === '10' && tags.some((t) => t.key === 'alert:win10'))) tags.push({ key: `info:${os[0].toLowerCase().replace(/\s+/g, '')}`, label: os[1] ? `Windows ${os[1]}` : os[0], tone: TONES.slate, kind: 'info' });

  for (const r of o.rules) if (r.label.trim() && ruleMatches(r, i)) tags.push({ key: `custom:${r.id}`, label: r.label, tone: toneHex(r.tone), kind: 'custom' });

  if (o.marks[i.id]) tags.push({ key: 'mark', label: 'Destaque', tone: toneHex(o.marks[i.id]), kind: 'custom' });
  return tags;
}

/** Sensível = mascarado por padrão no painel de detalhes. */
export const isSensitive = (header: string) => /chave|senha|password|licen|key|imei/i.test(header);
