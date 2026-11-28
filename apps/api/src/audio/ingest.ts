import fs from 'node:fs';
import path from 'node:path';
import type { AppContext } from '../context.js';
import { j, uid } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { HttpError, badRequest } from '../lib/errors.js';
import { probe, readHead, sha256File, sniffContainer } from './media.js';
import { initialStages, runAnalysis } from './pipeline.js';

/** Validates an untrusted MP4 at `tmpPath`, moves it into managed storage and queues analysis. Caller cleans `tmpPath` on throw. */
export async function registerUpload(ctx: AppContext, o: { tmpPath: string; size: number; mime: string; originalName: string; userId: string; userEmail: string; orgId: string; investigationId?: string; isDemo?: boolean; req?: any }) {
  const { db, config } = ctx;
  if (o.size === 0) throw badRequest('File is empty');
  const container = sniffContainer(readHead(o.tmpPath));
  if (!container) throw new HttpError(415, 'File content is not a supported audio/video container (MP4, M4A, WAV, MP3, FLAC, OGG, AMR)', 'unsupported_media');
  const info = Object.assign(await probe(config, o.tmpPath, container), { sniffed: container });
  if (!info.audio) throw new HttpError(422, 'MP4 contains no audio stream', 'no_audio');
  if (!(info.durationSec > 1)) throw new HttpError(422, 'Audio is shorter than 1 second', 'too_short');
  if (o.investigationId && !db.prepare('SELECT 1 FROM investigations WHERE id=? AND organisation_id=?').get(o.investigationId, o.orgId)) throw new HttpError(404, 'Investigation not found', 'not_found');
  const sha = await sha256File(o.tmpPath);
  const fileId = uid(), stored = `${fileId}.${container === 'mov' ? 'mp4' : container}`;
  fs.mkdirSync(config.uploadDir, { recursive: true });
  fs.renameSync(o.tmpPath, path.join(config.uploadDir, stored));
  fs.chmodSync(path.join(config.uploadDir, stored), 0o600);
  const original = path.basename(o.originalName).replace(/[^\w.\- ()[\]]/g, '_').slice(0, 120);
  db.prepare('INSERT INTO audio_files (id,organisation_id,investigation_id,original_name,stored_name,sha256,size_bytes,declared_mime,media_info,uploaded_by,is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(fileId, o.orgId, o.investigationId ?? null, original, stored, sha, o.size, o.mime, j(info), o.userId, o.isDemo ? 1 : 0);
  const analysisId = uid();
  db.prepare("INSERT INTO audio_analyses (id,audio_file_id,status,stages,is_demo) VALUES (?,?,'queued',?,?)").run(analysisId, fileId, j(initialStages()), o.isDemo ? 1 : 0);
  if (o.investigationId) db.prepare('INSERT OR IGNORE INTO investigation_links (id,investigation_id,kind,ref_id) VALUES (?,?,?,?)').run(uid(), o.investigationId, 'audio_analysis', analysisId);
  audit(db, o.req ?? null, 'audio.uploaded', 'audio_file', fileId, { name: original, sha256: sha, size: o.size }, { id: o.userId, email: o.userEmail, org: o.orgId });
  setImmediate(() => { void runAnalysis(ctx, analysisId); });
  return { fileId, analysisId };
}
