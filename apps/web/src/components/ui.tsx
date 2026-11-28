import clsx from 'clsx';
import type { ReactNode, ButtonHTMLAttributes } from 'react';
import { Loader2, FlaskConical } from 'lucide-react';

export const Glass = ({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) => <div className={clsx('glass', className)} {...p}>{children}</div>;

const TONES = {
  green: 'border-greenx/30 bg-greenx/10 text-greenx', amber: 'border-amberx/30 bg-amberx/10 text-amberx', red: 'border-redx/30 bg-redx/10 text-redx',
  blue: 'border-brand/30 bg-brand/10 text-brand-soft', violet: 'border-violetx/30 bg-violetx/10 text-violetx', slate: 'border-white/10 bg-white/5 text-slate-300', cyan: 'border-cyanx/30 bg-cyanx/10 text-cyanx',
};
export type Tone = keyof typeof TONES;
export const Badge = ({ tone = 'slate', children, className }: { tone?: Tone; children: ReactNode; className?: string }) => <span className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold', TONES[tone], className)}>{children}</span>;
export const DemoBadge = () => <Badge tone="amber" className="uppercase tracking-wider"><FlaskConical size={11} />Demo</Badge>;

export function Button({ variant = 'primary', loading, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger'; loading?: boolean }) {
  return <button className={clsx(variant === 'primary' ? 'btn-primary' : variant === 'ghost' ? 'btn-ghost' : 'btn-danger', className)} disabled={p.disabled || loading} {...p}>{loading && <Loader2 size={15} className="animate-spin" />}{children}</button>;
}

export const Spinner = ({ label }: { label?: string }) => <div className="flex items-center gap-2 text-sm text-slate-400" role="status"><Loader2 size={16} className="animate-spin" />{label ?? 'Loading…'}</div>;
export const Skeleton = ({ className }: { className?: string }) => <div className={clsx('skeleton', className)} aria-hidden />;

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return <div className="mb-7 flex flex-wrap items-end justify-between gap-4 animate-rise"><div><h1 className="text-[26px] font-semibold tracking-tight text-white">{title}</h1>{sub && <p className="mt-1 max-w-2xl text-sm text-slate-400">{sub}</p>}</div>{actions && <div className="flex items-center gap-2">{actions}</div>}</div>;
}

export function Empty({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return <div className="flex flex-col items-center px-6 py-14 text-center"><div className="mb-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-slate-400">{icon}</div><div className="font-medium text-white">{title}</div><p className="mt-1 max-w-sm text-sm text-slate-400">{body}</p>{action && <div className="mt-5">{action}</div>}</div>;
}

export function ErrorNote({ error }: { error: unknown }) {
  return error ? <div role="alert" className="rounded-xl border border-redx/30 bg-redx/10 px-4 py-3 text-sm text-redx">{(error as Error).message}</div> : null;
}

export function Stat({ label, value, sub, icon, tone = 'blue' }: { label: string; value: ReactNode; sub?: ReactNode; icon: ReactNode; tone?: 'blue' | 'violet' | 'cyan' | 'red' | 'amber' | 'green' }) {
  const c = { blue: 'text-brand-soft bg-brand/10', violet: 'text-violetx bg-violetx/10', cyan: 'text-cyanx bg-cyanx/10', red: 'text-redx bg-redx/10', amber: 'text-amberx bg-amberx/10', green: 'text-greenx bg-greenx/10' }[tone];
  return <Glass className="glass-hover p-5 animate-rise"><div className="flex items-start justify-between"><div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</div><div className={clsx('rounded-lg p-2', c)}>{icon}</div></div><div className="mt-3 text-[32px] font-semibold leading-none tracking-tight text-white tabular-nums">{value}</div>{sub && <div className="mt-2 text-xs text-slate-400">{sub}</div>}</Glass>;
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (t: T) => void }) {
  return <div role="tablist" tabIndex={0} className="mb-5 flex gap-1 overflow-x-auto rounded-xl border border-white/10 bg-white/[0.03] p-1">{tabs.map((t) => <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)} className={clsx('whitespace-nowrap rounded-lg px-3.5 py-1.5 text-sm font-medium transition', value === t.id ? 'bg-white/10 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200')}>{t.label}{t.count != null && <span className="ml-1.5 text-xs text-slate-500">{t.count}</span>}</button>)}</div>;
}

export function RiskMeter({ value, size = 168, label = 'Risk indicator' }: { value: number; size?: number; label?: string }) {
  const r = size / 2 - 14, c = 2 * Math.PI * r, arc = c * 0.75, pct = Math.max(0, Math.min(100, value)) / 100;
  const color = value >= 70 ? '#ff5d73' : value >= 40 ? '#f5b84a' : '#3ddc97';
  return (
    <div className="relative" style={{ width: size, height: size }} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <svg width={size} height={size} className="-rotate-[225deg]">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${arc} ${c}`} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${arc * pct} ${c}`} style={{ filter: `drop-shadow(0 0 8px ${color}88)`, transition: 'stroke-dasharray .8s ease' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center"><div className="text-4xl font-semibold tabular-nums text-white">{Math.round(value)}</div><div className="mt-0.5 text-[11px] uppercase tracking-wider text-slate-400">{label}</div></div>
    </div>
  );
}
