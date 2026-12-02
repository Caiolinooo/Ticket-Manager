import { execFile } from 'child_process';
import { createHash } from 'crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

/**
 * Acesso à planilha via `smbclient` (SMB3 + NTLMv2). A lib JS @marsaud/smb2 não
 * negocia com o servidor (exige SMB3/assinatura), por isso usamos o binário.
 * Requer `smbclient` instalado no host onde o Next roda (apt install smbclient).
 */

function cfg() {
  const password = process.env.SMB_PASS || '';
  if (!password) throw new Error('SMB_PASS não configurada no .env');
  const c = {
    host: process.env.SMB_HOST || 'dcserver01.groupabz.com',
    share: process.env.SMB_SHARE || 'DATA-ABZ',
    file: process.env.SMB_PATH || '11. TI/1 - Inventario de Hardware/inventario-2026.xlsx',
    backupDir: process.env.SMB_BACKUP_DIR || '11. TI/1 - Inventario de Hardware/Antigos',
    username: process.env.SMB_USER || 'caio.correia',
    domain: process.env.SMB_DOMAIN || 'abzservicos.local',
    password,
  };
  for (const p of [c.file, c.backupDir]) if (/["\;]/.test(p)) throw new Error(`Caminho SMB inválido: ${p}`);
  return c;
}

export const smbConfigured = () => !!process.env.SMB_PASS;

/** Roda comandos do smbclient com credenciais num arquivo temporário (0600), nunca na linha de comando. */
async function smb(commands: string[], dir?: string): Promise<string> {
  const c = cfg();
  const tmp = dir ?? (await mkdtemp(join(tmpdir(), 'tm-smb-')));
  const auth = join(tmp, 'auth');
  try {
    await writeFile(auth, `username=${c.username}\npassword=${c.password}\ndomain=${c.domain}\n`, { mode: 0o600 });
    return await new Promise<string>((resolve, reject) => {
      execFile('smbclient', [`//${c.host}/${c.share}`, '-A', auth, '-m', 'SMB3', '-c', commands.join('; ')], { timeout: 60_000 }, (err, stdout, stderr) => {
        const out = `${stdout}\n${stderr}`;
        const nt = out.match(/NT_STATUS_[A-Z_]+/);
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error('smbclient não instalado no servidor (apt install smbclient)'));
        if (nt) return reject(Object.assign(new Error(`SMB: ${nt[0]}`), { nt: nt[0], out }));
        if (err) return reject(new Error(`smbclient falhou: ${stderr.trim() || err.message}`));
        resolve(out);
      });
    });
  } finally {
    if (!dir) await rm(tmp, { recursive: true, force: true });
  }
}

export const hashOf = (b: Buffer) => createHash('sha1').update(b).digest('hex');

export async function readInventory(): Promise<{ buffer: Buffer; hash: string }> {
  const c = cfg();
  const tmp = await mkdtemp(join(tmpdir(), 'tm-smb-'));
  try {
    const local = join(tmp, 'in.xlsx');
    await smb([`get "${c.file}" "${local}"`], tmp);
    const buffer = await readFile(local);
    return { buffer, hash: hashOf(buffer) };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Sobrescreve a planilha; antes, guarda uma cópia diária em "Antigos". */
export async function writeInventory(buffer: Buffer, original: Buffer): Promise<void> {
  const c = cfg();
  const tmp = await mkdtemp(join(tmpdir(), 'tm-smb-'));
  try {
    const day = new Date().toISOString().slice(0, 10);
    const backup = `${c.backupDir}/inventario-2026-ticketmanager-${day}.xlsx`;
    const bak = join(tmp, 'bak.xlsx');
    const out = join(tmp, 'out.xlsx');
    await writeFile(bak, original);
    await writeFile(out, buffer);

    const exists = await smb([`ls "${backup}"`], tmp).then(() => true, (e) => (e.nt === 'NT_STATUS_OBJECT_NAME_NOT_FOUND' || e.nt === 'NT_STATUS_NO_SUCH_FILE' ? false : Promise.reject(e)));
    if (!exists) await smb([`put "${bak}" "${backup}"`], tmp);

    // alguém salvou a planilha entre a nossa leitura e agora? Então não sobrescrevemos.
    const atual = await readInventory();
    if (atual.hash !== hashOf(original)) throw new Error('A planilha foi alterada por outra pessoa durante a gravação. Nada foi sobrescrito — tente de novo.');

    await smb([`put "${out}" "${c.file}"`], tmp).catch((e) => {
      if (e.nt === 'NT_STATUS_SHARING_VIOLATION' || e.nt === 'NT_STATUS_ACCESS_DENIED') {
        throw new Error('A planilha está aberta no Excel por outro usuário. Peça para fechar e tente novamente.');
      }
      throw e;
    });
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Grava um arquivo qualquer no compartilhamento (cria as pastas que faltarem). Usado pelos termos assinados. */
export async function putFile(buffer: Buffer, remotePath: string): Promise<void> {
  if (/["\\;]/.test(remotePath)) throw new Error(`Caminho SMB inválido: ${remotePath}`);
  const tmp = await mkdtemp(join(tmpdir(), 'tm-smb-'));
  try {
    const local = join(tmp, 'up.bin');
    await writeFile(local, buffer);
    const parts = remotePath.split('/');
    for (let i = 1; i < parts.length; i++) {
      await smb([`mkdir "${parts.slice(0, i).join('/')}"`], tmp).catch((e) => {
        if (e.nt !== 'NT_STATUS_OBJECT_NAME_COLLISION') throw e;
      });
    }
    await smb([`put "${local}" "${remotePath}"`], tmp);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

export interface RemoteEntry { name: string; size: number; mtime: Date; dir: boolean }

const LS_LINE = /^ {2}(.+?)\s+([A-Za-z]{1,8})\s+(\d+)\s+([A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4})\s*$/;

/** Lista os arquivos de uma pasta do compartilhamento (ignora "." e "..", e os temporários "~$" do Word). */
export async function listDir(dir: string): Promise<RemoteEntry[]> {
  if (/["\\;]/.test(dir)) throw new Error(`Caminho SMB inválido: ${dir}`);
  const out = await smb([`ls "${dir}/*"`]);
  const entries: RemoteEntry[] = [];
  for (const line of out.split('\n')) {
    const m = line.match(LS_LINE);
    if (!m || m[1] === '.' || m[1] === '..' || m[1].startsWith('~$') || m[1] === 'Thumbs.db') continue;
    entries.push({ name: m[1], size: Number(m[3]), mtime: new Date(m[4]), dir: m[2].includes('D') });
  }
  return entries;
}

/** Baixa de uma vez (uma sessão SMB) todos os arquivos de uma pasta com a extensão dada. */
export async function downloadDir(dir: string, ext: string): Promise<Map<string, Buffer>> {
  if (/["\\;]/.test(dir) || !/^[a-z0-9]+$/i.test(ext)) throw new Error(`Caminho SMB inválido: ${dir}`);
  const tmp = await mkdtemp(join(tmpdir(), 'tm-smb-'));
  try {
    const dest = join(tmp, 'files');
    await mkdir(dest);
    await smb(['prompt OFF', `cd "${dir}"`, `lcd "${dest}"`, `mget *.${ext}`], tmp);
    const out = new Map<string, Buffer>();
    for (const name of await readdir(dest)) if (!name.startsWith('~$')) out.set(name, await readFile(join(dest, name)));
    return out;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Baixa um arquivo qualquer do compartilhamento. */
export async function getFile(remotePath: string): Promise<Buffer> {
  if (/["\\;]/.test(remotePath)) throw new Error(`Caminho SMB inválido: ${remotePath}`);
  const tmp = await mkdtemp(join(tmpdir(), 'tm-smb-'));
  try {
    const local = join(tmp, 'dl.bin');
    await smb([`get "${remotePath}" "${local}"`], tmp);
    return await readFile(local);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** Grava sem sobrescrever: se já existir `Nome.ext`, usa `Nome (2).ext`, `Nome (3).ext`… Devolve o caminho final. */
export async function putFileUnique(buffer: Buffer, dir: string, baseName: string, ext: string): Promise<string> {
  const tmp = await mkdtemp(join(tmpdir(), 'tm-smb-'));
  try {
    for (let n = 1; n <= 50; n++) {
      const remote = `${dir}/${baseName}${n > 1 ? ` (${n})` : ''}.${ext}`;
      if (/["\\;]/.test(remote)) throw new Error(`Caminho SMB inválido: ${remote}`);
      const exists = await smb([`ls "${remote}"`], tmp).then(() => true, (e) => (e.nt === 'NT_STATUS_OBJECT_NAME_NOT_FOUND' || e.nt === 'NT_STATUS_NO_SUCH_FILE' || e.nt === 'NT_STATUS_OBJECT_PATH_NOT_FOUND' ? false : Promise.reject(e)));
      if (!exists) { await putFile(buffer, remote); return remote; }
    }
    throw new Error('Muitos arquivos com o mesmo nome na pasta de rede');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
