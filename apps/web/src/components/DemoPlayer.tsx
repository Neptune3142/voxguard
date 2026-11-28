import { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, Play, Square, TriangleAlert, UserCheck, Volume2, CircleHelp } from 'lucide-react';
import clsx from 'clsx';
import { api } from '../lib/api';
import { Button, Glass } from './ui';

type Key = 'real' | 'ai';
const CLIPS: Record<Key, { url: string; name: string; mime: string }> = {
  real: { url: '/demo/real.m4a', name: 'Real.m4a', mime: 'audio/mp4' },
  ai: { url: '/demo/ai.mp3', name: 'AI.mp3', mime: 'audio/mpeg' },
};
const pct = (v?: number | null) => (v == null ? '—' : v < 0.005 ? '<1%' : v > 0.995 ? '>99%' : `${Math.round(v * 100)}%`);   // never shown as exactly 0% or 100%

/** Runs the real detector on a bundled clip. Re-uses the previous analysis only if it was made by the model that is active now. */
export async function analyseClip(key: Key, activeVersion: string | null): Promise<any> {
  const store = `ion-demo2-${key}`; const cached = localStorage.getItem(store);
  if (cached) {
    try { const d = await api(`/audio/${cached}`); if (d.status === 'completed' && d.models?.[0]?.version === activeVersion) return d; } catch { /* stale or deleted: analyse again */ }
  }
  const res = await fetch(CLIPS[key].url);
  if (!res.ok || !(res.headers.get('content-type') ?? '').match(/audio|octet|mp4|mpeg/)) throw new Error(`${CLIPS[key].name} is missing — put it in apps/web/public/demo/`);
  const fd = new FormData(); fd.append('media', new File([await res.blob()], CLIPS[key].name, { type: CLIPS[key].mime }));
  const { analysisId } = await api('/audio', { form: fd }); localStorage.setItem(store, analysisId);
  for (let i = 0; i < 150; i++) { const d = await api(`/audio/${analysisId}`); if (d.status === 'completed') return d; if (d.status === 'failed') throw new Error(d.error || 'analysis failed'); await new Promise((r) => setTimeout(r, 700)); }
  throw new Error('analysis timed out');
}

/** What the detector concluded, as shown and spoken. Comes only from the computed result. */
export function outcome(d: any | null): { kind: 'real' | 'fake' | 'unsure'; label: string; word: string; score: number | null } {
  const c = d?.result?.classification; const score: number | null = c ? (c.aiScore ?? c.modelScore ?? null) : null;
  if (c?.isAi === true) return { kind: 'fake', label: 'FAKE — AI VOICE', word: 'AI.', score };
  if (c?.isAi === false) return { kind: 'real', label: 'REAL — HUMAN VOICE', word: 'Human.', score };
  return { kind: 'unsure', label: "CAN'T TELL", word: "Can't tell.", score };
}

