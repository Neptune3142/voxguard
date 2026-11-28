import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { makeApp, makeWav, waitFor, login } from './helpers.js';

describe('local mode (no sign-in)', () => {
  let t: Awaited<ReturnType<typeof makeApp>>;
  beforeAll(async () => { t = await makeApp({ AUTH_REQUIRED: 'false', ALLOW_PRIVATE_TARGETS: 'true' }); });

  it('opens straight in: API works without logging in', async () => {
    const me = await request(t.app).get('/api/auth/me'); expect(me.status).toBe(200); expect(me.body.authRequired).toBe(false); expect(me.body.user.role).toBe('admin');
    expect((await request(t.app).get('/api/dashboard')).status).toBe(200);
  });
  it('still requires the CSRF token on mutations (hostile web pages cannot drive the API)', async () => {
    expect((await request(t.app).post('/api/investigations').send({ title: 'No token here' })).status).toBe(403);
    const me = await request(t.app).get('/api/auth/me');
    expect((await request(t.app).post('/api/investigations').set('x-csrf-token', me.body.csrfToken).send({ title: 'With token ok' })).status).toBe(201);
  });
  it('rejects non-localhost Host headers (DNS-rebinding defence)', async () => {
    expect((await request(t.app).get('/api/dashboard').set('Host', 'evil.example.com')).status).toBe(403);
    expect((await request(t.app).get('/api/dashboard').set('Host', 'localhost:5173')).status).toBe(200);
  });
  it('sends no CORS headers, so other origins cannot read responses', async () => {
    const r = await request(t.app).get('/api/dashboard').set('Origin', 'https://evil.example.com'); expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('a microphone-style WAV recording is accepted and analysed end-to-end', async () => {
    const wav = await makeWav(t.dir); const me = await request(t.app).get('/api/auth/me');
    const up = await request(t.app).post('/api/audio').set('x-csrf-token', me.body.csrfToken).attach('media', wav, { filename: 'microphone-2026.wav', contentType: 'audio/wav' });
    expect(up.status).toBe(202);
    const a: any = await waitFor(async () => { const r = await request(t.app).get(`/api/audio/${up.body.analysisId}`); return ['completed', 'failed'].includes(r.body.status) ? r.body : null; });
    expect(a.status, a.error).toBe('completed'); expect(a.media.video).toBeNull(); expect(a.media.audio.sampleRate).toBe(48000);
    expect(a.result.classification.verdict).toBeTruthy(); expect(a.result.features.waveform.length).toBe(600);
  });
  it('rejects a fake WAV and other audio containers', async () => {
    const me = await request(t.app).get('/api/auth/me');
    for (const [buf, name] of [[Buffer.from('RIFFxxxxNOPE' + 'x'.repeat(100)), 'fake.wav'], [Buffer.from('ID3' + '\0'.repeat(200)), 'song.mp3']] as const) {
      const r = await request(t.app).post('/api/audio').set('x-csrf-token', me.body.csrfToken).attach('media', buf, { filename: name, contentType: 'audio/wav' });
      expect([415, 422]).toContain(r.status);
    }
  });
});

describe('required sign-in mode still works', () => {
  it('blocks anonymous access when AUTH_REQUIRED=true', async () => { const x = await makeApp(); expect((await request(x.app).get('/api/dashboard')).status).toBe(401); expect((await login(x.app)).csrf).toBeTruthy(); });
});

describe('live HTTPS target (TLS + header checks against a real TLS server)', () => {
  let server: https.Server, port = 0, dir = '';
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ion-tls-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}/k.pem`, '-out', `${dir}/c.pem`, '-days', '2', '-subj', '/CN=not-the-host.example'], { stdio: 'ignore' });
    server = https.createServer({ key: fs.readFileSync(`${dir}/k.pem`), cert: fs.readFileSync(`${dir}/c.pem`) }, (_q, res) => { res.writeHead(200, { 'Content-Type': 'text/html', Server: 'nginx/1.18.0' }); res.end('<html>hi</html>'); });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); port = (server.address() as AddressInfo).port;
  });
  afterAll(() => { server.close(); });
  it('detects self-signed cert, hostname mismatch, missing HSTS/CSP and version disclosure', async () => {
    const x = await makeApp({ ALLOW_PRIVATE_TARGETS: 'true' }); const s = await login(x.app);
    const r = await s.post('/api/assessments', { name: 'TLS live', target: `https://127.0.0.1:${port}`, assetName: 'tls', scopeInclude: ['127.0.0.1'], intensity: 'standard', categories: ['tls', 'http'], timeLimitMinutes: 2, authorization: { accepted: true, authorizedBy: 'Test Owner', role: 'Owner', ownershipBasis: 'owner' } });
    expect(r.status, JSON.stringify(r.body)).toBe(201); await s.post(`/api/assessments/${r.body.id}/approve`, { confirm: true });
    const a: any = await waitFor(async () => { const g = await s.get(`/api/assessments/${r.body.id}`); return ['completed', 'failed', 'stopped'].includes(g.body.status) ? g.body : null; }, 40_000);
    expect(a.status).toBe('completed');
    const titles = a.findings.map((f: any) => f.title);
    expect(titles).toEqual(expect.arrayContaining(['Self-signed certificate', 'Certificate does not match the hostname', 'HSTS not enabled', 'No Content-Security-Policy', 'Server software version disclosed']));
    expect(a.summary.tls.protocol).toMatch(/TLSv1\.[23]/);
  }, 60_000);
});
