import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Markdown } from './components/Markdown';
import { RiskMeter, Empty, Badge } from './components/ui';
import { AuthProvider } from './lib/auth';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { AudioList } from './pages/Audio';
import { CyberNew } from './pages/Cyber';
import { TrainingPage } from './pages/Training';
import { ago, VERDICT } from './lib/format';
import { VerdictBanner, explain } from './components/VerdictBanner';
import { AudioDetail } from './pages/Audio';
import { Route, Routes } from 'react-router-dom';
import { DemoPlayer, outcome } from './components/DemoPlayer';

const wrap = (ui: ReactNode, path = '/') => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><AuthProvider>{ui}</AuthProvider></MemoryRouter></QueryClientProvider>;
const json = (body: any, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const mockFetch = (routes: Record<string, any>) => vi.stubGlobal('fetch', vi.fn((url: string) => { const k = Object.keys(routes).find((r) => String(url).includes(r)); return k ? json(routes[k].body ?? routes[k], routes[k].status ?? 200) : json({ error: 'nf' }, 404); }));
beforeEach(() => vi.unstubAllGlobals());

describe('components', () => {
  it('Markdown escapes HTML instead of executing it', () => {
    const { container } = render(<Markdown source={'# Title\n\n<img src=x onerror=alert(1)> **bold** `code`\n\n| a | b |\n|---|---|\n| <script>x</script> | 2 |'} />);
    expect(container.querySelector('img')).toBeNull(); expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText('Title')).toBeInTheDocument(); expect(screen.getByText('bold').tagName).toBe('STRONG'); expect(container.textContent).toContain('<script>x</script>');
  });
  it('RiskMeter exposes an accessible value', () => { render(<RiskMeter value={72.4} />); expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '72.4'); expect(screen.getByText('72')).toBeInTheDocument(); });
  it('Empty states explain themselves', () => { render(<Empty icon={null} title="No data" body="Do the thing first." />); expect(screen.getByText('No data')).toBeInTheDocument(); expect(screen.getByText('Do the thing first.')).toBeInTheDocument(); });
  it('formats and maps verdicts without a definitive "authentic" claim', () => { expect(ago(new Date(Date.now() - 3 * 3600_000).toISOString())).toBe('3h ago'); expect(VERDICT.likely_authentic.label).toBe('Likely human'); expect(VERDICT.potential_ai_generated.label).toBe('AI-generated'); expect(Badge).toBeTruthy(); });
});

describe('login', () => {
  it('shows the server error for bad credentials', async () => {
    mockFetch({ '/auth/me': { status: 401, body: { error: 'Authentication required' } }, '/auth/login': { status: 401, body: { error: 'Invalid credentials' } } });
    render(wrap(<Login />));
    await waitFor(() => expect(screen.getByLabelText('Email')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.io' } }); fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
  });
});

describe('overview', () => {
  const dash = { metrics: { investigations: 4, audioAnalysed: 3, aiDetections: 1, manipulations: 1, assessmentsCompleted: 2, criticalHigh: 5 }, trend: Array.from({ length: 14 }, (_, i) => ({ date: `2026-11-${10 + i}`, analysed: i % 3, flagged: 0 })), threats: [{ severity: 'critical', count: 1 }, { severity: 'high', count: 4 }], activeJobs: [], activeAnalyses: 0, recentActivity: [], recentInvestigations: [{ id: '1', title: '[DEMO] Case', status: 'open', updatedAt: '2026-11-28 10:00:00', isDemo: true }], recentReports: [], system: { models: [{ id: 'm', name: 'Mel CNN', available: false }], nmap: false, metasploit: false, killSwitch: false }, hasDemoData: true };
  it('renders live metrics, labels demo data and reports unavailable tools honestly', async () => {
    mockFetch({ '/dashboard': dash, '/auth/me': { user: { id: '1', email: 'a', name: 'A', role: 'admin' }, organisation: 'Org', csrfToken: 't' } });
    render(wrap(<Overview />));
    expect(await screen.findByText('Critical / high')).toBeInTheDocument(); expect(await screen.findByText('5')).toBeInTheDocument();
    expect(screen.getByText(/Demo records are present/)).toBeInTheDocument(); expect(screen.getAllByText('Demo').length).toBeGreaterThan(0);
    expect(screen.getByText('unavailable')).toBeInTheDocument(); expect(screen.getByText(/not installed \(built-in fallback\)/)).toBeInTheDocument();
  });
  it('shows an error state when the API fails', async () => { mockFetch({ '/dashboard': { status: 500, body: { error: 'boom' } } }); render(wrap(<Overview />)); expect(await screen.findByRole('alert')).toHaveTextContent('boom'); });
});

describe('microphone recorder', () => {
  const me = { '/auth/me': { user: { id: '1', email: 'a', name: 'A', role: 'admin' }, organisation: 'O', csrfToken: 't', authRequired: false }, '/audio': { items: [] } };
  it('is the default way into Audio Intelligence', async () => {
    mockFetch(me); render(wrap(<AudioList />));
    expect(await screen.findByRole('button', { name: /start recording/i })).toBeInTheDocument(); expect(screen.getByText(/Nothing leaves your machine/)).toBeInTheDocument();
  });
  it('explains a denied microphone permission instead of failing silently', async () => {
    mockFetch(me);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) } });
    render(wrap(<AudioList />)); fireEvent.click(await screen.findByRole('button', { name: /start recording/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/permission was denied/i);
  });
});

