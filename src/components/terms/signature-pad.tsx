'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser } from 'lucide-react';

/** Quadro de assinatura (mouse, caneta ou dedo). Devolve um PNG transparente já recortado, ou null se estiver vazio. */
export function SignaturePad({ onChange, height = 180 }: { onChange: (png: string | null) => void; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const box = useRef({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, n: 0 });
  const [empty, setEmpty] = useState(true);

  const setup = useCallback(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr;
    c.height = height * dpr;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 2.4; g.strokeStyle = '#0b2a8a';
  }, [height]);

  useEffect(() => {
    setup();
    window.addEventListener('resize', setup);
    return () => window.removeEventListener('resize', setup);
  }, [setup]);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const start = (e: React.PointerEvent) => {
    e.preventDefault();
    ref.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    const { x, y } = pos(e);
    const g = ref.current!.getContext('2d')!;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + 0.01, y + 0.01); g.stroke();
    track(x, y);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const { x, y } = pos(e);
    const g = ref.current!.getContext('2d')!;
    g.lineTo(x, y); g.stroke(); g.beginPath(); g.moveTo(x, y);
    track(x, y);
  };
  const track = (x: number, y: number) => {
    const b = box.current;
    b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); b.n++;
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const b = box.current;
    if (b.n < 25 || b.x1 - b.x0 < 20) { onChange(null); return; }
    // recorta ao traço, com margem
    const c = ref.current!;
    const dpr = c.width / c.clientWidth;
    const pad = 8;
    const sx = Math.max(0, (b.x0 - pad) * dpr), sy = Math.max(0, (b.y0 - pad) * dpr);
    const sw = Math.min(c.width - sx, (b.x1 - b.x0 + pad * 2) * dpr), sh = Math.min(c.height - sy, (b.y1 - b.y0 + pad * 2) * dpr);
    const out = document.createElement('canvas');
    out.width = Math.max(60, Math.round(sw)); out.height = Math.max(24, Math.round(sh));
    out.getContext('2d')!.drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
    setEmpty(false);
    onChange(out.toDataURL('image/png'));
  };

  const clear = () => {
    const c = ref.current!;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    box.current = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, n: 0 };
    setEmpty(true); onChange(null);
  };

  return (
    <div>
      <div className="relative overflow-hidden rounded-xl border border-[#2b3957] bg-white">
        <canvas ref={ref} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onPointerLeave={end}
          className="block w-full cursor-crosshair" style={{ height, touchAction: 'none' }} aria-label="Área de assinatura" />
        {empty && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">Assine aqui com o dedo, caneta ou mouse</span>}
        <span className="pointer-events-none absolute bottom-6 left-6 right-6 border-b border-dashed border-slate-300" />
      </div>
      <button type="button" onClick={clear} className="mt-1.5 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100"><Eraser className="h-3.5 w-3.5" /> Limpar</button>
    </div>
  );
}
