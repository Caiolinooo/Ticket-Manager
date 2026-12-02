import { execFile } from 'child_process';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

/** Converte .docx em PDF com o LibreOffice (instalado no servidor). Uma conversão por vez. */

let chain: Promise<unknown> = Promise.resolve();

export function docxToPdf(docx: Buffer): Promise<Buffer> {
  const job = chain.then(() => convert(docx), () => convert(docx));
  chain = job.catch(() => undefined);
  return job;
}

async function convert(docx: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'tm-pdf-'));
  try {
    await writeFile(join(dir, 'termo.docx'), docx);
    await new Promise<void>((resolve, reject) => {
      execFile(
        process.env.LIBREOFFICE_BIN || 'libreoffice',
        ['--headless', '--norestore', `-env:UserInstallation=file://${join(tmpdir(), 'tm-lo-profile')}`, '--convert-to', 'pdf', '--outdir', dir, join(dir, 'termo.docx')],
        { timeout: 90_000 },
        (err) => {
          if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return reject(new Error('LibreOffice não está instalado no servidor (necessário para gerar PDF).'));
          if (err) return reject(new Error(`Falha ao converter para PDF: ${err.message}`));
          resolve();
        },
      );
    });
    return await readFile(join(dir, 'termo.pdf'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
