import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ShieldCheck, AudioWaveform, Lock } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Button, ErrorNote } from '../components/ui';

export function Login() {
  const { user, login } = useAuth(); const nav = useNavigate();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(null); try { await login(email, password); nav('/'); } catch (x) { setErr(x); } setBusy(false); };
  return (
    <div className="relative grid min-h-full place-items-center overflow-hidden p-6">
      <div className="ambient" aria-hidden><i /><i /><i /></div>
      <div className="grid w-full max-w-5xl items-center gap-10 lg:grid-cols-2">
        <div className="hidden animate-rise lg:block">
          <div className="mb-6 flex items-center gap-3"><div className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-brand to-violetx shadow-glow text-2xl font-bold text-white">I</div><div className="text-3xl font-semibold tracking-tight text-white">ION</div></div>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight text-white">Establish trust in what you hear.<br /><span className="bg-gradient-to-r from-brand-soft to-violetx bg-clip-text text-transparent">Understand what you expose.</span></h1>
          <p className="mt-5 max-w-md text-slate-400">One investigation workspace for audio authenticity and authorised cybersecurity assessments — with evidence, explainability and an audit trail.</p>
          <div className="mt-8 space-y-3 text-sm text-slate-300"><div className="flex items-center gap-3"><AudioWaveform className="text-violetx" size={18} />Explainable audio fraud intelligence</div><div className="flex items-center gap-3"><ShieldCheck className="text-cyanx" size={18} />Scoped, authorised, non-destructive assessments</div><div className="flex items-center gap-3"><Lock className="text-brand-soft" size={18} />Every action recorded in an audit trail</div></div>
        </div>
        <form onSubmit={submit} className="glass-strong mx-auto w-full max-w-md animate-rise p-8" aria-label="Sign in">
          <h2 className="text-xl font-semibold text-white">Sign in</h2><p className="mb-6 mt-1 text-sm text-slate-400">Access your organisation's workspace.</p>
          <div className="space-y-4">
            <div><label className="label" htmlFor="email">Email</label><input id="email" className="field" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" /></div>
            <div><label className="label" htmlFor="password">Password</label><input id="password" className="field" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
            <ErrorNote error={err} />
            <Button type="submit" loading={busy} className="w-full">Sign in</Button>
          </div>
          <p className="mt-6 text-center text-xs text-slate-500">Authorised use only. Sessions are monitored and logged.</p>
        </form>
      </div>
    </div>
  );
}
