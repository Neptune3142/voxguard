import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, setCsrf, ApiError } from './api';

export interface User { id: string; email: string; name: string; role: 'admin' | 'analyst' | 'viewer' }
interface AuthState { authRequired: boolean; user: User | null; org: string; loading: boolean; login: (e: string, p: string) => Promise<void>; logout: () => Promise<void>; canWrite: boolean }
const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null); const [org, setOrg] = useState(''); const [loading, setLoading] = useState(true); const [authRequired, setAuthRequired] = useState(false);
  useEffect(() => {
    api('/auth/me').then((d) => { setCsrf(d.csrfToken); setUser(d.user); setOrg(d.organisation); setAuthRequired(!!d.authRequired); }).catch((e) => { if (!(e instanceof ApiError && e.status === 401)) console.error(e); }).finally(() => setLoading(false));
  }, []);
  const login = async (email: string, password: string) => {
    const d = await api('/auth/login', { body: { email, password } }); setCsrf(d.csrfToken);
    const me = await api('/auth/me'); setUser(me.user); setOrg(me.organisation); setAuthRequired(true);
  };
  const logout = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); setUser(null); };
  return <Ctx.Provider value={{ authRequired, user, org, loading, login, logout, canWrite: user?.role !== 'viewer' }}>{children}</Ctx.Provider>;
}
