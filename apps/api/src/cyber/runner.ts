import type { AppContext } from '../context.js';
import { getConfigValue, j, parse, uid } from '../db/index.js';
import { audit, notify } from '../lib/audit.js';
import { logger } from '../lib/logger.js';
import { CHECKS, buildPlan, type Category, type Intensity } from './plan.js';
import { ScopeGuard, parseTarget, isBlockedIp } from './targets.js';
import { builtinPortScan, type CheckCtx } from './checks.js';
import { MSF_MODULES, msfStatus, nmapScan, nmapStatus, runMsfModule } from './tools.js';
import { riskScore, riskBand, SEVERITY_ORDER, type FindingDraft } from './findings.js';
import { generateReport } from '../reports/generate.js';

export const PHASES = [
  { key: 'validation', label: 'Phase 1 — Asset validation' },
  { key: 'reconnaissance', label: 'Phase 2 — Reconnaissance' },
  { key: 'assessment', label: 'Phase 3 — Security assessment' },
  { key: 'analysis', label: 'Phase 4 — Finding analysis' },
  { key: 'reporting', label: 'Phase 5 — Reporting' },
] as const;

/** In-process job queue with bounded concurrency. Jobs are abortable (stop / kill switch / time limit). */
export class JobRunner {
  private ctx!: AppContext;
  private active = new Map<string, { ac: AbortController; reason?: string }>();
  private waiting: string[] = [];
  concurrency = 2;
  bind(ctx: AppContext) { this.ctx = ctx; }

  killSwitchOn() { return getConfigValue(this.ctx.db, 'kill_switch', 'off') === 'on'; }
  activeIds() { return [...this.active.keys()]; }

  enqueue(assessmentId: string) {
    this.ctx.db.prepare("UPDATE cyber_assessments SET status='queued' WHERE id=?").run(assessmentId);
    this.waiting.push(assessmentId); this.pump();
  }
  private pump() {
    while (this.active.size < this.concurrency && this.waiting.length) {
      const id = this.waiting.shift()!;
      const ac = new AbortController();
      this.active.set(id, { ac });
      this.execute(id, ac).catch((e) => logger.error({ err: e }, 'assessment crashed')).finally(() => { this.active.delete(id); this.pump(); });
    }
  }
  stop(id: string, reason = 'Stopped by user'): boolean {
    const a = this.active.get(id);
    if (a) { a.reason = reason; a.ac.abort(); return true; }
    const i = this.waiting.indexOf(id);
    if (i >= 0) { this.waiting.splice(i, 1); this.ctx.db.prepare("UPDATE cyber_assessments SET status='stopped', finished_at=datetime('now') WHERE id=?").run(id); return true; }
    return false;
  }
  stopAll(reason: string) { for (const id of [...this.active.keys(), ...this.waiting]) this.stop(id, reason); }

