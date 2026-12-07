import { NextResponse } from 'next/server';
import { fail } from '@/lib/inventory/http';
import { clientIp, requireUser } from '@/lib/terms/http';
import { signTogether } from '@/lib/terms/service';

/**
 * Assina com a assinatura cadastrada no Portal (`mode: "portal"`) ou desenhada na tela (`mode: "draw"`, `png` em data URL).
 * `also: [ids]` assina junto, com a mesma assinatura, outros termos em aberto da mesma pessoa.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    const b = await request.json();
    let png: Buffer | undefined;
    if (b.mode === 'draw') {
      const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.png || ''));
      if (!m) throw new Error('Desenhe a assinatura antes de confirmar');
      png = Buffer.from(m[1], 'base64');
    } else if (b.mode !== 'portal') {
      throw new Error('Modo de assinatura inválido');
    }
    const also = Array.isArray(b.also) ? b.also.filter((x: unknown): x is string => typeof x === 'string') : [];
    const terms = await signTogether([id, ...also], { mode: b.mode, png, ip: clientIp(request), userAgent: request.headers.get('user-agent') || undefined, saveToPortal: b.saveToPortal === true }, auth.user);
    return NextResponse.json({ success: true, term: terms.find((t) => t.id === id), terms });
  } catch (e) {
    return fail(e, 400);
  }
}
