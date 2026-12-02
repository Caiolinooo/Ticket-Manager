/** Cadastro do Portal (users_unified) reduzido ao que o termo usa. */
export interface Person {
  id: string;
  email: string;
  name: string;
  position: string;
  department: string;
  phone: string;
  active: boolean;
  /** ACTIVE; DISMISSED = RH do Portal marca "Desligado"; DEACTIVATED = conta desativada sem informação do RH */
  status: 'ACTIVE' | 'DISMISSED' | 'DEACTIVATED';
  /** AAAA-MM-DD, quando o RH informou */
  dismissedAt: string | null;
  hasSignature: boolean;
  /** conta duplicada da mesma pessoa: id da conta principal */
  aliasOf?: string;
}

export interface LinkInfo { portalUserId: string | null; ignored: boolean }

export type Resolution =
  | { kind: 'person'; via: 'link' | 'email' | 'name'; person: Person }
  | { kind: 'ignored' }
  | { kind: 'ambiguous'; candidates: Person[] }
  | { kind: 'none' };

export type PortalState = { state: 'ACTIVE' | 'DISMISSED' | 'DEACTIVATED' | 'ABSENT'; dismissedAt: string | null };

/** Situação da pessoa no Portal: ausente = não há cadastro (ex.: removido depois do desligamento). */
export function portalState(personId: string, people: Person[]): PortalState {
  const found = people.find((x) => x.id === personId);
  const p = found && canonical(found, people);
  return p ? { state: p.status, dismissedAt: p.dismissedAt } : { state: 'ABSENT', dismissedAt: null };
}

export const norm = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export const tokens = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Chaves pelas quais a pessoa pode ser reconhecida no campo "Usuário" da planilha. */
function keysOf(p: Person): { email: string; names: string[] } {
  const t = tokens(p.name);
  const names = [norm(p.name)];
  if (t.length > 1) names.push(t[0] + t[t.length - 1]); // primeiro + último nome
  return { email: norm(p.email.split('@')[0]), names };
}

/** Conta principal da pessoa (o Portal tem contas duplicadas; ver `linkDuplicates` em portal.ts). */
export function canonical(p: Person, people: Person[]): Person {
  return p.aliasOf ? people.find((x) => x.id === p.aliasOf) ?? p : p;
}

export function canonicalId(id: string, people: Person[]): string {
  return people.find((x) => x.id === id)?.aliasOf ?? id;
}

function pickBest(found: Person[], people: Person[]): Resolution | null {
  const list = [...new Map(found.map((p) => canonical(p, people)).map((p) => [p.id, p])).values()];
  if (!list.length) return null;
  const active = list.filter((p) => p.active);
  const pool = active.length ? active : list;
  return pool.length === 1 ? { kind: 'person', via: 'email', person: pool[0] } : { kind: 'ambiguous', candidates: pool.slice(0, 5) };
}

/** Resolve o texto do campo "Usuário" para um funcionário do Portal. Exige correspondência exata (nunca "chuta"). */
export function resolveLabel(label: string, people: Person[], links: Map<string, LinkInfo>): Resolution {
  const key = norm(label);
  if (!key) return { kind: 'none' };

  const link = links.get(key);
  if (link) {
    if (link.ignored) return { kind: 'ignored' };
    const person = people.find((p) => p.id === link.portalUserId);
    if (person) return { kind: 'person', via: 'link', person: canonical(person, people) };
  }

  const byEmail = pickBest(people.filter((p) => keysOf(p).email === key), people);
  if (byEmail) return byEmail;
  const byName = pickBest(people.filter((p) => keysOf(p).names.includes(key)), people);
  if (byName) return byName.kind === 'person' ? { ...byName, via: 'name' } : byName;
  return { kind: 'none' };
}

export function distance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m || !n) return Math.max(m, n);
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Sugestões aproximadas (erros de digitação, nome do meio) para o admin escolher. */
export function suggest(label: string, people: Person[], limit = 3): Person[] {
  const key = norm(label);
  if (key.length < 3) return [];
  const lt = tokens(label);
  return people
    .map((p) => {
      const k = keysOf(p);
      const cands = [k.email, ...k.names];
      const sim = Math.max(...cands.map((c) => 1 - distance(key, c) / Math.max(key.length, c.length)));
      const pt = tokens(p.name);
      const contained = lt.length >= 2 && lt.every((t) => pt.some((x) => x === t || x.startsWith(t) || (t.length > 3 && distance(t, x) <= 1)));
      return { p, score: Math.max(sim, contained ? 0.85 : 0) + (p.active ? 0.05 : 0) };
    })
    .filter((x) => x.score >= 0.7)
    .filter((x) => lt.length < 2 || lt.every((t) => tokens(x.p.name).some((n) => n === t || n.startsWith(t) || (t.length > 3 && distance(t, n) <= 1))))
    .sort((a, b) => b.score - a.score)
    .map((x) => canonical(x.p, people))
    .filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i)
    .slice(0, limit);
}