  private async execute(id: string, ac: AbortController) {
    const { db, config } = this.ctx;
    const A = db.prepare('SELECT * FROM cyber_assessments WHERE id=?').get(id) as any;
    const scope = db.prepare('SELECT kind,value FROM assessment_scope WHERE assessment_id=?').all(id) as any[];
    const guard = new ScopeGuard(scope.filter((s) => s.kind === 'include').map((s) => s.value), scope.filter((s) => s.kind === 'exclude').map((s) => s.value), config.ALLOW_PRIVATE_TARGETS);
    const categories = parse<Category[]>(A.categories, []); const intensity = A.intensity as Intensity;
    const findings: FindingDraft[] = [];
    const jobs = db.prepare('SELECT * FROM assessment_jobs WHERE assessment_id=? ORDER BY position').all(id) as any[];
    const jobByPhase = Object.fromEntries(jobs.map((x) => [x.phase, x]));
    const logs: Record<string, string[]> = {};
    const setJob = (phase: string, status: string, final = false) => db.prepare(`UPDATE assessment_jobs SET status=?, log=?${status === 'running' ? ", started_at=datetime('now')" : ''}${final ? ", finished_at=datetime('now')" : ''} WHERE id=?`).run(status, j((logs[phase] ?? []).slice(-300)), jobByPhase[phase].id);
    const mkLog = (phase: string) => (m: string) => { (logs[phase] ??= []).push(`${new Date().toISOString().slice(11, 19)} ${m}`); setJob(phase, 'running'); };
    const timer = setTimeout(() => { const a = this.active.get(id); if (a) { a.reason = `Time limit of ${A.time_limit_seconds}s reached`; a.ac.abort(); } }, A.time_limit_seconds * 1000);
    db.prepare("UPDATE cyber_assessments SET status='running', started_at=datetime('now') WHERE id=?").run(id);
    audit(db, null, 'assessment.started', 'assessment', id, { target: A.target, intensity, categories }, { org: A.organisation_id });
    const aborted = () => ac.signal.aborted || this.killSwitchOn();
    let stoppedPhase: string | null = null, failure: string | null = null;
    const phase = async (key: string, fn: (log: (m: string) => void) => Promise<void>) => {
      if (stoppedPhase || failure) { setJob(key, 'stopped', true); return; }
      const log = mkLog(key); setJob(key, 'running');
      try { await fn(log); setJob(key, 'completed', true); }
      catch (e: any) {
        if (aborted() || e.message === 'aborted') { stoppedPhase = key; log(`Stopped: ${this.active.get(id)?.reason ?? (this.killSwitchOn() ? 'Global kill switch engaged' : 'aborted')}`); setJob(key, 'stopped', true); }
        else { failure = e.message; log(`Failed: ${e.message}`); setJob(key, 'failed', true); }
      }
    };
    const target = parseTarget(A.target);
    const cctx: CheckCtx = { target, guard, signal: ac.signal, log: () => {}, data: {} };
    let resolvedIps: string[] = [];

    await phase('validation', async (log) => {
      if (this.killSwitchOn()) throw new Error('aborted');
      log(`Target ${target.host} (${target.kind})`);
      guard.assert(target.host); log('Target is within approved scope');
      resolvedIps = await guard.resolve(target.host); log(`Resolved: ${resolvedIps.join(', ')} — all addresses public and valid`);
      for (const ip of resolvedIps) if (guard.excludes.length && !guard.inScope(ip) && guard.excludes.some((e) => e === ip)) log(`Note: ${ip} is excluded`);
      log(`Authorisation on record: ${parse<any>(A.authorization).authorizedBy} (${parse<any>(A.authorization).ownershipBasis}); ownership verified: ${A.ownership_verified ? 'yes' : 'no'}`);
      log(`Scope: include [${guard.includes.join(', ')}] exclude [${guard.excludes.join(', ') || 'none'}]`);
    });

    const runChecks = async (phaseKey: string, ids: string[]) => {
      await phase(phaseKey, async (log) => {
        cctx.log = log;
        for (const c of CHECKS.filter((x) => ids.includes(x.id) && x.run)) {
          if (aborted()) throw new Error('aborted');
          const plan = buildPlan(categories, intensity, { nmap: { installed: false } as any, msf: { installed: true } as any }, !!A.ownership_verified).find((p) => p.id === c.id)!;
          if (!plan.willRun) { log(`Skipped ${c.title}: ${plan.reason}`); continue; }
          log(`Running: ${c.title}`);
          try { const f = await c.run!(cctx); findings.push(...f); log(`  → ${f.length} finding(s)`); }
          catch (e: any) { if (aborted()) throw new Error('aborted'); log(`  ✗ ${c.title} failed: ${e.message} (continuing)`); }
        }
      });
    };
    await runChecks('reconnaissance', ['dns', 'tls_cert', 'http']);

    await phase('assessment', async (log) => {
      cctx.log = log;
      for (const c of CHECKS.filter((x) => ['tls_protocols', 'http_redirect', 'cors', 'exposure'].includes(x.id) && x.run)) {
        if (aborted()) throw new Error('aborted');
        const pl = buildPlan(categories, intensity, { nmap: { installed: false } as any, msf: { installed: true } as any }, !!A.ownership_verified).find((p) => p.id === c.id)!;
        if (!pl.willRun) { log(`Skipped ${c.title}: ${pl.reason}`); continue; }
        log(`Running: ${c.title}`);
        try { const f = await c.run!(cctx); findings.push(...f); log(`  → ${f.length} finding(s)`); } catch (e: any) { if (aborted()) throw new Error('aborted'); log(`  ✗ ${c.title} failed: ${e.message} (continuing)`); }
      }
      const tools = { nmap: await nmapStatus(config), msf: await msfStatus(config) };
      const plan = buildPlan(categories, intensity, tools, !!A.ownership_verified);
      const ipTargets = target.kind === 'ip' ? [target.host] : resolvedIps.filter((ip) => guard.inScope(ip));
      const need = (id: string) => plan.find((p) => p.id === id)!;
      if (need('ports').willRun) {
        if (!ipTargets.length) log('Skipped port inventory: resolved IPs are not explicitly in scope. Add them to scope to enable (prevents scanning shared/CDN infrastructure).');
        else for (const ip of ipTargets) {
          if (aborted()) throw new Error('aborted');
          if (!config.ALLOW_PRIVATE_TARGETS && isBlockedIp(ip)) { log(`Skipped ${ip}: non-public`); continue; }
          if (tools.nmap.installed) { log(`Nmap ${tools.nmap.version} service detection on ${ip}`); const r = await nmapScan(config, ip, ac.signal); findings.push(...r.findings); log(`  → ${r.open.length} open port(s)`); }
          else { log(`Nmap not installed — built-in TCP connect check on ${ip}`); const r = await builtinPortScan(cctx, [ip]); findings.push(...r.findings); log(`  → ${r.open.length} open port(s): ${r.open.map((o) => o.port).join(', ') || 'none'}`); }
        }
      } else log(`Skipped port inventory: ${need('ports').reason}`);
      const m = need('metasploit');
      if (m.willRun) {
        log(`Metasploit ${tools.msf.version ?? ''}: running ${MSF_MODULES.length} allowlisted read-only scanner modules`);
        for (const ip of ipTargets) for (const mod of MSF_MODULES) {
          if (aborted()) throw new Error('aborted');
          const port = mod.path.includes('ssh') ? 22 : (target.port ?? (target.scheme === 'https' ? 443 : 80));
          try { const f = await runMsfModule(config, mod.path, ip, port, target.scheme === 'https', ac.signal); findings.push(...f); log(`  ${mod.path} → ${f.length} result(s)`); }
          catch (e: any) { if (aborted()) throw new Error('aborted'); log(`  ${mod.path} failed: ${e.message}`); }
        }
        if (!ipTargets.length) log('No explicitly in-scope IPs: Metasploit modules not run.');
      } else log(`Skipped Metasploit: ${m.reason ?? 'not selected'}`);
    });

    await phase('analysis', async (log) => {
      const seen = new Set<string>(); const uniq = findings.filter((f) => { const k = f.title + '|' + f.affectedAsset; if (seen.has(k)) return false; seen.add(k); return true; });
      uniq.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
      const ins = db.prepare('INSERT INTO findings (id,assessment_id,severity,category,title,description,affected_asset,evidence,risk_explanation,business_impact,remediation,refs,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)');
      db.transaction(() => { db.prepare('DELETE FROM findings WHERE assessment_id=?').run(id); for (const f of uniq) ins.run(uid(), id, f.severity, f.category, f.title, f.description, f.affectedAsset, f.evidence, f.riskExplanation, f.businessImpact, f.remediation, j(f.references), f.source); })();
      const counts = Object.fromEntries(SEVERITY_ORDER.map((s) => [s, uniq.filter((f) => f.severity === s).length]));
      const score = riskScore(uniq);
      db.prepare('UPDATE cyber_assessments SET risk_score=?, summary=? WHERE id=?').run(score, j({ counts, band: riskBand(score), technologies: cctx.data.technologies ?? [], dns: cctx.data.dns ?? null, tls: cctx.data.tls ?? null, http: cctx.data.http ?? null, resolved: resolvedIps }), id);
      log(`${uniq.length} unique finding(s); risk ${score}/100 (${riskBand(score)})`);
    });

    clearTimeout(timer);
    const reason = this.active.get(id)?.reason ?? (this.killSwitchOn() ? 'Global kill switch engaged' : undefined);
    const final = failure ? 'failed' : stoppedPhase ? 'stopped' : 'completed';
    // persist partial results for stopped runs too
    if (final === 'stopped' && stoppedPhase !== 'analysis') {
      const seen = new Set<string>();
      for (const f of findings) { const k = f.title + f.affectedAsset; if (seen.has(k)) continue; seen.add(k);
        db.prepare('INSERT INTO findings (id,assessment_id,severity,category,title,description,affected_asset,evidence,risk_explanation,business_impact,remediation,refs,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(uid(), id, f.severity, f.category, f.title, f.description, f.affectedAsset, f.evidence, f.riskExplanation, f.businessImpact, f.remediation, j(f.references), f.source); }
      db.prepare('UPDATE cyber_assessments SET risk_score=? WHERE id=?').run(riskScore(findings), id);
    }
    db.prepare('UPDATE cyber_assessments SET status=?, finished_at=datetime(\'now\') WHERE id=?').run(final, id);
    this.active.set(id, { ...(this.active.get(id) ?? { ac }), reason });
    // reporting runs after the final status so reports reflect the real outcome
    stoppedPhase = null; failure = null;
    await phase('reporting', async (log) => { generateReport(this.ctx, 'cyber_assessment', id, null); log('Assessment report generated'); });
    audit(db, null, `assessment.${final}`, 'assessment', id, { reason, findings: findings.length }, { org: A.organisation_id });
    const crit = findings.filter((f) => f.severity === 'critical' || f.severity === 'high').length;
    notify(db, A.organisation_id, crit ? 'warning' : 'info', `Assessment ${final}: ${A.name}`, `${findings.length} findings (${crit} critical/high).${reason ? ' ' + reason : ''}`, `/cyber/${id}`);
  }
}
