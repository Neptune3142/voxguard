import clsx from 'clsx';
import { Bot, CircleHelp, Scissors, UserCheck, TriangleAlert } from 'lucide-react';

export interface BannerData {
  isAi: boolean | null; borderline: boolean; verdict: string; aiScore: number | null; aiThreshold: number; calibrated: boolean;
  reliability: { level: 'low' | 'moderate' | 'high' }; modelAvailable: boolean; spliceCount: number;
  edited?: boolean; editFlagScore?: number | null;
}
const pct = (v: number) => `${Math.round(v * 100)}%`;

const STYLE = {
  yes: { head: 'YES — AI-GENERATED', Icon: Bot, ring: 'border-redx/60 bg-gradient-to-br from-redx/25 via-redx/8 to-transparent', text: 'text-redx', bar: '#ff5d73' },
  edited: { head: 'YES — FLAGGED: EDITED / SPLICED', Icon: Scissors, ring: 'border-redx/60 bg-gradient-to-br from-redx/25 via-redx/8 to-transparent', text: 'text-redx', bar: '#ff5d73' },
  no: { head: 'NO — NOT AI', Icon: UserCheck, ring: 'border-greenx/50 bg-gradient-to-br from-greenx/20 via-greenx/5 to-transparent', text: 'text-greenx', bar: '#3ddc97' },
  unknown: { head: "CAN'T TELL", Icon: CircleHelp, ring: 'border-white/15 bg-white/[0.04]', text: 'text-slate-200', bar: '#94a3b8' },
} as const;

/** One sentence stating exactly how the score compares with the threshold that produced the answer. */
export function explain(d: BannerData): string {
  const s = d.aiScore;
  if (d.edited && d.isAi !== true && d.editFlagScore != null) {
    const ai = s === null ? '' : ` The AI score (${pct(s)}) is ${s >= d.aiThreshold ? 'above' : 'below'} the ${pct(d.aiThreshold)} AI threshold, so this is not flagged as AI-generated.`;
    return `Cut or splice discontinuities were found (${d.spliceCount}). The edit flag score ${pct(d.editFlagScore)} is calculated from how strong that evidence is (60% = weakest we flag, 100% = very strong), so the same file always gets the same number. It means the audio looks tampered with, not necessarily AI-generated.${ai}`;
  }
  if (s === null) return d.modelAvailable ? 'No model score was produced for this clip, so there is no reliable answer.' : 'The AI model was unavailable, so this answer rests on forensic signals only.';
  const label = d.calibrated ? 'AI probability' : 'AI score';
  const rel = s >= d.aiThreshold ? `at or above the ${pct(d.aiThreshold)} AI threshold` : `below the ${pct(d.aiThreshold)} AI threshold`;
  return `${label} ${pct(s)} is ${rel}.${d.borderline ? ' This is a close call — treat it as uncertain.' : ''}`;
}

export function VerdictBanner({ d }: { d: BannerData }) {
  const showEdit = !!d.edited && d.isAi !== true && d.editFlagScore != null;
  const st = STYLE[d.isAi === true ? 'yes' : showEdit ? 'edited' : d.isAi === false ? 'no' : 'unknown']; const { Icon } = st; const s = showEdit ? d.editFlagScore! : d.aiScore;
  return (
    <section aria-label="Is this AI?" className={clsx('mb-5 rounded-2xl border p-6 animate-rise', st.ring)}>
      <div className="flex flex-wrap items-center gap-5">
        <div className={clsx('grid h-20 w-20 shrink-0 place-items-center rounded-2xl border border-white/10 bg-black/25', st.text)}><Icon size={40} /></div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold uppercase tracking-[.2em] text-slate-400">Is this AI?</div>
          <div className={clsx('mt-1 text-[40px] font-extrabold leading-none tracking-tight', st.text)} data-testid="verdict-headline">{st.head}</div>
          <p className="mt-2 text-sm text-slate-300" data-testid="verdict-explain">{explain(d)}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {d.borderline && <span className="inline-flex items-center gap-1 rounded-full border border-amberx/40 bg-amberx/10 px-3 py-1 text-xs font-semibold text-amberx" data-testid="chip-borderline"><TriangleAlert size={12} />Borderline</span>}
            {d.spliceCount > 0 && <span className="inline-flex items-center gap-1 rounded-full border border-amberx/40 bg-amberx/10 px-3 py-1 text-xs font-semibold text-amberx" data-testid="chip-edits"><Scissors size={12} />Possible edits ({d.spliceCount})</span>}
            <span className={clsx('rounded-full border px-3 py-1 text-xs font-semibold capitalize', d.reliability.level === 'low' ? 'border-amberx/30 bg-amberx/5 text-amberx' : 'border-greenx/30 bg-greenx/5 text-greenx')} data-testid="chip-reliability">Reliability: {d.reliability.level}</span>
          </div>
        </div>
        {s !== null && <div className="text-right"><div className="text-[11px] uppercase tracking-wider text-slate-400">{showEdit ? 'Edit flag score' : d.calibrated ? 'AI probability' : 'AI score'}</div><div className={clsx('text-5xl font-bold tabular-nums', st.text)} data-testid="verdict-score">{pct(s)}</div></div>}
      </div>
      {s !== null && (
        <div className="mt-5" aria-label={showEdit ? 'Edit flag score' : 'AI score against the threshold'}>
          <div className="relative h-3 rounded-full bg-white/10"><div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.min(100, s * 100)}%`, background: st.bar }} /><div className="absolute -top-1 h-5 w-0.5 bg-white/80" style={{ left: `${(showEdit ? 0.6 : d.aiThreshold) * 100}%` }} title={`${showEdit ? 'Edit flag floor' : 'AI threshold'} ${pct(showEdit ? 0.6 : d.aiThreshold)}`} /></div>
          <div className="relative mt-1 h-4 text-[11px] text-slate-400"><span className="absolute left-0">0%</span><span className="absolute font-medium text-slate-300" style={{ left: `${(showEdit ? 0.6 : d.aiThreshold) * 100}%`, transform: 'translateX(-50%)' }}>{showEdit ? 'Edit flag floor' : 'AI threshold'} {pct(showEdit ? 0.6 : d.aiThreshold)}</span><span className="absolute right-0">100%</span></div>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">Screening result, not proof. {d.calibrated ? 'The probability is calibrated on held-out data.' : 'The score is the model’s confidence, not a calibrated probability.'} For anything important, verify through a channel you already trust.</p>
    </section>
  );
}
