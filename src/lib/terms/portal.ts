import { Pool } from 'pg';
import type { Person } from './match';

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

/** Todos os cadastros (cache de 60 s — são poucas centenas). */
export async function listPeople(force = false): Promise<Person[]> {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.people;
  const rows = await query<Row>(`SELECT ${COLUMNS} FROM public.users_unified WHERE email IS NOT NULL AND TRIM(email) <> ''`);
  cache = { at: Date.now(), people: rows.map(toPerson).filter((p) => p.name) };
  return cache.people;
}

export async function getPerson(id: string): Promise<Person | null> {
  return (await listPeople()).find((p) => p.id === id) ?? (await listPeople(true)).find((p) => p.id === id) ?? null;
}

export async function findPersonByEmail(email: string): Promise<Person | null> {
  const e = email.trim().toLowerCase();
  return (await listPeople()).find((p) => p.email === e) ?? null;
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
