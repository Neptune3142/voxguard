import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { login, makeApp, makeWav } from './helpers.js';
import { run } from '../src/lib/proc.js';
import { ffmpegBin } from '../src/audio/media.js';
import { loadConfig } from '../src/config.js';
import { classify } from '../src/audio/classify.js';
import { extractFeatures } from '../src/audio/features.js';

let t: Awaited<ReturnType<typeof makeApp>>, s: Awaited<ReturnType<typeof login>>, wav: string, mp3: string, silent: string, short: string;
beforeAll(async () => {
  const mlDir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR ?? '/tmp'), 'ion-ml-'));
  t = await makeApp({ ML_DIR: mlDir }); s = await login(t.app);
  wav = await makeWav(t.dir, 4, 'voice.wav');
  const ff = ffmpegBin(loadConfig({} as any));
  mp3 = path.join(t.dir, 'ai.mp3'); await run(ff, ['-nostdin', '-v', 'error', '-y', '-i', wav, '-c:a', 'libmp3lame', mp3]);
  silent = path.join(t.dir, 'silent.wav'); await run(ff, ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', '3', silent]);
  short = await makeWav(t.dir, 0.5, 'short.wav');
});
const add = (file: string | Buffer, label: string, group: string, name = 'clip.wav', agent = s) => agent.agent.post('/api/training/dataset').set('x-csrf-token', agent.csrf).field('label', label).field('group', group).attach('media', file, name);

describe('training data collection', () => {
  it('starts empty and not ready', async () => {
    const d = (await s.get('/api/training/dataset')).body; expect(d.classes.human.clips).toBe(0); expect(d.readiness.ready).toBe(false); expect(d.readiness.checks).toHaveLength(4);
  });
  it('stores a microphone recording as a normalised WAV under data/human/<group>/', async () => {
    const r = await add(wav, 'human', 'Me - Laptop Mic!', 'recording.wav');
    expect(r.status, JSON.stringify(r.body)).toBe(201); expect(r.body.group).toBe('me-laptop-mic'); expect(r.body.seconds).toBeGreaterThan(3.5);
    const p = path.join(t.ctx.config.trainingDir, 'human', 'me-laptop-mic', r.body.file); expect(fs.existsSync(p)).toBe(true);
    expect(fs.readFileSync(p).subarray(0, 4).toString()).toBe('RIFF');
  });
  it('accepts other audio formats (mp3) for AI speech and converts them', async () => {
    const r = await add(mp3, 'ai', 'ElevenLabs', 'Rachel voice.mp3'); expect(r.status, JSON.stringify(r.body)).toBe(201); expect(r.body.file).toMatch(/^rachel-voice-[0-9a-f]{6}\.wav$/);
  });
  it('rejects silent, too-short, empty, fake and wrongly-labelled input without leaving files behind', async () => {
    expect((await add(silent, 'human', 'x')).status).toBe(422);
    expect((await add(short, 'human', 'x')).status).toBe(422);
    expect((await add(Buffer.alloc(0), 'human', 'x')).status).toBe(400);
    expect((await add(Buffer.from('this is not audio at all, just text'.repeat(5)), 'human', 'x', 'fake.wav')).status).toBe(415);
    expect((await add(wav, 'robot', 'x')).status).toBe(400);
    expect((await add(wav, 'human', '***')).status).toBe(400);
    expect((await add(Buffer.from('x'), 'human', 'x', 'notes.txt')).status).toBe(415);
    const d = (await s.get('/api/training/dataset')).body; expect(d.classes.human.clips).toBe(1); expect(d.classes.ai.clips).toBe(1);
    expect(fs.readdirSync(path.join(t.ctx.config.uploadDir, '.incoming'))).toEqual([]);
  });
  it('group names are sanitised so they cannot escape the dataset folder', async () => {
    const r = await add(wav, 'ai', '../../../etc/evil', 'a.wav'); expect(r.status).toBe(201); expect(r.body.group).toBe('etc-evil');
    expect(fs.existsSync(path.join(t.ctx.config.trainingDir, 'ai', 'etc-evil', r.body.file))).toBe(true);
  });
  it('serves clips for playback and blocks path traversal / bad names', async () => {
    const d = (await s.get('/api/training/dataset')).body; const c = d.classes.human.recent[0];
    const ok = await s.get(`/api/training/file/human/${c.group}/${c.file}`); expect(ok.status).toBe(200); expect(ok.headers['content-type']).toMatch(/wav/);
    for (const u of ['/api/training/file/human/..%2f..%2fetc/passwd.wav', '/api/training/file/secret/x/a.wav', '/api/training/file/human/x/..%2fa.wav', '/api/training/file/human/me-laptop-mic/not-a-wav.txt']) expect([400, 404], u).toContain((await s.get(u)).status);
  });
  it('reports readiness against the minimums needed for validation', async () => {
    const d = (await s.get('/api/training/dataset')).body; expect(d.readiness.ready).toBe(false);
    expect(d.readiness.checks.find((c: any) => c.label === 'AI clips')).toMatchObject({ have: 2, need: 100, ok: false });
  });
  it('delete removes the clip and its empty group; viewers cannot add or delete', async () => {
    const d = (await s.get('/api/training/dataset')).body; const c = d.classes.ai.recent.find((x: any) => x.group === 'etc-evil');
    const v = await login(t.app, 'viewer@test.io'); expect((await v.agent.post('/api/training/dataset').set('x-csrf-token', v.csrf).field('label', 'human').field('group', 'v')).status).toBe(403);   // rejected before any upload body is read
    expect((await v.agent.delete(`/api/training/file/ai/${c.group}/${c.file}`).set('x-csrf-token', v.csrf)).status).toBe(403);
    expect((await s.agent.delete(`/api/training/file/ai/${c.group}/${c.file}`).set('x-csrf-token', s.csrf)).status).toBe(200);
    expect(fs.existsSync(path.join(t.ctx.config.trainingDir, 'ai', 'etc-evil'))).toBe(false);
    expect((await s.agent.delete(`/api/training/file/ai/${c.group}/${c.file}`).set('x-csrf-token', s.csrf)).status).toBe(404);
  });
  it('run endpoint validates tasks/conditions and requires both classes', async () => {
    expect((await s.post('/api/training/run', { task: 'finetune' })).status).toBe(400);
    expect((await s.post('/api/training/run', { task: 'evaluate', conditions: ['rm -rf /'] })).status).toBe(400);
    const x = await makeApp({ ML_DIR: fs.mkdtempSync(path.join(fs.realpathSync('/tmp'), 'ion-ml2-')) }); const sx = await login(x.app);
    const r = await sx.post('/api/training/run', { task: 'evaluate' }); expect(r.status).toBe(400); expect(r.body.error).toMatch(/at least one human and one AI/);
    expect((await sx.get('/api/training/run')).body.state).toBe('idle');
  });
});

