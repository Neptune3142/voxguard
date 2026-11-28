import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, FlaskConical, GraduationCap, Info, Loader2, Play, Trash2, UploadCloud, Mic, ChevronRight, Terminal, Square } from 'lucide-react';
import clsx from 'clsx';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago } from '../lib/format';
import { Badge, Button, ErrorNote, Glass, PageHeader, Skeleton } from '../components/ui';
import { MicRecorder } from '../components/MicRecorder';

const PROMPTS = [
  'The quick brown fox jumps over the lazy dog while the rain taps softly on the window.',
  'Please confirm the transfer of nine thousand four hundred and fifty pounds to the account ending in seven two one.',
  'I went to the market yesterday and bought apples, a loaf of bread, and some fresh basil.',
  'Could you call me back after the meeting? I will be free from about half past three.',
  'She sells seashells by the seashore, and the shells she sells are surely seashells.',
  'Our quarterly results exceeded expectations, driven by strong demand in the northern region.',
  'Hey, it is me. I just wanted to check that you got home safely and that everything is okay.',
  'The committee will reconvene on Thursday to review the proposal and vote on the final budget.',
  'Turn left at the traffic lights, continue for about two hundred metres, and the entrance is on your right.',
  'Honestly, I am not sure what happened, but we should figure it out before anyone else notices.',
];
const CONDS = [['clean', 'Clean'], ['speaker_mic', 'Speaker→mic'], ['mp3_64k', 'MP3 64k'], ['noise_20db', 'Noise 20 dB'], ['opus_24k', 'Opus 24k'], ['reverb', 'Room reverb'], ['phone_call', 'Phone call']] as const;
const pct = (v?: number | null) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(3));

