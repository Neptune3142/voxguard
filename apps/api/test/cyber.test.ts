import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { login, makeApp, waitFor } from './helpers.js';
import { startLab } from '../src/seed/lab.js';
import { ScopeGuard, parseScopeEntry, parseTarget, isBlockedIp } from '../src/cyber/targets.js';
import { parseNmapXml, parseMsfOutput, isAllowedModule, MSF_MODULES } from '../src/cyber/tools.js';
import { buildPlan } from '../src/cyber/plan.js';
import { riskScore, riskBand } from '../src/cyber/findings.js';

let t: Awaited<ReturnType<typeof makeApp>>, lab: Awaited<ReturnType<typeof startLab>>, slow: Awaited<ReturnType<typeof startLab>>;
const auth = (over: any = {}) => ({ accepted: true, authorizedBy: 'Test Owner', role: 'CTO', ownershipBasis: 'owner', referenceId: 'T-1', ...over });
const body = (port: number, over: any = {}) => ({ name: 'Test assessment', target: `http://127.0.0.1:${port}`, assetName: 'Lab', scopeInclude: ['127.0.0.1'], scopeExclude: [], intensity: 'standard', categories: ['dns', 'tls', 'http', 'exposure'], timeLimitMinutes: 2, authorization: auth(), ...over });

beforeAll(async () => { t = await makeApp({ ALLOW_PRIVATE_TARGETS: 'true' }); lab = await startLab(0); slow = await startLab(0, { delayMs: 1500 }); });
afterAll(async () => { await lab.close(); await slow.close(); });
const status = async (s: any, id: string, until: string[]) => waitFor(async () => { const r = await s.get(`/api/assessments/${id}`); return until.includes(r.body.status) ? r.body : null; }, 40_000);

describe('target validation & SSRF', () => {
  it('rejects malformed targets', () => {
    for (const bad of ['', 'a;rm -rf /', 'http://user:pw@example.com', 'ftp://example.com', 'exa mple.com', 'localhost', 'x'.repeat(400)]) expect(() => parseTarget(bad), bad).toThrow();
    expect(parseTarget('Example.COM/path?x=1').host).toBe('example.com');
  });
  it('treats private, loopback, link-local and metadata ranges as blocked', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1']) expect(isBlockedIp(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(isBlockedIp(ip), ip).toBe(false);
  });
  it('blocks private targets at creation when ALLOW_PRIVATE_TARGETS is off', async () => {
    const x = await makeApp(); const s = await login(x.app);
    for (const target of ['http://127.0.0.1', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.5']) {
      const r = await s.post('/api/assessments', body(80, { target, scopeInclude: [new URL(target).hostname] }));
      expect(r.status, target).toBe(403); expect(r.body.code).toBe('blocked_target');
    }
  });
  it('API rejects invalid targets with 400', async () => {
    const s = await login(t.app);
    expect((await s.post('/api/assessments', body(80, { target: 'not a target;' }))).status).toBe(400);
  });
});

describe('scope enforcement', () => {
  it('ScopeGuard: exact, wildcard (subdomains only), CIDR, and exclusions always win', () => {
    const g = new ScopeGuard(['example.com', '*.shop.example.com', '203.0.113.0/30'], ['admin.shop.example.com', '203.0.113.2'], true);
    expect(g.inScope('example.com')).toBe(true);
    expect(g.inScope('www.example.com')).toBe(false);             // exact entry does not cover subdomains
    expect(g.inScope('a.shop.example.com')).toBe(true);
    expect(g.inScope('shop.example.com')).toBe(false);            // wildcard excludes apex
    expect(g.inScope('admin.shop.example.com')).toBe(false);      // excluded
    expect(g.inScope('203.0.113.1')).toBe(true);
    expect(g.inScope('203.0.113.2')).toBe(false);                 // excluded IP inside CIDR
    expect(() => g.assert('evil.com')).toThrow(/not within/);
    expect(() => g.assert('admin.shop.example.com')).toThrow(/excluded/);
  });
  it('rejects oversized CIDR and malformed scope entries', () => {
    for (const bad of ['10.0.0.0/8', '*', '*.com.*', 'not a host', '1.2.3.4/33']) expect(() => parseScopeEntry(bad), bad).toThrow();
  });
  it('refuses to create an assessment whose target is excluded or outside scope', async () => {
    const s = await login(t.app);
    expect((await s.post('/api/assessments', body(lab.port, { scopeExclude: ['127.0.0.1'] }))).status).toBe(403);
    expect((await s.post('/api/assessments', body(lab.port, { scopeInclude: ['10.9.9.9'] }))).status).toBe(403);
  });
});

