import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { AudioList, AudioDetail } from './pages/Audio';
import { CyberList, CyberNew, CyberDetail } from './pages/Cyber';
import { Investigations, InvestigationDetail } from './pages/Investigations';
import { Reports } from './pages/Reports';
import { Assets } from './pages/Assets';
import { ActivityPage } from './pages/Activity';
import { SettingsPage } from './pages/Settings';
import { TrainingPage } from './pages/Training';

function Protected({ children }: { children: JSX.Element }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="grid h-full place-items-center"><Spinner label="Starting ION…" /></div>;
  return user ? children : <Navigate to="/login" replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Protected><Layout /></Protected>}>
        <Route index element={<Overview />} />
        <Route path="audio" element={<AudioList />} /><Route path="audio/:id" element={<AudioDetail />} />
        <Route path="cyber" element={<CyberList />} /><Route path="cyber/new" element={<CyberNew />} /><Route path="cyber/:id" element={<CyberDetail />} />
        <Route path="investigations" element={<Investigations />} /><Route path="investigations/:id" element={<InvestigationDetail />} />
        <Route path="reports" element={<Reports />} /><Route path="assets" element={<Assets />} />
        <Route path="training" element={<TrainingPage />} /><Route path="activity" element={<ActivityPage />} /><Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
