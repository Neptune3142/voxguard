import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '../config.js';
import { createContext } from '../bootstrap.js';
import { createApp } from '../app.js';
import { bootstrapAdmin, createUser, ensureOrg } from '../lib/users.js';
import { hashToken } from '../middleware/auth.js';
import { startLab } from './lab.js';
import { buildDemoMedia } from './media.js';

/**
 * `npm run seed:demo` — builds demo MP4s, starts the local lab target and drives the REAL API
 * (real FFmpeg extraction, real DSP, real model inference if the ML service is up, real scans of the lab).
 * Records are flagged is_demo=1 and shown with DEMO badges. Nothing here is fabricated output.
 */
const repoRoot = path.resolve(process.cwd(), '../..');
const cfg = loadConfig({ ...process.env, ALLOW_PRIVATE_TARGETS: 'true' });
const ctx = createContext(cfg);
const boot = bootstrapAdmin(ctx.db, cfg.BOOTSTRAP_ADMIN_EMAIL, cfg.BOOTSTRAP_ADMIN_PASSWORD);
if (boot.created) console.log(`Created admin ${cfg.BOOTSTRAP_ADMIN_EMAIL} — password: ${boot.password}`);
const org = ensureOrg(ctx.db, 'Default Organisation');
let admin = ctx.db.prepare("SELECT id,email FROM users WHERE role='admin' ORDER BY created_at LIMIT 1").get() as any;
if (!ctx.db.prepare("SELECT 1 FROM users WHERE email='analyst@ion.local'").get()) createUser(ctx.db, { email: 'analyst@ion.local', name: 'Demo Analyst', password: crypto.randomBytes(12).toString('base64url'), role: 'analyst', orgId: org });

const token = crypto.randomBytes(24).toString('hex'), csrf = crypto.randomBytes(24).toString('hex');
ctx.db.prepare("INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,datetime('now','+1 hour'))").run(hashToken(token), admin.id, csrf);
const server = createApp(ctx).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
const H = { Cookie: `ion_sid=${token}`, 'x-csrf-token': csrf, 'Content-Type': 'application/json' };
const api = async (method: string, p: string, body?: unknown) => { const r = await fetch(base + p, { method, headers: H, body: body ? JSON.stringify(body) : undefined }); const d: any = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${d.error}`); return d; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const demoIds: Record<string, string[]> = { audio_files: [], audio_analyses: [], cyber_assessments: [], investigations: [], reports: [] };

console.log('1/4 Building demo media with FFmpeg …');
const clips = await buildDemoMedia(cfg, path.join(repoRoot, 'demo/media'), path.resolve(repoRoot, '../deepfake-audio-detector/audio'));
console.log(`    ${clips.length} clip(s) in demo/media/`);

const inv = await api('POST', '/investigations', { title: '[DEMO] Suspected executive voice-clone + exposed web asset', description: 'Demonstration investigation linking audio authenticity checks with an external exposure assessment. DEMO DATA — flagged in the UI.' });
demoIds.investigations.push(inv.id);

console.log('2/4 Analysing demo audio through the real pipeline …');
const aids: string[] = [];
for (const c of clips) {
  const buf = fs.readFileSync(c.file);
  const fd = new FormData(); fd.append('media', new Blob([buf], { type: 'video/mp4' }), path.basename(c.file)); fd.append('investigationId', inv.id);
  const r = await fetch(base + '/audio', { method: 'POST', headers: { Cookie: H.Cookie, 'x-csrf-token': csrf }, body: fd });
  const d: any = await r.json(); if (!r.ok) throw new Error('upload failed: ' + d.error);
  aids.push(d.analysisId); demoIds.audio_files.push(d.fileId); demoIds.audio_analyses.push(d.analysisId);
  await api('POST', `/investigations/${inv.id}/evidence`, { kind: 'file', title: `Source clip: ${path.basename(c.file)}`, content: `${c.label}. ${c.expectation}`, sourceRef: d.analysisId });
}
for (const id of aids) { for (let i = 0; i < 180; i++) { const a = await api('GET', `/audio/${id}`); if (['completed', 'failed'].includes(a.status)) { console.log(`    ${a.file.name}: ${a.status} → ${a.verdict ?? a.error} (risk ${a.riskScore ?? '—'}, reliability ${a.modelReliability ?? '—'})`); break; } await sleep(1000); } }

console.log('3/4 Starting lab target and assessing it …');
const lab = await startLab(9080);
const a = await api('POST', '/assessments', {
  name: '[DEMO] External posture — ION Lab Target', target: 'http://127.0.0.1:9080', assetName: 'ION Lab Target (local demo)', scopeInclude: ['127.0.0.1'], scopeExclude: [], assessmentType: 'external_posture', intensity: 'standard',
  categories: ['dns', 'tls', 'http', 'exposure'], timeLimitMinutes: 5, investigationId: inv.id,
  authorization: { accepted: true, authorizedBy: 'ION Demo Administrator', role: 'Owner of the local lab target', ownershipBasis: 'owner', referenceId: 'DEMO-LAB' },
});
demoIds.cyber_assessments.push(a.id); lab.tokens.add(a.verificationToken);
await api('POST', `/assessments/${a.id}/approve`, { confirm: true });
for (let i = 0; i < 120; i++) { const s = await api('GET', `/assessments/${a.id}`); if (['completed', 'failed', 'stopped'].includes(s.status)) { console.log(`    assessment ${s.status}: ${s.findings.length} findings, risk ${s.riskScore}`); break; } await sleep(1000); }
await lab.close();

console.log('4/4 Generating reports and flagging demo records …');
const rep1 = await api('POST', '/reports', { kind: 'investigation', sourceId: inv.id });
for (const t of ['audio_analyses', 'cyber_assessments']) for (const id of demoIds[t]) {
  const rows = ctx.db.prepare('SELECT id FROM reports WHERE source_id=?').all(id) as any[]; rows.forEach((x) => demoIds.reports.push(x.id));
}
demoIds.reports.push(rep1.id);
const mark = (table: string, ids: string[]) => ids.forEach((id) => ctx.db.prepare(`UPDATE ${table} SET is_demo=1 WHERE id=?`).run(id));
for (const [t, ids] of Object.entries(demoIds)) mark(t, ids);
ctx.db.prepare("UPDATE assets SET is_demo=1 WHERE value='127.0.0.1'").run();
ctx.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token));
console.log('Done. Start the app (npm run dev) and sign in. Demo records carry a DEMO badge.');
server.close(); ctx.db.close(); process.exit(0);
