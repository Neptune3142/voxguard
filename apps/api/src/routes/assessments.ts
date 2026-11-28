import crypto from 'node:crypto';
import dns from 'node:dns';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { canWrite } from '../middleware/auth.js';
import { wrap } from '../lib/async.js';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { parseWith } from '../lib/validate.js';
import { j, parse, uid } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { ScopeGuard, isBlockedIp, parseScopeEntry, parseTarget } from '../cyber/targets.js';
import { ASSESSMENT_TYPES, CATEGORY_IDS, CATEGORY_INFO, INTENSITIES, buildPlan, type Category, type Intensity } from '../cyber/plan.js';
import { MSF_MODULES, msfStatus, nmapStatus } from '../cyber/tools.js';
import { PHASES } from '../cyber/runner.js';
import { httpGet } from '../cyber/net.js';

const createSchema = z.object({
  name: z.string().trim().min(3).max(120),
  target: z.string().trim().min(3).max(300),
  assetName: z.string().trim().min(2).max(120),
  scopeInclude: z.array(z.string().max(100)).max(25).default([]),
  scopeExclude: z.array(z.string().max(100)).max(25).default([]),
  assessmentType: z.enum(ASSESSMENT_TYPES).default('external_posture'),
  intensity: z.enum(INTENSITIES).default('passive'),
  categories: z.array(z.enum(CATEGORY_IDS)).min(1),
  timeLimitMinutes: z.number().int().min(1).max(60).default(10),
  investigationId: z.string().uuid().optional(),
  authorization: z.object({
    accepted: z.literal(true, { errorMap: () => ({ message: 'You must confirm authorisation to test this asset' }) }),
    authorizedBy: z.string().trim().min(2).max(120),
    role: z.string().trim().min(2).max(120),
    ownershipBasis: z.enum(['owner', 'written_permission']),
    referenceId: z.string().trim().max(120).optional(),
  }),
});