describe('training data page', () => {
  const ds = (h: number, a: number, hg: number, ag: number) => ({ root: '/x/data', classes: { human: { clips: h, seconds: h * 8, groups: Array.from({ length: hg }, (_, i) => ({ name: `me-${i}`, clips: 1, seconds: 8 })), recent: [] }, ai: { clips: a, seconds: a * 8, groups: Array.from({ length: ag }, (_, i) => ({ name: `gen-${i}`, clips: 1, seconds: 8 })), recent: [] } }, readiness: { ready: h >= 100 && a >= 100 && hg >= 3 && ag >= 3, checks: [{ label: 'Human clips', have: h, need: 100, ok: h >= 100 }, { label: 'Human speakers / setups', have: hg, need: 3, ok: hg >= 3 }, { label: 'AI clips', have: a, need: 100, ok: a >= 100 }, { label: 'AI generators', have: ag, need: 3, ok: ag >= 3 }] } });
  const base = { '/auth/me': { user: { id: '1', email: 'a', name: 'A', role: 'admin' }, organisation: 'O', csrfToken: 't', authRequired: false }, '/training/run': { state: 'idle' } };
  it('shows progress toward the minimums and keeps calibration honest about small data', async () => {
    mockFetch({ ...base, '/training/dataset': ds(12, 5, 1, 2) }); render(wrap(<TrainingPage />));
    expect(await screen.findByText('keep collecting')).toBeInTheDocument(); expect(screen.getByText(/never be marked validated/)).toBeInTheDocument();
    expect(screen.getAllByText(/\/ 100 clips/).length).toBe(2); expect(screen.getByText(/Read this aloud/)).toBeInTheDocument();
  });
  it('shows ready state when minimums are met, and explains groups', async () => {
    mockFetch({ ...base, '/training/dataset': ds(120, 130, 3, 4) }); render(wrap(<TrainingPage />));
    expect(await screen.findByText('ready for calibration')).toBeInTheDocument(); expect(screen.getByText(/Groups matter/)).toBeInTheDocument();
  });
});

