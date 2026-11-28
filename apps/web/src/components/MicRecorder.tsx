import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Trash2, ScanSearch, Loader2 } from 'lucide-react';
import { Button } from './ui';
import { clock } from '../lib/format';

const MAX_SECONDS = 300;

function encodeWav(chunks: Float32Array[], rate: number): Blob {
  const n = chunks.reduce((a, c) => a + c.length, 0); const buf = new ArrayBuffer(44 + n * 2); const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44; for (const c of chunks) for (let i = 0; i < c.length; i++, o += 2) v.setInt16(o, Math.max(-1, Math.min(1, c[i])) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

export function MicRecorder({ onAnalyse, busy, actionLabel = 'Detect AI', filePrefix = 'microphone', intro, resetSignal = 0 }: { onAnalyse: (f: File) => void; busy: boolean; actionLabel?: string; filePrefix?: string; intro?: string; resetSignal?: number }) {
  const [state, setState] = useState<'idle' | 'recording' | 'done'>('idle'); const [secs, setSecs] = useState(0); const [level, setLevel] = useState(0); const [err, setErr] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null); const [url, setUrl] = useState<string | null>(null);
  const ref = useRef<{ ctx: AudioContext; stream: MediaStream; chunks: Float32Array[]; rate: number; t0: number; timer: number } | null>(null);

  const cleanup = () => { const r = ref.current; if (!r) return; clearInterval(r.timer); r.stream.getTracks().forEach((t) => t.stop()); r.ctx.close().catch(() => {}); ref.current = null; };
  useEffect(() => () => { cleanup(); if (url) URL.revokeObjectURL(url); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setErr(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access needs a secure page (use http://localhost) and a supported browser.');
      // Processing off: noise suppression / AGC / echo cancellation would alter the very artefacts we analyse.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
      const ctx = new AudioContext(); await ctx.audioWorklet.addModule('/pcm-recorder.js');
      const src = ctx.createMediaStreamSource(stream); const node = new AudioWorkletNode(ctx, 'pcm-recorder'); const chunks: Float32Array[] = [];
      node.port.onmessage = (e: MessageEvent<Float32Array>) => { chunks.push(e.data); let s = 0; for (let i = 0; i < e.data.length; i++) s += e.data[i] * e.data[i]; setLevel(Math.min(1, Math.sqrt(s / e.data.length) * 5)); };
      src.connect(node); // not connected to destination → no feedback
      const t0 = Date.now(); const timer = window.setInterval(() => { const s = (Date.now() - t0) / 1000; setSecs(s); if (s >= MAX_SECONDS) stop(); }, 200);
      ref.current = { ctx, stream, chunks, rate: ctx.sampleRate, t0, timer }; setSecs(0); setState('recording');
    } catch (e: any) { setErr(e?.name === 'NotAllowedError' ? 'Microphone permission was denied. Allow it in your browser’s site settings and try again.' : e?.name === 'NotFoundError' ? 'No microphone found.' : e.message); cleanup(); }
  };
  const stop = () => {
    const r = ref.current; if (!r) return; const b = encodeWav(r.chunks, r.rate); const dur = r.chunks.reduce((a, c) => a + c.length, 0) / r.rate; cleanup(); setLevel(0);
    if (dur < 2) { setErr('Recording was shorter than 2 seconds — speak or play audio for a little longer.'); setState('idle'); return; }
    if (url) URL.revokeObjectURL(url); setBlob(b); setUrl(URL.createObjectURL(b)); setState('done'); setSecs(dur);
  };
  // Parent bumps resetSignal after a successful save so the next clip can be recorded immediately.
  useEffect(() => { if (resetSignal > 0) discard(); }, [resetSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  const discard = () => { if (url) URL.revokeObjectURL(url); setBlob(null); setUrl(null); setState('idle'); setSecs(0); };

  return (
    <div className="flex flex-col items-center rounded-xl border-2 border-dashed border-white/15 px-6 py-8 text-center">
      <div className={`mb-4 grid h-16 w-16 place-items-center rounded-full border ${state === 'recording' ? 'border-redx/60 bg-redx/15 text-redx' : 'border-white/10 bg-white/5 text-violetx'}`} style={state === 'recording' ? { boxShadow: `0 0 ${10 + level * 40}px rgba(255,93,115,${0.3 + level * 0.5})` } : undefined}><Mic size={28} /></div>
      {state === 'idle' && <><p className="font-medium text-white">Speak, or play audio near your microphone</p><p className="mt-1 max-w-md text-sm text-slate-400">{intro ?? 'ION records raw audio (no browser noise-suppression), then checks it for AI-generated speech and edits. Nothing leaves your machine.'}</p><Button className="mt-5" onClick={start}><Mic size={16} />Start recording</Button></>}
      {state === 'recording' && <><p className="font-mono text-2xl tabular-nums text-white">{clock(secs)}</p><div className="mt-3 h-2 w-64 overflow-hidden rounded-full bg-white/10" aria-label="Input level" role="meter" aria-valuenow={Math.round(level * 100)} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-gradient-to-r from-greenx to-redx transition-[width] duration-100" style={{ width: `${level * 100}%` }} /></div><p className="mt-2 text-xs text-slate-400">Recording… aim for 5–30 seconds of clear speech.</p><Button variant="danger" className="mt-4" onClick={stop}><Square size={15} />Stop</Button></>}
      {state === 'done' && url && <><p className="font-medium text-white">Recorded {clock(secs)}</p><audio controls src={url} className="mt-3 h-10 w-full max-w-md" /><div className="mt-4 flex gap-2"><Button variant="ghost" onClick={discard} disabled={busy}><Trash2 size={15} />Discard</Button><Button loading={busy} onClick={() => blob && onAnalyse(new File([blob], `${filePrefix}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.wav`, { type: 'audio/wav' }))}>{busy ? <Loader2 size={15} className="animate-spin" /> : <ScanSearch size={16} />}{actionLabel}</Button></div></>}
      {err && <p role="alert" className="mt-4 max-w-md text-sm text-redx">{err}</p>}
    </div>
  );
}
