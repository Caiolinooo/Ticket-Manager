import { execFile } from 'child_process';
import { createHash } from 'crypto';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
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