describe('training: models, fine-tune and per-group calibration results', () => {
  const ds = (hg: number, ag: number) => ({ root: '/x', classes: { human: { clips: 40, seconds: 300, groups: Array.from({ length: hg }, (_, i) => ({ name: `me-${i}`, clips: 8, seconds: 60 })), recent: [] }, ai: { clips: 40, seconds: 300, groups: Array.from({ length: ag }, (_, i) => ({ name: `gen-${i}`, clips: 8, seconds: 60 })), recent: [] } }, readiness: { ready: false, checks: [{ label: 'Human clips', have: 40, need: 100, ok: false }, { label: 'Human speakers / setups', have: hg, need: 3, ok: hg >= 3 }, { label: 'AI clips', have: 40, need: 100, ok: false }, { label: 'AI generators', have: ag, need: 3, ok: ag >= 3 }] } });
  const models = { active: { name: 'run-3' }, items: [{ name: 'original', active: false, original: true }, { name: 'run-3', active: true, created: new Date().toISOString(), bandlimitHz: 7500, bestValAuc: 0.73, holdoutGroups: ['me-laptop-mic'], data: { human: 166, ai: 159 }, test: { clean: { base: { auc: 0.741, eer: 0.256, fpr_at_tpr95: 0.767 }, finetuned: { auc: 0.904, eer: 0.193, fpr_at_tpr95: 0.433 } }, phone_call: { base: { auc: 0.667, eer: 0.456, fpr_at_tpr95: 0.767 }, finetuned: { auc: 0.907, eer: 0.124, fpr_at_tpr95: 0.4 } } } }] };
  const me = { '/auth/me': { user: { id: '1', email: 'a', name: 'A', role: 'admin' }, organisation: 'O', csrfToken: 't', authRequired: false } };
  it('lists models, marks the active one and shows the held-out original→new comparison', async () => {
    mockFetch({ ...me, '/training/dataset': ds(3, 3), '/training/models': models, '/training/run': { state: 'idle' } }); render(wrap(<TrainingPage />));
    const panel = await screen.findByTestId('models-panel'); await waitFor(() => expect(panel).toHaveTextContent('active')); expect(panel).toHaveTextContent('Original (shipped) model'); expect(panel).toHaveTextContent('held out: me-laptop-mic');
    const t = screen.getByTestId('ft-table'); expect(t).toHaveTextContent('0.74 → 0.90'); expect(t).toHaveTextContent('0.67 → 0.91'); expect(t).toHaveTextContent('phone_call');
  });
  it('asks for confirmation before switching models, then reports the hot-swap', async () => {
    const calls: string[] = []; vi.stubGlobal('fetch', vi.fn((url: string, init?: any) => { calls.push(`${init?.method ?? 'GET'} ${url}`); const k = Object.entries<any>({ ...me, '/training/dataset': ds(3, 3), '/training/models/activate': { active: { version: 'model-1 (2023)' }, hotSwapped: true }, '/training/models': models, '/training/run': { state: 'idle' } }).find(([r]) => String(url).includes(r)); return k ? json(k[1]) : json({}, 404); }));
    render(wrap(<TrainingPage />)); fireEvent.click(await screen.findByRole('button', { name: 'Use original' })); expect(screen.getByText(/Switch all analyses to this model\?/)).toBeInTheDocument(); expect(calls.some((c) => c.includes('activate'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, activate' })); expect(await screen.findByText(/Switched\. Active model: model-1/)).toBeInTheDocument(); expect(calls.some((c) => c.startsWith('POST') && c.includes('/models/activate'))).toBe(true);
  });
  it('disables fine-tuning until there are 3 human and 3 AI groups, and says why', async () => {
    mockFetch({ ...me, '/training/dataset': ds(2, 3), '/training/models': { active: { name: 'original' }, items: [models.items[0]] }, '/training/run': { state: 'idle' } }); render(wrap(<TrainingPage />));
    const panel = await screen.findByTestId('finetune-panel'); await waitFor(() => expect(panel).toHaveTextContent('Needs at least 3 human groups and 3 AI groups')); expect(screen.getByRole('button', { name: /^Fine-tune$/ })).toBeDisabled();
  });
  it('lets you pick held-out groups and enables fine-tune when the data is sufficient', async () => {
    mockFetch({ ...me, '/training/dataset': ds(3, 3), '/training/models': { active: { name: 'original' }, items: [models.items[0]] }, '/training/run': { state: 'idle' } }); render(wrap(<TrainingPage />));
    const g = await screen.findByRole('button', { name: /me-0/ }); fireEvent.click(g); expect(g).toHaveAttribute('aria-pressed', 'true'); expect(screen.getByRole('button', { name: /^Fine-tune$/ })).toBeEnabled();
  });
  it('shows per-group held-out results after calibration', async () => {
    const run = { state: 'done', task: 'calibrate', log: 'x', result: { validated: false, reasons: ['only 40 human clips (need ≥ 100)'], method: 'platt', split: { calib: 10, test: 6 }, test_raw: { auc: 0.9, eer: 0.1, fpr_at_tpr95: 0.2, ece: 0.2 }, test_calibrated: { ece: 0.1 }, groups: [{ group: 'me-laptop-mic', label: 'human', n: 6, mean_score: 0.21, flagged_ai: 0.17 }, { group: 'elevenlabs', label: 'ai', n: 2, mean_score: 0.88, flagged_ai: 1 }] } };
    mockFetch({ ...me, '/training/dataset': ds(3, 3), '/training/models': models, '/training/run': run }); render(wrap(<TrainingPage />));
    const t = await screen.findByTestId('cal-groups'); expect(t).toHaveTextContent('me-laptop-mic'); expect(t).toHaveTextContent('21%'); expect(t).toHaveTextContent('elevenlabs'); expect(t).toHaveTextContent('100%'); expect(screen.getByText(/NOT validated/)).toBeInTheDocument();
  });
});

describe('forms', () => {
  it('audio upload rejects non-MP4 files client-side before any request', async () => {
    mockFetch({ '/audio': { items: [] }, '/auth/me': { user: { id: '1', email: 'a', name: 'A', role: 'analyst' }, organisation: 'O', csrfToken: 't' } });
    render(wrap(<AudioList />));
    fireEvent.click(await screen.findByRole('tab', { name: 'Upload file' }));
    const input = await screen.findByLabelText('Choose MP4 file');
    fireEvent.change(input, { target: { files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } });
    expect(await screen.findByText('Unsupported file type — use MP4, M4A, WAV, MP3, FLAC, OGG or AMR.')).toBeInTheDocument(); expect(screen.getByRole('button', { name: /analyse audio/i })).toBeDisabled();
  });
  it('assessment form blocks submission without the authorisation checkbox and explains scope rules', async () => {
    mockFetch({ '/assessments/meta': { categories: [{ id: 'dns', label: 'DNS', description: 'd' }], intensities: ['passive', 'standard', 'active'], types: ['external_posture'], allowPrivateTargets: false }, '/investigations': { items: [] }, '/auth/me': { user: { id: '1', email: 'a', name: 'A', role: 'analyst' }, organisation: 'O', csrfToken: 't' } });
    render(wrap(<CyberNew />));
    expect(await screen.findByText(/Nothing runs when you submit/)).toBeInTheDocument(); expect(screen.getByText(/Exclusions always win/)).toBeInTheDocument();
    expect(screen.getByLabelText(/I confirm I own the in-scope assets/)).toBeRequired();
    expect(await screen.findByText(/Private, loopback and cloud-metadata addresses are blocked/)).toBeInTheDocument();
  });
});


describe('"Is this AI?" banner — always a direct answer, always matching the computed values', () => {
  const base = { isAi: true, borderline: false, verdict: 'potential_ai_generated', aiScore: 0.97, aiThreshold: 0.6, calibrated: false, reliability: { level: 'low' as const }, modelAvailable: true, spliceCount: 0 };
  it.each([
    [true, 0.97, false, 'YES — AI-GENERATED', /97% is at or above the 60% AI threshold\./],
    [true, 0.6, true, 'YES — AI-GENERATED', /60% is at or above the 60% AI threshold\. This is a close call/],
    [false, 0.59, true, 'NO — NOT AI', /59% is below the 60% AI threshold\. This is a close call/],
    [false, 0.16, false, 'NO — NOT AI', /16% is below the 60% AI threshold\.$/],
    [null, null, false, "CAN'T TELL", /no reliable answer|forensic signals only/],
  ])('isAi=%s score=%s borderline=%s → %s', (isAi, score, borderline, headline, text) => {
    render(<VerdictBanner d={{ ...base, isAi: isAi as boolean | null, aiScore: score as number | null, borderline: borderline as boolean }} />);
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent(headline as string); expect(screen.getByTestId('verdict-explain').textContent).toMatch(text as RegExp);
    expect(screen.getByText('Is this AI?')).toBeInTheDocument(); expect(screen.getByText(/Screening result, not proof/)).toBeInTheDocument();
    if (score !== null) expect(screen.getByTestId('verdict-score')).toHaveTextContent(`${Math.round((score as number) * 100)}%`);
    expect(!!screen.queryByTestId('chip-borderline')).toBe(borderline);
  });
  it('shows possible edits separately without changing the yes/no answer, and labels calibrated probabilities', () => {
    render(<VerdictBanner d={{ ...base, isAi: false, aiScore: 0.2, verdict: 'manipulation_suspected', spliceCount: 2, calibrated: true }} />);
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('NO — NOT AI'); expect(screen.getByTestId('chip-edits')).toHaveTextContent('Possible edits (2)'); expect(screen.getByTestId('verdict-explain').textContent).toMatch(/^AI probability 20%/);
  });
  it('flags edited/spliced audio as YES with the computed edit flag score, without calling it AI-generated', () => {
    render(<VerdictBanner d={{ ...base, isAi: false, aiScore: 0.2, verdict: 'manipulation_suspected', spliceCount: 2, edited: true, editFlagScore: 0.78 }} />);
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('YES — FLAGGED: EDITED / SPLICED');
    expect(screen.getByTestId('verdict-score')).toHaveTextContent('78%'); expect(screen.getByText('Edit flag score')).toBeInTheDocument();
    expect(screen.getByTestId('verdict-explain').textContent).toMatch(/not necessarily AI-generated.*below the 60% AI threshold/);
  });
  it('edited AND AI keeps the AI answer and score', () => {
    render(<VerdictBanner d={{ ...base, isAi: true, aiScore: 0.97, edited: true, editFlagScore: 0.9, spliceCount: 1 }} />);
    expect(screen.getByTestId('verdict-headline')).toHaveTextContent('YES — AI-GENERATED'); expect(screen.getByTestId('verdict-score')).toHaveTextContent('97%');
  });
  it('explain() never claims a score when the model produced none', () => { expect(explain({ ...base, isAi: null, aiScore: null, modelAvailable: false })).toMatch(/AI model was unavailable/); });
});

describe('audio result page', () => {
  const payload = (over: any = {}) => ({ id: 'a1', status: 'completed', isDemo: false, sha256: 'ab', durationMs: 300, file: { id: 'f', name: 'call.wav', sizeBytes: 5000 }, media: { container: 'wav', durationSec: 8, video: null, audio: { codec: 'pcm_s16le', sampleRate: 48000, channels: 1 } }, hasAudio: false, reportId: null,
    stages: [{ key: 'ingestion', label: 'Ingestion', status: 'completed', ms: 1 }], models: [{ id: 'm', name: 'Mel CNN', version: 'run-3', available: true, calibrated: false, output: { windows: 3, pAiMean: 0.97, pAiMedian: 0.95, pAiMax: 1, inferenceMs: 5, segments: [{ start: 0, end: 3.5, p_ai: 0.9 }, { start: 1.7, end: 5.2, p_ai: 0.97 }, { start: 3.5, end: 7, p_ai: 1 }] } }], audit: [{ ts: '2026-11-28 13:00:00', action: 'audio.uploaded', actor: 'admin@ion.local' }, { ts: '2026-11-28 13:00:01', action: 'audio.analysis_completed', actor: 'system' }],
    result: { features: { durationSec: 8, analysedSec: 8, mfccMean: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], waveform: [0.1, 0.2], speech: [], speechSec: 5, splice: [], noiseFloorDb: -50, signals: [], spectrogram: { rows: 1, cols: 1, data: [0], maxHz: 8000 } },
      classification: { verdict: 'potential_ai_generated', verdictLabel: 'AI-generated', isAi: true, borderline: false, riskScore: 80, aiScore: 0.97, modelScore: 0.97, aiProbability: null, aiThreshold: 0.6, humanThreshold: 0.25, heuristicScore: 0.12, manipulationScore: 0, modelReliability: { level: 'low', score: 0.3, factors: ['Model output is uncalibrated and validated on a narrow set of voices.'] }, evidence: [], suspiciousSegments: [], limitations: ['x'], recommendations: ['y'], summary: 's', ...over.classification }, ...over.result }, ...over.top });
  const mount = (p: any) => { mockFetch({ '/audio/a1': { body: p }, '/auth/me': { user: { id: '1', email: 'a', name: 'A', role: 'admin' }, organisation: 'O', csrfToken: 't', authRequired: false } }); return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/audio/a1']}><AuthProvider><Routes><Route path="/audio/:id" element={<AudioDetail />} /></Routes></AuthProvider></MemoryRouter></QueryClientProvider>); };
  it('says YES, AI-generated, with the real score and no placeholders', async () => {
    mount(payload()); expect(await screen.findByTestId('verdict-headline')).toHaveTextContent('YES — AI-GENERATED'); expect(screen.getByTestId('verdict-score')).toHaveTextContent('97%');
    expect(screen.getAllByText('AI score').length).toBeGreaterThanOrEqual(1); expect(screen.queryByText(/Not available/)).toBeNull(); expect(screen.queryByText(/0 discontinuit/)).toBeNull(); expect(screen.getByText('None found')).toBeInTheDocument();
  });
  it('shows everything the analysis computed: all reliability reasons, per-window model scores, MFCC profile, audit trail', async () => {
    mount(payload({ classification: { modelReliability: { level: 'low', score: 0.3, factors: ['Reason one.', 'Reason two.', 'Reason three.'] } } })); await screen.findByTestId('verdict-headline');
    const why = screen.getByTestId('reliability-reasons'); for (const r of ['Reason one.', 'Reason two.', 'Reason three.']) expect(why).toHaveTextContent(r);
    expect(screen.getByTestId('model-over-time')).toHaveTextContent('3 window(s) · mean 97% · median 95% · max 100%'); expect(screen.getByText(/dashed line is the 60% AI threshold/)).toBeInTheDocument();
    expect(screen.getByTestId('mfcc')).toHaveTextContent('13 mel-frequency cepstral coefficients');
    const trail = screen.getByTestId('audit-trail'); expect(trail).toHaveTextContent('audio.uploaded'); expect(trail).toHaveTextContent('admin@ion.local'); expect(trail).toHaveTextContent('audio.analysis_completed');
  });
  it('says NO, not AI, for a low score', async () => {
    mount(payload({ classification: { verdict: 'likely_authentic', isAi: false, aiScore: 0.1, modelScore: 0.1 } })); expect(await screen.findByTestId('verdict-headline')).toHaveTextContent('NO — NOT AI'); expect(screen.getByTestId('verdict-score')).toHaveTextContent('10%');
  });
  it('flags a close call as borderline', async () => {
    mount(payload({ classification: { verdict: 'inconclusive', isAi: false, borderline: true, aiScore: 0.55, modelScore: 0.55 } })); expect(await screen.findByTestId('verdict-headline')).toHaveTextContent('NO — NOT AI'); expect(screen.getByTestId('chip-borderline')).toBeInTheDocument();
  });
  it("says CAN'T TELL (and shows no invented score) when the model was unavailable", async () => {
    mount(payload({ classification: { verdict: 'inconclusive', isAi: null, aiScore: null, modelScore: null }, top: { models: [{ id: 'm', name: 'Mel CNN', version: 'x', available: false, calibrated: false, output: null, error: 'down' }] } }));
    expect(await screen.findByTestId('verdict-headline')).toHaveTextContent("CAN'T TELL"); expect(screen.queryByTestId('verdict-score')).toBeNull(); expect(screen.getByText('No model')).toBeInTheDocument();
  });
  it('lists splice times and shows an edits chip without changing the yes/no', async () => {
    mount(payload({ classification: { verdict: 'manipulation_suspected', isAi: false, aiScore: 0.3, modelScore: 0.3 }, result: { features: { ...payload().result.features, splice: [{ time: 7.2, score: 0.6, reason: 'step' }] } } }));
    expect(await screen.findByTestId('verdict-headline')).toHaveTextContent('NO — NOT AI'); expect(screen.getByTestId('chip-edits')).toBeInTheDocument(); expect(screen.getByText('1 found')).toBeInTheDocument(); expect(screen.getByText(/At 0:07/)).toBeInTheDocument();
  });
});


describe('demo: Real.m4a then AI.mp3 — verdict only after each clip ends, score on screen, nothing numeric spoken', () => {
  const analysis = (isAi: boolean | null, score: number | null) => ({ id: 'x', status: 'completed', models: [{ version: 'Whisper detector (run-whisper-3)' }], result: { classification: { isAi, aiScore: score, modelScore: score, aiThreshold: 0.6 } } });
  const setup = (results: { real: any; ai: any }, clipsOk = true) => {
    const instances: any[] = []; const spoken: string[] = [];
    class FakeAudio { duration = 1; currentTime = 0; ontimeupdate: any; onended: any; onerror: any; onpause: any; constructor(public src: string) { instances.push(this); } play() { return Promise.resolve(); } pause() {} }
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('SpeechSynthesisUtterance', class { onend: any; onerror: any; constructor(public text: string) {} });
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speak: (u: any) => { spoken.push(u.text); setTimeout(() => u.onend?.(), 0); }, cancel: () => {} } });
    let n = 0;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: any) => {
      const u = String(url);
      if (u.startsWith('/demo/')) return Promise.resolve(clipsOk ? new Response(new Blob(['x']), { status: 200, headers: { 'content-type': 'audio/mp4' } }) : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }));
      if (u.includes('/training/models')) return json({ active: { version: 'Whisper detector (run-whisper-3)' } });
      if (u.endsWith('/api/audio') && init?.method === 'POST') return json({ analysisId: ++n === 1 ? 'a-real' : 'a-ai' });
      if (u.includes('/api/audio/a-real')) return json(results.real);
      if (u.includes('/api/audio/a-ai')) return json(results.ai);
      return json({});
    }));
    return { instances, spoken };
  };
  beforeEach(() => { localStorage.clear(); });
  it('plays Real.m4a, then says Human with the score only once it has finished; then AI.mp3 and says AI', async () => {
    const { instances, spoken } = setup({ real: analysis(false, 0.003), ai: analysis(true, 0.97) });
    render(wrap(<DemoPlayer />)); fireEvent.click(screen.getByTestId('demo-play'));
    await waitFor(() => expect(instances.length).toBe(1)); expect(instances[0].src).toBe('/demo/real.m4a');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('demo-label-real')).toBeNull(); expect(spoken).toEqual([]);      // nothing announced while the clip is still playing
    instances[0].onended();
    await waitFor(() => expect(screen.getByTestId('demo-label-real')).toHaveTextContent('REAL — HUMAN VOICE'));
    expect(screen.getByTestId('demo-score-real')).toHaveTextContent('<1%');
    await waitFor(() => expect(instances.length).toBe(2)); expect(instances[1].src).toBe('/demo/ai.mp3');
    expect(spoken).toEqual(['Human.']); expect(screen.queryByTestId('demo-label-ai')).toBeNull();
    instances[1].onended();
    await waitFor(() => expect(screen.getByTestId('demo-label-ai')).toHaveTextContent('FAKE — AI VOICE'));
    expect(screen.getByTestId('demo-score-ai')).toHaveTextContent('97%');
    await waitFor(() => expect(spoken).toEqual(['Human.', 'AI.'])); expect(spoken.join(' ')).not.toMatch(/\d|percent|score|threshold/i);   // no scores read out
  });
  it('reports what the detector actually computed, even when that is not what the file is', async () => {
    const { instances } = setup({ real: analysis(true, 0.9), ai: analysis(false, 0.51) });
    render(wrap(<DemoPlayer />)); fireEvent.click(screen.getByTestId('demo-play'));
    await waitFor(() => expect(instances.length).toBe(1)); instances[0].onended();
    await waitFor(() => expect(screen.getByTestId('demo-label-real')).toHaveTextContent('FAKE — AI VOICE'));   // never forced to match an expectation
    await waitFor(() => expect(instances.length).toBe(2)); instances[1].onended();
    await waitFor(() => expect(screen.getByTestId('demo-label-ai')).toHaveTextContent('REAL — HUMAN VOICE')); expect(screen.getByTestId('demo-score-ai')).toHaveTextContent('51%');
  });
  it('says so plainly when a clip file is missing', async () => {
    const { instances } = setup({ real: analysis(false, 0.1), ai: analysis(true, 0.9) }, false);
    render(wrap(<DemoPlayer />)); fireEvent.click(screen.getByTestId('demo-play'));
    await waitFor(() => expect(instances.length).toBe(1)); instances[0].onended();
    await waitFor(() => expect(screen.getByTestId('demo-error-real')).toHaveTextContent(/Real\.m4a is missing/));
  });
  it('outcome() only reflects the computed verdict', () => {
    expect(outcome(analysis(true, 0.97))).toMatchObject({ kind: 'fake', word: 'AI.', score: 0.97 });
    expect(outcome(analysis(false, 0.01))).toMatchObject({ kind: 'real', word: 'Human.' });
    expect(outcome(analysis(null, null))).toMatchObject({ kind: 'unsure', word: "Can't tell." }); expect(outcome(null).kind).toBe('unsure');
  });
});
