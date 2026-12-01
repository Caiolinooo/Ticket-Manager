import { NextResponse } from 'next/server';
import { requireOperator } from '@/lib/inventory/http';
import { bus } from '@/lib/inventory/service';

export const dynamic = 'force-dynamic';

/** Server-Sent Events: avisa o dashboard a cada mudança (planilha ou usuários). */
export async function GET(request: Request) {
  const auth = await requireOperator();
  if (auth instanceof NextResponse) return auth;

  const enc = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (chunk: string) => { try { controller.enqueue(enc.encode(chunk)); } catch { cleanup(); } };
      const onChange = () => send('event: change\ndata: {}\n\n');
      const beat = setInterval(() => send(': ping\n\n'), 25000);
      bus.on('change', onChange);
      cleanup = () => { clearInterval(beat); bus.off('change', onChange); try { controller.close(); } catch {} };
      request.signal.addEventListener('abort', cleanup);
      send('retry: 3000\n\n');
    },
    cancel() { cleanup(); },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
  });
}
