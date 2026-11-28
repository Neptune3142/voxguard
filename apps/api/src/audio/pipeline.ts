import fs from 'node:fs';
import path from 'node:path';
import type { AppContext } from '../context.js';
import { j, parse, uid } from '../db/index.js';
import { extractAudio } from './media.js';
import { readWav } from './wav.js';
import { extractFeatures } from './features.js';
import { classify, type ModelOutcome } from './classify.js';
import { getThresholds } from './thresholds.js';
import { audit, notify } from '../lib/audit.js';
import { logger } from '../lib/logger.js';
import { generateReport } from '../reports/generate.js';

export const STAGES = [
  { key: 'ingestion', label: 'Media ingestion & validation' },
  { key: 'extraction', label: 'Audio extraction (FFmpeg)' },
  { key: 'preparation', label: 'Normalisation & preparation' },
  { key: 'features', label: 'Forensic feature analysis' },
  { key: 'model', label: 'Pretrained model inference' },
  { key: 'classification', label: 'Multi-signal classification' },
  { key: 'report', label: 'Report generation' },
] as const;

type StageState = { key: string; label: string; status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped'; ms?: number; note?: string };
export const initialStages = (): StageState[] => STAGES.map((s) => ({ ...s, status: 'pending' as const }));

export async function runAnalysis(ctx: AppContext, analysisId: string) {
  const { db, config } = ctx;
  const t0 = Date.now();
  const a = db.prepare('SELECT * FROM audio_analyses WHERE id=?').get(analysisId) as any;
  const file = db.prepare('SELECT * FROM audio_files WHERE id=?').get(a.audio_file_id) as any;
  const stages = initialStages();
  const save = () => db.prepare('UPDATE audio_analyses SET stages=? WHERE id=?').run(j(stages), analysisId);
  const step = async <T>(key: string, fn: () => Promise<T> | T, onFail?: (e: Error) => T | Promise<T>): Promise<T> => {
    const s = stages.find((x) => x.key === key)!; const t = Date.now();
    s.status = 'running'; save();
    try { const r = await fn(); s.status = 'completed'; s.ms = Date.now() - t; save(); return r; }
    catch (e: any) {
      s.ms = Date.now() - t; s.note = String(e.message).slice(0, 300);
      if (onFail) { s.status = 'skipped'; save(); return await onFail(e); }
      s.status = 'failed'; save(); throw e;
    }
  };
  db.prepare("UPDATE audio_analyses SET status='running' WHERE id=?").run(analysisId);
  const wavPath = path.join(config.audioDir, `${file.id}.wav`);
  try {
    await step('ingestion', () => {
      const p = path.join(config.uploadDir, file.stored_name);
      if (!fs.existsSync(p)) throw new Error('Stored upload missing');
      const info = parse<any>(file.media_info);
      if (!info?.audio) throw new Error('No audio stream in file');
    });
    const inputPath = path.join(config.uploadDir, file.stored_name);
    await step('extraction', async () => { fs.mkdirSync(config.audioDir, { recursive: true }); await extractAudio(config, inputPath, wavPath, config.MAX_ANALYSIS_SECONDS, undefined, parse<any>(file.media_info)?.sniffed ?? 'mov'); });
    const wav = await step('preparation', () => {
      const w = readWav(wavPath);
      let pk = 0; for (let i = 0; i < w.samples.length; i++) pk = Math.max(pk, Math.abs(w.samples[i]));
      if (pk > 0) { const g = 0.89 / pk; for (let i = 0; i < w.samples.length; i++) w.samples[i] *= g; } // peak-normalise to ≈ -1 dBFS
      return w;
    });
    const info = parse<any>(file.media_info);
    const features = await step('features', () => ({ ...extractFeatures(wav.samples, wav.sampleRate, config.MAX_ANALYSIS_SECONDS), durationSecFull: info.durationSec }));
    if (info.durationSec && info.durationSec > features.analysedSec) features.durationSec = +info.durationSec.toFixed(2);

    const adapter = ctx.models.adapters[0];
    const outcome: ModelOutcome = await step<ModelOutcome>('model', async () => {
      const status = await adapter.status();
      if (!status.available) throw Object.assign(new Error(status.error ?? 'model unavailable'), { status });
      return { status, prediction: await adapter.predict(wavPath) } satisfies ModelOutcome;
    }, async (e: any) => ({ status: e.status ?? (await adapter.status()), error: e.message }));

    const cls = await step('classification', () => classify(features, outcome, getThresholds(db)));
    const result = { features, classification: cls };
    const ins = db.prepare('INSERT INTO audio_model_outputs (id,analysis_id,model_id,model_name,model_version,available,calibrated,output,error) VALUES (?,?,?,?,?,?,?,?,?)');
    ins.run(uid(), analysisId, outcome.status.id, outcome.status.name, outcome.status.version, outcome.prediction ? 1 : 0, outcome.status.calibrated ? 1 : 0, j(outcome.prediction ?? null), outcome.error ?? null);

    db.prepare("UPDATE audio_analyses SET status='completed', verdict=?, risk_score=?, model_score=?, model_reliability=?, result=?, duration_ms=?, finished_at=datetime('now') WHERE id=?")
      .run(cls.verdict, cls.riskScore, cls.modelScore, cls.modelReliability.level, j(result), Date.now() - t0, analysisId);
    await step('report', () => { generateReport(ctx, 'audio_forensic', analysisId, null); });
    const dur = Date.now() - t0;
    db.prepare('UPDATE audio_analyses SET duration_ms=? WHERE id=?').run(dur, analysisId);
    audit(db, null, 'audio.analysis_completed', 'audio_analysis', analysisId, { verdict: cls.verdict, risk: cls.riskScore, ms: dur }, { org: file.organisation_id });
    if (cls.riskScore >= 60) notify(db, file.organisation_id, 'warning', `Elevated audio risk: ${file.original_name}`, cls.summary, `/audio/${analysisId}`);
  } catch (e: any) {
    logger.error({ err: e, analysisId }, 'audio analysis failed');
    db.prepare("UPDATE audio_analyses SET status='failed', error=?, duration_ms=?, finished_at=datetime('now') WHERE id=?").run(String(e.message).slice(0, 500), Date.now() - t0, analysisId);
    audit(db, null, 'audio.analysis_failed', 'audio_analysis', analysisId, { error: e.message }, { org: file.organisation_id });
  }
}
