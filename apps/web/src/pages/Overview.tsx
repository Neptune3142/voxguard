import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AudioWaveform, Bot, FolderSearch, Radar, ShieldAlert, ShieldCheck, FileText, ArrowUpRight, CircleCheck, CircleX, FlaskConical } from 'lucide-react';
import { api } from '../lib/api';
import { ago, SEV_COLOR } from '../lib/format';
import { Badge, DemoBadge, Empty, ErrorNote, Glass, PageHeader, Skeleton, Stat } from '../components/ui';

const ACTION: Record<string, string> = { 'audio.uploaded': 'Audio uploaded', 'audio.analysis_completed': 'Audio analysis completed', 'audio.analysis_failed': 'Audio analysis failed', 'assessment.created': 'Assessment planned', 'assessment.approved': 'Assessment approved', 'assessment.started': 'Assessment started', 'assessment.completed': 'Assessment completed', 'assessment.stopped': 'Assessment stopped', 'report.generated': 'Report generated', 'auth.login': 'Signed in', 'investigation.created': 'Investigation opened' };
const tip = { contentStyle: { background: 'rgba(12,18,32,.95)', border: '1px solid rgba(255,255,255,.12)', borderRadius: 12, fontSize: 12 }, labelStyle: { color: '#94a3b8' }, cursor: { fill: 'rgba(255,255,255,.04)' } };

