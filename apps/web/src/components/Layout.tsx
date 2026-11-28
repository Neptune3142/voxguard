import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import clsx from 'clsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, GraduationCap, AudioWaveform, Bell, Boxes, FileText, FolderSearch, LayoutDashboard, LogOut, Menu, Settings, ShieldCheck, X, OctagonAlert } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago } from '../lib/format';
import { Badge } from './ui';

const NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true }, { to: '/audio', label: 'Audio Intelligence', icon: AudioWaveform },
  { to: '/cyber', label: 'Cyber Assessments', icon: ShieldCheck }, { to: '/investigations', label: 'Investigations', icon: FolderSearch },
  { to: '/reports', label: 'Reports', icon: FileText }, { to: '/assets', label: 'Asset Management', icon: Boxes },
  { to: '/training', label: 'Training Data', icon: GraduationCap },
  { to: '/activity', label: 'Activity', icon: Activity }, { to: '/settings', label: 'Settings', icon: Settings },
];

export function Layout() {
  const { user, org, logout, authRequired } = useAuth(); const [open, setOpen] = useState(false); const [bell, setBell] = useState(false); const nav = useNavigate(); const qc = useQueryClient();
  const notes = useQuery({ queryKey: ['notifications'], queryFn: () => api('/notifications'), refetchInterval: 15000 });
  const sys = useQuery({ queryKey: ['settings-lite'], queryFn: () => api('/assessments/meta'), refetchInterval: 20000 });
  const unread = (notes.data?.items ?? []).filter((n: any) => !n.read).length;
  return (
    <div className="flex min-h-full">
      <div className="ambient" aria-hidden><i /><i /><i /></div>
      <aside className={clsx('fixed inset-y-0 left-0 z-40 w-[264px] p-3 transition-transform lg:static lg:translate-x-0', open ? 'translate-x-0' : '-translate-x-full')}>
        <div className="glass-strong flex h-full flex-col p-4">
          <div className="flex items-center justify-between px-2 pb-6 pt-1">
            <div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand to-violetx shadow-glow"><span className="text-lg font-bold text-white">I</span></div><div><div className="text-[17px] font-semibold tracking-tight text-white">ION</div><div className="-mt-0.5 text-[10px] uppercase tracking-[.18em] text-slate-400">Digital Trust</div></div></div>
            <button className="lg:hidden" aria-label="Close menu" onClick={() => setOpen(false)}><X size={20} /></button>
          </div>
          <nav className="flex flex-1 flex-col gap-1" aria-label="Main">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)} className={({ isActive }) => clsx('group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition', isActive ? 'bg-brand/15 text-white shadow-[inset_0_0_0_1px_rgba(79,140,255,.35)]' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100')}>
                <Icon size={18} className="shrink-0" />{label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="truncate text-sm font-medium text-white">{user?.name}</div>
            <div className="truncate text-xs text-slate-400">{org}</div>
            <div className="mt-2 flex items-center justify-between"><Badge tone={user?.role === 'admin' ? 'violet' : 'blue'}>{authRequired ? user?.role : 'local mode'}</Badge>{authRequired && <button className="flex items-center gap-1 text-xs text-slate-400 hover:text-white" onClick={async () => { await logout(); qc.clear(); nav('/login'); }}><LogOut size={14} />Sign out</button>}</div>
          </div>
        </div>
      </aside>
      {open && <div className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setOpen(false)} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 px-4 py-3 lg:px-8">
          <button className="btn-ghost !p-2 lg:hidden" aria-label="Open menu" onClick={() => setOpen(true)}><Menu size={18} /></button>
          {sys.data?.killSwitch && <div className="flex items-center gap-2 rounded-xl border border-redx/40 bg-redx/10 px-3 py-1.5 text-xs font-semibold text-redx"><OctagonAlert size={14} />KILL SWITCH ENGAGED — security assessments blocked</div>}
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <button aria-label="Notifications" className="btn-ghost relative !p-2" onClick={() => setBell(!bell)}><Bell size={18} />{unread > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{unread}</span>}</button>
              {bell && (
                <div className="glass-strong absolute right-0 mt-2 w-80 p-2 animate-rise">
                  <div className="flex items-center justify-between px-2 py-1.5"><span className="text-sm font-semibold text-white">Notifications</span><button className="text-xs text-brand-soft" onClick={async () => { await api('/notifications/read-all', { method: 'POST' }); qc.invalidateQueries({ queryKey: ['notifications'] }); }}>Mark all read</button></div>
                  <div tabIndex={0} className="max-h-80 overflow-auto">{(notes.data?.items ?? []).length === 0 ? <p className="px-2 py-6 text-center text-sm text-slate-400">Nothing yet. High-risk results appear here.</p> : notes.data.items.map((n: any) => (
                    <button key={n.id} onClick={() => { setBell(false); if (n.link) nav(n.link); }} className="block w-full rounded-lg px-2 py-2 text-left hover:bg-white/5"><div className="flex items-center gap-2"><span className={clsx('h-2 w-2 rounded-full', n.level === 'critical' ? 'bg-redx' : n.level === 'warning' ? 'bg-amberx' : 'bg-brand')} /><span className={clsx('text-sm', n.read ? 'text-slate-400' : 'font-medium text-white')}>{n.title}</span></div><div className="mt-0.5 line-clamp-2 pl-4 text-xs text-slate-500">{n.body} · {ago(n.createdAt)}</div></button>))}</div>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="min-w-0 flex-1 px-4 pb-12 pt-2 lg:px-8"><div className="mx-auto min-w-0 max-w-[1280px]"><Outlet /></div></main>
      </div>
    </div>
  );
}
