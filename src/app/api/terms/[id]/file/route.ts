import { NextResponse } from 'next/server';
import { fail } from '@/lib/inventory/http';
import { requireUser } from '@/lib/terms/http';
import { buildDoc, buildPdf, getTermRow, isOwner } from '@/lib/terms/service';

export const dynamic = 'force-dynamic';

/** GET ?format=docx|pdf&signature=1|0 — termo preenchido, com ou sem a assinatura. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  try {
    const { id } = await params;
    const t = await getTermRow(id);
    if (!auth.operator && (!(await isOwner(auth.user, t)) || t.status === 'DRAFT')) return NextResponse.json({ success: false, error: 'Acesso negado' }, { status: 403 });
    const q = new URL(request.url).searchParams;
    const signature = q.get('signature') !== '0';
    const asPdf = q.get('format') === 'pdf';
    const out = asPdf ? await buildPdf(id, { signature }) : await buildDoc(id, { signature });
    const body = asPdf ? (out as { pdf: Buffer }).pdf : (out as { docx: Buffer }).docx;
    const suffix = signature && t.status === 'SIGNED' ? '-assinado' : '';
    return new NextResponse(new Uint8Array(body), {
      headers: {
        'Content-Type': asPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'Content-Disposition': `attachment; filename="${out.fileName}${suffix}.${asPdf ? 'pdf' : 'docx'}"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return fail(e, 400);
  }
}
