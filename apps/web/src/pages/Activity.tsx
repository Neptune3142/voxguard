import { useQuery } from '@tanstack/react-query';
import { Activity as ActivityIcon } from 'lucide-react';
import { api } from '../lib/api';
import { dt } from '../lib/format';
import { Badge, Empty, Glass, PageHeader, Skeleton } from '../components/ui';

export function ActivityPage() {
  const q = useQuery({ queryKey: ['activity'], queryFn: () => api('/activity?limit=300'), refetchInterval: 10000 });
  return (
    <>
      <PageHeader title="Activity" sub="Append-only audit trail of authentication, uploads, assessment approvals, scope declarations, stops and kill-switch actions." />
      <Glass className="overflow-hidden animate-rise">{q.isLoading ? <div className="p-6"><Skeleton className="h-40" /></div> : (q.data?.items ?? []).length === 0 ? <Empty icon={<ActivityIcon size={26} />} title="No activity" body="Actions will be recorded here." /> :
        <div tabIndex={0} className="overflow-x-auto"><table className="w-full"><thead className="border-b border-white/10"><tr><th className="th">Time</th><th className="th">Actor</th><th className="th">Action</th><th className="th hidden md:table-cell">Detail</th></tr></thead><tbody>{q.data.items.map((e: any) => <tr key={e.id} className="border-b border-white/5 last:border-0 hover:bg-white/[0.02]"><td className="td whitespace-nowrap text-xs text-slate-400">{dt(e.ts)}</td><td className="td text-slate-300">{e.actor}</td><td className="td"><Badge tone={/denied|failed|killswitch\.engaged|stop/.test(e.action) ? 'amber' : /completed|approved|verified/.test(e.action) ? 'green' : 'slate'}>{e.action}</Badge></td><td className="td hidden max-w-md truncate font-mono text-xs text-slate-500 md:table-cell">{e.detail ? JSON.stringify(e.detail) : ''}</td></tr>)}</tbody></table></div>}</Glass>
    </>
  );
}
