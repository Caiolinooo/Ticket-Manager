import { Pool } from 'pg';
import { namesCompatible } from './equip-match';
import { canonical, tokens, type Person } from './match';

/** Leitura (somente) do cadastro de funcionários do Portal: public.users_unified. */

interface Row {
  id: string; email: string | null; name: string | null; first_name: string | null; last_name: string | null;
  position: string | null; department: string | null; phone_number: string | null; active: boolean | null; signature_url: string | null;
  hr_status: string | null; hr_dismissed: string | null;
}

const str = (v: string | null | undefined) => (v ?? '').trim();

/** Só lê a situação e a data do desligamento do RH — nada de salário, documentos ou motivo. */
function statusOf(r: Row): Person['status'] {
  if (r.active !== false) return 'ACTIVE';
  return /^desligad/i.test(str(r.hr_status)) || /^\d{4}-/.test(str(r.hr_dismissed)) ? 'DISMISSED' : 'DEACTIVATED';
}

const toPerson = (r: Row): Person => ({
  id: r.id,
  email: str(r.email).toLowerCase(),
  name: str(r.name) || `${str(r.first_name)} ${str(r.last_name)}`.trim(),
  position: str(r.position),
  department: str(r.department),
  phone: str(r.phone_number),
  active: r.active !== false,
  status: statusOf(r),
  dismissedAt: /^\d{4}-\d{2}-\d{2}/.test(str(r.hr_dismissed)) ? str(r.hr_dismissed).slice(0, 10) : null,
  hasSignature: !!str(r.signature_url),
});

const COLUMNS = "id, email, name, first_name, last_name, position, department, phone_number, active, signature_url, mio_data->>'situacao' AS hr_status, COALESCE(mio_data->>'data_demissao', mio_data->>'demitido_em') AS hr_dismissed";

async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    return (await pool.query(sql, params)).rows as T[];
  } finally {
    await pool.end();
  }
}

let cache: { at: number; people: Person[] } | null = null;

export const PERSONAL_MAIL = /@(gmail|hotmail|outlook|live|yahoo|icloud|bol|uol|terra)\./i;

/**
 * O Portal tem contas duplicadas da mesma pessoa: a corporativa ("Cristina Beghelli", @groupabz.com) e o cadastro
 * do RH com nome completo e e-mail pessoal — às vezes desativado, o que fazia a pessoa aparecer como "desativada".
 * Contas com nomes compatíveis viram uma só (a ativa/corporativa é a principal). Só junta quando todos os nomes do
 * grupo são compatíveis entre si ("Ana Silva" e "Ana Costa" nunca se juntam via "Ana Silva Costa") e nunca junta
 * quem o RH marcou como desligado.
 */
function linkDuplicates(people: Person[]): Person[] {
  const words = (n: string) => tokens(n).filter((t) => t.length > 1 && !['de', 'da', 'do', 'dos', 'das'].includes(t)).length;
  const pool = people.filter((p) => p.status !== 'DISMISSED' && words(p.name) >= 2);
  const parent = new Map(pool.map((p) => [p.id, p.id]));
  const root = (id: string): string => (parent.get(id) === id ? id : root(parent.get(id)!));
  for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
    if (namesCompatible(pool[i].name, pool[j].name)) parent.set(root(pool[i].id), root(pool[j].id));
  }
  const groups = new Map<string, Person[]>();
  for (const p of pool) groups.set(root(p.id), [...(groups.get(root(p.id)) ?? []), p]);
  const rank = (p: Person) => (p.status === 'ACTIVE' ? 4 : 0) + (PERSONAL_MAIL.test(p.email) ? 0 : 2) + (p.position ? 1 : 0);
  for (const g of groups.values()) {
    if (g.length < 2 || !g.every((a, i) => g.slice(i + 1).every((b) => namesCompatible(a.name, b.name)))) continue;
    const main = [...g].sort((a, b) => rank(b) - rank(a))[0];
    for (const p of g) if (p !== main) {
      p.aliasOf = main.id;
      main.position ||= p.position; main.department ||= p.department; main.phone ||= p.phone;
    }
  }
  return people;
}

/** Todos os cadastros (cache de 60 s — são poucas centenas). Contas duplicadas trazem `aliasOf`. */
export async function listPeople(force = false): Promise<Person[]> {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.people;
  const rows = await query<Row>(`SELECT ${COLUMNS} FROM public.users_unified WHERE email IS NOT NULL AND TRIM(email) <> ''`);
  cache = { at: Date.now(), people: linkDuplicates(rows.map(toPerson).filter((p) => p.name)) };
  return cache.people;
}

const main = (p: Person | undefined, people: Person[]) => (p ? canonical(p, people) : null);

export async function getPerson(id: string): Promise<Person | null> {
  const people = await listPeople();
  const hit = people.find((p) => p.id === id);
  if (hit) return main(hit, people);
  const fresh = await listPeople(true);
  return main(fresh.find((p) => p.id === id), fresh);
}

export async function findPersonByEmail(email: string): Promise<Person | null> {
  const e = email.trim().toLowerCase();
  const people = await listPeople();
  return main(people.find((p) => p.email === e), people);
}

/** Baixa a assinatura cadastrada no Portal (bucket privado; exige a chave de serviço no servidor). */
export async function fetchPortalSignature(personId: string): Promise<Buffer | null> {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return null;
  const rows = await query<{ signature_url: string | null }>('SELECT signature_url FROM public.users_unified WHERE id = $1', [personId]);
  const url = rows[0]?.signature_url;
  if (!url) return null;
  const m = new URL(url).pathname.match(/\/object\/(?:public|sign|authenticated)?\/?([^/]+)\/(.+)$/);
  if (!m) return null;
  const res = await fetch(`${base}/storage/v1/object/${m[1]}/${m[2]}`, { headers: { Authorization: `Bearer ${key}`, apikey: key } });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length > 0 && buf.length < 1_000_000 && buf.subarray(0, 4).toString('hex') === '89504e47' ? buf : null;
}

export const portalSignatureEnabled = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

/**
 * Grava a assinatura desenhada pelo próprio funcionário como assinatura dele no Portal — só com o consentimento dele
 * (marcado na hora de assinar) e só se ele ainda não tiver uma: nunca sobrescreve. Mesma convenção do Portal:
 * arquivo `{id}.png` no bucket privado `user-signatures` e `signature_url` = caminho.
 */
export async function savePortalSignature(personId: string, png: Buffer): Promise<boolean> {
  const base = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key || !/^[0-9a-f-]{36}$/i.test(personId)) return false;
  const cur = await query<{ signature_url: string | null }>('SELECT signature_url FROM public.users_unified WHERE id = $1', [personId]);
  if (!cur.length || str(cur[0].signature_url)) return false;
  const path = `${personId}.png`;
  const up = await fetch(`${base}/storage/v1/object/user-signatures/${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'image/png', 'x-upsert': 'false' }, body: new Uint8Array(png),
  });
  if (!up.ok) return false;
  const res = await query<{ id: string }>(
    "UPDATE public.users_unified SET signature_url = $2, signature_registered_at = NOW() WHERE id = $1 AND COALESCE(TRIM(signature_url), '') = '' RETURNING id", [personId, path]);
  cache = null;
  return res.length === 1;
}
