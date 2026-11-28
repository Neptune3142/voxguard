import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, CheckCircle2, CircleDashed, Download, FileAudio, Info, Loader2, RotateCcw, SkipForward, UploadCloud, XCircle, Cpu, ListChecks, Gauge } from 'lucide-react';
import clsx from 'clsx';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { bytes, clock, dt, ago, VERDICT, answerOf } from '../lib/format';
import { Badge, Button, DemoBadge, Empty, ErrorNote, Glass, PageHeader, RiskMeter, Skeleton, Spinner } from '../components/ui';
import { Spectrogram, Waveform } from '../components/AudioViz';
import { MicRecorder } from '../components/MicRecorder';
import { VerdictBanner } from '../components/VerdictBanner';
import { DemoPlayer } from '../components/DemoPlayer';

export function AudioList() {
  const { canWrite } = useAuth(); const nav = useNavigate(); const qc = useQueryClient(); const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false); const [file, setFile] = useState<File | null>(null); const [mode, setMode] = useState<'mic' | 'file'>('mic');
  const list = useQuery({ queryKey: ['audio'], queryFn: () => api('/audio'), refetchInterval: 4000 });
  const up = useMutation({
    mutationFn: async (f: File) => { const fd = new FormData(); fd.append('media', f); return api('/audio', { form: fd }); },
    onSuccess: (d) => { qc.invalidateQueries({ queryKey: ['audio'] }); nav(`/audio/${d.analysisId}`); },
  });
  const pick = (f?: File) => { if (f) { setFile(f); up.reset(); } };
  const clientErr = file && !/\.(mp4|m4a|wav|mp3|flac|ogg|amr|3gp)$/i.test(file.name) ? 'Unsupported file type — use MP4, M4A, WAV, MP3, FLAC, OGG or AMR.' : null;
  return (
    <>
      <PageHeader title="Audio Intelligence" sub="Record from your microphone or upload a recording (MP4, M4A, WAV, MP3…). ION runs forensic analysis and a pretrained AI-speech model, then explains what it found — and what it can't conclude." />
      {canWrite && <DemoPlayer />}
      {canWrite && (
        <Glass className="mb-6 p-5 animate-rise">
          <div className="mb-4 inline-flex rounded-xl border border-white/10 bg-white/[0.03] p-1" role="tablist">{(['mic', 'file'] as const).map((m) => <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={clsx('rounded-lg px-4 py-1.5 text-sm font-medium transition', mode === m ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200')}>{m === 'mic' ? 'Record microphone' : 'Upload file'}</button>)}</div>
          {mode === 'mic' ? <><MicRecorder busy={up.isPending} onAnalyse={(f) => up.mutate(f)} />{up.error && <div className="mt-4"><ErrorNote error={up.error} /></div>}<p className="mt-3 flex items-start gap-2 text-xs text-slate-500"><Info size={14} className="mt-0.5 shrink-0" />Room acoustics, speaker playback and microphone quality all affect detection. Treat results from re-recorded audio as lower reliability.</p></> : <>
          <div onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}
            className={clsx('flex flex-col items-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition', over ? 'border-brand bg-brand/10' : 'border-white/15 hover:border-white/30')}>
            <UploadCloud size={34} className="mb-3 text-brand-soft" />
            <p className="font-medium text-white">{file ? file.name : 'Drag & drop an MP4 here'}</p>
            <p className="mt-1 text-sm text-slate-400">{file ? bytes(file.size) : 'or choose a file — MP4, M4A (phone call/voice memo), WAV, MP3, FLAC, OGG, AMR'}</p>
            <input ref={input} type="file" accept="video/mp4,audio/*,.mp4,.m4a,.wav,.mp3,.flac,.ogg,.amr,.3gp" className="sr-only" aria-label="Choose MP4 file" onChange={(e) => pick(e.target.files?.[0])} />
            <div className="mt-5 flex gap-2"><Button variant="ghost" onClick={() => input.current?.click()}>Choose file</Button><Button disabled={!file || !!clientErr} loading={up.isPending} onClick={() => file && up.mutate(file)}>Analyse audio</Button></div>
            {clientErr && <p className="mt-3 text-sm text-redx">{clientErr}</p>}
            {up.error && <div className="mt-4 w-full max-w-md text-left"><ErrorNote error={up.error} /></div>}
          </div>
          <p className="mt-3 flex items-start gap-2 text-xs text-slate-500"><Info size={14} className="mt-0.5 shrink-0" />Uploads are treated as untrusted: validated by signature and FFprobe, stored under random names, never executed or served back.</p></>}
        </Glass>
      )}
      <Glass className="overflow-hidden animate-rise">
        {list.isLoading ? <div className="p-6"><Skeleton className="h-24" /></div> : (list.data?.items ?? []).length === 0 ? <Empty icon={<FileAudio size={26} />} title="No audio analysed yet" body="Upload an MP4 above to run your first analysis. Results, evidence and a downloadable report are kept with the investigation." /> : (
          <table className="w-full"><thead className="border-b border-white/10"><tr><th className="th">File</th><th className="th">Is it AI?</th><th className="th">Risk</th><th className="th hidden md:table-cell">Reliability</th><th className="th hidden md:table-cell">Analysed</th></tr></thead>
            <tbody>{list.data.items.map((a: any) => <tr key={a.id} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]">
              <td className="td"><Link to={`/audio/${a.id}`} className="flex items-center gap-2 font-medium text-white hover:text-brand-soft"><FileAudio size={16} className="text-slate-500" />{a.file.name}{a.isDemo && <DemoBadge />}</Link><div className="ml-6 text-xs text-slate-500">{bytes(a.file.sizeBytes)}</div></td>
              <td className="td"><VerdictBadge a={a} /></td><td className="td tabular-nums text-white">{a.riskScore ?? '—'}</td><td className="td hidden capitalize text-slate-300 md:table-cell">{a.modelReliability ?? '—'}</td><td className="td hidden text-slate-400 md:table-cell">{ago(a.createdAt)}</td></tr>)}</tbody></table>)}
      </Glass>
    </>
  );
}

function VerdictBadge({ a }: { a: any }) {
  if (a.status === 'failed') return <Badge tone="red">Failed</Badge>;
  if (a.status !== 'completed') return <Badge tone="blue"><Loader2 size={11} className="animate-spin" />{a.status}</Badge>;
  const ans = answerOf(a.isAi);
  return <span className="inline-flex items-center gap-1.5"><Badge tone={ans.tone}>{ans.label}{a.aiScore != null ? ` · ${Math.round(a.aiScore * 100)}%` : ''}</Badge>{a.verdict === 'manipulation_suspected' && <Badge tone="red">Edited{a.editFlagScore != null ? ` · ${Math.round(a.editFlagScore * 100)}%` : ''}</Badge>}</span>;
}

const StageIcon = ({ s }: { s: string }) => s === 'completed' ? <CheckCircle2 size={16} className="text-greenx" /> : s === 'running' ? <Loader2 size={16} className="animate-spin text-brand-soft" /> : s === 'failed' ? <XCircle size={16} className="text-redx" /> : s === 'skipped' ? <SkipForward size={16} className="text-amberx" /> : <CircleDashed size={16} className="text-slate-600" />;

export function AudioDetail() {
  const { id } = useParams(); const { canWrite } = useAuth(); const qc = useQueryClient(); const nav = useNavigate();
  const [time, setTime] = useState(0); const audio = useRef<HTMLAudioElement>(null);
  const q = useQuery({ queryKey: ['audio', id], queryFn: () => api(`/audio/${id}`), refetchInterval: (qq) => (['queued', 'running'].includes(qq.state.data?.status) ? 1200 : false) });
  const rerun = useMutation({ mutationFn: () => api(`/audio/${id}/rerun`, { method: 'POST' }), onSuccess: (d) => { qc.invalidateQueries({ queryKey: ['audio'] }); nav(`/audio/${d.analysisId}`); } });
  const a = q.data;
  if (q.isLoading) return <div className="space-y-4"><Skeleton className="h-16" /><Skeleton className="h-64" /></div>;
  if (q.error) return <ErrorNote error={q.error} />;
  const done = a.status === 'completed' && a.result; const c = done ? a.result.classification : null; const f = done ? a.result.features : null;
  const v = c ? VERDICT[c.verdict] : null; const duration = f?.analysedSec ?? 1;
  const seek = (t: number) => { setTime(t); if (audio.current) audio.current.currentTime = t; };
  const model = a.models?.[0];
  return (
    <>
      <PageHeader title={a.file.name} sub={<span className="flex flex-wrap items-center gap-2">{a.isDemo && <DemoBadge />}<VerdictBadge a={{ ...a, isAi: a.result?.classification?.isAi ?? null, aiScore: a.result?.classification?.aiScore ?? null }} /><span className="text-slate-500">· analysis {a.id.slice(0, 8)} · {a.durationMs ? `${(a.durationMs / 1000).toFixed(1)} s` : '…'}</span></span>}
        actions={<>{a.reportId && <><a className="btn-ghost" href={`/api/reports/${a.reportId}/download?format=md`}><Download size={16} />Markdown</a><a className="btn-ghost" href={`/api/reports/${a.reportId}/download?format=html`}><Download size={16} />HTML / PDF</a></>}{canWrite && a.status !== 'running' && a.status !== 'queued' && <Button variant="ghost" loading={rerun.isPending} onClick={() => rerun.mutate()}><RotateCcw size={16} />Re-run</Button>}</>} />
      <Glass className="mb-5 p-5 animate-rise"><div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white"><ListChecks size={16} className="text-brand-soft" />Analysis pipeline</div>
        <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">{a.stages.map((s: any) => <li key={s.key} className={clsx('rounded-xl border p-3', s.status === 'running' ? 'border-brand/40 bg-brand/10' : 'border-white/10 bg-white/[0.03]')}><div className="flex items-center gap-2"><StageIcon s={s.status} /><span className="text-xs font-medium text-slate-200">{s.label}</span></div><div className="mt-1 pl-6 text-[11px] text-slate-500">{s.status === 'skipped' ? 'skipped' : s.ms != null ? `${s.ms} ms` : s.status}</div>{s.note && <div className="mt-1 pl-6 text-[11px] text-amberx">{s.note}</div>}</li>)}</ol>
        {a.status === 'failed' && <div className="mt-4"><ErrorNote error={new Error(a.error ?? 'Analysis failed')} /></div>}
        {['queued', 'running'].includes(a.status) && <div className="mt-4 h-1 overflow-hidden rounded bg-white/10"><div className="scanline h-full w-full" /></div>}
      </Glass>

      {done && c && f && <>
        <VerdictBanner d={{ isAi: c.isAi ?? null, borderline: !!c.borderline, verdict: c.verdict, aiScore: c.aiScore ?? c.aiProbability ?? c.modelScore, aiThreshold: c.aiThreshold ?? 0.6, calibrated: c.aiProbability != null, reliability: c.modelReliability, modelAvailable: !!a.models?.[0]?.available, spliceCount: f.splice.length, edited: !!c.edited, editFlagScore: c.editFlagScore ?? null }} />
        <div className="grid gap-5 lg:grid-cols-3">
          <Glass className="flex flex-col items-center p-6 animate-rise"><RiskMeter value={c.riskScore} /><div className="mt-4 text-center"><Badge tone={v!.tone}>{c.verdictLabel}</Badge><p className="mt-3 text-xs leading-relaxed text-slate-400">Combined screening indicator from model + forensic signals. <b className="text-slate-300">Not</b> a probability that the audio is fraudulent.</p></div></Glass>
          <Glass className="p-6 lg:col-span-2 animate-rise">
            <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-white"><Gauge size={16} className="text-violetx" />How to read these numbers</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Metric label={c.aiProbability != null ? 'AI probability (calibrated)' : 'AI score'} value={(c.aiScore ?? c.modelScore) == null ? 'No model' : `${Math.round((c.aiScore ?? c.modelScore) * 100)}%`} note={(c.aiScore ?? c.modelScore) == null ? 'The model was unavailable, so no AI score exists for this clip.' : c.aiProbability != null ? 'Calibrated on held-out data; valid for audio similar to it.' : `Model confidence that this is AI speech (not a calibrated probability). AI above ${Math.round((c.aiThreshold ?? 0.6) * 100)}%.`} tone={(c.aiScore ?? c.modelScore) != null && (c.aiScore ?? c.modelScore) >= (c.aiThreshold ?? 0.6) ? 'red' : undefined} />
              <Metric label="Forensic signals" value={`${Math.round(c.heuristicScore * 100)}%`} note="How far the audio sits from typical natural-speech ranges (heuristic; lower is more natural)." />
              <Metric label="Analysis reliability" value={<span className="capitalize">{c.modelReliability.level}</span>} note={c.modelReliability.factors[0] ?? 'How much weight the evidence deserves.'} tone={c.modelReliability.level === 'low' ? 'amber' : 'green'} />
              <Metric label="Edit / splice detection" value={f.splice.length === 0 ? 'None found' : `${f.splice.length} found`} note={f.splice.length === 0 ? 'No cut or splice discontinuities were detected. Not detecting an edit is not proof the audio is unedited.' : `At ${f.splice.map((x: any) => clock(x.time)).join(', ')} — see the timeline below.`} tone={f.splice.length === 0 ? 'green' : 'amber'} />
            </div>
            <p className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm leading-relaxed text-slate-300">{c.summary}</p>
            {c.modelReliability.factors.length > 0 && <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.02] p-3" data-testid="reliability-reasons"><div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-400">Why reliability is {c.modelReliability.level}</div><ul className="space-y-1 text-xs leading-relaxed text-slate-400">{c.modelReliability.factors.map((x: string, i: number) => <li key={i}>• {x}</li>)}</ul></div>}
          </Glass>
        </div>

        <Glass className="mt-5 p-5 animate-rise">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-white">Waveform & spectrogram</h2><div className="text-xs text-slate-400">{clock(time)} / {clock(duration)} · analysed {f.analysedSec}s{f.analysedSec < f.durationSec ? ` of ${f.durationSec}s` : ''}</div></div>
          {a.hasAudio && <audio ref={audio} controls preload="metadata" src={`/api/audio/${a.id}/audio`} className="mb-4 h-10 w-full" onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} />}
          <Waveform peaks={f.waveform} speech={f.speech} duration={duration} segs={c.suspiciousSegments} time={time} onSeek={seek} />
          <div className="mt-3"><Spectrogram data={f.spectrogram.data} rows={f.spectrogram.rows} cols={f.spectrogram.cols} maxHz={f.spectrogram.maxHz} duration={duration} segs={c.suspiciousSegments} time={time} onSeek={seek} /></div>
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-400"><Legend c="bg-redx/50" l="Model-flagged window (≥ 80% AI)" /><Legend c="bg-amberx/50" l="Possible edit / splice" /><Legend c="bg-brand/30" l="Detected speech" /></div>
        </Glass>

        {model?.output?.segments?.length > 0 && <Glass className="mt-5 p-5 animate-rise" data-testid="model-over-time"><div className="mb-1 flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-semibold text-white">Model score over time</h2><span className="text-xs text-slate-400">{model.output.windows} window(s) · mean {Math.round(model.output.pAiMean * 100)}% · median {Math.round(model.output.pAiMedian * 100)}% · max {Math.round(model.output.pAiMax * 100)}%</span></div>
          <p className="mb-3 text-xs text-slate-400">The model scores each ~3.5 s window separately. The dashed line is the {Math.round((c.aiThreshold ?? 0.6) * 100)}% AI threshold; red bars are windows at or above it. Click a bar to jump there.</p>
          <div className="h-48"><ResponsiveContainer><BarChart data={model.output.segments.map((g: any) => ({ t: clock(g.start), start: g.start, v: Math.round(g.p_ai * 100) }))} margin={{ left: -10, right: 12, top: 8 }} onClick={(e: any) => e?.activePayload?.[0] && seek(e.activePayload[0].payload.start)}><CartesianGrid stroke="rgba(255,255,255,.05)" vertical={false} /><XAxis dataKey="t" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} /><YAxis domain={[0, 100]} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} unit="%" /><Tooltip contentStyle={{ background: 'rgba(12,18,32,.95)', border: '1px solid rgba(255,255,255,.12)', borderRadius: 12, fontSize: 12 }} cursor={{ fill: 'rgba(255,255,255,.04)' }} formatter={(v: any) => [`${v}%`, 'AI score']} />
            <ReferenceLine y={Math.round((c.aiThreshold ?? 0.6) * 100)} stroke="#ffffff" strokeDasharray="4 4" />
            <Bar dataKey="v" radius={4}>{model.output.segments.map((g: any, i: number) => <Cell key={i} fill={g.p_ai >= (c.aiThreshold ?? 0.6) ? '#ff5d73' : '#4f8cff'} />)}</Bar></BarChart></ResponsiveContainer></div></Glass>}

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <Glass className="p-5 animate-rise"><h2 className="mb-1 font-semibold text-white">Suspicious segments</h2><p className="mb-3 text-xs text-slate-400">Click to jump to a timestamp</p>
            {c.suspiciousSegments.length === 0 ? <p className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-sm text-slate-400">No segment exceeded reporting thresholds. This is not proof the audio is genuine.</p> : <div className="relative mb-4 h-8 rounded-lg bg-white/5">{c.suspiciousSegments.map((s: any, i: number) => <button key={i} onClick={() => seek(s.start)} title={s.note} className={clsx('absolute top-0 h-full rounded', s.kind === 'splice' ? 'bg-amberx/70' : 'bg-redx/60')} style={{ left: `${(s.start / duration) * 100}%`, width: `${Math.max(1.2, ((s.end - s.start) / duration) * 100)}%` }} aria-label={`Segment at ${clock(s.start)}`} />)}</div>}
            <ul className="space-y-2">{c.suspiciousSegments.map((s: any, i: number) => <li key={i}><button onClick={() => seek(s.start)} className="flex w-full items-start gap-3 rounded-xl border border-white/10 p-3 text-left hover:bg-white/5"><Badge tone={s.kind === 'splice' ? 'amber' : 'red'}>{clock(s.start)}–{clock(s.end)}</Badge><span className="text-sm text-slate-300">{s.note}</span></button></li>)}</ul></Glass>
          <Glass className="p-5 animate-rise"><h2 className="mb-1 font-semibold text-white">Signal breakdown</h2><p className="mb-3 text-xs text-slate-400">Distance from typical natural-speech ranges (heuristic, unvalidated thresholds)</p>
            <div className="h-64"><ResponsiveContainer><BarChart data={f.signals.filter((s: any) => s.weight > 0).map((s: any) => ({ name: s.label.replace(/ \(.*\)/, ''), v: Math.round(s.suspicion * 100) }))} layout="vertical" margin={{ left: 10, right: 16 }}><CartesianGrid stroke="rgba(255,255,255,.05)" horizontal={false} /><XAxis type="number" domain={[0, 100]} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} unit="%" /><YAxis type="category" dataKey="name" width={150} stroke="#94a3b8" fontSize={11} tickLine={false} axisLine={false} /><Tooltip contentStyle={{ background: 'rgba(12,18,32,.95)', border: '1px solid rgba(255,255,255,.12)', borderRadius: 12, fontSize: 12 }} cursor={{ fill: 'rgba(255,255,255,.04)' }} /><Bar dataKey="v" name="Suspicion" radius={6} minPointSize={2}>{f.signals.filter((s: any) => s.weight > 0).map((s: any, i: number) => <Cell key={i} fill={s.suspicion >= 0.6 ? '#ff5d73' : s.suspicion >= 0.3 ? '#f5b84a' : '#4f8cff'} />)}</Bar></BarChart></ResponsiveContainer></div>{f.signals.every((s: any) => s.suspicion < 0.05) && <p className="mt-2 text-xs text-slate-400">All heuristic signals are within typical natural-speech ranges. Bars are empty by design — this does not offset the model score or prove authenticity.</p>}</Glass>
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-3">
          <Glass className="p-5 lg:col-span-2 animate-rise"><h2 className="mb-3 font-semibold text-white">Evidence</h2><ul className="space-y-2">{c.evidence.map((e: any, i: number) => <li key={i} className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3"><Badge tone={e.level === 'high' ? 'red' : e.level === 'medium' ? 'amber' : 'slate'}>{e.level}</Badge><div><div className="text-sm font-medium text-white">{e.title}</div><div className="mt-0.5 text-xs leading-relaxed text-slate-400">{e.detail}</div></div></li>)}{c.evidence.length === 0 && <p className="text-sm text-slate-400">No indicators were raised.</p>}</ul>
            <h3 className="mb-2 mt-5 text-sm font-semibold text-white">Forensic signals</h3>
            <div tabIndex={0} className="overflow-x-auto"><table className="w-full text-sm"><tbody>{f.signals.map((s: any) => <tr key={s.key} className="border-t border-white/5"><td className="py-2 pr-3 text-slate-300">{s.label}</td><td className="py-2 pr-3 tabular-nums text-white">{s.value === null ? 'n/a' : String(s.value)}{s.unit ? ` ${s.unit}` : ''}</td><td className="py-2 text-xs text-slate-500">{s.description}</td></tr>)}</tbody></table></div></Glass>
          <div className="space-y-5">
            <Glass className="p-5 animate-rise"><h2 className="mb-3 flex items-center gap-2 font-semibold text-white"><Cpu size={16} className="text-violetx" />Model</h2>
              {model ? <dl className="space-y-1.5 text-sm"><Dl k="Name" v={model.name} /><Dl k="Version" v={model.version} /><Dl k="Status" v={model.available ? <Badge tone="green">ran</Badge> : <Badge tone="amber">unavailable</Badge>} /><Dl k="Calibrated" v={model.calibrated ? 'yes' : 'no'} />{model.output && <><Dl k="Windows" v={model.output.windows} /><Dl k="Mean / max AI" v={`${Math.round(model.output.pAiMean * 100)}% / ${Math.round(model.output.pAiMax * 100)}%`} /><Dl k="Inference" v={`${model.output.inferenceMs} ms`} /></>}{model.error && <p className="pt-2 text-xs text-amberx">{model.error}</p>}</dl> : <p className="text-sm text-slate-400">No model output recorded.</p>}</Glass>
            <Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">Recommendations</h2><ul className="space-y-2 text-sm text-slate-300">{c.recommendations.map((r: string, i: number) => <li key={i} className="flex gap-2"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-greenx" />{r}</li>)}</ul></Glass>
            <Glass className="border-amberx/20 p-5 animate-rise"><h2 className="mb-3 flex items-center gap-2 font-semibold text-white"><AlertTriangle size={16} className="text-amberx" />Limitations</h2><ul className="space-y-2 text-xs leading-relaxed text-slate-400">{c.limitations.map((r: string, i: number) => <li key={i}>• {r}</li>)}</ul></Glass>
          </div>
        </div>
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <Glass className="p-5 animate-rise" data-testid="mfcc"><h2 className="mb-1 font-semibold text-white">Voice timbre profile (MFCC)</h2><p className="mb-3 text-xs text-slate-400">Average of 13 mel-frequency cepstral coefficients over the speech — a compact fingerprint of the vocal tract and recording chain. Informational; ION uses its change across segments to spot splices.</p>
            <div className="h-40"><ResponsiveContainer><BarChart data={f.mfccMean.map((v: number, i: number) => ({ k: `C${i}`, v }))} margin={{ left: -10, right: 8, top: 4 }}><XAxis dataKey="k" stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} /><YAxis stroke="#64748b" fontSize={10} tickLine={false} axisLine={false} /><Tooltip contentStyle={{ background: 'rgba(12,18,32,.95)', border: '1px solid rgba(255,255,255,.12)', borderRadius: 12, fontSize: 12 }} cursor={{ fill: 'rgba(255,255,255,.04)' }} /><Bar dataKey="v" fill="#9b7bff" radius={3} /></BarChart></ResponsiveContainer></div></Glass>
          <Glass className="p-5 animate-rise" data-testid="audit-trail"><h2 className="mb-3 font-semibold text-white">Audit trail</h2>{(a.audit ?? []).length === 0 ? <p className="text-sm text-slate-400">No events recorded.</p> : <div className="overflow-x-auto" tabIndex={0}><table className="w-full text-sm"><tbody>{a.audit.map((e: any, i: number) => <tr key={i} className="border-t border-white/5 first:border-0"><td className="py-1.5 pr-3 text-xs text-slate-500">{dt(e.ts)}</td><td className="py-1.5 pr-3 text-slate-200">{e.action}</td><td className="py-1.5 text-xs text-slate-400">{e.actor}</td></tr>)}</tbody></table></div>}</Glass>
        </div>
        <Glass className="mt-5 p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">File & audio metadata</h2>
          <dl className="grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2 lg:grid-cols-3"><Dl k="SHA-256" v={<span className="break-all font-mono text-xs">{a.sha256}</span>} /><Dl k="Size" v={bytes(a.file.sizeBytes)} /><Dl k="Container" v={a.media.container} /><Dl k="Duration" v={`${a.media.durationSec.toFixed(1)} s`} /><Dl k="Video" v={a.media.video ? `${a.media.video.codec} ${a.media.video.width}×${a.media.video.height}` : 'none'} /><Dl k="Audio codec" v={`${a.media.audio.codec}, ${a.media.audio.sampleRate} Hz, ${a.media.audio.channels}ch`} /><Dl k="Speech detected" v={`${f.speechSec}s in ${f.speech.length} segment(s)`} /><Dl k="Noise floor" v={f.noiseFloorDb == null ? 'n/a' : `${f.noiseFloorDb} dBFS`} /><Dl k="Uploaded" v={dt(a.createdAt)} /></dl></Glass>
      </>}
      {!done && a.status === 'completed' && <Spinner />}
    </>
  );
}
const Legend = ({ c, l }: { c: string; l: string }) => <span className="flex items-center gap-1.5"><i className={clsx('inline-block h-2.5 w-4 rounded-sm', c)} />{l}</span>;
const Dl = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-4"><dt className="text-slate-500">{k}</dt><dd className="text-right text-slate-200">{v}</dd></div>;
function Metric({ label, value, note, tone }: { label: string; value: React.ReactNode; note: string; tone?: 'amber' | 'green' | 'red' }) {
  return <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</div><div className={clsx('mt-1.5 text-2xl font-semibold tabular-nums', tone === 'amber' ? 'text-amberx' : tone === 'green' ? 'text-greenx' : tone === 'red' ? 'text-redx' : 'text-white')}>{value}</div><p className="mt-1 text-xs leading-relaxed text-slate-500">{note}</p></div>;
}
void ApiError;
