import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CheckCircle2, CircleDashed, ChevronDown, Download, Zap, Loader2, OctagonX, Play, Plus, ShieldCheck, SkipForward, Square, XCircle, BadgeCheck, FileSearch, FileText, Wrench, Lock } from 'lucide-react';
import clsx from 'clsx';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, dt, SEV_COLOR, SEV_TONE } from '../lib/format';
import { Badge, Button, DemoBadge, Empty, ErrorNote, Glass, PageHeader, RiskMeter, Skeleton, Tabs } from '../components/ui';

const STATUS_TONE: Record<string, any> = { planned: 'slate', queued: 'blue', running: 'amber', completed: 'green', stopped: 'amber', failed: 'red' };

function QuickScan() {
  const { user } = useAuth(); const nav = useNavigate(); const [url, setUrl] = useState(''); const [deep, setDeep] = useState(true); const [ok, setOk] = useState(false);
  const run = useMutation({
    mutationFn: async () => {
      let host = url.trim(); try { host = new URL(/^[a-z]+:\/\//i.test(host) ? host : `https://${host}`).hostname; } catch { /* server validates */ }
      const a = await api('/assessments', { body: { name: `Quick scan — ${host}`, target: url.trim(), assetName: host, scopeInclude: [], scopeExclude: [], assessmentType: 'external_posture', intensity: deep ? 'standard' : 'passive', categories: deep ? ['dns', 'tls', 'http', 'exposure'] : ['dns', 'tls', 'http'], timeLimitMinutes: 10, authorization: { accepted: true, authorizedBy: user?.name ?? 'Site owner', role: 'Site owner / authorised tester', ownershipBasis: 'owner' } } });
      await api(`/assessments/${a.id}/approve`, { body: { confirm: true } }); return a;
    },
    onSuccess: (a) => nav(`/cyber/${a.id}`),
  });
  return (
    <Glass className="mb-6 border-brand/25 p-5 animate-rise">
      <div className="mb-3 flex items-center gap-2 font-semibold text-white"><Zap size={17} className="text-amberx" />Scan a website</div>
      <form onSubmit={(e) => { e.preventDefault(); run.mutate(); }} className="space-y-3">
        <div className="flex flex-wrap gap-2"><input aria-label="Website URL" required className="field min-w-[260px] flex-1 font-mono" placeholder="https://your-website.com" value={url} onChange={(e) => setUrl(e.target.value)} /><Button type="submit" loading={run.isPending} disabled={!ok || !url.trim()}><Play size={16} />Scan &amp; generate report</Button></div>
        <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-slate-300"><input type="checkbox" className="mt-0.5 accent-[#4f8cff]" checked={ok} onChange={(e) => setOk(e.target.checked)} />I own this website or have explicit permission to test it. (Only the host you enter is tested.)</label>
        <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-slate-400"><input type="checkbox" className="mt-0.5 accent-[#4f8cff]" checked={deep} onChange={(e) => setDeep(e.target.checked)} />Include extra safe probes: legacy-TLS, CORS, and exposed-file checks (<span className="kbd">.git</span>, <span className="kbd">.env</span>)</label>
        <ErrorNote error={run.error} />
        <p className="text-xs text-slate-500">Non-destructive: reads headers, certificates, DNS and a few well-known files. No exploitation, brute force or payloads. For port scanning and Metasploit modules use the full planner (needs ownership verification).</p>
      </form>
    </Glass>
  );
}

export function CyberList() {
  const { canWrite } = useAuth(); const q = useQuery({ queryKey: ['assessments'], queryFn: () => api('/assessments'), refetchInterval: 4000 });
  return (
    <>
      <PageHeader title="Cyber Assessments" sub="Scoped, authorised, non-destructive external assessments. Every assessment requires a declared authorisation and explicit approval before anything runs." actions={canWrite ? <Link to="/cyber/new" className="btn-ghost"><Plus size={16} />Advanced planner</Link> : undefined} />
      {canWrite && <QuickScan />}
      <Glass className="overflow-hidden animate-rise">
        {q.isLoading ? <div className="p-6"><Skeleton className="h-24" /></div> : (q.data?.items ?? []).length === 0 ? <Empty icon={<ShieldCheck size={26} />} title="No assessments yet" body="Define a target and scope you own or are explicitly authorised to test, review the plan, then approve execution." action={canWrite ? <Link to="/cyber/new" className="btn-primary">Plan an assessment</Link> : undefined} /> : (
          <table className="w-full"><thead className="border-b border-white/10"><tr><th className="th">Assessment</th><th className="th">Status</th><th className="th hidden sm:table-cell">Intensity</th><th className="th">Risk</th><th className="th hidden md:table-cell">Created</th></tr></thead>
            <tbody>{q.data.items.map((a: any) => <tr key={a.id} className="border-b border-white/5 last:border-0 hover:bg-white/[0.03]"><td className="td"><Link to={`/cyber/${a.id}`} className="flex items-center gap-2 font-medium text-white hover:text-brand-soft">{a.name}{a.isDemo && <DemoBadge />}</Link><div className="text-xs text-slate-500">{a.target}</div></td>
              <td className="td"><Badge tone={STATUS_TONE[a.status]}>{a.status === 'running' && <Loader2 size={11} className="animate-spin" />}{a.status}</Badge></td><td className="td hidden capitalize text-slate-300 sm:table-cell">{a.intensity}</td><td className="td tabular-nums text-white">{a.riskScore ?? '—'}</td><td className="td hidden text-slate-400 md:table-cell">{ago(a.createdAt)}</td></tr>)}</tbody></table>)}
      </Glass>
    </>
  );
}

const lines = (s: string) => s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

export function CyberNew() {
  const nav = useNavigate(); const meta = useQuery({ queryKey: ['assess-meta'], queryFn: () => api('/assessments/meta') });
  const inv = useQuery({ queryKey: ['investigations'], queryFn: () => api('/investigations') });
  const [f, setF] = useState({ name: '', target: '', assetName: '', include: '', exclude: '', type: 'external_posture', intensity: 'passive', minutes: 10, investigationId: '', by: '', role: '', basis: 'owner', ref: '', accepted: false });
  const [cats, setCats] = useState<string[]>(['dns', 'tls', 'http']);
  const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
  const create = useMutation({
    mutationFn: () => api('/assessments', { body: { name: f.name, target: f.target, assetName: f.assetName, scopeInclude: lines(f.include), scopeExclude: lines(f.exclude), assessmentType: f.type, intensity: f.intensity, categories: cats, timeLimitMinutes: Number(f.minutes), investigationId: f.investigationId || undefined, authorization: { accepted: f.accepted, authorizedBy: f.by, role: f.role, ownershipBasis: f.basis, referenceId: f.ref || undefined } } }),
    onSuccess: (d) => nav(`/cyber/${d.id}`),
  });
  const m = meta.data; const toggle = (id: string) => setCats((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  return (
    <>
      <PageHeader title="Plan a security assessment" sub="Nothing runs when you submit this form. ION creates a plan you review and then explicitly approve." />
      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Glass className="p-6 animate-rise"><h2 className="mb-4 font-semibold text-white">1 · Target</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><label className="label" htmlFor="name">Assessment name</label><input id="name" required minLength={3} className="field" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Q4 external posture review" /></div>
              <div><label className="label" htmlFor="asset">Organisation / asset name</label><input id="asset" required className="field" value={f.assetName} onChange={(e) => set('assetName', e.target.value)} placeholder="Acme Corp — customer portal" /></div>
              <div className="sm:col-span-2"><label className="label" htmlFor="target">Target domain, URL or IP</label><input id="target" required className="field font-mono" value={f.target} onChange={(e) => set('target', e.target.value)} placeholder="https://portal.example.com" />{m && !m.allowPrivateTargets && <p className="mt-1.5 text-xs text-slate-500">Private, loopback and cloud-metadata addresses are blocked (SSRF protection).</p>}</div>
            </div></Glass>
          <Glass className="p-6 animate-rise"><h2 className="mb-1 font-semibold text-white">2 · Scope</h2><p className="mb-4 text-xs text-slate-400">ION will never touch a host that is not listed here. Exclusions always win. Entries: <span className="kbd">host.com</span> exact · <span className="kbd">*.host.com</span> subdomains · <span className="kbd">203.0.113.7</span> · <span className="kbd">203.0.113.0/28</span>. Leave "in scope" empty to include only the target.</p>
            <div className="grid gap-4 sm:grid-cols-2"><div><label className="label" htmlFor="inc">In scope</label><textarea id="inc" rows={3} className="field font-mono" value={f.include} onChange={(e) => set('include', e.target.value)} placeholder="portal.example.com" /></div><div><label className="label" htmlFor="exc">Excluded assets</label><textarea id="exc" rows={3} className="field font-mono" value={f.exclude} onChange={(e) => set('exclude', e.target.value)} placeholder="payments.example.com" /></div></div></Glass>
          <Glass className="p-6 animate-rise"><h2 className="mb-4 font-semibold text-white">3 · Permitted testing</h2>
            <div className="mb-5 grid gap-3 sm:grid-cols-3">{(m?.intensities ?? ['passive', 'standard', 'active']).map((i: string) => <button type="button" key={i} onClick={() => set('intensity', i)} aria-pressed={f.intensity === i} className={clsx('rounded-xl border p-3 text-left transition', f.intensity === i ? 'border-brand/60 bg-brand/10' : 'border-white/10 hover:bg-white/5')}><div className="text-sm font-semibold capitalize text-white">{i}</div><div className="mt-1 text-xs text-slate-400">{{ passive: 'Reads only what a normal browser visit reveals.', standard: 'Adds a few benign probes (TLS versions, CORS, exposed-file GETs).', active: 'Adds port inventory & Metasploit scanner modules. Requires verified ownership.' }[i]}</div></button>)}</div>
            <div className="grid gap-2 sm:grid-cols-2">{(m?.categories ?? []).map((c: any) => <label key={c.id} className={clsx('flex cursor-pointer gap-3 rounded-xl border p-3 transition', cats.includes(c.id) ? 'border-brand/40 bg-brand/5' : 'border-white/10')}><input type="checkbox" className="mt-1 accent-[#4f8cff]" checked={cats.includes(c.id)} onChange={() => toggle(c.id)} /><span><span className="block text-sm font-medium text-white">{c.label}</span><span className="text-xs text-slate-400">{c.description}</span></span></label>)}</div>
            <div className="mt-5 grid gap-4 sm:grid-cols-3"><div><label className="label" htmlFor="type">Assessment type</label><select id="type" className="field" value={f.type} onChange={(e) => set('type', e.target.value)}>{(m?.types ?? []).map((t: string) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}</select></div><div><label className="label" htmlFor="min">Time limit (min)</label><input id="min" type="number" min={1} max={60} className="field" value={f.minutes} onChange={(e) => set('minutes', e.target.value)} /></div><div><label className="label" htmlFor="invs">Link to investigation</label><select id="invs" className="field" value={f.investigationId} onChange={(e) => set('investigationId', e.target.value)}><option value="">None</option>{(inv.data?.items ?? []).map((i: any) => <option key={i.id} value={i.id}>{i.title}</option>)}</select></div></div></Glass>
        </div>
        <div className="space-y-5">
          <Glass className="border-amberx/25 p-6 animate-rise"><h2 className="mb-1 flex items-center gap-2 font-semibold text-white"><Lock size={16} className="text-amberx" />Authorisation declaration</h2><p className="mb-4 text-xs text-slate-400">Required. Stored in the audit trail and printed in the report.</p>
            <div className="space-y-3"><div><label className="label" htmlFor="by">Authorised by (name)</label><input id="by" required className="field" value={f.by} onChange={(e) => set('by', e.target.value)} /></div><div><label className="label" htmlFor="role">Role / title</label><input id="role" required className="field" value={f.role} onChange={(e) => set('role', e.target.value)} /></div>
              <div><label className="label" htmlFor="basis">Basis</label><select id="basis" className="field" value={f.basis} onChange={(e) => set('basis', e.target.value)}><option value="owner">I own this asset</option><option value="written_permission">Written permission from the owner</option></select></div><div><label className="label" htmlFor="ref">Reference (contract / ticket)</label><input id="ref" className="field" value={f.ref} onChange={(e) => set('ref', e.target.value)} /></div>
              <label className="flex cursor-pointer gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs leading-relaxed text-slate-300"><input type="checkbox" required className="mt-0.5 accent-[#4f8cff]" checked={f.accepted} onChange={(e) => set('accepted', e.target.checked)} />I confirm I own the in-scope assets or hold explicit written authorisation to assess them, and accept responsibility for this assessment.</label></div></Glass>
          <ErrorNote error={create.error} />
          <Button type="submit" loading={create.isPending} disabled={!cats.length} className="w-full">Create plan for review</Button>
          <p className="text-center text-xs text-slate-500">You'll review the exact checks, then approve.</p>
        </div>
      </form>
    </>
  );
}

const PhaseIcon = ({ s }: { s: string }) => s === 'completed' ? <CheckCircle2 size={17} className="text-greenx" /> : s === 'running' ? <Loader2 size={17} className="animate-spin text-brand-soft" /> : s === 'failed' ? <XCircle size={17} className="text-redx" /> : s === 'stopped' ? <Ban size={17} className="text-amberx" /> : s === 'skipped' ? <SkipForward size={17} className="text-amberx" /> : <CircleDashed size={17} className="text-slate-600" />;

export function CyberDetail() {
  const { id } = useParams(); const { canWrite, user } = useAuth(); const qc = useQueryClient(); const [tab, setTab] = useState<'findings' | 'plan' | 'progress' | 'scope'>('findings'); const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['assessment', id], queryFn: () => api(`/assessments/${id}`), refetchInterval: (s) => (['queued', 'running'].includes(s.state.data?.status) ? 1500 : false) });
  const inval = () => { qc.invalidateQueries({ queryKey: ['assessment', id] }); qc.invalidateQueries({ queryKey: ['assessments'] }); };
  const approve = useMutation({ mutationFn: () => api(`/assessments/${id}/approve`, { body: { confirm: true } }), onSuccess: () => { setTab('progress'); inval(); } });
  const stop = useMutation({ mutationFn: () => api(`/assessments/${id}/stop`, { method: 'POST' }), onSuccess: inval });
  const verify = useMutation({ mutationFn: () => api(`/assessments/${id}/verify`, { method: 'POST' }), onSuccess: inval });
  const a = q.data;
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.error) return <ErrorNote error={q.error} />;
  const counts = a.summary?.counts ?? {}; const live = ['queued', 'running'].includes(a.status); const needsVerify = a.intensity === 'active' && !a.ownershipVerified;
  const pie = ['critical', 'high', 'medium', 'low', 'informational'].map((s) => ({ name: s, value: counts[s] ?? 0 })).filter((x) => x.value);
  return (
    <>
      <PageHeader title={a.name} sub={<span className="flex flex-wrap items-center gap-2">{a.isDemo && <DemoBadge />}<Badge tone={STATUS_TONE[a.status]}>{a.status}</Badge><span className="font-mono text-xs">{a.target}</span><span className="text-slate-500">· {a.intensity} · {a.assetName}</span></span>}
        actions={<>{a.reportId && <><Link className="btn-primary" to={`/reports?open=${a.reportId}`}><FileText size={16} />View report</Link><a className="btn-ghost" href={`/api/reports/${a.reportId}/download?format=md`}><Download size={16} />Markdown</a><a className="btn-ghost" href={`/api/reports/${a.reportId}/download?format=html`}><Download size={16} />HTML / PDF</a></>}{canWrite && live && <Button variant="danger" loading={stop.isPending} onClick={() => stop.mutate()}><Square size={15} />Stop</Button>}</>} />
      <ErrorNote error={approve.error ?? stop.error} />
      {a.status === 'planned' && (
        <Glass className="mb-5 border-brand/30 p-5 animate-rise">
          <div className="flex flex-wrap items-center justify-between gap-4"><div><div className="flex items-center gap-2 font-semibold text-white"><FileSearch size={17} className="text-brand-soft" />Review the plan, then approve</div><p className="mt-1 max-w-2xl text-sm text-slate-400">Nothing has run. The plan below lists exactly which checks will execute, which are skipped and why. Approval is recorded in the audit trail.</p></div>
            {canWrite ? <Button onClick={() => approve.mutate()} loading={approve.isPending} disabled={a.killSwitch || needsVerify}><Play size={16} />Approve & run</Button> : <Badge>Read-only role</Badge>}</div>
          {a.killSwitch && <p className="mt-3 text-sm text-redx">Kill switch is engaged — execution is blocked.</p>}
          {needsVerify && <div className="mt-4 rounded-xl border border-amberx/30 bg-amberx/10 p-4 text-sm"><div className="flex items-center gap-2 font-semibold text-amberx"><BadgeCheck size={16} />Ownership verification required for active intensity</div><p className="mt-1 text-slate-300">Publish either DNS TXT record <span className="kbd break-all">ion-verification={a.verificationToken}</span> or a file at <span className="kbd">/.well-known/ion-verification.txt</span> containing that token, then verify.</p>{canWrite && <Button variant="ghost" className="mt-3" loading={verify.isPending} onClick={() => verify.mutate()}>Verify ownership</Button>}<div className="mt-2"><ErrorNote error={verify.error} /></div></div>}
        </Glass>
      )}
      {a.status !== 'planned' && (
        <div className="grid gap-5 lg:grid-cols-4">
          <Glass className="flex flex-col items-center p-6 animate-rise"><RiskMeter value={a.riskScore ?? 0} label="Exposure score" />{a.summary?.band && <Badge className="mt-3" tone={a.riskScore >= 40 ? 'red' : a.riskScore >= 15 ? 'amber' : 'green'}>{a.summary.band}</Badge>}{a.status !== 'completed' && !live && <p className="mt-3 text-center text-xs text-amberx">Partial results — assessment {a.status}.</p>}</Glass>
          <Glass className="p-5 lg:col-span-2 animate-rise"><h2 className="mb-3 font-semibold text-white">Findings by severity</h2>
            <div className="flex items-center gap-4"><div className="h-36 w-36 shrink-0">{pie.length ? <Donut data={pie} /> : <div className="grid h-full place-items-center text-xs text-slate-500">{live ? 'running…' : 'no findings'}</div>}</div>
              <ul className="grid flex-1 grid-cols-2 gap-2">{['critical', 'high', 'medium', 'low', 'informational'].map((s) => <li key={s} className="flex items-center justify-between rounded-lg border border-white/10 px-3 py-1.5 text-sm"><span className="flex items-center gap-2 capitalize text-slate-300"><i className="h-2 w-2 rounded-full" style={{ background: SEV_COLOR[s] }} />{s}</span><b className="tabular-nums text-white">{counts[s] ?? 0}</b></li>)}</ul></div></Glass>
          <Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">Inventory</h2><dl className="space-y-2 text-xs"><div><dt className="text-slate-500">Resolved</dt><dd className="font-mono text-slate-200">{(a.summary?.resolved ?? []).join(', ') || '—'}</dd></div><div><dt className="text-slate-500">Technologies</dt><dd className="text-slate-200">{(a.summary?.technologies ?? []).join(', ') || '—'}</dd></div><div><dt className="text-slate-500">TLS</dt><dd className="text-slate-200">{a.summary?.tls ? `${a.summary.tls.protocol} · ${a.summary.tls.daysRemaining}d left` : '—'}</dd></div><div><dt className="text-slate-500">Ownership verified</dt><dd className="text-slate-200">{a.ownershipVerified ? 'Yes' : 'No'}</dd></div></dl></Glass>
        </div>
      )}
      <div className="mt-5"><Tabs value={tab} onChange={setTab} tabs={[{ id: 'findings', label: 'Findings', count: a.findings.length }, { id: 'plan', label: 'Plan' }, { id: 'progress', label: 'Progress & log' }, { id: 'scope', label: 'Scope & authorisation' }]} />
        {tab === 'findings' && (a.findings.length === 0 ? <Glass><Empty icon={<ShieldCheck size={26} />} title={a.status === 'planned' ? 'Not run yet' : live ? 'Assessment in progress' : 'No findings recorded'} body={a.status === 'planned' ? 'Approve the plan to begin.' : live ? 'Findings appear when the analysis phase completes.' : 'The checks that ran raised nothing. This is not a guarantee of security — see the plan for what was and was not tested.'} /></Glass> :
          <div className="space-y-2">{a.findings.map((f: any) => <Glass key={f.id} className="overflow-hidden animate-rise"><button className="flex w-full items-center gap-3 p-4 text-left" onClick={() => setOpen(open === f.id ? null : f.id)} aria-expanded={open === f.id}><Badge tone={SEV_TONE[f.severity]} className="w-24 justify-center uppercase">{f.severity}</Badge><span className="flex-1 font-medium text-white">{f.title}</span><span className="hidden text-xs text-slate-500 sm:block">{f.affectedAsset}</span><ChevronDown size={16} className={clsx('text-slate-500 transition', open === f.id && 'rotate-180')} /></button>
            {open === f.id && <div className="grid gap-4 border-t border-white/10 p-5 text-sm md:grid-cols-2"><Block t="Description" b={f.description} /><Block t="Risk" b={f.riskExplanation} /><Block t="Business impact" b={f.businessImpact} /><Block t="Remediation" b={f.remediation} icon={<Wrench size={13} />} /><div className="md:col-span-2"><div className="label">Evidence</div><pre tabIndex={0} className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-ink-900/70 p-3 font-mono text-xs text-slate-300">{f.evidence}</pre></div>{f.references.length > 0 && <div className="md:col-span-2 text-xs text-slate-500">References: {f.references.join(' · ')}</div>}<div className="text-xs text-slate-500">Source: {f.source} · {f.category}</div></div>}</Glass>)}</div>)}
        {tab === 'plan' && <Glass className="overflow-hidden animate-rise"><table className="w-full"><thead className="border-b border-white/10"><tr><th className="th">Check</th><th className="th">Needs</th><th className="th">Will run</th></tr></thead><tbody>{a.plan.map((p: any) => <tr key={p.id} className="border-b border-white/5 last:border-0"><td className="td"><div className="font-medium text-white">{p.title}</div><div className="text-xs text-slate-500">{p.description}</div></td><td className="td capitalize text-slate-300">{p.minIntensity}</td><td className="td">{p.willRun ? <Badge tone="green">yes</Badge> : <div><Badge tone="slate">skipped</Badge><div className="mt-1 max-w-[260px] text-xs text-slate-500">{p.reason}</div></div>}</td></tr>)}</tbody></table>
          <div className="grid gap-3 border-t border-white/10 p-4 text-xs text-slate-400 sm:grid-cols-2"><div>Nmap: {a.tools.nmap.installed ? `installed (${a.tools.nmap.version})` : 'not installed — built-in TCP connect check is used instead'}</div><div>Metasploit: {a.tools.msf.installed ? `installed (${a.tools.msf.version ?? 'version unknown'}) — read-only scanner modules only` : 'not installed — module checks are skipped, never simulated'}</div></div></Glass>}
        {tab === 'progress' && <div className="space-y-3">{a.jobs.map((j: any) => <Glass key={j.id} className="p-4 animate-rise"><div className="flex items-center gap-3"><PhaseIcon s={j.status} /><span className="font-medium text-white">{j.label}</span><Badge className="ml-auto" tone={j.status === 'completed' ? 'green' : j.status === 'running' ? 'blue' : j.status === 'failed' ? 'red' : 'slate'}>{j.status}</Badge></div>{j.log.length > 0 && <pre tabIndex={0} className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-ink-900/70 p-3 font-mono text-[11.5px] leading-relaxed text-slate-400">{j.log.join('\n')}</pre>}</Glass>)}</div>}
        {tab === 'scope' && <div className="grid gap-5 md:grid-cols-2"><Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">Scope</h2><div className="space-y-3 text-sm"><div><div className="label">In scope</div><div className="flex flex-wrap gap-1.5">{a.scope.filter((s: any) => s.kind === 'include').map((s: any) => <span key={s.value} className="kbd">{s.value}</span>)}</div></div><div><div className="label">Excluded</div><div className="flex flex-wrap gap-1.5">{a.scope.filter((s: any) => s.kind === 'exclude').map((s: any) => <span key={s.value} className="kbd">{s.value}</span>)}{!a.scope.some((s: any) => s.kind === 'exclude') && <span className="text-slate-500">none</span>}</div></div><div><div className="label">Permitted categories</div><div className="flex flex-wrap gap-1.5">{a.categories.map((c: string) => <Badge key={c} tone="blue">{c}</Badge>)}</div></div><div className="text-xs text-slate-500">Time limit {a.timeLimitSeconds / 60} min · started {dt(a.startedAt)} · finished {dt(a.finishedAt)}</div></div></Glass>
          <Glass className="p-5 animate-rise"><h2 className="mb-3 font-semibold text-white">Authorisation record</h2><dl className="space-y-2 text-sm"><Dl k="Authorised by" v={`${a.authorization.authorizedBy} (${a.authorization.role})`} /><Dl k="Basis" v={a.authorization.ownershipBasis === 'owner' ? 'Asset owner' : 'Written permission'} /><Dl k="Reference" v={a.authorization.referenceId ?? '—'} /><Dl k="Declared" v={`${dt(a.authorization.declaredAt)} by ${a.authorization.declaredByUser}`} /><Dl k="Ownership verified" v={a.ownershipVerified ? 'Yes (technical)' : 'No'} /></dl></Glass></div>}
      </div>
      <p className="mt-6 text-xs text-slate-600">Signed in as {user?.email}. A clean result means the checks performed found no issue — not that the asset is secure.</p>
    </>
  );
}
/** Plain-SVG donut: no focusable children, described for screen readers. */
function Donut({ data }: { data: { name: string; value: number }[] }) {
  const total = data.reduce((n, d) => n + d.value, 0), r = 52, C = 2 * Math.PI * r; let off = 0;
  return (
    <svg viewBox="0 0 144 144" className="h-full w-full" role="img" aria-label={`Findings by severity: ${data.map((d) => `${d.value} ${d.name}`).join(', ')}`}>
      <circle cx="72" cy="72" r={r} fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="22" />
      {data.map((d) => { const len = (d.value / total) * C, seg = Math.max(0, len - (data.length > 1 ? 2 : 0)); const el = <circle key={d.name} cx="72" cy="72" r={r} fill="none" stroke={SEV_COLOR[d.name]} strokeWidth="22" strokeDasharray={`${seg} ${C - seg}`} strokeDashoffset={-off} transform="rotate(-90 72 72)"><title>{`${d.name}: ${d.value}`}</title></circle>; off += len; return el; })}
      <text x="72" y="78" textAnchor="middle" className="fill-white text-[26px] font-semibold">{total}</text>
    </svg>
  );
}
const Block = ({ t, b, icon }: { t: string; b: string; icon?: React.ReactNode }) => <div><div className="label flex items-center gap-1">{icon}{t}</div><p className="leading-relaxed text-slate-300">{b}</p></div>;
const Dl = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-4"><dt className="text-slate-500">{k}</dt><dd className="text-right text-slate-200">{v}</dd></div>;
void OctagonX;