export function DemoPlayer() {
  const [phase, setPhase] = useState<'idle' | Key | 'done'>('idle');
  const [res, setRes] = useState<Partial<Record<Key, any>>>({}); const [err, setErr] = useState<Partial<Record<Key, string>>>({}); const [finished, setFinished] = useState<Partial<Record<Key, boolean>>>({});
  const [progress, setProgress] = useState(0); const [narrate, setNarrate] = useState(true); const [status, setStatus] = useState('');
  const stop = useRef(false); const audio = useRef<HTMLAudioElement | null>(null); const narrateRef = useRef(true);
  narrateRef.current = narrate;
  useEffect(() => () => { stop.current = true; audio.current?.pause(); window.speechSynthesis?.cancel?.(); }, []);

  const speak = (text: string) => new Promise<void>((resolve) => {
    if (!narrateRef.current || stop.current || typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return resolve();
    const u = new SpeechSynthesisUtterance(text); u.onend = () => resolve(); u.onerror = () => resolve(); window.speechSynthesis.speak(u);
    setTimeout(resolve, 6000);   // never hang the demo on a speech engine that does not fire events
  });
  const play = (url: string) => new Promise<void>((resolve) => {
    const a = new Audio(url); audio.current = a; setProgress(0);
    a.ontimeupdate = () => setProgress(a.duration ? a.currentTime / a.duration : 0);
    a.onended = () => { setProgress(1); resolve(); }; a.onerror = () => resolve(); a.onpause = () => { if (stop.current) resolve(); };
    a.play().catch(() => resolve());
  });

  async function run() {
    stop.current = false; setRes({}); setErr({}); setFinished({}); setProgress(0); setStatus('Starting…'); window.speechSynthesis?.cancel?.();
    let version: string | null = null;
    try { version = (await api('/training/models')).active?.version ?? null; } catch { /* analysis will still run */ }
    const jobs: Record<Key, Promise<any>> = { real: analyseClip('real', version), ai: analyseClip('ai', version) };
    for (const k of ['real', 'ai'] as Key[]) jobs[k].catch(() => undefined);   // handled below; avoids unhandled-rejection noise while the other clip plays
    for (const key of ['real', 'ai'] as Key[]) {
      if (stop.current) break;
      setPhase(key); setStatus(`Playing ${CLIPS[key].name}`);
      await play(CLIPS[key].url); if (stop.current) break;
      let d: any = null; try { d = await jobs[key]; setRes((r) => ({ ...r, [key]: d })); } catch (e: any) { setErr((x) => ({ ...x, [key]: e?.message ?? 'analysis failed' })); }
      setFinished((f) => ({ ...f, [key]: true })); setStatus(`${CLIPS[key].name}: ${outcome(d).label}`);
      await speak(outcome(d).word);   // only now, after the clip has finished; no scores are read out
    }
    setPhase(stop.current ? 'idle' : 'done'); if (stop.current) setStatus('Stopped.');
  }
  const halt = () => { stop.current = true; audio.current?.pause(); window.speechSynthesis?.cancel?.(); setPhase('idle'); setStatus('Stopped.'); };
  const running = phase === 'real' || phase === 'ai';

  return (
    <Glass className="mb-6 p-5 animate-rise" data-testid="demo-player">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-white">Demo</h2>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-slate-400"><input type="checkbox" checked={narrate} onChange={(e) => setNarrate(e.target.checked)} /><Volume2 size={13} />Voice</label>
          {running ? <Button variant="ghost" onClick={halt}><Square size={14} />Stop</Button> : <Button onClick={run} data-testid="demo-play"><Play size={14} />{phase === 'done' ? 'Play again' : 'Play demo'}</Button>}
        </div>
      </div>
      <div className="sr-only" role="status" aria-live="polite">{status}</div>
      {phase !== 'idle' && (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {(['real', 'ai'] as Key[]).map((k) => <ClipCard key={k} k={k} playing={phase === k && !finished[k]} reached={phase === k || phase === 'done' || (k === 'real' && phase === 'ai')} progress={phase === k ? progress : (k === 'real' && phase === 'ai') || phase === 'done' ? 1 : 0} done={!!finished[k]} d={res[k]} error={err[k]} />)}
        </div>
      )}
      {phase === 'done' && <p className="mt-3 text-xs text-slate-500" data-testid="demo-footnote">AI score: higher means more likely AI. Both clips are part of ION’s training examples.</p>}
    </Glass>
  );
}

function ClipCard({ k, playing, reached, progress, done, d, error }: { k: Key; playing: boolean; reached: boolean; progress: number; done: boolean; d?: any; error?: string }) {
  const o = outcome(d ?? null); const tone = o.kind === 'fake' ? 'text-redx' : o.kind === 'real' ? 'text-greenx' : 'text-slate-200';
  const Icon = o.kind === 'fake' ? Bot : o.kind === 'real' ? UserCheck : CircleHelp;
  return (
    <div className={clsx('rounded-xl border p-4 transition', done && d ? (o.kind === 'fake' ? 'border-redx/50 bg-redx/5' : o.kind === 'real' ? 'border-greenx/50 bg-greenx/5' : 'border-white/15 bg-white/[0.03]') : 'border-white/10 bg-white/[0.02]', !reached && 'opacity-50')} data-testid={`demo-card-${k}`}>
      <div className="flex items-center justify-between gap-2"><div className="text-sm font-medium text-slate-300">{CLIPS[k].name}</div>{playing && <Loader2 size={16} className="animate-spin text-slate-400" aria-label="playing" />}</div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label={`${CLIPS[k].name} playback`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><div className="h-full rounded-full bg-white/70" style={{ width: `${progress * 100}%` }} /></div>
      {error && <p className="mt-4 flex items-center gap-1.5 text-sm text-amberx" data-testid={`demo-error-${k}`}><TriangleAlert size={14} />{error}</p>}
      {done && d && (
        <div className="mt-4 flex items-center gap-4" data-testid={`demo-result-${k}`}>
          <div className={clsx('grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-white/10 bg-black/25', tone)}><Icon size={28} /></div>
          <div className="min-w-0 flex-1"><div className={clsx('text-2xl font-extrabold leading-tight tracking-tight', tone)} data-testid={`demo-label-${k}`}>{o.label}</div><div className="text-sm text-slate-300">AI score <b className="tabular-nums text-white" data-testid={`demo-score-${k}`}>{pct(o.score)}</b></div></div>
        </div>
      )}
      {!done && reached && !playing && !error && <p className="mt-4 text-sm text-slate-500">Waiting…</p>}
    </div>
  );
}