describe('authorisation workflow', () => {
  it('requires an explicit authorisation declaration', async () => {
    const s = await login(t.app);
    expect((await s.post('/api/assessments', body(lab.port, { authorization: auth({ accepted: false }) }))).status).toBe(400);
    expect((await s.post('/api/assessments', body(lab.port, { authorization: undefined }))).status).toBe(400);
    expect((await s.post('/api/assessments', body(lab.port, { authorization: auth({ authorizedBy: '' }) }))).status).toBe(400);
  });
  it('records the declaration and writes an audit event', async () => {
    const s = await login(t.app); const r = await s.post('/api/assessments', body(lab.port));
    expect(r.status).toBe(201); expect(r.body.status).toBe('planned'); expect(r.body.authorization.authorizedBy).toBe('Test Owner');
    expect(r.body.jobs).toHaveLength(5); expect(r.body.plan.find((p: any) => p.id === 'ports').willRun).toBe(false);
    const act = await s.get('/api/activity'); expect(act.body.items.some((e: any) => e.action === 'assessment.created')).toBe(true);
  });
  it('does not run until approved, and requires confirm:true', async () => {
    const s = await login(t.app); const r = await s.post('/api/assessments', body(lab.port));
    expect((await s.post(`/api/assessments/${r.body.id}/approve`, {})).status).toBe(400);
    expect((await s.get(`/api/assessments/${r.body.id}`)).body.status).toBe('planned');
  });
  it('active intensity requires verified ownership; verification succeeds with the published token', async () => {
    const s = await login(t.app);
    const r = await s.post('/api/assessments', body(lab.port, { intensity: 'active', categories: ['http', 'ports', 'metasploit'] }));
    expect((await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true })).status).toBe(403);
    expect((await s.post(`/api/assessments/${r.body.id}/verify`)).status).toBe(422);
    lab.tokens.add(r.body.verificationToken);
    const v = await s.post(`/api/assessments/${r.body.id}/verify`); expect(v.status).toBe(200); expect(v.body.method).toBe('well-known-file');
    expect((await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true })).status).toBe(202);
    const done = await status(s, r.body.id, ['completed', 'failed', 'stopped']);
    expect(done.jobs.find((j: any) => j.phase === 'assessment').log.join('\n')).toMatch(/Metasploit|port/i);
    expect(done.plan.find((p: any) => p.id === 'metasploit')).toBeTruthy();
  }, 60_000);
  it('viewers cannot create assessments', async () => {
    const s = await login(t.app, 'viewer@test.io'); expect((await s.post('/api/assessments', body(lab.port))).status).toBe(403);
  });
});

describe('job lifecycle, findings and reports', () => {
  it('runs against the lab target, stores severity-ranked findings with evidence & remediation, and generates a report', async () => {
    const s = await login(t.app); const r = await s.post('/api/assessments', body(lab.port));
    await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true });
    const a = await status(s, r.body.id, ['completed', 'failed', 'stopped']);
    expect(a.status).toBe('completed');
    const titles = a.findings.map((f: any) => f.title);
    expect(titles).toContain('Environment file (.env) is publicly accessible');
    expect(titles).toContain('Git repository metadata is publicly accessible');
    expect(titles).toContain('CORS reflects arbitrary origins with credentials');
    expect(a.findings[0].severity).toBe('critical');
    for (const f of a.findings) for (const k of ['description', 'affectedAsset', 'evidence', 'riskExplanation', 'businessImpact', 'remediation']) expect(f[k], `${f.title}.${k}`).toBeTruthy();
    expect(a.findings.map((f: any) => f.evidence).join('\n')).not.toContain('FAKE-NOT-A-REAL-SECRET'); // secrets never copied into evidence
    expect(a.riskScore).toBeGreaterThan(40);
    expect(a.jobs.map((j: any) => j.status)).toEqual(['completed', 'completed', 'completed', 'completed', 'completed']);
    const rep = await s.get(`/api/reports/${a.reportId}`);
    for (const h of ['## 1. Executive summary', '## 2. Scope and authorisation record', '## 3. Methodology', '## 4. Asset inventory', '## 5. Risk overview', '## 6. Findings', '## 7. Remediation roadmap', '## 8. Technical appendix']) expect(rep.body.markdown).toContain(h);
    expect(rep.body.markdown).toContain('Test Owner');
  }, 60_000);
  it('keeps passive assessments passive (no standard-level probes)', async () => {
    const s = await login(t.app); const r = await s.post('/api/assessments', body(lab.port, { intensity: 'passive' }));
    await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true });
    const a = await status(s, r.body.id, ['completed', 'failed', 'stopped']);
    expect(a.findings.map((f: any) => f.title)).not.toContain('Environment file (.env) is publicly accessible');
    expect(a.jobs.find((j: any) => j.phase === 'assessment').log.join('\n')).toMatch(/Requires "standard" intensity/);
  }, 40_000);
  it('stop: a queued assessment can be stopped before it starts', async () => {
    const s = await login(t.app); t.ctx.runner.concurrency = 0;
    const r = await s.post('/api/assessments', body(lab.port)); await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true });
    expect((await s.get(`/api/assessments/${r.body.id}`)).body.status).toBe('queued');
    expect((await s.post(`/api/assessments/${r.body.id}/stop`)).status).toBe(202);
    expect((await s.get(`/api/assessments/${r.body.id}`)).body.status).toBe('stopped');
    t.ctx.runner.concurrency = 2;
  });
  it('stop: a running assessment is aborted and marked stopped with partial results preserved', async () => {
    const s = await login(t.app); const r = await s.post('/api/assessments', body(slow.port));
    await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true });
    await waitFor(async () => (await s.get(`/api/assessments/${r.body.id}`)).body.status === 'running');
    expect((await s.post(`/api/assessments/${r.body.id}/stop`)).status).toBe(202);
    const a = await status(s, r.body.id, ['stopped', 'completed', 'failed']);
    expect(a.status).toBe('stopped');
    expect(a.jobs.some((j: any) => j.status === 'stopped')).toBe(true);
    expect(a.reportId).toBeTruthy();
  }, 40_000);
  it('time limit stops a running assessment', async () => {
    const x = await makeApp({ ALLOW_PRIVATE_TARGETS: 'true' }); const s = await login(x.app); const slower = await startLab(0, { delayMs: 3000 });
    const r = await s.post('/api/assessments', body(slower.port)); x.ctx.db.prepare('UPDATE cyber_assessments SET time_limit_seconds=1 WHERE id=?').run(r.body.id);
    await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true });
    const a = await status(s, r.body.id, ['stopped', 'completed', 'failed']); expect(a.status).toBe('stopped');
    await slower.close();
  }, 40_000);
  it('kill switch blocks new assessments and aborts running ones; only admins can use it', async () => {
    const s = await login(t.app); const analyst = await login(t.app, 'analyst@test.io');
    expect((await analyst.post('/api/settings/kill-switch', { on: true })).status).toBe(403);
    const r = await s.post('/api/assessments', body(slow.port)); await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true });
    await waitFor(async () => (await s.get(`/api/assessments/${r.body.id}`)).body.status === 'running');
    expect((await s.post('/api/settings/kill-switch', { on: true })).status).toBe(200);
    expect((await status(s, r.body.id, ['stopped', 'completed', 'failed'])).status).toBe('stopped');
    expect((await s.post('/api/assessments', body(lab.port))).status).toBe(423);
    await s.post('/api/settings/kill-switch', { on: false });
    expect((await s.post('/api/assessments', body(lab.port))).status).toBe(201);
  }, 60_000);
});

