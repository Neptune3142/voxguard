import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { createContext } from '../src/bootstrap.js';
import { createApp } from '../src/app.js';
import { openDb } from '../src/db/index.js';
import { createUser, ensureOrg } from '../src/lib/users.js';
import { ModelRegistry, type ModelAdapter, type ModelStatus } from '../src/audio/models.js';
import { run } from '../src/lib/proc.js';
import { ffmpegBin } from '../src/audio/media.js';

export const PASSWORD = 'correct-horse-battery-1';
export class FakeModel implements ModelAdapter {
  id = 'keras-mel-cnn';
  constructor(public available = true, public pAi = 0.95) {}
  async status(): Promise<ModelStatus> { return { id: this.id, name: 'Fake model', version: 'test', available: this.available, calibrated: false, error: this.available ? null : 'model offline (test)', notes: '' }; }
  async predict() { return { windows: 3, pAiMean: this.pAi, pAiMax: this.pAi, pAiMedian: this.pAi, inferenceMs: 1, segments: [0, 1.7, 3.5].map((st) => ({ start: st, end: st + 3.5, p_ai: this.pAi, p_human: 1 - this.pAi })) }; }
}

export async function makeApp(env: Record<string, string> = {}, model: ModelAdapter = new FakeModel()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ion-test-'));
  const config = loadConfig({ NODE_ENV: 'test', DATA_DIR: dir, AUTH_REQUIRED: 'true', ...env } as any);
  const db = openDb(':memory:');
  const ctx = createContext(config, db, new ModelRegistry([model]));
  const org = ensureOrg(db, 'Test Org');
  createUser(db, { email: 'admin@test.io', name: 'Admin', password: PASSWORD, role: 'admin', orgId: org });
  createUser(db, { email: 'analyst@test.io', name: 'Analyst', password: PASSWORD, role: 'analyst', orgId: org });
  createUser(db, { email: 'viewer@test.io', name: 'Viewer', password: PASSWORD, role: 'viewer', orgId: org });
  const app = createApp(ctx);
  return { app, ctx, dir };
}

export async function login(app: any, email = 'admin@test.io') {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/login').send({ email, password: PASSWORD });
  if (r.status !== 200) throw new Error('login failed ' + r.status);
  const csrf = r.body.csrfToken as string;
  return { agent, csrf, post: (u: string, b?: any) => agent.post(u).set('x-csrf-token', csrf).send(b), get: (u: string) => agent.get(u), patch: (u: string, b: any) => agent.patch(u).set('x-csrf-token', csrf).send(b) };
}

/** Makes a small real MP4 (tremolo tone + video) with the bundled FFmpeg. */
export async function makeMp4(dir: string, seconds = 6, name = 'tone.mp4') {
  const f = path.join(dir, name);
  const r = await run(ffmpegBin(loadConfig({} as any)), ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=180:duration=${seconds}`, '-f', 'lavfi', '-i', `color=c=black:s=160x90:r=5:d=${seconds}`, '-af', 'tremolo=f=3:d=0.9,volume=0.8', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f], { timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error('ffmpeg failed: ' + r.stderr);
  return f;
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function waitFor<T>(fn: () => Promise<T | null | false>, ms = 60_000): Promise<T> {
  const t = Date.now();
  for (;;) { const v = await fn(); if (v) return v as T; if (Date.now() - t > ms) throw new Error('waitFor timeout'); await sleep(150); }
}

/** Small real WAV (tremolo tone), like a browser microphone recording. */
export async function makeWav(dir: string, seconds = 5, name = 'rec.wav') {
  const f = path.join(dir, name);
  const r = await run(ffmpegBin(loadConfig({} as any)), ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=170:duration=${seconds}`, '-af', 'tremolo=f=3:d=0.9,volume=0.8', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', f], { timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error('ffmpeg failed: ' + r.stderr);
  return f;
}