describe('calibrated probabilities flow into the classifier', () => {
  const f = extractFeatures(new Float32Array(22050 * 8).map((_, i) => Math.sin(i / 9) * (0.5 + 0.5 * Math.sin(i / 4000))), 22050, 300);
  const status = (calibrated: boolean) => ({ id: 'm', name: 'M', version: '1', available: true, calibrated, calibration: calibrated ? { method: 'platt', validated: true, applied: true, n_test: 120, test_auc: 0.97 } : null, error: null, notes: '' });
  const pred = { windows: 4, pAiMean: 0.99, pAiMax: 1, pAiMedian: 0.99, inferenceMs: 1, segments: [] };
  it('exposes a probability only when calibration is active, and uses it for the verdict', () => {
    const cal = classify(f, { status: status(true), prediction: { ...pred, pAiMeanCalibrated: 0.31 } });
    expect(cal.aiProbability).toBe(0.31); expect(cal.modelScore).toBe(0.99); expect(cal.verdict).not.toBe('potential_ai_generated');   // raw 99% overruled by calibrated 31%
    expect(cal.modelReliability.factors.join(' ')).toMatch(/Calibrated on held-out/); expect(cal.modelReliability.level).not.toBe('high');
    const raw = classify(f, { status: status(false), prediction: { ...pred, pAiMeanCalibrated: null } });
    expect(raw.aiProbability).toBeNull(); expect(raw.verdict).toBe('potential_ai_generated');
    expect(classify(f, { status: status(false), prediction: { ...pred, pAiMeanCalibrated: 0.2 } }).aiProbability).toBeNull();   // ignores stray calibrated value when not calibrated
  });
});