export function TrainingPage() {
  const { canWrite } = useAuth(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['training'], queryFn: () => api('/training/dataset'), refetchInterval: 6000 });
  const runQ = useQuery({ queryKey: ['training-run'], queryFn: () => api('/training/run'), refetchInterval: (s) => (s.state.data?.state === 'running' ? 1500 : false) });
  const d = q.data, run = runQ.data;
  const [tab, setTab] = useState<'record' | 'upload'>('record');
  const [label, setLabel] = useState<'human' | 'ai'>('human'); const [group, setGroup] = useState('me-laptop-mic'); const [pi, setPi] = useState(0);
  const [files, setFiles] = useState<{ name: string; state: 'wait' | 'up' | 'ok' | 'err'; msg?: string }[]>([]); const [upLabel, setUpLabel] = useState<'human' | 'ai'>('ai'); const [upGroup, setUpGroup] = useState('elevenlabs'); const fileIn = useRef<HTMLInputElement>(null);
  const [ftEpochs, setFtEpochs] = useState(30); const [holdout, setHoldout] = useState<string[]>([]); const [confirmId, setConfirmId] = useState<string | null>(null);
  const modelsQ = useQuery({ queryKey: ['training-models'], queryFn: () => api('/training/models'), refetchInterval: (s) => (runQ.data?.state === 'running' ? 8000 : false) });
  const [conds, setConds] = useState<string[]>(['clean', 'speaker_mic', 'mp3_64k', 'noise_20db']); const [small, setSmall] = useState(false); const [saved, setSaved] = useState<string | null>(null); const [resetSig, setResetSig] = useState(0);

  const send = (f: File, l: string, g: string) => { const fd = new FormData(); fd.append('label', l); fd.append('group', g); fd.append('media', f); return api('/training/dataset', { form: fd }); };
  const addRec = useMutation({ mutationFn: (f: File) => send(f, label, group), onSuccess: (r) => { setSaved(`Saved ${r.seconds}s to ${label}/${r.group}`); setPi((i) => (i + 1) % PROMPTS.length); setResetSig((n) => n + 1); qc.invalidateQueries({ queryKey: ['training'] }); } });
  const del = useMutation({ mutationFn: (c: any) => api(`/training/file/${c.label}/${c.group}/${c.file}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['training'] }) });
  const start = useMutation({ mutationFn: (task: string) => api('/training/run', { body: task === 'finetune' ? { task, epochs: ftEpochs, holdoutGroups: holdout } : { task, conditions: conds, small } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['training-run'] }) });
  const activate = useMutation({ mutationFn: (name: string) => api('/training/models/activate', { body: { name } }), onSuccess: () => { setConfirmId(null); for (const k of ['training-models', 'settings', 'settings-lite', 'dashboard']) qc.invalidateQueries({ queryKey: [k] }); } });
  const cancel = useMutation({ mutationFn: () => api('/training/run/cancel', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['training-run'] }) });

  const uploadAll = async (list: File[]) => {
    setFiles(list.map((f) => ({ name: f.name, state: 'wait' })));
    for (let i = 0; i < list.length; i++) {
      setFiles((p) => p.map((x, k) => (k === i ? { ...x, state: 'up' } : x)));
      try { await send(list[i], upLabel, upGroup); setFiles((p) => p.map((x, k) => (k === i ? { ...x, state: 'ok' } : x))); }
      catch (e: any) { setFiles((p) => p.map((x, k) => (k === i ? { ...x, state: 'err', msg: e.message } : x))); }
    }
    qc.invalidateQueries({ queryKey: ['training'] });
  };
  const groupsFor = (l: string) => (d?.classes[l]?.groups ?? []).map((g: any) => g.name);
  const toggle = (c: string) => setConds((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]));
  const res = run?.result;
  useEffect(() => { if (run?.state === 'done' || run?.state === 'failed') { qc.invalidateQueries({ queryKey: ['training-models'] }); qc.invalidateQueries({ queryKey: ['training'] }); } }, [run?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const allGroups = d ? [...d.classes.human.groups.map((g: any) => ({ ...g, label: 'human' })), ...d.classes.ai.groups.map((g: any) => ({ ...g, label: 'ai' }))] : [];

  return (
    <>
      <PageHeader title="Training Data" sub="Teach ION what real voices and AI voices sound like — in your conditions. Record yourself, upload AI speech, then evaluate and calibrate the detector on held-out groups." />
      <Glass className="mb-5 p-5 animate-rise">
        <div className="mb-4 flex items-center justify-between"><h2 className="flex items-center gap-2 font-semibold text-white"><GraduationCap size={17} className="text-violetx" />Dataset</h2>{d && <Badge tone={d.readiness.ready ? 'green' : 'amber'}>{d.readiness.ready ? 'ready for calibration' : 'keep collecting'}</Badge>}</div>
        {!d ? <Skeleton className="h-24" /> : <div className="grid gap-5 md:grid-cols-2">{(['human', 'ai'] as const).map((l) => { const c = d.classes[l]; const need = d.readiness.checks.find((x: any) => x.label.startsWith(l === 'ai' ? 'AI clips' : 'Human clips')); return (
          <div key={l} className="rounded-xl border border-white/10 bg-white/[0.03] p-4"><div className="flex items-baseline justify-between"><span className="font-medium text-white">{l === 'ai' ? 'AI speech' : 'Human speech'}</span><span className="text-2xl font-semibold tabular-nums text-white">{c.clips}<span className="text-sm font-normal text-slate-500"> / {need.need} clips</span></span></div>
            <div className="mt-2 h-1.5 overflow-hidden rounded bg-white/10"><div className={clsx('h-full rounded', l === 'ai' ? 'bg-violetx' : 'bg-brand')} style={{ width: `${Math.min(100, (c.clips / need.need) * 100)}%` }} /></div>
            <div className="mt-3 flex flex-wrap gap-1.5">{c.groups.length === 0 ? <span className="text-xs text-slate-500">no {l === 'ai' ? 'generators' : 'speakers/setups'} yet</span> : c.groups.map((g: any) => <span key={g.name} className="kbd">{g.name} · {g.clips}</span>)}</div>
            <div className="mt-2 text-xs text-slate-500">{c.groups.length} / {d.readiness.checks.find((x: any) => x.label.startsWith(l === 'ai' ? 'AI gen' : 'Human spe')).need} {l === 'ai' ? 'generators' : 'speakers / setups'} · {Math.round(c.seconds / 60)} min of audio</div></div>); })}</div>}
        {d && <ul className="mt-4 grid gap-1.5 text-xs text-slate-400 sm:grid-cols-2">{d.readiness.checks.map((c: any) => <li key={c.label} className="flex items-center gap-2">{c.ok ? <CheckCircle2 size={14} className="text-greenx" /> : <Circle size={14} className="text-slate-600" />}{c.label}: {c.have} / {c.need}</li>)}</ul>}
      </Glass>

      <div className="grid gap-5 lg:grid-cols-3">
        <Glass className="p-5 lg:col-span-2 animate-rise">
          <div className="mb-4 inline-flex rounded-xl border border-white/10 bg-white/[0.03] p-1" role="tablist">{(['record', 'upload'] as const).map((m) => <button key={m} role="tab" aria-selected={tab === m} onClick={() => setTab(m)} className={clsx('rounded-lg px-4 py-1.5 text-sm font-medium transition', tab === m ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-slate-200')}>{m === 'record' ? 'Record with microphone' : 'Upload files'}</button>)}</div>
          {!canWrite ? <p className="text-sm text-slate-400">Read-only role.</p> : tab === 'record' ? <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="label" htmlFor="rl">What are you recording?</label><select id="rl" className="field" value={label} onChange={(e) => { const l = e.target.value as 'human' | 'ai'; setLabel(l); setGroup(l === 'human' ? 'me-laptop-mic' : 'speaker-playback'); setSaved(null); }}><option value="human">My own voice (human)</option><option value="ai">AI speech played through my speakers (AI, re-recorded)</option></select></div>
              <div><label className="label" htmlFor="rg">Group — {label === 'human' ? 'speaker + device/room' : 'generator or setup'}</label><input id="rg" list="rg-list" className="field" value={group} onChange={(e) => setGroup(e.target.value)} /><datalist id="rg-list">{groupsFor(label).map((g: string) => <option key={g} value={g} />)}</datalist></div>
            </div>
            {label === 'human' ? <div className="rounded-xl border border-brand/25 bg-brand/5 p-4"><div className="mb-1 flex items-center justify-between text-xs text-slate-400"><span>Read this aloud, naturally (sentence {pi + 1} of {PROMPTS.length})</span><button className="flex items-center gap-1 text-brand-soft" onClick={() => setPi((pi + 1) % PROMPTS.length)}>Next <ChevronRight size={12} /></button></div><p className="text-lg leading-snug text-white">“{PROMPTS[pi]}”</p></div>
              : <div className="rounded-xl border border-violetx/25 bg-violetx/5 p-4 text-sm text-slate-300"><Mic size={14} className="mr-1.5 inline text-violetx" />Press record, then play an AI voice clip from your speakers near the microphone, then stop. This teaches ION what AI speech looks like <i>after</i> a speaker and room — the condition you'll actually test in.</div>}
            <MicRecorder resetSignal={resetSig} busy={addRec.isPending} actionLabel="Save to dataset" filePrefix={label === 'human' ? 'my-voice' : 'ai-playback'} intro={label === 'human' ? 'Speak the sentence above in your normal voice.' : 'Play AI speech near the microphone.'} onAnalyse={(f) => { setSaved(null); addRec.mutate(f); }} />
            {saved && <p className="flex items-center gap-2 text-sm text-greenx"><CheckCircle2 size={15} />{saved}. Record another (vary the room, distance and sentence).</p>}<ErrorNote error={addRec.error} />
          </div> : <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2"><div><label className="label" htmlFor="ul">These files are…</label><select id="ul" className="field" value={upLabel} onChange={(e) => setUpLabel(e.target.value as any)}><option value="ai">AI-generated speech</option><option value="human">Real human speech</option></select></div>
              <div><label className="label" htmlFor="ug">Group — {upLabel === 'ai' ? 'generator name (e.g. elevenlabs)' : 'speaker / source'}</label><input id="ug" list="ug-list" className="field" value={upGroup} onChange={(e) => setUpGroup(e.target.value)} /><datalist id="ug-list">{groupsFor(upLabel).map((g: string) => <option key={g} value={g} />)}</datalist></div></div>
            <div onClick={() => fileIn.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); uploadAll([...e.dataTransfer.files]); }} className="flex cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-white/15 px-6 py-8 text-center hover:border-white/30"><UploadCloud size={30} className="mb-2 text-brand-soft" /><p className="font-medium text-white">Drop audio files here, or click to choose</p><p className="mt-1 text-sm text-slate-400">WAV, MP3, M4A, FLAC, OGG, AIFF, MP4 — many at once. Use one group name per generator.</p><input ref={fileIn} type="file" multiple accept="audio/*,video/mp4,.wav,.mp3,.m4a,.flac,.ogg,.opus,.aac,.aif,.aiff,.mp4,.webm" className="sr-only" aria-label="Choose audio files" onChange={(e) => e.target.files && uploadAll([...e.target.files])} /></div>
            {files.length > 0 && <ul tabIndex={0} className="max-h-48 space-y-1 overflow-auto text-sm">{files.map((f, i) => <li key={i} className="flex items-center gap-2 text-slate-300">{f.state === 'ok' ? <CheckCircle2 size={14} className="text-greenx" /> : f.state === 'err' ? <Circle size={14} className="text-redx" /> : f.state === 'up' ? <Loader2 size={14} className="animate-spin" /> : <Circle size={14} className="text-slate-600" />}<span className="truncate">{f.name}</span>{f.msg && <span className="text-xs text-redx">{f.msg}</span>}</li>)}</ul>}
          </div>}
        </Glass>

        <Glass className="p-5 animate-rise"><h2 className="mb-3 flex items-center gap-2 font-semibold text-white"><Info size={16} className="text-brand-soft" />How to collect good data</h2>
          <ul className="space-y-2.5 text-xs leading-relaxed text-slate-400">
            <li><b className="text-slate-200">Groups matter.</b> ION evaluates on groups it never trained on. For humans a group is one speaker/setup (<span className="kbd">me-laptop</span>, <span className="kbd">me-phone</span>, <span className="kbd">friend-1</span>). For AI it is one generator (<span className="kbd">elevenlabs</span>, <span className="kbd">openai-tts</span>, <span className="kbd">macos-say</span>).</li>
            <li><b className="text-slate-200">Need ≥ 3 groups per class</b> and ~100+ clips per class before results can be called validated.</li>
            <li><b className="text-slate-200">Vary everything:</b> sentences, rooms, distances, devices. 5–20 s per clip.</li>
            <li><b className="text-slate-200">AI from several tools,</b> not just one — otherwise ION just learns that one tool.</li>
            <li><b className="text-slate-200">Re-record AI through speakers</b> to match microphone testing.</li>
            <li><b className="text-slate-200">Only record people who consent,</b> and only upload audio you're allowed to use.</li>
            <li>Files are stored locally in <span className="kbd break-all">{d?.root ?? 'services/inference/data'}</span>.</li></ul></Glass>
      </div>

      <Glass className="mt-5 p-5 animate-rise">
        <h2 className="mb-1 flex items-center gap-2 font-semibold text-white"><FlaskConical size={16} className="text-violetx" />Evaluate &amp; calibrate</h2>
        <p className="mb-4 text-sm text-slate-400"><b className="text-slate-200">Evaluate</b> measures how well the current model separates your human and AI clips. <b className="text-slate-200">Calibrate</b> fits a score→probability mapping on part of your groups and checks it on the rest; ION only shows an "AI probability" if that check passes.</p>
        <div className="mb-3 flex flex-wrap gap-2">{CONDS.map(([c, l]) => <button key={c} onClick={() => toggle(c)} aria-pressed={conds.includes(c)} className={clsx('rounded-full border px-3 py-1 text-xs font-medium transition', conds.includes(c) ? 'border-brand/50 bg-brand/15 text-white' : 'border-white/10 text-slate-400 hover:bg-white/5')}>{l}</button>)}</div>
        <label className="mb-4 flex cursor-pointer items-start gap-2 text-xs text-slate-400"><input type="checkbox" className="mt-0.5 accent-[#4f8cff]" checked={small} onChange={(e) => setSmall(e.target.checked)} />Small-data trial run (calibrate only): allows few groups by splitting files instead. Results are optimistic and will never be marked validated.</label>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!canWrite || run?.state === 'running' || !conds.length} loading={start.isPending && start.variables === 'evaluate'} onClick={() => start.mutate('evaluate')}><Play size={15} />Evaluate model</Button>
          <Button variant="ghost" disabled={!canWrite || run?.state === 'running' || !conds.length} loading={start.isPending && start.variables === 'calibrate'} onClick={() => start.mutate('calibrate')}>Calibrate</Button>
          {run?.state === 'running' && <Button variant="danger" onClick={() => cancel.mutate()}><Square size={14} />Cancel</Button>}
          {run?.state === 'running' && <span className="flex items-center gap-2 text-sm text-slate-400"><Loader2 size={15} className="animate-spin" />running {run.task}…</span>}
        </div>
        <div className="mt-2"><ErrorNote error={start.error} /></div>
        {run && run.state !== 'idle' && <pre tabIndex={0} className="mt-4 max-h-44 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-ink-900/70 p-3 font-mono text-[11.5px] text-slate-400">{run.log || '…'}</pre>}
        {run?.state === 'failed' && <div className="mt-3"><ErrorNote error={new Error('The task failed — see the log above.')} /></div>}
        {res && run.task === 'calibrate' && <div className="mt-4 space-y-3"><div className="flex items-center gap-2"><Badge tone={res.validated ? 'green' : 'amber'}>{res.validated ? 'VALIDATED — ION will show calibrated probabilities' : 'NOT validated — ION keeps showing raw scores'}</Badge><span className="text-xs text-slate-500">{res.method} · {res.split?.calib} calibration / {res.split?.test} test clips</span></div>
          {!res.validated && <ul className="list-disc pl-5 text-xs text-amberx">{res.reasons.map((r: string) => <li key={r}>{r}</li>)}</ul>}
          {(res.groups ?? []).length > 0 && <div tabIndex={0} className="overflow-x-auto"><table className="w-full text-sm" data-testid="cal-groups"><thead><tr className="text-left text-xs uppercase tracking-wider text-slate-500"><th className="py-1.5 pr-4">Held-out group</th><th className="pr-4">Class</th><th className="pr-4">Clips</th><th className="pr-4">Avg AI probability</th><th>Flagged AI</th></tr></thead><tbody>{res.groups.map((g: any) => <tr key={g.group} className="border-t border-white/5"><td className="py-1.5 pr-4 text-white">{g.group}</td><td className="pr-4"><Badge tone={g.label === 'ai' ? 'violet' : 'blue'}>{g.label}</Badge></td><td className="pr-4">{g.n}</td><td className="pr-4 tabular-nums">{Math.round(g.mean_score * 100)}%</td><td className="tabular-nums">{Math.round(g.flagged_ai * 100)}%</td></tr>)}</tbody></table></div>}
          <Metrics rows={[['Held-out AUC', pct(res.test_raw?.auc)], ['EER', pct(res.test_raw?.eer)], ['False-pos. rate @ 95% catch', pct(res.test_raw?.fpr_at_tpr95)], ['ECE raw → calibrated', `${pct(res.test_raw?.ece)} → ${pct(res.test_calibrated?.ece)}`]]} /></div>}
        {res && run.task === 'finetune' && <div className="mt-4 space-y-2"><div className="text-sm text-greenx">Trained <b>{res.name}</b>. Held-out comparison (groups the model never trained on) — then activate it under Models below.</div><FtTable test={res.test} /></div>}
        {res && run.task === 'evaluate' && <div tabIndex={0} className="mt-4 overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs uppercase tracking-wider text-slate-500"><th className="py-1.5 pr-4">Condition</th><th className="pr-4">Clips</th><th className="pr-4">AUC</th><th className="pr-4">EER</th><th className="pr-4">FPR @ 95% TPR</th><th>Accuracy</th></tr></thead><tbody>{Object.entries<any>(res.conditions).map(([c, m]) => <tr key={c} className="border-t border-white/5"><td className="py-1.5 pr-4 text-white">{c}</td><td className="pr-4">{m.n}</td><td className="pr-4 tabular-nums">{pct(m.auc)}</td><td className="pr-4 tabular-nums">{pct(m.eer)}</td><td className="pr-4 tabular-nums">{pct(m.fpr_at_tpr95)}</td><td className="tabular-nums">{pct(m.accuracy)}</td></tr>)}</tbody></table>
          <div className="mt-3 flex flex-wrap gap-1.5 text-xs">{(res.groups ?? []).map((g: any) => <span key={g.group} className="kbd">{g.group} ({g.label}): {Math.round(g.flagged_ai * 100)}% flagged AI</span>)}</div></div>}
        <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs text-slate-400"><Terminal size={13} className="mr-1.5 inline" />Fine-tuning the network itself (needs hundreds of clips; takes minutes to hours) runs from the terminal: <span className="kbd">npm run ml:finetune</span> → then <span className="kbd">npm run ml:calibrate</span> on its held-out split. See <span className="kbd">services/inference/ml/README.md</span>.</div>
      </Glass>

      <Glass className="mt-5 p-5 animate-rise" data-testid="finetune-panel"><h2 className="mb-1 flex items-center gap-2 font-semibold text-white"><GraduationCap size={16} className="text-violetx" />Fine-tune a new model</h2>
        <p className="mb-4 text-sm text-slate-400">Trains the detector further on <i>your</i> clips (with phone, speaker→mic, noise and codec degradations), then tests it on groups it never saw. Takes roughly 5–10 minutes. It never overwrites the original and it is not activated automatically.</p>
        <div className="grid gap-4 sm:grid-cols-[160px_1fr]"><div><label className="label" htmlFor="fte">Epochs (5–60)</label><input id="fte" type="number" min={5} max={60} className="field" value={ftEpochs} onChange={(e) => setFtEpochs(Math.max(5, Math.min(60, +e.target.value || 30)))} /></div>
          <div><div className="label">Hold out for testing (recommended: your own voice and a generator you want to test)</div><div className="flex flex-wrap gap-1.5">{allGroups.length === 0 ? <span className="text-xs text-slate-500">add clips first</span> : allGroups.map((g: any) => <button key={g.label + g.name} aria-pressed={holdout.includes(g.name)} onClick={() => setHoldout((h) => (h.includes(g.name) ? h.filter((x) => x !== g.name) : [...h, g.name]))} className={clsx('rounded-full border px-3 py-1 text-xs transition', holdout.includes(g.name) ? 'border-violetx/60 bg-violetx/15 text-white' : 'border-white/10 text-slate-400 hover:bg-white/5')}>{g.name} <span className="text-slate-500">· {g.label} · {g.clips}</span></button>)}</div></div></div>
        <div className="mt-4 flex flex-wrap items-center gap-3"><Button disabled={!canWrite || run?.state === 'running' || !d?.readiness || d.classes.human.groups.length < 3 || d.classes.ai.groups.length < 3} onClick={() => start.mutate('finetune')} loading={start.isPending && start.variables === 'finetune'}><Play size={15} />Fine-tune</Button>
          {d && (d.classes.human.groups.length < 3 || d.classes.ai.groups.length < 3) && <span className="text-xs text-amberx">Needs at least 3 human groups and 3 AI groups.</span>}{d && Math.min(d.classes.human.clips, d.classes.ai.clips) < 200 && <span className="text-xs text-slate-500">Under ~200 clips per class, expect weaker generalisation.</span>}</div></Glass>

      <Glass className="mt-5 p-5 animate-rise" data-testid="models-panel"><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-white">Models</h2><span className="text-xs text-slate-500">Active model scores every analysis</span></div>
        {modelsQ.data && modelsQ.data.active.name === 'unavailable' && <p role="alert" className="mb-3 rounded-lg border border-amberx/30 bg-amberx/10 p-2 text-xs text-amberx">The model service is not reachable, so the active model is unknown. Start it with <span className="kbd">bash services/inference/run.sh</span>.</p>}
        {!modelsQ.data ? <Skeleton className="h-16" /> : <ul className="space-y-3">{modelsQ.data.items.map((m: any) => (
          <li key={m.name} className={clsx('rounded-xl border p-4', m.active ? 'border-greenx/40 bg-greenx/5' : 'border-white/10 bg-white/[0.02]')}>
            <div className="flex flex-wrap items-center gap-3"><span className="font-medium text-white">{m.original ? 'Original (shipped) model' : m.name}</span>{m.active && <Badge tone="green">active</Badge>}{!m.original && m.created && <span className="text-xs text-slate-500">{ago(m.created)}</span>}
              {!m.active && canWrite && (confirmId === m.name ? <span className="ml-auto flex items-center gap-2 text-xs text-amberx">Switch all analyses to this model?<Button className="!py-1.5" loading={activate.isPending} onClick={() => activate.mutate(m.name)}>Yes, activate</Button><Button variant="ghost" className="!py-1.5" onClick={() => setConfirmId(null)}>Cancel</Button></span> : <Button variant="ghost" className="ml-auto !py-1.5" disabled={run?.state === 'running'} onClick={() => setConfirmId(m.name)}>{m.original ? 'Use original' : 'Activate'}</Button>)}</div>
            {m.original ? <p className="mt-1 text-xs text-slate-500">Trained on ASVspoof 2019 (studio-clean speech, few generators). Tends to flag real microphone audio as AI.</p> : <p className="mt-1 text-xs text-slate-400">{m.kind === 'whisper' ? 'Whisper features + linear classifier · ' : ''}{m.data ? `${m.data.human} human / ${m.data.ai} AI clips` : ''}{m.cvAuc != null ? ` · cross-validated AUC ${m.cvAuc.toFixed(2)} (unseen speakers/generators)` : ''}{m.bandlimitHz ? ` · low-pass ${m.bandlimitHz / 1000} kHz` : ''}{m.bestValAuc != null ? ` · best validation AUC ${m.bestValAuc.toFixed(2)}` : ''}{m.holdoutGroups?.length ? ` · held out: ${m.holdoutGroups.join(', ')}` : ''}</p>}
            {m.test && <div className="mt-2"><FtTable test={m.test} /></div>}</li>))}</ul>}
        {activate.data && <p className={clsx('mt-3 text-sm', activate.data.hotSwapped ? 'text-greenx' : 'text-amberx')}>{activate.data.hotSwapped ? `Switched. Active model: ${activate.data.active.version}. Calibration (if any) re-checked for this model.` : activate.data.note}</p>}<div className="mt-2"><ErrorNote error={activate.error} /></div>
        <p className="mt-3 text-xs text-slate-500">A calibration only applies to the exact model it was made for, so after switching, run <b className="text-slate-300">Calibrate</b> again for the new model.</p></Glass>

      <Glass className="mt-5 overflow-hidden animate-rise"><div className="border-b border-white/10 px-5 py-3 font-semibold text-white">Recent clips</div>
        {!d || (d.classes.human.recent.length + d.classes.ai.recent.length) === 0 ? <p className="p-6 text-center text-sm text-slate-400">No clips yet. Record or upload some above.</p> :
          <table className="w-full"><tbody>{[...d.classes.human.recent, ...d.classes.ai.recent].sort((a: any, b: any) => b.at - a.at).slice(0, 30).map((c: any) => <tr key={c.label + c.group + c.file} className="border-t border-white/5"><td className="td"><Badge tone={c.label === 'ai' ? 'violet' : 'blue'}>{c.label}</Badge></td><td className="td text-slate-300">{c.group}</td><td className="td hidden font-mono text-xs text-slate-500 md:table-cell">{c.file}</td><td className="td text-slate-400">{c.seconds}s</td><td className="td hidden text-slate-500 sm:table-cell">{ago(new Date(c.at).toISOString())}</td><td className="td"><audio controls preload="none" src={`/api/training/file/${c.label}/${c.group}/${c.file}`} className="h-8 w-44" /></td><td className="td text-right">{canWrite && <button aria-label={`Delete ${c.file}`} className="text-slate-500 hover:text-redx" onClick={() => del.mutate(c)}><Trash2 size={15} /></button>}</td></tr>)}</tbody></table>}
      </Glass>
    </>
  );
}
function FtTable({ test }: { test: Record<string, { base?: any; finetuned?: any }> }) {
  const rows = Object.entries(test ?? {}); if (!rows.length) return null; const f = (v?: number) => (v == null || Number.isNaN(v) ? '—' : v.toFixed(2));
  return <div tabIndex={0} className="overflow-x-auto"><table className="w-full text-xs" data-testid="ft-table"><thead><tr className="text-left uppercase tracking-wider text-slate-500"><th className="py-1 pr-3">Held-out condition</th><th className="pr-3">AUC original → new</th><th className="pr-3">EER original → new</th><th>False alarms @ 95% caught</th></tr></thead><tbody>{rows.map(([c, r]) => <tr key={c} className="border-t border-white/5"><td className="py-1 pr-3 text-slate-200">{c}</td><td className="pr-3 tabular-nums">{f(r.base?.auc)} → <b className={clsx((r.finetuned?.auc ?? 0) >= (r.base?.auc ?? 0) ? 'text-greenx' : 'text-redx')}>{f(r.finetuned?.auc)}</b></td><td className="pr-3 tabular-nums">{f(r.base?.eer)} → <b className={clsx((r.finetuned?.eer ?? 1) <= (r.base?.eer ?? 1) ? 'text-greenx' : 'text-redx')}>{f(r.finetuned?.eer)}</b></td><td className="tabular-nums">{f(r.base?.fpr_at_tpr95)} → <b className={clsx((r.finetuned?.fpr_at_tpr95 ?? 1) <= (r.base?.fpr_at_tpr95 ?? 1) ? 'text-greenx' : 'text-redx')}>{f(r.finetuned?.fpr_at_tpr95)}</b></td></tr>)}</tbody></table></div>;
}
const Metrics = ({ rows }: { rows: [string, string][] }) => <div className="grid gap-3 sm:grid-cols-4">{rows.map(([k, v]) => <div key={k} className="rounded-xl border border-white/10 bg-white/[0.03] p-3"><div className="text-[11px] uppercase tracking-wider text-slate-500">{k}</div><div className="mt-1 text-xl font-semibold tabular-nums text-white">{v}</div></div>)}</div>;