export function Overview() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api('/dashboard'), refetchInterval: 8000 });
  const d = q.data;
  return (
    <>
      <PageHeader title="Overview" sub="Live status across audio authenticity and cyber exposure. Metrics are computed from your organisation's real records." actions={<><Link to="/audio" className="btn-ghost"><AudioWaveform size={16} />Analyse audio</Link><Link to="/cyber/new" className="btn-primary"><ShieldCheck size={16} />New assessment</Link></>} />
      <ErrorNote error={q.error} />
      {d?.hasDemoData && <div className="mb-5 flex items-center gap-3 rounded-xl border border-amberx/30 bg-amberx/10 px-4 py-3 text-sm text-amberx"><FlaskConical size={16} className="shrink-0" /><span>Demo records are present (marked <b>DEMO</b>). They were produced by running the real pipeline on sample media and a local lab target — not by real incidents.</span></div>}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        {!d ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[120px]" />) : <>
          <Stat label="Investigations" value={d.metrics.investigations} icon={<FolderSearch size={18} />} />
          <Stat label="Audio analysed" value={d.metrics.audioAnalysed} icon={<AudioWaveform size={18} />} tone="violet" sub={d.activeAnalyses ? `${d.activeAnalyses} in progress` : undefined} />
          <Stat label="AI audio flagged" value={d.metrics.aiDetections} icon={<Bot size={18} />} tone="violet" sub={`${d.metrics.manipulations} edit(s) suspected`} />
          <Stat label="Assessments done" value={d.metrics.assessmentsCompleted} icon={<ShieldCheck size={18} />} tone="cyan" />
          <Stat label="Critical / high" value={d.metrics.criticalHigh} icon={<ShieldAlert size={18} />} tone={d.metrics.criticalHigh ? 'red' : 'green'} sub="findings across assessments" />
          <Stat label="Active jobs" value={d.activeJobs.length} icon={<Radar size={18} />} tone="amber" sub={d.activeJobs[0]?.name} />
        </>}
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-3">
        <Glass className="p-5 xl:col-span-2 animate-rise">
          <div className="mb-4 flex items-center justify-between"><div><h2 className="font-semibold text-white">Audio detection trend</h2><p className="text-xs text-slate-400">Analyses per day (last 14 days) and those with risk indicator ≥ 60</p></div></div>
          <div className="h-60">{!d ? <Skeleton className="h-full" /> : d.trend.every((t: any) => !t.analysed) ? <Empty icon={<AudioWaveform />} title="No analyses yet" body="Upload an MP4 in Audio Intelligence to start building a trend." action={<Link to="/audio" className="btn-ghost">Go to Audio Intelligence</Link>} /> :
            <ResponsiveContainer><AreaChart data={d.trend} margin={{ left: -20, right: 8, top: 8 }}><defs><linearGradient id="ga" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#4f8cff" stopOpacity={0.5} /><stop offset="100%" stopColor="#4f8cff" stopOpacity={0} /></linearGradient><linearGradient id="gf" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#9b7bff" stopOpacity={0.6} /><stop offset="100%" stopColor="#9b7bff" stopOpacity={0} /></linearGradient></defs>
              <CartesianGrid stroke="rgba(255,255,255,.05)" vertical={false} /><XAxis dataKey="date" tickFormatter={(v) => v.slice(5)} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} /><YAxis allowDecimals={false} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} /><Tooltip {...tip} />
              <Area type="monotone" dataKey="analysed" name="Analysed" stroke="#4f8cff" fill="url(#ga)" strokeWidth={2} /><Area type="monotone" dataKey="flagged" name="Flagged (risk ≥ 60)" stroke="#9b7bff" fill="url(#gf)" strokeWidth={2} /></AreaChart></ResponsiveContainer>}</div>
        </Glass>
        <Glass className="p-5 animate-rise">
          <h2 className="font-semibold text-white">Threat overview</h2><p className="mb-3 text-xs text-slate-400">Findings by severity, all assessments</p>
          <div className="h-60">{!d ? <Skeleton className="h-full" /> : d.threats.every((t: any) => !t.count) ? <Empty icon={<ShieldCheck />} title="No findings" body="Complete an assessment to see exposure by severity." /> :
            <ResponsiveContainer><BarChart data={d.threats} layout="vertical" margin={{ left: 20, right: 10 }}><XAxis type="number" allowDecimals={false} stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} /><YAxis type="category" dataKey="severity" stroke="#94a3b8" fontSize={12} width={78} tickLine={false} axisLine={false} /><Tooltip {...tip} /><Bar dataKey="count" radius={6}>{d.threats.map((t: any) => <Cell key={t.severity} fill={SEV_COLOR[t.severity]} />)}</Bar></BarChart></ResponsiveContainer>}</div>
        </Glass>
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">Active assessment jobs</h2>
          {!d ? <Skeleton className="h-20" /> : d.activeJobs.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No assessments running.</p> : d.activeJobs.map((j: any) => <Link key={j.id} to={`/cyber/${j.id}`} className="mb-2 block rounded-xl border border-white/10 p-3 hover:bg-white/5"><div className="flex items-center justify-between"><span className="text-sm font-medium text-white">{j.name}</span><Badge tone="amber">{j.status}</Badge></div><div className="mt-2 h-1 overflow-hidden rounded bg-white/10"><div className="scanline h-full w-full" /></div><div className="mt-1.5 text-xs text-slate-400">{j.target}</div></Link>)}</Glass>
        <Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">Recent investigations</h2>
          {!d ? <Skeleton className="h-20" /> : d.recentInvestigations.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No investigations yet.</p> : d.recentInvestigations.map((i: any) => <Link key={i.id} to={`/investigations/${i.id}`} className="flex items-center justify-between rounded-lg px-2 py-2 hover:bg-white/5"><span className="flex min-w-0 items-center gap-2"><span className="truncate text-sm text-slate-200">{i.title}</span>{i.isDemo && <DemoBadge />}</span><span className="shrink-0 text-xs text-slate-500">{ago(i.updatedAt)}</span></Link>)}</Glass>
        <Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">Recent reports</h2>
          {!d ? <Skeleton className="h-20" /> : d.recentReports.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">Reports appear here after analyses complete.</p> : d.recentReports.map((r: any) => <Link key={r.id} to={`/reports?open=${r.id}`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-white/5"><span className="flex min-w-0 items-center gap-2"><FileText size={14} className="shrink-0 text-slate-500" /><span className="truncate text-sm text-slate-200">{r.title}</span>{r.isDemo && <DemoBadge />}</span><ArrowUpRight size={14} className="text-slate-500" /></Link>)}</Glass>
      </div>
      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Glass className="p-5 lg:col-span-2 animate-rise"><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-white">Recent activity</h2><Link to="/activity" className="text-xs text-brand-soft">View audit trail →</Link></div>
          {!d ? <Skeleton className="h-32" /> : d.recentActivity.map((a: any, i: number) => <div key={i} className="flex items-center justify-between border-b border-white/5 py-2 last:border-0"><div className="text-sm text-slate-200">{ACTION[a.action] ?? a.action}<span className="ml-2 text-xs text-slate-500">{a.actor}</span></div><span className="text-xs text-slate-500">{ago(a.ts)}</span></div>)}</Glass>
        <Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">System status</h2>
          {!d ? <Skeleton className="h-32" /> : <ul className="space-y-2.5 text-sm">
            {d.system.models.map((m: any) => <Row key={m.id} ok={m.available} label={m.name} note={m.available ? 'loaded' : 'unavailable'} />)}
            <Row ok label="Database" note="SQLite · ok" /><Row ok={d.system.nmap} label="Nmap" note={d.system.nmap ? 'installed' : 'not installed (built-in fallback)'} /><Row ok={d.system.metasploit} label="Metasploit" note={d.system.metasploit ? 'installed' : 'not installed'} /><Row ok={!d.system.killSwitch} label="Kill switch" note={d.system.killSwitch ? 'ENGAGED' : 'released'} /></ul>}</Glass>
      </div>
    </>
  );
}
const Row = ({ ok, label, note }: { ok: boolean; label: string; note: string }) => <li className="flex items-center justify-between gap-3"><span className="flex items-center gap-2 text-slate-200">{ok ? <CircleCheck size={15} className="text-greenx" /> : <CircleX size={15} className="text-amberx" />}{label}</span><span className="truncate text-xs text-slate-400">{note}</span></li>;
