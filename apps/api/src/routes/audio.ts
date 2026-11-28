import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { canWrite } from '../middleware/auth.js';
import { wrap } from '../lib/async.js';
import { HttpError, badRequest, notFound } from '../lib/errors.js';
import { parseWith } from '../lib/validate.js';
import { j, parse, uid } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { initialStages, runAnalysis } from '../audio/pipeline.js';
import { registerUpload } from '../audio/ingest.js';

export function audioRouter(ctx: AppContext) {
  const { db, config } = ctx;
  const r = Router();
  const tmpDir = path.join(config.uploadDir, '.incoming');
  fs.mkdirSync(tmpDir, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({ destination: tmpDir, filename: (_q, _f, cb) => cb(null, crypto.randomUUID() + '.part') }), // never trust client filenames on disk
    limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
    fileFilter: (_q, f, cb) => (/\.(mp4|m4a|wav|mp3|flac|ogg|amr|3gp)$/i.test(f.originalname) && /^(video\/(mp4|3gpp)|audio\/.+|application\/octet-stream)$/.test(f.mimetype) ? cb(null, true) : cb(new HttpError(415, 'Unsupported file type — use MP4, M4A, WAV, MP3, FLAC, OGG or AMR', 'unsupported_media'))),
  });

  r.post('/', canWrite, upload.single('media'), wrap(async (req, res) => {
    const f = req.file;
    if (!f) throw badRequest('Upload an MP4 or WAV file in the "media" field');
    try {
      const body = parseWith(z.object({ investigationId: z.string().uuid().optional() }), req.body ?? {});
      const out = await registerUpload(ctx, { tmpPath: f.path, size: f.size, mime: f.mimetype, originalName: f.originalname, userId: req.user!.id, userEmail: req.user!.email, orgId: req.user!.organisationId, investigationId: body.investigationId, req });
      res.status(202).json(out);
    } catch (e) { fs.rmSync(f.path, { force: true }); throw e; }
  }));

  const row = (a: any) => ({
    id: a.id, status: a.status, verdict: a.verdict, isAi: a.is_ai === null || a.is_ai === undefined ? null : !!a.is_ai, aiScore: a.ai_score ?? null, editFlagScore: a.edit_flag ?? null, riskScore: a.risk_score, modelScore: a.model_score, modelReliability: a.model_reliability,
    durationMs: a.duration_ms, createdAt: a.created_at, finishedAt: a.finished_at, isDemo: !!a.is_demo,
    file: { id: a.audio_file_id, name: a.original_name, sizeBytes: a.size_bytes, investigationId: a.investigation_id },
  });

  r.get('/', wrap((req, res) => {
    const rows = db.prepare(`SELECT a.*, json_extract(a.result,'$.classification.isAi') AS is_ai, json_extract(a.result,'$.classification.aiScore') AS ai_score, json_extract(a.result,'$.classification.editFlagScore') AS edit_flag, f.original_name, f.size_bytes, f.investigation_id FROM audio_analyses a JOIN audio_files f ON f.id=a.audio_file_id
      WHERE f.organisation_id=? ORDER BY a.created_at DESC LIMIT 200`).all(req.user!.organisationId);
    res.json({ items: rows.map(row) });
  }));

  const load = (req: any) => {
    const a = db.prepare(`SELECT a.*, f.original_name, f.size_bytes, f.investigation_id, f.sha256, f.media_info, f.uploaded_by, f.id AS file_id FROM audio_analyses a JOIN audio_files f ON f.id=a.audio_file_id
      WHERE a.id=? AND f.organisation_id=?`).get(req.params.id, req.user!.organisationId) as any;
    if (!a) throw notFound('Analysis not found');
    return a;
  };

  r.get('/:id', wrap((req, res) => {
    const a = load(req);
    const models = db.prepare('SELECT model_id,model_name,model_version,available,calibrated,output,error FROM audio_model_outputs WHERE analysis_id=?').all(a.id)
      .map((m: any) => ({ id: m.model_id, name: m.model_name, version: m.model_version, available: !!m.available, calibrated: !!m.calibrated, output: parse(m.output), error: m.error }));
    const report = db.prepare("SELECT id FROM reports WHERE kind='audio_forensic' AND source_id=? ORDER BY created_at DESC LIMIT 1").get(a.id) as any;
    const audit = (db.prepare('SELECT ts,action,actor_email,detail FROM audit_events WHERE entity_id IN (?,?) ORDER BY id').all(a.id, a.file_id) as any[]).map((e) => ({ ts: e.ts, action: e.action, actor: e.actor_email ?? 'system', detail: parse(e.detail) }));
    res.json({ ...row(a), audit, sha256: a.sha256, media: parse(a.media_info), stages: parse(a.stages, []), error: a.error, result: parse(a.result), models, reportId: report?.id ?? null, hasAudio: fs.existsSync(path.join(config.audioDir, `${a.file_id}.wav`)) });
  }));

  // Extracted audio (WAV) for in-browser playback. The original upload is never served.
  r.get('/:id/audio', wrap((req, res) => {
    const a = load(req);
    const p = path.join(config.audioDir, `${a.file_id}.wav`);
    if (!fs.existsSync(p)) throw notFound('Extracted audio not available');
    res.type('audio/wav').set('Cache-Control', 'private, max-age=3600').sendFile(p);
  }));

  r.post('/:id/rerun', canWrite, wrap((req, res) => {
    const a = load(req);
    if (['queued', 'running'].includes(a.status)) throw new HttpError(409, 'Analysis already in progress');
    const id = uid();
    db.prepare("INSERT INTO audio_analyses (id,audio_file_id,status,stages) VALUES (?,?,'queued',?)").run(id, a.file_id, j(initialStages()));
    audit(db, req, 'audio.rerun', 'audio_analysis', id, { from: a.id });
    setImmediate(() => { void runAnalysis(ctx, id); });
    res.status(202).json({ analysisId: id });
  }));
  return r;
}