describe('verdict thresholds', () => {
  const f2 = extractFeatures(new Float32Array(22050 * 8).map((_, i) => Math.sin(i / 9) * (0.5 + 0.5 * Math.sin(i / 4000))), 22050, 300);
  const st = { id: 'm', name: 'M', version: '1', available: true, calibrated: false, calibration: null, error: null, notes: '' };
  const clean = { ...f2, heuristicScore: 0.1, splice: [] as any[] };   // features with no forensic red flags
  const at = (score: number, th?: any) => classify(clean, { status: st, prediction: { windows: 4, pAiMean: score, pAiMax: score, pAiMedian: score, inferenceMs: 1, segments: [] } }, th);
  it('labels AI-generated exactly at/above the AI threshold and records the thresholds used', () => {
    expect(at(0.6).verdict).toBe('potential_ai_generated'); expect(at(0.6).verdictLabel).toBe('AI-generated');
    expect(at(0.59).verdict).not.toBe('potential_ai_generated');
    expect(at(0.7, { aiThreshold: 0.75, humanThreshold: 0.25 }).verdict).not.toBe('potential_ai_generated');
    expect(at(0.8, { aiThreshold: 0.75, humanThreshold: 0.25 }).verdict).toBe('potential_ai_generated');
    const c = at(0.9, { aiThreshold: 0.7, humanThreshold: 0.2 }); expect(c).toMatchObject({ aiThreshold: 0.7, humanThreshold: 0.2, aiScore: 0.9 });
  });
  it('isAi is a single yes/no cut at the AI threshold; borderline flags close calls', () => {
    for (const [score, isAi, border] of [[0.95, true, false], [0.6, true, true], [0.59, false, true], [0.7, true, false], [0.51, false, true], [0.5, false, false], [0.49, false, false], [0.05, false, false]] as const) {
      const c = at(score); expect([score, c.isAi, c.borderline]).toEqual([score, isAi, border]);
    }
    expect(at(0.7, { aiThreshold: 0.75, humanThreshold: 0.25 })).toMatchObject({ isAi: false, borderline: true });
    expect(at(0.45, { aiThreshold: 0.9, humanThreshold: 0.25 }).isAi).toBe(false);
    const none = classify(clean, { status: { ...st, available: false }, error: 'down' }); expect(none.isAi).toBeNull(); expect(none.borderline).toBe(false);   // no model → no invented answer
  });
  it('human label only at or below the human threshold and never certifies authenticity', () => {
    expect(at(0.2).verdictLabel).toBe('Likely human (not proven)'); expect(at(0.4).verdict).toBe('inconclusive'); expect(at(0.4).summary).toMatch(/between the 25% human and 60% AI thresholds/);
  });
  it('settings endpoint validates ranges, requires human < AI, persists, and is used by new analyses', async () => {
    const x = await makeApp(); const sx = await login(x.app);
    expect((await sx.get('/api/settings')).body.thresholds).toEqual({ aiThreshold: 0.6, humanThreshold: 0.25 });
    expect((await sx.post('/api/settings/thresholds', { aiThreshold: 0.3, humanThreshold: 0.1 })).status).toBe(400);
    expect((await sx.post('/api/settings/thresholds', { aiThreshold: 0.9, humanThreshold: 0.9 })).status).toBe(400);
    expect((await sx.post('/api/settings/thresholds', { aiThreshold: 0.7, humanThreshold: 0.7 })).status).toBe(400);
    expect((await sx.post('/api/settings/thresholds', { aiThreshold: 0.85, humanThreshold: 0.2 })).body).toEqual({ aiThreshold: 0.85, humanThreshold: 0.2 });
    expect((await sx.get('/api/settings')).body.thresholds.aiThreshold).toBe(0.85);
    const v = await login(x.app, 'viewer@test.io'); expect((await v.post('/api/settings/thresholds', { aiThreshold: 0.7, humanThreshold: 0.2 })).status).toBe(403);
    const mp4 = await (await import('./helpers.js')).makeMp4(x.dir); const up = await sx.agent.post('/api/audio').set('x-csrf-token', sx.csrf).attach('media', mp4, 'a.mp4');
    const a: any = await (await import('./helpers.js')).waitFor(async () => { const g = await sx.get(`/api/audio/${up.body.analysisId}`); return g.body.status === 'completed' ? g.body : null; });
    expect(a.result.classification).toMatchObject({ aiThreshold: 0.85, humanThreshold: 0.2 });          // FakeModel scores 0.95 → above 0.85
    expect(a.result.classification.verdict).toBe('potential_ai_generated');
  });
});

