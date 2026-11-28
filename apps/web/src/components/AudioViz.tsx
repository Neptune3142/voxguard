import { useEffect, useRef, useState } from 'react';

export interface Seg { start: number; end: number; kind: 'model' | 'splice'; score: number; note: string }
interface VizProps { duration: number; segs: Seg[]; time: number; onSeek: (t: number) => void }

const palette = (v: number): [number, number, number] => { // deep navy → violet → cyan → white
  const stops: [number, number, number][] = [[8, 12, 28], [38, 30, 110], [104, 70, 220], [56, 190, 240], [240, 250, 255]];
  const x = Math.max(0, Math.min(1, v)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  return [0, 1, 2].map((k) => Math.round(stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f)) as [number, number, number];
};

function useCanvas(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, deps: unknown[]) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return; const dpr = window.devicePixelRatio || 1;
    const rect = c.getBoundingClientRect(); c.width = rect.width * dpr; c.height = rect.height * dpr;
    const ctx = c.getContext('2d'); if (!ctx) return; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, rect.width, rect.height); draw(ctx, rect.width, rect.height);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}

function overlay(ctx: CanvasRenderingContext2D, w: number, h: number, p: VizProps) {
  for (const s of p.segs) { const x = (s.start / p.duration) * w, ww = Math.max(3, ((s.end - s.start) / p.duration) * w); ctx.fillStyle = s.kind === 'splice' ? 'rgba(245,184,74,.32)' : 'rgba(255,93,115,.26)'; ctx.fillRect(x, 0, ww, h); ctx.fillStyle = s.kind === 'splice' ? '#f5b84a' : '#ff5d73'; ctx.fillRect(x, 0, 2, h); }
  const px = (p.time / p.duration) * w; ctx.fillStyle = '#fff'; ctx.fillRect(px - 1, 0, 2, h);
}
const seek = (e: React.MouseEvent<HTMLCanvasElement>, duration: number, onSeek: (t: number) => void) => { const r = e.currentTarget.getBoundingClientRect(); onSeek(Math.max(0, Math.min(duration, ((e.clientX - r.left) / r.width) * duration))); };

export function Waveform({ peaks, speech, ...p }: VizProps & { peaks: number[]; speech: { start: number; end: number }[] }) {
  const ref = useCanvas((ctx, w, h) => {
    for (const s of speech) { ctx.fillStyle = 'rgba(79,140,255,.10)'; ctx.fillRect((s.start / p.duration) * w, 0, ((s.end - s.start) / p.duration) * w, h); }
    const g = ctx.createLinearGradient(0, 0, w, 0); g.addColorStop(0, '#4f8cff'); g.addColorStop(1, '#9b7bff'); ctx.fillStyle = g;
    const bw = w / peaks.length; peaks.forEach((v, i) => { const hh = Math.max(1.5, v * h * 0.92); ctx.fillRect(i * bw, (h - hh) / 2, Math.max(1, bw - 1), hh); });
    overlay(ctx, w, h, p);
  }, [peaks, speech, p.segs, p.time, p.duration]);
  return <canvas ref={ref} onClick={(e) => seek(e, p.duration, p.onSeek)} className="h-24 w-full cursor-crosshair rounded-xl border border-white/10 bg-ink-900/60" aria-label="Waveform. Click to seek." role="img" />;
}

export function Spectrogram({ data, rows, cols, maxHz, ...p }: VizProps & { data: number[]; rows: number; cols: number; maxHz: number }) {
  const [off, setOff] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => { const c = document.createElement('canvas'); c.width = cols; c.height = rows; const x = c.getContext('2d'); if (!x) return;   // canvas unavailable: skip drawing instead of crashing the page
    const im = x.createImageData(cols, rows);
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const [R, G, B] = palette(data[r * cols + k] / 255); const o = ((rows - 1 - r) * cols + k) * 4; im.data[o] = R; im.data[o + 1] = G; im.data[o + 2] = B; im.data[o + 3] = 255; }
    x.putImageData(im, 0, 0); setOff(c); }, [data, rows, cols]);
  const ref = useCanvas((ctx, w, h) => {
    if (off) { ctx.imageSmoothingEnabled = true; ctx.drawImage(off, 0, 0, w, h); }
    ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.font = '10px ui-monospace, monospace'; for (let f = 0; f <= maxHz; f += 2000) { const y = h - (f / maxHz) * h; ctx.fillRect(0, y, 6, 1); ctx.fillText(`${f / 1000}k`, 9, Math.min(h - 3, Math.max(10, y + 3))); }
    overlay(ctx, w, h, p);
  }, [off, p.segs, p.time, p.duration]);
  return <canvas ref={ref} onClick={(e) => seek(e, p.duration, p.onSeek)} className="h-48 w-full cursor-crosshair rounded-xl border border-white/10" aria-label="Spectrogram, 0 to 8 kHz. Click to seek." role="img" />;
}