export function assessmentsRouter(ctx: AppContext) {
  const { db, config, runner } = ctx;
  const r = Router();

  const get = (req: any) => {
    const a = db.prepare('SELECT * FROM cyber_assessments WHERE id=? AND organisation_id=?').get(req.params.id, req.user!.organisationId) as any;
    if (!a) throw notFound('Assessment not found');
    return a;
  };
  const view = async (a: any, full = false) => {
    const base: any = { id: a.id, name: a.name, target: a.target, assetName: a.asset_name, status: a.status, assessmentType: a.assessment_type, intensity: a.intensity, categories: parse(a.categories, []), riskScore: a.risk_score, summary: parse(a.summary), ownershipVerified: !!a.ownership_verified, createdAt: a.created_at, startedAt: a.started_at, finishedAt: a.finished_at, isDemo: !!a.is_demo, investigationId: a.investigation_id, timeLimitSeconds: a.time_limit_seconds };
    if (!full) return base;
    const tools = { nmap: await nmapStatus(config), msf: await msfStatus(config) };
    return {
      ...base, authorization: parse(a.authorization), verificationToken: a.verification_token,
      scope: db.prepare('SELECT kind,value FROM assessment_scope WHERE assessment_id=?').all(a.id),
      jobs: (db.prepare('SELECT * FROM assessment_jobs WHERE assessment_id=? ORDER BY position').all(a.id) as any[]).map((x) => ({ id: x.id, phase: x.phase, label: PHASES.find((p) => p.key === x.phase)?.label ?? x.phase, status: x.status, log: parse(x.log, []), startedAt: x.started_at, finishedAt: x.finished_at })),
      findings: (db.prepare("SELECT * FROM findings WHERE assessment_id=? ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, title").all(a.id) as any[]).map((f) => ({ id: f.id, severity: f.severity, category: f.category, title: f.title, description: f.description, affectedAsset: f.affected_asset, evidence: f.evidence, riskExplanation: f.risk_explanation, businessImpact: f.business_impact, remediation: f.remediation, references: parse(f.refs, []), source: f.source })),
      plan: buildPlan(parse<Category[]>(a.categories, []), a.intensity, tools, !!a.ownership_verified), tools,
      killSwitch: runner.killSwitchOn(),
      reportId: (db.prepare("SELECT id FROM reports WHERE kind='cyber_assessment' AND source_id=? ORDER BY created_at DESC LIMIT 1").get(a.id) as any)?.id ?? null,
    };
  };

  r.get('/meta', wrap(async (_req, res) => {
    res.json({ categories: CATEGORY_IDS.map((id) => ({ id, ...CATEGORY_INFO[id] })), intensities: INTENSITIES, types: ASSESSMENT_TYPES, tools: { nmap: await nmapStatus(config), msf: await msfStatus(config) }, msfModules: MSF_MODULES, killSwitch: runner.killSwitchOn(), allowPrivateTargets: config.ALLOW_PRIVATE_TARGETS });
  }));

  r.get('/', wrap((req, res) => {
    const rows = db.prepare('SELECT * FROM cyber_assessments WHERE organisation_id=? ORDER BY created_at DESC LIMIT 200').all(req.user!.organisationId) as any[];
    res.json({ items: rows.map((a) => ({ ...base(a), counts: (parse<any>(a.summary)?.counts) ?? null })) });
    function base(a: any) { return { id: a.id, name: a.name, target: a.target, assetName: a.asset_name, status: a.status, intensity: a.intensity, riskScore: a.risk_score, createdAt: a.created_at, finishedAt: a.finished_at, isDemo: !!a.is_demo }; }
  }));

  r.post('/', canWrite, wrap(async (req, res) => {
    if (runner.killSwitchOn()) throw new HttpError(423, 'Global kill switch is engaged; new assessments are blocked', 'kill_switch');
    const b = parseWith(createSchema, req.body);
    const t = parseTarget(b.target);
    if (t.kind === 'ip' && !config.ALLOW_PRIVATE_TARGETS && isBlockedIp(t.host)) throw new HttpError(403, 'Non-public addresses cannot be assessed (SSRF protection)', 'blocked_target');
    const includes = [...new Set((b.scopeInclude.length ? b.scopeInclude : [t.host]).map(parseScopeEntry))];
    const excludes = [...new Set(b.scopeExclude.map(parseScopeEntry))];
    const guard = new ScopeGuard(includes, excludes, config.ALLOW_PRIVATE_TARGETS);
    guard.assert(t.host); // target itself must be approved & not excluded
    if (includes.some((i) => i === '*' || i.endsWith('.*'))) throw badRequest('Wildcard scope is not allowed');
    if (b.investigationId && !db.prepare('SELECT 1 FROM investigations WHERE id=? AND organisation_id=?').get(b.investigationId, req.user!.organisationId)) throw notFound('Investigation not found');
    const id = uid(), token = crypto.randomBytes(16).toString('hex');
    const tools = { nmap: await nmapStatus(config), msf: await msfStatus(config) };
    const plan = buildPlan(b.categories, b.intensity, tools, false);
    db.transaction(() => {
      db.prepare(`INSERT INTO cyber_assessments (id,organisation_id,investigation_id,name,target,asset_name,status,assessment_type,intensity,categories,authorization,time_limit_seconds,verification_token,plan,created_by)
        VALUES (?,?,?,?,?,?, 'planned',?,?,?,?,?,?,?,?)`).run(id, req.user!.organisationId, b.investigationId ?? null, b.name, t.url.replace(/\/$/, ''), b.assetName, b.assessmentType, b.intensity, j(b.categories), j({ ...b.authorization, declaredAt: new Date().toISOString(), declaredByUser: req.user!.email }), b.timeLimitMinutes * 60, token, j(plan), req.user!.id);
      for (const v of includes) db.prepare("INSERT INTO assessment_scope (id,assessment_id,kind,value) VALUES (?,?, 'include', ?)").run(uid(), id, v);
      for (const v of excludes) db.prepare("INSERT INTO assessment_scope (id,assessment_id,kind,value) VALUES (?,?, 'exclude', ?)").run(uid(), id, v);
      PHASES.forEach((p, i) => db.prepare("INSERT INTO assessment_jobs (id,assessment_id,phase,status,position) VALUES (?,?,?, 'pending', ?)").run(uid(), id, p.key, i));
      db.prepare('INSERT OR IGNORE INTO assets (id,organisation_id,type,value,label) VALUES (?,?,?,?,?)').run(uid(), req.user!.organisationId, t.kind === 'ip' ? 'ip' : 'domain', t.host, b.assetName);
      if (b.investigationId) db.prepare('INSERT OR IGNORE INTO investigation_links (id,investigation_id,kind,ref_id) VALUES (?,?,?,?)').run(uid(), b.investigationId, 'assessment', id);
    })();
    audit(db, req, 'assessment.created', 'assessment', id, { target: t.host, intensity: b.intensity, categories: b.categories, include: includes, exclude: excludes, authorization: { by: b.authorization.authorizedBy, basis: b.authorization.ownershipBasis, ref: b.authorization.referenceId } });
    res.status(201).json(await view(db.prepare('SELECT * FROM cyber_assessments WHERE id=?').get(id), true));
  }));

  r.get('/:id', wrap(async (req, res) => res.json(await view(get(req), true))));

  // Ownership verification: DNS TXT "ion-verification=<token>" on the host, or /.well-known/ion-verification.txt containing the token.
  r.post('/:id/verify', canWrite, wrap(async (req, res) => {
    const a = get(req); const t = parseTarget(a.target);
    const token = a.verification_token; let method: string | null = null;
    const guard = new ScopeGuard([t.host], [], config.ALLOW_PRIVATE_TARGETS);
    try { if (t.kind === 'domain') { const txt = (await new dns.promises.Resolver({ timeout: 4000, tries: 1 }).resolveTxt(t.host)).map((x) => x.join('')); if (txt.includes(`ion-verification=${token}`)) method = 'dns-txt'; } } catch { /* try http */ }
    if (!method) for (const scheme of ['https', 'http']) { try { const h = await httpGet(guard, `${scheme}://${t.host}${t.port ? ':' + t.port : ''}/.well-known/ion-verification.txt`, { follow: false, timeoutMs: 6000 }); if (h.status === 200 && h.body.includes(token)) { method = 'well-known-file'; break; } } catch { /* next */ } }
    if (!method) throw new HttpError(422, `Verification token not found. Publish DNS TXT "ion-verification=${token}" or a file at /.well-known/ion-verification.txt containing the token.`, 'verification_failed');
    db.prepare('UPDATE cyber_assessments SET ownership_verified=1 WHERE id=?').run(a.id);
    audit(db, req, 'assessment.ownership_verified', 'assessment', a.id, { method });
    res.json({ verified: true, method });
  }));

  r.post('/:id/approve', canWrite, wrap(async (req, res) => {
    const a = get(req);
    parseWith(z.object({ confirm: z.literal(true) }), req.body);
    if (runner.killSwitchOn()) throw new HttpError(423, 'Global kill switch is engaged', 'kill_switch');
    if (a.status !== 'planned') throw conflict(`Assessment is ${a.status}; only planned assessments can be approved`);
    if (a.intensity === 'active' && !a.ownership_verified) throw forbidden('Active assessments require verified ownership of the target');
    audit(db, req, 'assessment.approved', 'assessment', a.id, { intensity: a.intensity });
    runner.enqueue(a.id);
    res.status(202).json({ id: a.id, status: 'queued' });
  }));

  r.post('/:id/stop', canWrite, wrap((req, res) => {
    const a = get(req);
    if (!['queued', 'running'].includes(a.status)) throw conflict(`Assessment is ${a.status}`);
    const ok = runner.stop(a.id, `Stopped by ${req.user!.email}`);
    audit(db, req, 'assessment.stop_requested', 'assessment', a.id);
    res.status(202).json({ stopping: ok });
  }));
  return r;
}
