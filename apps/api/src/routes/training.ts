import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { canWrite } from '../middleware/auth.js';
import { wrap } from '../lib/async.js';
import { HttpError, badRequest, conflict, notFound } from '../lib/errors.js';
import { parseWith } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { readHead, sniffAudio, toTrainingWav } from '../audio/media.js';
import { readWav } from '../audio/wav.js';

const LABELS = ['human', 'ai'] as const;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const FILE = /^[a-z0-9][a-z0-9._-]{0,80}\.wav$/;
const CONDITIONS = ['clean', 'speaker_mic', 'mp3_64k', 'aac_64k', 'opus_24k', 'resample_8k', 'noise_20db', 'noise_10db', 'reverb', 'phone_call'];
const MIN_CLIPS = 100, MIN_GROUPS = 3;
const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function trainingRouter(ctx: AppContext) {
  const { config } = ctx; const r = Router();
  const root = config.trainingDir; const tmp = path.join(config.uploadDir, '.incoming');
  fs.mkdirSync(tmp, { recursive: true });
  const upload = multer({ storage: multer.diskStorage({ destination: tmp, filename: (_q, _f, cb) => cb(null, crypto.randomUUID() + '.part') }), limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 6 },
    fileFilter: (_q, f, cb) => (/\.(wav|mp3|m4a|flac|ogg|opus|aac|aiff?|mp4|webm)$/i.test(f.originalname) ? cb(null, true) : cb(new HttpError(415, 'Unsupported audio file type', 'unsupported_media'))) });

  const safePath = (label: string, group: string, file: string) => {
    if (!(LABELS as readonly string[]).includes(label) || !SLUG.test(group) || !FILE.test(file)) throw badRequest('Invalid path');
    const p = path.resolve(root, label, group, file); if (!p.startsWith(path.resolve(root) + path.sep)) throw badRequest('Invalid path'); return p;
  };
  const seconds = (p: string) => { try { return Math.max(0, (fs.statSync(p).size - 44) / (22050 * 2)); } catch { return 0; } };

  const summary = () => {
    const out: any = { root, classes: {} };
    for (const label of LABELS) {
      const groups: any[] = []; let clips = 0, secs = 0; const recent: any[] = [];
      const base = path.join(root, label);
      if (fs.existsSync(base)) for (const g of fs.readdirSync(base).filter((n) => SLUG.test(n)).sort()) {
        const files = fs.readdirSync(path.join(base, g)).filter((f) => FILE.test(f)); let gs = 0;
        for (const f of files) { const fp = path.join(base, g, f); const st = fs.statSync(fp); const sec = seconds(fp); gs += sec; recent.push({ label, group: g, file: f, seconds: +sec.toFixed(1), at: st.mtimeMs }); }
        groups.push({ name: g, clips: files.length, seconds: Math.round(gs) }); clips += files.length; secs += gs;
      }
      out.classes[label] = { clips, seconds: Math.round(secs), groups, recent: recent.sort((a, b) => b.at - a.at).slice(0, 40) };
    }
    const checks = LABELS.flatMap((l) => [
      { label: `${l === 'ai' ? 'AI' : 'Human'} clips`, have: out.classes[l].clips, need: MIN_CLIPS, ok: out.classes[l].clips >= MIN_CLIPS },
      { label: `${l === 'ai' ? 'AI generators' : 'Human speakers / setups'}`, have: out.classes[l].groups.length, need: MIN_GROUPS, ok: out.classes[l].groups.length >= MIN_GROUPS },
    ]);
    out.readiness = { ready: checks.every((c) => c.ok), checks };
    return out;
  };

  r.get('/dataset', wrap((_req, res) => res.json(summary())));

  r.post('/dataset', canWrite, upload.single('media'), wrap(async (req, res) => {
    const f = req.file; if (!f) throw badRequest('Upload an audio file in the "media" field');
    const dest = { out: '' };
    try {
      const b = parseWith(z.object({ label: z.enum(LABELS), group: z.string().trim().min(1).max(60) }), req.body);
      const group = slug(b.group); if (!SLUG.test(group)) throw badRequest('Group name must contain letters or numbers');
      if (f.size === 0) throw badRequest('File is empty');
      if (!sniffAudio(readHead(f.path))) throw new HttpError(415, 'File content is not a recognised audio/video container', 'unsupported_media');
      const dir = path.join(root, b.label, group); fs.mkdirSync(dir, { recursive: true });
      const base = slug(path.basename(f.originalname).replace(/\.[^.]+$/, '')) || 'clip';
      dest.out = path.join(dir, `${base}-${crypto.randomBytes(3).toString('hex')}.wav`);
      await toTrainingWav(config, f.path, dest.out);
      const w = readWav(dest.out); const dur = w.samples.length / w.sampleRate; let pk = 0; for (let i = 0; i < w.samples.length; i += 7) pk = Math.max(pk, Math.abs(w.samples[i]));
      if (dur < 1.5) throw new HttpError(422, 'Clip is shorter than 1.5 seconds', 'too_short');
      if (pk < 0.002) throw new HttpError(422, 'Clip is silent — check the microphone or file', 'silent');
      audit(ctx.db, req, 'training.clip_added', 'training', path.basename(dest.out), { label: b.label, group, seconds: +dur.toFixed(1) });
      res.status(201).json({ label: b.label, group, file: path.basename(dest.out), seconds: +dur.toFixed(1) });
    } catch (e) { if (dest.out) fs.rmSync(dest.out, { force: true }); throw e; }
    finally { fs.rmSync(f.path, { force: true }); }
  }));

  r.get('/file/:label/:group/:file', wrap((req, res) => {
    const p = safePath(req.params.label, req.params.group, req.params.file); if (!fs.existsSync(p)) throw notFound('Clip not found');
    res.type('audio/wav').sendFile(p);
  }));

  r.delete('/file/:label/:group/:file', canWrite, wrap((req, res) => {
    const p = safePath(req.params.label, req.params.group, req.params.file); if (!fs.existsSync(p)) throw notFound('Clip not found');
    fs.rmSync(p); try { fs.rmdirSync(path.dirname(p)); } catch { /* group not empty */ }
    audit(ctx.db, req, 'training.clip_deleted', 'training', req.params.file, { label: req.params.label, group: req.params.group }); res.json({ ok: true });
  }));

  // ---- trained models: list, compare, activate (hot-swapped in the inference service)
  const modelsDir = path.join(config.ML_DIR, 'models'); const RUN = /^run-[a-z0-9-]{1,40}$/;
  const readJson = (f: string) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const activeName = async () => { const st = (await ctx.models.statuses())[0]; const m = st?.version.match(/\((run-[a-z0-9-]+)\)/); return { name: !st?.available ? 'unavailable' : m ? m[1] : 'original', version: st?.version ?? 'unknown', available: !!st?.available }; };   // never claim a model is active while the service is down
  const modelFile = (n: string) => ['model.keras', 'clf.npz'].map((f) => path.join(modelsDir, n, f)).find((f) => fs.existsSync(f)) ?? null;   // CNN weights, or Whisper-feature classifier
  r.get('/models', wrap(async (_req, res) => {
    const active = await activeName();
    const runs = fs.existsSync(modelsDir) ? fs.readdirSync(modelsDir).filter((n) => RUN.test(n) && modelFile(n) !== null).sort().reverse() : [];
    const items = runs.map((name) => { const rep = readJson(path.join(modelsDir, name, 'report.json')) ?? {}; return { name, kind: modelFile(name)?.endsWith('clf.npz') ? 'whisper' : 'cnn', cvAuc: rep.cv_auc ?? null, created: rep.created ?? null, active: active.name === name, fromScratch: !!rep.from_scratch, bandlimitHz: rep.bandlimit_hz ?? null, holdoutGroups: rep.holdout_groups ?? [], data: rep.data ? { human: rep.data.human?.clips, ai: rep.data.ai?.clips } : null, splitClips: rep.split_clips ?? null, bestValAuc: rep.best_val_window_auc ?? null, test: rep.test ?? null }; });
    res.json({ active, items: [{ name: 'original', created: null, active: active.name === 'original', original: true }, ...items] });
  }));
  r.post('/models/activate', canWrite, wrap(async (req, res) => {
    const b = parseWith(z.object({ name: z.string().regex(/^(original|run-[a-z0-9-]{1,40})$/) }), req.body);
    if (job.state === 'running') throw conflict('A training task is running; wait for it to finish');
    const file = path.join(modelsDir, 'active.json');
    if (b.name === 'original') fs.rmSync(file, { force: true });
    else { const mf = RUN.test(b.name) ? modelFile(b.name) : null; const m = mf ? path.resolve(mf) : ''; if (!m || !m.startsWith(path.resolve(modelsDir) + path.sep)) throw notFound('Model not found'); fs.mkdirSync(modelsDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ path: m })); }
    const swapped = (await Promise.all(ctx.models.adapters.map((a) => a.reloadModel?.() ?? Promise.resolve(false)))).every(Boolean);
    audit(ctx.db, req, 'training.model_activated', 'training', b.name, { hotSwapped: swapped });
    res.json({ active: await activeName(), hotSwapped: swapped, note: swapped ? undefined : 'Saved, but the model service did not confirm the switch. Restart it to apply.' });
  }));

  // ---- run evaluate / calibrate / finetune (fixed argv, allow-listed options; one job at a time)
  const job: { out?: string; task: string | null; state: 'idle' | 'running' | 'done' | 'failed'; log: string; startedAt?: string; finishedAt?: string; exitCode?: number | null; proc?: ChildProcess } = { task: null, state: 'idle', log: '' };
  const result = (task: string | null) => {
    try {
      if (task === 'calibrate') { const d = JSON.parse(fs.readFileSync(path.join(config.ML_DIR, 'calibration', 'current.json'), 'utf8')); return { validated: d.validated, reasons: d.reasons, created: d.created, method: d.calibrator?.method, split: d.split, conditions: d.conditions, test_raw: d.metrics?.test_raw, test_calibrated: d.metrics?.test_calibrated, groups: d.metrics?.groups, reliability: d.metrics?.reliability_calibrated, data: d.data }; }
      if (task === 'finetune') { const n = job.out ? path.basename(job.out) : null; const rep = n ? readJson(path.join(modelsDir, n, 'report.json')) : null; return rep ? { name: n, test: rep.test, bestValAuc: rep.best_val_window_auc, data: rep.data, holdoutGroups: rep.holdout_groups } : null; }
      if (task === 'evaluate') { const d = JSON.parse(fs.readFileSync(path.join(config.ML_DIR, 'reports', 'evaluate-latest.json'), 'utf8')); return { created: d.created, data: d.data, conditions: Object.fromEntries(Object.entries<any>(d.conditions).map(([k, v]) => [k, v.raw])), groups: Object.values<any>(d.conditions)[0]?.groups }; }
    } catch { /* no result yet */ }
    return null;
  };
  r.get('/run', wrap((_req, res) => res.json({ task: job.task, state: job.state, startedAt: job.startedAt, finishedAt: job.finishedAt, exitCode: job.exitCode, log: job.log.slice(-6000), result: job.state === 'done' ? result(job.task) : null })));
  r.post('/run', canWrite, wrap((req, res) => {
    const b = parseWith(z.object({ task: z.enum(['evaluate', 'calibrate', 'finetune']), epochs: z.number().int().min(5).max(60).default(30), holdoutGroups: z.array(z.string().regex(SLUG)).max(10).default([]), conditions: z.array(z.enum(CONDITIONS as [string, ...string[]])).min(1).max(6).default(['clean', 'speaker_mic', 'mp3_64k', 'noise_20db']), small: z.boolean().default(false) }), req.body);
    if (job.state === 'running') throw conflict('A training task is already running');
    const sum = summary(); if (!sum.classes.human.clips || !sum.classes.ai.clips) throw badRequest('Add at least one human and one AI clip first');
    const args = [path.join(config.ML_DIR, 'ml.sh'), b.task, '--data', root];
    if (b.task === 'finetune') {
      const groups = (l: string) => sum.classes[l].groups.length;
      if (groups('human') < 3 || groups('ai') < 3) throw badRequest('Fine-tuning needs at least 3 human groups and 3 AI groups (it splits by group so it can test on speakers/generators it never trained on)');
      const known = new Set([...sum.classes.human.groups, ...sum.classes.ai.groups].map((g: any) => g.name)); const bad = b.holdoutGroups.filter((g) => !known.has(g)); if (bad.length) throw badRequest(`Unknown group(s): ${bad.join(', ')}`);
      job.out = path.join(modelsDir, 'run-' + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '').replace(/^(\d{8})(\d{6})$/, '$1-$2'));
      args.push('--out', job.out, '--epochs', String(b.epochs), '--steps', '40', '--batch', '32', '--lr', '3e-4', '--patience', '10');
      if (b.holdoutGroups.length) args.push('--holdout-groups', b.holdoutGroups.join(','));
    } else args.push('--conditions', b.conditions.join(','));
    if (b.small && b.task === 'calibrate') args.push('--allow-file-split');       // smoke-test mode: result can never be "validated"
    Object.assign(job, { task: b.task, state: 'running', log: '', startedAt: new Date().toISOString(), finishedAt: undefined, exitCode: undefined });
    const p = spawn('bash', args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C' } }); job.proc = p;
    const add = (d: Buffer) => { job.log = (job.log + d.toString().replace(/\r/g, '\n')).slice(-20_000); };
    p.stdout.on('data', add); p.stderr.on('data', (d) => { const t = d.toString(); if (!/warning|^\s*$|tensorflow|oneDNN|cuda|WARNING: All log messages/i.test(t)) add(d); });
    p.on('error', (e) => { job.state = 'failed'; job.log += `\n${e.message}`; });
    p.on('close', async (code) => { job.exitCode = code; job.finishedAt = new Date().toISOString(); job.state = code === 0 ? 'done' : 'failed'; job.proc = undefined;
      if (code === 0 && b.task === 'calibrate') await Promise.all(ctx.models.adapters.map((a) => a.reload?.()));
      audit(ctx.db, null, `training.${b.task}_${job.state}`, 'training', undefined, { conditions: b.conditions, exitCode: code }, { id: req.user!.id, email: req.user!.email, org: req.user!.organisationId }); });
    audit(ctx.db, req, `training.${b.task}_started`, 'training', undefined, { conditions: b.conditions, small: b.small, epochs: b.epochs, holdout: b.holdoutGroups });
    res.status(202).json({ started: true });
  }));
  r.post('/run/cancel', canWrite, wrap((_req, res) => { job.proc?.kill('SIGTERM'); res.json({ cancelled: !!job.proc }); }));
  return r;
}
