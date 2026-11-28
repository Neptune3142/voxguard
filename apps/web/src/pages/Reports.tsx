import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText, Printer } from 'lucide-react';
import clsx from 'clsx';
import { api } from '../lib/api';
import { ago } from '../lib/format';
import { Badge, DemoBadge, Empty, Glass, PageHeader, Skeleton } from '../components/ui';
import { Markdown } from '../components/Markdown';

const KIND: Record<string, string> = { audio_forensic: 'Audio forensic', cyber_assessment: 'Cyber assessment', investigation: 'Investigation' };

export function Reports() {
  const [sp, setSp] = useSearchParams(); const sel = sp.get('open');
  const list = useQuery({ queryKey: ['reports'], queryFn: () => api('/reports') });
  useEffect(() => { if (!sel && list.data?.items?.[0]) setSp({ open: list.data.items[0].id }, { replace: true }); }, [list.data, sel, setSp]);
  const rep = useQuery({ queryKey: ['report', sel], queryFn: () => api(`/reports/${sel}`), enabled: !!sel });
  return (
    <>
      <PageHeader title="Reports" sub="Forensic, assessment and investigation reports. Export as Markdown or print-ready HTML (use your browser's Print → Save as PDF)." />
      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        <Glass className="max-h-[78vh] overflow-auto p-2 animate-rise">{list.isLoading ? <Skeleton className="h-40" /> : (list.data?.items ?? []).length === 0 ? <Empty icon={<FileText size={24} />} title="No reports" body="Reports are generated automatically when analyses and assessments finish." /> :
          list.data.items.map((r: any) => <button key={r.id} onClick={() => setSp({ open: r.id })} className={clsx('mb-1 block w-full rounded-xl p-3 text-left transition', sel === r.id ? 'bg-brand/15 ring-1 ring-brand/40' : 'hover:bg-white/5')}><div className="mb-1 flex items-center gap-2"><Badge tone={r.kind === 'audio_forensic' ? 'violet' : r.kind === 'cyber_assessment' ? 'cyan' : 'blue'}>{KIND[r.kind]}</Badge>{r.isDemo && <DemoBadge />}</div><div className="line-clamp-2 text-sm font-medium text-white">{r.title}</div><div className="mt-1 text-xs text-slate-500">{ago(r.createdAt)}</div></button>)}</Glass>
        <Glass className="min-h-[60vh] p-6 animate-rise">{!sel ? <Empty icon={<FileText size={24} />} title="Select a report" body="Choose a report on the left to preview it." /> : rep.isLoading ? <Skeleton className="h-96" /> : rep.data && <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4"><div className="text-xs text-slate-400">Report ID <span className="font-mono">{rep.data.id.slice(0, 8)}</span></div><div className="flex gap-2"><a className="btn-ghost" href={`/api/reports/${rep.data.id}/download?format=md`}><Download size={16} />Markdown</a><a className="btn-ghost" target="_blank" rel="noreferrer" href={`/api/reports/${rep.data.id}/download?format=html`}><Printer size={16} />HTML / PDF</a></div></div>
          <Markdown source={rep.data.markdown} /></>}</Glass>
      </div>
    </>
  );
}