describe('tool adapters and parsers', () => {
  it('Metasploit: only allowlisted read-only scanner modules are executable', () => {
    expect(MSF_MODULES.every((m) => m.path.startsWith('auxiliary/scanner/'))).toBe(true);
    for (const bad of ['exploit/multi/handler', 'exploit/unix/ftp/vsftpd_234_backdoor', 'payload/linux/x64/shell_reverse_tcp', 'auxiliary/scanner/ssh/ssh_login', 'auxiliary/dos/tcp/synflood', 'auxiliary/scanner/http/http_version; exploit', 'post/linux/gather/hashdump']) expect(isAllowedModule(bad), bad).toBe(false);
    expect(isAllowedModule('auxiliary/scanner/http/http_version')).toBe(true);
  });
  it('parses Metasploit scanner output into informational findings', () => {
    const f = parseMsfOutput('auxiliary/scanner/http/http_version', '[*] Scanning\n[+] 127.0.0.1:80 Apache/2.4.49 (Unix)\n[*] done', '127.0.0.1:80');
    expect(f).toHaveLength(1); expect(f[0].severity).toBe('informational'); expect(f[0].evidence).toContain('Apache/2.4.49'); expect(f[0].source).toBe('metasploit');
    expect(parseMsfOutput('auxiliary/scanner/http/http_version', '[*] nothing', 'x')).toHaveLength(0);
  });
  it('parses Nmap XML open ports with service versions', () => {
    const xml = '<port protocol="tcp" portid="22"><state state="open"/><service name="ssh" product="OpenSSH" version="8.9"/></port><port protocol="tcp" portid="23"><state state="closed"/></port><port protocol="tcp" portid="6379"><state state="open"/><service name="redis"/></port>';
    const open = parseNmapXml(xml, '203.0.113.9'); expect(open.map((o) => o.port)).toEqual([22, 6379]); expect(open[0].detail).toBe('ssh OpenSSH 8.9');
  });
  it('the plan reports Metasploit as skipped (not simulated) when it is not installed', () => {
    const p = buildPlan(['metasploit', 'ports'], 'active', { nmap: { installed: false } as any, msf: { installed: false } as any }, true);
    expect(p.find((x) => x.id === 'metasploit')).toMatchObject({ willRun: false }); expect(p.find((x) => x.id === 'metasploit')!.reason).toMatch(/not installed/);
    expect(p.find((x) => x.id === 'ports')!.willRun).toBe(true);
  });
  it('risk scoring is bounded and banded', () => {
    expect(riskScore([])).toBe(0); expect(riskScore(Array(10).fill({ severity: 'critical' }))).toBe(100);
    expect(riskBand(5)).toBe('Low'); expect(riskBand(45)).toBe('High');
  });
});
