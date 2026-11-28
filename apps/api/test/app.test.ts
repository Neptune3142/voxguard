import { describe, expect, it, beforeAll } from 'vitest';
import request from 'supertest';
import { PASSWORD, login, makeApp } from './helpers.js';
import { openDb, migrate } from '../src/db/index.js';

let t: Awaited<ReturnType<typeof makeApp>>;
beforeAll(async () => { t = await makeApp(); });

describe('authentication & sessions', () => {
  it('protects every API route', async () => {
    for (const p of ['/api/dashboard', '/api/audio', '/api/assessments', '/api/investigations', '/api/reports', '/api/assets', '/api/settings', '/api/activity']) expect((await request(t.app).get(p)).status, p).toBe(401);
  });
  it('rejects bad credentials with a generic error and logs the attempt', async () => {
    const r = await request(t.app).post('/api/auth/login').send({ email: 'admin@test.io', password: 'wrong' });
    expect(r.status).toBe(401); expect(r.body.error).toBe('Invalid credentials');
    expect((await request(t.app).post('/api/auth/login').send({ email: 'nobody@test.io', password: 'x' })).body.error).toBe('Invalid credentials');
    expect(t.ctx.db.prepare("SELECT COUNT(*) c FROM audit_events WHERE action='auth.login_failed'").get()).toMatchObject({ c: 2 });
  });
  it('sets an httpOnly SameSite session cookie and never stores raw tokens', async () => {
    const r = await request(t.app).post('/api/auth/login').send({ email: 'admin@test.io', password: PASSWORD });
    const cookie = String(r.headers['set-cookie']); expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Lax/);
    const raw = /ion_sid=([^;]+)/.exec(cookie)![1];
    expect(t.ctx.db.prepare('SELECT 1 FROM sessions WHERE token_hash=?').get(raw)).toBeUndefined();
  });
  it('enforces CSRF on mutations', async () => {
    const s = await login(t.app);
    expect((await s.agent.post('/api/investigations').send({ title: 'No csrf header' })).status).toBe(403);
    expect((await s.agent.post('/api/investigations').set('x-csrf-token', 'wrong').send({ title: 'Bad csrf' })).status).toBe(403);
    expect((await s.post('/api/investigations', { title: 'Good csrf token' })).status).toBe(201);
  });
  it('logout invalidates the session', async () => {
    const s = await login(t.app); expect((await s.get('/api/auth/me')).status).toBe(200);
    await s.post('/api/auth/logout'); expect((await s.get('/api/auth/me')).status).toBe(401);
  });
  it('sets secure headers and hides framework fingerprint', async () => {
    const r = await request(t.app).get('/api/health'); expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['content-security-policy']).toContain("default-src 'self'"); expect(r.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('RBAC & validation', () => {
  it('viewers are read-only; analysts cannot administer', async () => {
    const v = await login(t.app, 'viewer@test.io'); expect((await v.get('/api/dashboard')).status).toBe(200);
    expect((await v.post('/api/investigations', { title: 'Viewer attempt' })).status).toBe(403);
    const a = await login(t.app, 'analyst@test.io');
    expect((await a.post('/api/settings/users', { email: 'x@y.io', name: 'X Y', password: 'a-very-long-password', role: 'admin' })).status).toBe(403);
  });
  it('validates request bodies with Zod and returns structured errors', async () => {
    const s = await login(t.app); const r = await s.post('/api/investigations', { title: 'x' });
    expect(r.status).toBe(400); expect(r.body.details.fieldErrors.title).toBeTruthy();
    expect((await s.agent.post('/api/investigations').set('x-csrf-token', s.csrf).set('content-type', 'application/json').send('{bad json')).status).toBe(400);
    expect((await s.post('/api/reports', { kind: 'nope', sourceId: 'x' })).status).toBe(400);
  });
  it('isolates organisations', async () => {
    const s = await login(t.app); const inv = await s.post('/api/investigations', { title: 'Org A secret case' });
    const { createUser, ensureOrg } = await import('../src/lib/users.js');
    createUser(t.ctx.db, { email: 'other@b.io', name: 'Other', password: PASSWORD, role: 'admin', orgId: ensureOrg(t.ctx.db, 'Org B') });
    const o = await login(t.app, 'other@b.io');
    expect((await o.get(`/api/investigations/${inv.body.id}`)).status).toBe(404);
    expect((await o.get('/api/investigations')).body.items).toHaveLength(0);
  });
});

describe('investigations (shared layer) & dashboard', () => {
  it('links assessments and notes without merging risk dimensions; reports keep them separate', async () => {
    const s = await login(t.app); const inv = await s.post('/api/investigations', { title: 'Linked case study' });
    expect((await s.post(`/api/investigations/${inv.body.id}/notes`, { body: 'Initial triage note' })).status).toBe(201);
    expect((await s.post(`/api/investigations/${inv.body.id}/evidence`, { title: 'Call recording', kind: 'file' })).status).toBe(201);
    expect((await s.post(`/api/investigations/${inv.body.id}/links`, { kind: 'assessment', refId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    const d = await s.get(`/api/investigations/${inv.body.id}`); expect(d.body.notes).toHaveLength(1); expect(d.body.timeline.length).toBeGreaterThan(2);
    const rep = await s.post(`/api/investigations/${inv.body.id}/report`); const body = (await s.get(`/api/reports/${rep.body.id}`)).body.markdown;
    expect(body).toContain('separate risk dimensions'); expect(body).not.toMatch(/combined risk score/i);
  });
  it('dashboard returns live metrics (zero on an empty org, no fabricated numbers)', async () => {
    const s = await login(t.app); const d = (await s.get('/api/dashboard')).body;
    expect(d.metrics.audioAnalysed).toBe(0); expect(d.metrics.criticalHigh).toBe(0); expect(d.trend).toHaveLength(14); expect(d.hasDemoData).toBe(false);
    expect(d.system.models[0].available).toBe(true);
  });
});

describe('database', () => {
  it('migrations are idempotent and enforce foreign keys', () => {
    const db = openDb(':memory:'); expect(migrate(db)).toEqual([]);
    expect(() => db.prepare("INSERT INTO findings (id,assessment_id,severity,category,title,description,affected_asset,evidence,risk_explanation,business_impact,remediation,source) VALUES ('f','missing','low','c','t','d','a','e','r','b','m','s')").run()).toThrow(/FOREIGN KEY/);
    expect(() => db.prepare("INSERT INTO organisations (id,name) VALUES ('1','A'),('2','A')").run()).toThrow(/UNIQUE/);
    expect(() => db.prepare("INSERT INTO users (id,email,name,password_hash,role,organisation_id) VALUES ('u','e','n','h','root','x')").run()).toThrow();
  });
});
