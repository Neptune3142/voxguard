import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { canWrite } from '../middleware/auth.js';
import { wrap } from '../lib/async.js';
import { notFound } from '../lib/errors.js';
import { parseWith } from '../lib/validate.js';
import { parse, uid } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { generateReport } from '../reports/generate.js';

export function investigationsRouter(ctx: AppContext) {
  const { db } = ctx; const r = Router();
  const get = (req: any) => {
    const i = db.prepare('SELECT i.*, u.name AS owner FROM investigations i JOIN users u ON u.id=i.created_by WHERE i.id=? AND i.organisation_id=?').get(req.params.id, req.user!.organisationId) as any;
    if (!i) throw notFound('Investigation not found'); return i;
  };
  const brief = (i: any) => ({ id: i.id, title: i.title, description: i.description, status: i.status, owner: i.owner, createdAt: i.created_at, updatedAt: i.updated_at, isDemo: !!i.is_demo });

  r.get('/', wrap((req, res) => {
    const rows = db.prepare(`SELECT i.*, u.name AS owner,
      (SELECT COUNT(*) FROM investigation_links l WHERE l.investigation_id=i.id AND l.kind='audio_analysis') AS audio_n,
      (SELECT COUNT(*) FROM investigation_links l WHERE l.investigation_id=i.id AND l.kind='assessment') AS cyber_n
      FROM investigations i JOIN users u ON u.id=i.created_by WHERE i.organisation_id=? ORDER BY i.updated_at DESC LIMIT 200`).all(req.user!.organisationId) as any[];
    res.json({ items: rows.map((i) => ({ ...brief(i), audioCount: i.audio_n, cyberCount: i.cyber_n })) });
  }));

  r.post('/', canWrite, wrap((req, res) => {
    const b = parseWith(z.object({ title: z.string().trim().min(3).max(160), description: z.string().max(4000).default('') }), req.body);
    const id = uid();
    db.prepare('INSERT INTO investigations (id,organisation_id,title,description,created_by) VALUES (?,?,?,?,?)').run(id, req.user!.organisationId, b.title, b.description, req.user!.id);
    audit(db, req, 'investigation.created', 'investigation', id, { title: b.title });
    res.status(201).json({ id });
  }));

  r.get('/:id', wrap((req, res) => {
    const i = get(req);
    const links = db.prepare('SELECT * FROM investigation_links WHERE investigation_id=?').all(i.id) as any[];
    const audio = links.filter((l) => l.kind === 'audio_analysis').map((l) => db.prepare(`SELECT a.id,a.status,a.verdict,a.risk_score,a.model_reliability,a.created_at,json_extract(a.result,'$.classification.isAi') AS is_ai,f.original_name FROM audio_analyses a JOIN audio_files f ON f.id=a.audio_file_id WHERE a.id=?`).get(l.ref_id)).filter(Boolean);
    const cyber = links.filter((l) => l.kind === 'assessment').map((l) => db.prepare('SELECT id,name,target,status,risk_score,intensity,created_at FROM cyber_assessments WHERE id=?').get(l.ref_id)).filter(Boolean);
    const assets = links.filter((l) => l.kind === 'asset').map((l) => db.prepare('SELECT id,type,value,label FROM assets WHERE id=?').get(l.ref_id)).filter(Boolean);
    const notes = db.prepare('SELECT n.id,n.body,n.created_at,u.name AS author FROM investigation_notes n JOIN users u ON u.id=n.author_id WHERE n.investigation_id=? ORDER BY n.created_at DESC').all(i.id);
    const evidence = db.prepare('SELECT id,kind,title,content,source_ref,created_at FROM evidence WHERE investigation_id=? ORDER BY created_at DESC').all(i.id);
    const timeline = [
      ...(audio as any[]).map((a) => ({ at: a.created_at, kind: 'audio', title: `Audio analysed: ${a.original_name}`, detail: a.verdict ?? a.status, link: `/audio/${a.id}` })),
      ...(cyber as any[]).map((a) => ({ at: a.created_at, kind: 'cyber', title: `Assessment: ${a.name}`, detail: `${a.status}${a.risk_score != null ? ` · risk ${a.risk_score}` : ''}`, link: `/cyber/${a.id}` })),
      ...(notes as any[]).map((n) => ({ at: n.created_at, kind: 'note', title: `Note by ${n.author}`, detail: n.body })),
      ...(evidence as any[]).map((e) => ({ at: e.created_at, kind: 'evidence', title: `Evidence: ${e.title}`, detail: e.kind })),
      { at: i.created_at, kind: 'created', title: 'Investigation opened', detail: i.owner },
    ].sort((a, b) => b.at.localeCompare(a.at));
    const reports = db.prepare("SELECT id,kind,title,created_at FROM reports WHERE source_id=? ORDER BY created_at DESC").all(i.id);
    res.json({ ...brief(i), audio, cyber, assets, notes, evidence, timeline, reports });
  }));

  r.patch('/:id', canWrite, wrap((req, res) => {
    const i = get(req);
    const b = parseWith(z.object({ title: z.string().trim().min(3).max(160).optional(), description: z.string().max(4000).optional(), status: z.enum(['open', 'in_review', 'closed']).optional() }), req.body);
    db.prepare("UPDATE investigations SET title=COALESCE(?,title), description=COALESCE(?,description), status=COALESCE(?,status), updated_at=datetime('now') WHERE id=?").run(b.title ?? null, b.description ?? null, b.status ?? null, i.id);
    audit(db, req, 'investigation.updated', 'investigation', i.id, b);
    res.json({ ok: true });
  }));

  r.post('/:id/links', canWrite, wrap((req, res) => {
    const i = get(req);
    const b = parseWith(z.object({ kind: z.enum(['audio_analysis', 'assessment', 'asset']), refId: z.string().uuid() }), req.body);
    const table = { audio_analysis: 'SELECT a.id FROM audio_analyses a JOIN audio_files f ON f.id=a.audio_file_id WHERE a.id=? AND f.organisation_id=?', assessment: 'SELECT id FROM cyber_assessments WHERE id=? AND organisation_id=?', asset: 'SELECT id FROM assets WHERE id=? AND organisation_id=?' }[b.kind];
    if (!db.prepare(table).get(b.refId, req.user!.organisationId)) throw notFound('Linked item not found in your organisation');
    db.prepare('INSERT OR IGNORE INTO investigation_links (id,investigation_id,kind,ref_id) VALUES (?,?,?,?)').run(uid(), i.id, b.kind, b.refId);
    db.prepare("UPDATE investigations SET updated_at=datetime('now') WHERE id=?").run(i.id);
    audit(db, req, 'investigation.linked', 'investigation', i.id, b);
    res.status(201).json({ ok: true });
  }));

  r.delete('/:id/links/:kind/:refId', canWrite, wrap((req, res) => {
    const i = get(req);
    db.prepare('DELETE FROM investigation_links WHERE investigation_id=? AND kind=? AND ref_id=?').run(i.id, req.params.kind, req.params.refId);
    audit(db, req, 'investigation.unlinked', 'investigation', i.id, { kind: req.params.kind, refId: req.params.refId });
    res.json({ ok: true });
  }));

  r.post('/:id/notes', canWrite, wrap((req, res) => {
    const i = get(req); const b = parseWith(z.object({ body: z.string().trim().min(1).max(4000) }), req.body);
    db.prepare('INSERT INTO investigation_notes (id,investigation_id,author_id,body) VALUES (?,?,?,?)').run(uid(), i.id, req.user!.id, b.body);
    db.prepare("UPDATE investigations SET updated_at=datetime('now') WHERE id=?").run(i.id);
    audit(db, req, 'investigation.note_added', 'investigation', i.id);
    res.status(201).json({ ok: true });
  }));

  r.post('/:id/evidence', canWrite, wrap((req, res) => {
    const i = get(req); const b = parseWith(z.object({ kind: z.enum(['note', 'screenshot', 'log', 'file', 'link']).default('note'), title: z.string().trim().min(2).max(160), content: z.string().max(8000).default(''), sourceRef: z.string().max(300).optional() }), req.body);
    db.prepare('INSERT INTO evidence (id,investigation_id,kind,title,content,source_ref,added_by) VALUES (?,?,?,?,?,?,?)').run(uid(), i.id, b.kind, b.title, b.content, b.sourceRef ?? null, req.user!.id);
    audit(db, req, 'investigation.evidence_added', 'investigation', i.id, { title: b.title });
    res.status(201).json({ ok: true });
  }));

  r.post('/:id/report', canWrite, wrap((req, res) => {
    const i = get(req); const id = generateReport(ctx, 'investigation', i.id, req.user!.id);
    audit(db, req, 'report.generated', 'report', id, { kind: 'investigation' });
    res.status(201).json({ id });
  }));
  void parse;
  return r;
}