describe('trained models: list, compare, activate; fine-tune job validation', () => {
  let x: Awaited<ReturnType<typeof makeApp>>, sx: Awaited<ReturnType<typeof login>>, ml: string;
  beforeAll(async () => {
    ml = fs.mkdtempSync(path.join(fs.realpathSync('/tmp'), 'ion-ml3-')); fs.mkdirSync(path.join(ml, 'models', 'run-20261128-120000'), { recursive: true });
    fs.writeFileSync(path.join(ml, 'models', 'run-20261128-120000', 'model.keras'), 'x');
    fs.writeFileSync(path.join(ml, 'models', 'run-20261128-120000', 'report.json'), JSON.stringify({ created: '2026-11-28T12:00:00Z', bandlimit_hz: 7500, holdout_groups: ['me'], best_val_window_auc: 0.86, data: { human: { clips: 166 }, ai: { clips: 159 } }, test: { clean: { base: { auc: 0.74, eer: 0.26, fpr_at_tpr95: 0.77 }, finetuned: { auc: 0.9, eer: 0.19, fpr_at_tpr95: 0.43 } } } }));
    x = await makeApp({ ML_DIR: ml }); sx = await login(x.app);
  });
  it('lists the original model plus trained runs with their held-out comparison', async () => {
    const d = (await sx.get('/api/training/models')).body; expect(d.active.name).toBe('original');   // FakeModel reports available + no run tag → original expect(d.items.map((i: any) => i.name)).toEqual(['original', 'run-20261128-120000']);
    const run = d.items[1]; expect(run).toMatchObject({ bandlimitHz: 7500, holdoutGroups: ['me'], bestValAuc: 0.86, data: { human: 166, ai: 159 } }); expect(run.test.clean.finetuned.auc).toBe(0.9);
  });
  it('activate writes the pointer (and reports honestly when the service cannot confirm the swap); original resets it', async () => {
    const r = await sx.post('/api/training/models/activate', { name: 'run-20261128-120000' }); expect(r.status).toBe(200); expect(r.body.hotSwapped).toBe(false); expect(r.body.note).toMatch(/Restart/);
    const f = path.join(ml, 'models', 'active.json'); expect(JSON.parse(fs.readFileSync(f, 'utf8')).path).toBe(path.join(ml, 'models', 'run-20261128-120000', 'model.keras'));
    expect((await sx.post('/api/training/models/activate', { name: 'original' })).status).toBe(200); expect(fs.existsSync(f)).toBe(false);
  });
  it('rejects traversal, unknown models and bad names; viewers cannot activate', async () => {
    for (const name of ['../../etc', 'run-../x', 'run-', 'RUN-1', '', 'run-nope-nothing']) expect([400, 404], name).toContain((await sx.post('/api/training/models/activate', { name })).status);
    expect((await sx.post('/api/training/models/activate', { name: 'run-nope-nothing' })).status).toBe(404);
    const v = await login(x.app, 'viewer@test.io'); expect((await v.post('/api/training/models/activate', { name: 'original' })).status).toBe(403);
  });
  it('fine-tune job validates epochs, groups and dataset size before anything runs', async () => {
    expect((await sx.post('/api/training/run', { task: 'finetune', epochs: 2 })).status).toBe(400);
    expect((await sx.post('/api/training/run', { task: 'finetune', epochs: 500 })).status).toBe(400);
    expect((await sx.post('/api/training/run', { task: 'finetune', holdoutGroups: ['../x'] })).status).toBe(400);
    const r = await sx.post('/api/training/run', { task: 'finetune' }); expect(r.status).toBe(400); expect(r.body.error).toMatch(/at least one human and one AI|at least 3/);
    const wav = await makeWav(x.dir, 4); const add = (label: string, g: string) => sx.agent.post('/api/training/dataset').set('x-csrf-token', sx.csrf).field('label', label).field('group', g).attach('media', wav, 'c.wav');
    await add('human', 'h1'); await add('ai', 'a1');
    const few = await sx.post('/api/training/run', { task: 'finetune' }); expect(few.status).toBe(400); expect(few.body.error).toMatch(/at least 3 human groups and 3 AI groups/);
    await add('human', 'h2'); await add('human', 'h3'); await add('ai', 'a2'); await add('ai', 'a3');
    const bad = await sx.post('/api/training/run', { task: 'finetune', holdoutGroups: ['ghost'] }); expect(bad.status).toBe(400); expect(bad.body.error).toMatch(/Unknown group/);
  });
});
