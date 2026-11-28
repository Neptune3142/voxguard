import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { adminOnly, canWrite } from '../middleware/auth.js';
import { wrap } from '../lib/async.js';
import { HttpError, notFound } from '../lib/errors.js';
import { parseWith } from '../lib/validate.js';
import { parse, setConfigValue, uid } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { generateReport } from '../reports/generate.js';
import { markdownToHtml } from '../reports/html.js';
import { msfStatus, nmapStatus, MSF_MODULES } from '../cyber/tools.js';
import { createUser } from '../lib/users.js';
import { getThresholds } from '../audio/thresholds.js';
import { parseTarget } from '../cyber/targets.js';

export function reportsRouter(ctx: AppContext) {
  const { db } = ctx; const r = Router();
  const get = (req: any) => { const x = db.prepare('SELECT * FROM reports WHERE id=? AND organisation_id=?').get(req.params.id, req.user!.organisationId) as any; if (!x) throw notFound('Report not found'); return x; };
  r.get('/', wrap((req, res) => res.json({ items: (db.prepare('SELECT id,kind,source_id,title,created_at,is_demo FROM reports WHERE organisation_id=? ORDER BY created_at DESC LIMIT 200').all(req.user!.organisationId) as any[]).map((x) => ({ id: x.id, kind: x.kind, sourceId: x.source_id, title: x.title, createdAt: x.created_at, isDemo: !!x.is_demo })) })));
  r.post('/', canWrite, wrap((req, res) => {
    const b = parseWith(z.object({ kind: z.enum(['audio_forensic', 'cyber_assessment', 'investigation']), sourceId: z.string().uuid() }), req.body);
    const own = { audio_forensic: 'SELECT a.id FROM audio_analyses a JOIN audio_files f ON f.id=a.audio_file_id WHERE a.id=? AND f.organisation_id=?', cyber_assessment: 'SELECT id FROM cyber_assessments WHERE id=? AND organisation_id=?', investigation: 'SELECT id FROM investigations WHERE id=? AND organisation_id=?' }[b.kind];
    if (!db.prepare(own).get(b.sourceId, req.user!.organisationId)) throw notFound('Source not found');
    const id = generateReport(ctx, b.kind, b.sourceId, req.user!.id);
    audit(db, req, 'report.generated', 'report', id, b);
    res.status(201).json({ id });
  }));
  r.get('/:id', wrap((req, res) => { const x = get(req); res.json({ id: x.id, kind: x.kind, sourceId: x.source_id, title: x.title, markdown: x.markdown, createdAt: x.created_at, isDemo: !!x.is_demo }); }));
  r.get('/:id/download', wrap((req, res) => {
    const x = get(req); const fmt = req.query.format === 'html' ? 'html' : 'md';
    const name = x.title.replace(/[^\w.-]+/g, '_').slice(0, 80);
    audit(db, req, 'report.downloaded', 'report', x.id, { format: fmt });
    if (fmt === 'html') res.type('html').attachment(`${name}.html`).send(markdownToHtml(x.markdown, x.title));
    else res.type('text/markdown').attachment(`${name}.md`).send(x.markdown);
  }));
  return r;
}

export function assetsRouter(ctx: AppContext) {
  const { db } = ctx; const r = Router();
  r.get('/', wrap((req, res) => {
    const org = req.user!.organisationId;
    const assets = db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM cyber_assessments c WHERE c.organisation_id=a.organisation_id AND c.target LIKE '%//' || a.value || '%' OR c.target=a.value) AS assessments,
      (SELECT COUNT(*) FROM investigation_links l WHERE l.kind='asset' AND l.ref_id=a.id) AS investigations FROM assets a WHERE a.organisation_id=? ORDER BY a.created_at DESC`).all(org) as any[];
    const media = db.prepare('SELECT id,original_name,size_bytes,sha256,created_at,investigation_id,is_demo FROM audio_files WHERE organisation_id=? ORDER BY created_at DESC LIMIT 200').all(org) as any[];
    const orgs = db.prepare('SELECT id,name FROM organisations WHERE id=?').all(org);
    res.json({ assets: assets.map((a) => ({ id: a.id, type: a.type, value: a.value, label: a.label, assessments: a.assessments, investigations: a.investigations, isDemo: !!a.is_demo })), media: media.map((m) => ({ id: m.id, name: m.original_name, sizeBytes: m.size_bytes, sha256: m.sha256, createdAt: m.created_at, investigationId: m.investigation_id, isDemo: !!m.is_demo })), organisations: orgs });
  }));
  r.post('/', canWrite, wrap((req, res) => {
    const b = parseWith(z.object({ type: z.enum(['domain', 'website', 'ip', 'organisation']), value: z.string().trim().min(2).max(300), label: z.string().max(120).optional() }), req.body);
    const value = b.type === 'organisation' ? b.value : parseTarget(b.value).host;
    const id = uid();
    try { db.prepare('INSERT INTO assets (id,organisation_id,type,value,label) VALUES (?,?,?,?,?)').run(id, req.user!.organisationId, b.type, value, b.label ?? null); }
    catch { throw new HttpError(409, 'Asset already exists', 'conflict'); }
    audit(db, req, 'asset.created', 'asset', id, { type: b.type, value });
    res.status(201).json({ id });
  }));
  r.delete('/:id', canWrite, wrap((req, res) => {
    const n = db.prepare('DELETE FROM assets WHERE id=? AND organisation_id=?').run(req.params.id, req.user!.organisationId).changes;
    if (!n) throw notFound('Asset not found');
    audit(db, req, 'asset.deleted', 'asset', req.params.id); res.json({ ok: true });
  }));
  return r;
}

export function activityRouter(ctx: AppContext) {
  const { db } = ctx; const r = Router();
  r.get('/activity', wrap((req, res) => {
    const limit = Math.min(500, Number(req.query.limit) || 100);
    const rows = db.prepare('SELECT * FROM audit_events WHERE organisation_id=? ORDER BY id DESC LIMIT ?').all(req.user!.organisationId, limit) as any[];
    res.json({ items: rows.map((x) => ({ id: x.id, ts: x.ts, actor: x.actor_email ?? 'system', action: x.action, entity: x.entity, entityId: x.entity_id, detail: parse(x.detail), ip: x.ip })) });
  }));
  r.get('/notifications', wrap((req, res) => res.json({ items: (db.prepare('SELECT * FROM notifications WHERE organisation_id=? ORDER BY created_at DESC LIMIT 50').all(req.user!.organisationId) as any[]).map((n) => ({ id: n.id, level: n.level, title: n.title, body: n.body, link: n.link, read: !!n.read, createdAt: n.created_at })) })));
  r.post('/notifications/read-all', wrap((req, res) => { db.prepare('UPDATE notifications SET read=1 WHERE organisation_id=?').run(req.user!.organisationId); res.json({ ok: true }); }));
  return r;
}

export function settingsRouter(ctx: AppContext) {
  const { db, config, runner } = ctx; const r = Router();
  r.get('/', wrap(async (req, res) => {
    const users = req.user!.role === 'admin' ? (db.prepare('SELECT id,email,name,role,disabled,created_at FROM users WHERE organisation_id=?').all(req.user!.organisationId) as any[]) : [];
    res.json({
      thresholds: getThresholds(db), models: await ctx.models.statuses(), tools: { nmap: await nmapStatus(config), msf: await msfStatus(config) }, msfModules: MSF_MODULES, killSwitch: runner.killSwitchOn(),
      config: { maxUploadMb: config.MAX_UPLOAD_MB, maxAnalysisSeconds: config.MAX_ANALYSIS_SECONDS, inferenceUrl: config.INFERENCE_URL, allowPrivateTargets: config.ALLOW_PRIVATE_TARGETS, sessionTtlHours: config.SESSION_TTL_HOURS, cookieSecure: config.COOKIE_SECURE, dataDir: config.DATA_DIR, database: 'SQLite (WAL) — ' + config.dbFile },
      security: { csrf: 'double-submit header + SameSite=Lax', rateLimit: 'login 10/15min, API 300/min', uploads: 'MP4 magic-byte + ffprobe validation, random filenames, 0600', subprocess: 'argv arrays only, no shell, timeouts' },
      users: users.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, disabled: !!u.disabled, createdAt: u.created_at })),
    });
  }));
  r.post('/thresholds', canWrite, wrap((req, res) => {
    const b = parseWith(z.object({ aiThreshold: z.number().min(0.5).max(0.95), humanThreshold: z.number().min(0.05).max(0.45) }), req.body);
    if (b.humanThreshold >= b.aiThreshold) throw new HttpError(400, 'The human threshold must be below the AI threshold', 'bad_request');
    setConfigValue(db, 'ai_threshold', String(b.aiThreshold)); setConfigValue(db, 'human_threshold', String(b.humanThreshold));
    audit(db, req, 'settings.thresholds_changed', 'system', 'thresholds', b); res.json(getThresholds(db));
  }));
  r.post('/kill-switch', adminOnly, wrap((req, res) => {
    const b = parseWith(z.object({ on: z.boolean() }), req.body);
    setConfigValue(db, 'kill_switch', b.on ? 'on' : 'off');
    if (b.on) runner.stopAll('Global kill switch engaged');
    audit(db, req, b.on ? 'killswitch.engaged' : 'killswitch.released', 'system', 'kill_switch');
    res.json({ killSwitch: b.on });
  }));
  r.post('/users', adminOnly, wrap((req, res) => {
    const b = parseWith(z.object({ email: z.string().email(), name: z.string().min(2).max(100), password: z.string().min(12).max(200), role: z.enum(['admin', 'analyst', 'viewer']) }), req.body);
    try { const id = createUser(db, { ...b, orgId: req.user!.organisationId }); audit(db, req, 'user.created', 'user', id, { email: b.email, role: b.role }); res.status(201).json({ id }); }
    catch { throw new HttpError(409, 'User already exists', 'conflict'); }
  }));
  return r;
}

export function dashboardRouter(ctx: AppContext) {
  const { db, config, runner } = ctx; const r = Router();
  r.get('/', wrap(async (req, res) => {
    const org = req.user!.organisationId;
    const one = (sql: string, ...p: any[]) => (db.prepare(sql).get(...p) as any).c as number;
    const A = 'FROM audio_analyses a JOIN audio_files f ON f.id=a.audio_file_id WHERE f.organisation_id=?';
    const trendRows = db.prepare(`SELECT date(a.created_at) d, COUNT(*) total, SUM(CASE WHEN a.risk_score>=60 THEN 1 ELSE 0 END) flagged ${A} AND a.status='completed' AND a.created_at >= date('now','-13 days') GROUP BY d`).all(org) as any[];
    const trend = Array.from({ length: 14 }, (_, i) => { const d = new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10); const x = trendRows.find((t) => t.d === d); return { date: d, analysed: x?.total ?? 0, flagged: x?.flagged ?? 0 }; });
    const sev = db.prepare("SELECT f.severity s, COUNT(*) c FROM findings f JOIN cyber_assessments a ON a.id=f.assessment_id WHERE a.organisation_id=? GROUP BY f.severity").all(org) as any[];
    const demo = one('SELECT (SELECT COUNT(*) FROM investigations WHERE organisation_id=? AND is_demo=1) + (SELECT COUNT(*) FROM cyber_assessments WHERE organisation_id=? AND is_demo=1) + (SELECT COUNT(*) FROM audio_files WHERE organisation_id=? AND is_demo=1) c', org, org, org);
    res.json({
      metrics: {
        investigations: one('SELECT COUNT(*) c FROM investigations WHERE organisation_id=?', org),
        audioAnalysed: one(`SELECT COUNT(*) c ${A} AND a.status='completed'`, org),
        aiDetections: one(`SELECT COUNT(*) c ${A} AND json_extract(a.result,'$.classification.isAi')=1`, org),
        manipulations: one(`SELECT COUNT(*) c ${A} AND a.verdict='manipulation_suspected'`, org),
        assessmentsCompleted: one("SELECT COUNT(*) c FROM cyber_assessments WHERE organisation_id=? AND status='completed'", org),
        criticalHigh: one("SELECT COUNT(*) c FROM findings f JOIN cyber_assessments a ON a.id=f.assessment_id WHERE a.organisation_id=? AND f.severity IN ('critical','high')", org),
      },
      trend, threats: ['critical', 'high', 'medium', 'low', 'informational'].map((s) => ({ severity: s, count: sev.find((x) => x.s === s)?.c ?? 0 })),
      activeJobs: (db.prepare("SELECT id,name,target,status,started_at FROM cyber_assessments WHERE organisation_id=? AND status IN ('queued','running') ORDER BY created_at DESC").all(org) as any[]).map((x) => ({ id: x.id, name: x.name, target: x.target, status: x.status, startedAt: x.started_at })),
      activeAnalyses: one(`SELECT COUNT(*) c ${A} AND a.status IN ('queued','running')`, org),
      recentActivity: (db.prepare('SELECT ts,actor_email,action,entity,entity_id FROM audit_events WHERE organisation_id=? ORDER BY id DESC LIMIT 8').all(org) as any[]).map((x) => ({ ts: x.ts, actor: x.actor_email ?? 'system', action: x.action, entity: x.entity, entityId: x.entity_id })),
      recentInvestigations: (db.prepare('SELECT id,title,status,updated_at,is_demo FROM investigations WHERE organisation_id=? ORDER BY updated_at DESC LIMIT 5').all(org) as any[]).map((x) => ({ id: x.id, title: x.title, status: x.status, updatedAt: x.updated_at, isDemo: !!x.is_demo })),
      recentReports: (db.prepare('SELECT id,title,kind,created_at,is_demo FROM reports WHERE organisation_id=? ORDER BY created_at DESC LIMIT 5').all(org) as any[]).map((x) => ({ id: x.id, title: x.title, kind: x.kind, createdAt: x.created_at, isDemo: !!x.is_demo })),
      system: { models: await ctx.models.statuses(), nmap: (await nmapStatus(config)).installed, metasploit: (await msfStatus(config)).installed, killSwitch: runner.killSwitchOn(), database: 'ok' },
      hasDemoData: demo > 0,
    });
  }));
  return r;
}
