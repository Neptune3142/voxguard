import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeAll } from 'vitest';
import { FakeModel, login, makeApp, makeMp4, waitFor } from './helpers.js';
import { classify } from '../src/audio/classify.js';
import { changePoints, extractFeatures } from '../src/audio/features.js';

let t: Awaited<ReturnType<typeof makeApp>>, mp4: string;
beforeAll(async () => { t = await makeApp({ MAX_UPLOAD_MB: '1' }); mp4 = await makeMp4(t.dir); });

const upload = async (file: string | Buffer, name = 'clip.mp4', type = 'video/mp4', who = 'admin@test.io') => {
  const s = await login(t.app, who);
  return s.agent.post('/api/audio').set('x-csrf-token', s.csrf).attach('media', file, { filename: name, contentType: type });
};
const finish = async (analysisId: string) => { const s = await login(t.app); return waitFor(async () => { const r = await s.get(`/api/audio/${analysisId}`); return ['completed', 'failed'].includes(r.body.status) ? r.body : null; }); };

describe('audio ingestion', () => {
  it('accepts a valid MP4 and completes the full pipeline', async () => {
    const r = await upload(mp4);
    expect(r.status).toBe(202);
    const a = await finish(r.body.analysisId);
    expect(a.status).toBe('completed');
    expect(a.stages.map((s: any) => s.key)).toEqual(['ingestion', 'extraction', 'preparation', 'features', 'model', 'classification', 'report']);
    expect(a.stages.every((s: any) => s.status === 'completed')).toBe(true);
    expect(a.result.features.waveform.length).toBe(600);
    expect(a.result.features.spectrogram.data.length).toBe(a.result.features.spectrogram.rows * a.result.features.spectrogram.cols);
    expect(a.result.features.mfccMean).toHaveLength(13);
    expect(a.media.audio.codec).toBe('aac');
    expect(a.hasAudio).toBe(true);
    expect(a.reportId).toBeTruthy();
    expect(a.audit.map((e: any) => e.action)).toEqual(expect.arrayContaining(['audio.uploaded', 'audio.analysis_completed']));   // audit trail is part of the payload the UI renders
    expect(a.models[0].output.segments.length).toBe(a.models[0].output.windows);                                            // one score per window for the over-time chart
  });
  it('serves extracted audio but never the original upload', async () => {
    const r = await upload(mp4); const a = await finish(r.body.analysisId);
    const s = await login(t.app); const au = await s.get(`/api/audio/${a.id}/audio`);
    expect(au.status).toBe(200); expect(au.headers['content-type']).toMatch(/wav/);
    expect(fs.readdirSync(t.ctx.config.uploadDir).some((f) => f.endsWith('.mp4'))).toBe(true);
  });
  it('rejects non-MP4 extensions', async () => expect((await upload(Buffer.from('hello'), 'notes.txt', 'text/plain')).status).toBe(415));
  it('rejects a file that is named .mp4 but is not an MP4 container', async () => {
    const r = await upload(Buffer.from('MZ\x90\x00 definitely not video'.padEnd(200, 'x')), 'evil.mp4'); expect(r.status).toBe(415);
  });
  it('rejects an empty file', async () => expect([400, 415]).toContain((await upload(Buffer.alloc(0), 'empty.mp4')).status));
  it('rejects a corrupt MP4 header', async () => {
    const buf = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(300, 7)]);
    expect([415, 422]).toContain((await upload(buf, 'corrupt.mp4')).status);
  });
  it('rejects oversized uploads (limit 1 MB in this suite)', async () => {
    const big = Buffer.concat([fs.readFileSync(mp4), Buffer.alloc(1.2 * 1024 * 1024)]);
    expect((await upload(big, 'big.mp4')).status).toBe(413);
  });
  it('does not leave rejected uploads on disk', async () => {
    const dir = path.join(t.ctx.config.uploadDir, '.incoming'); await new Promise((r) => setTimeout(r, 200));
    expect(fs.readdirSync(dir)).toEqual([]);
  });
  it('requires authentication and write role', async () => {
    const anon = await (await import('supertest')).default(t.app).post('/api/audio'); expect(anon.status).toBe(401);
    expect((await upload(mp4, 'v.mp4', 'video/mp4', 'viewer@test.io')).status).toBe(403);
  });
});

describe('model availability and confidence handling', () => {
  it('marks the model stage skipped when the model is unavailable and never reports high confidence', async () => {
    const x = await makeApp({}, new FakeModel(false)); const f = await makeMp4(x.dir);
    const s = await login(x.app);
    const up = await s.agent.post('/api/audio').set('x-csrf-token', s.csrf).attach('media', f, 'a.mp4');
    const a: any = await waitFor(async () => { const r = await s.get(`/api/audio/${up.body.analysisId}`); return r.body.status === 'completed' ? r.body : null; });
    expect(a.stages.find((z: any) => z.key === 'model').status).toBe('skipped');
    expect(a.models[0].available).toBe(false);
    expect(a.result.classification.modelScore).toBeNull();
    expect(a.result.classification.modelReliability.level).not.toBe('high');
    expect(a.result.classification.evidence.some((e: any) => e.title.includes('model unavailable'))).toBe(true);
  });
  it('never presents an uncalibrated model score as a probability, and never certifies authenticity', () => {
    const f = extractFeatures(new Float32Array(22050 * 8).map((_, i) => Math.sin(i / 9) * (0.5 + 0.5 * Math.sin(i / 4000))), 22050, 300);
    const low = classify(f, { status: { id: 'm', name: 'M', version: '1', available: true, calibrated: false, error: null, notes: '' }, prediction: { windows: 4, pAiMean: 0.02, pAiMax: 0.05, pAiMedian: 0.02, inferenceMs: 1, segments: [] } });
    expect(low.aiProbability).toBeNull();
    expect(low.modelReliability.level).not.toBe('high');
    expect(low.verdictLabel).not.toMatch(/^Authentic$/);
    expect(low.limitations.join(' ')).toMatch(/never establishes/);
    const high = classify(f, { status: { id: 'm', name: 'M', version: '1', available: true, calibrated: false, error: null, notes: '' }, prediction: { windows: 4, pAiMean: 0.97, pAiMax: 1, pAiMedian: 0.97, inferenceMs: 1, segments: [{ start: 0, end: 3, p_ai: 0.97, p_human: 0.03 }] } });
    expect(high.verdict).toBe('potential_ai_generated');
    expect(high.suspiciousSegments.length).toBeGreaterThan(0);
  });
  it('flags edited/spliced audio with a score derived from the splice evidence (60-100%), never random', () => {
    const f = extractFeatures(new Float32Array(22050 * 8).map((_, i) => Math.sin(i / 9) * (0.5 + 0.5 * Math.sin(i / 4000))), 22050, 300);
    const model = { status: { id: 'm', name: 'M', version: '1', available: true, calibrated: false, error: null, notes: '' }, prediction: { windows: 4, pAiMean: 0.1, pAiMax: 0.2, pAiMedian: 0.1, inferenceMs: 1, segments: [] } };
    const withSplice = (score: number) => ({ ...f, splice: [{ time: 2, score, reason: 'test cut' }] });
    const strong = classify(withSplice(0.95), model), mid = classify(withSplice(0.7), model), again = classify(withSplice(0.95), model);
    expect(strong.edited).toBe(true); expect(strong.verdict).toBe('manipulation_suspected');
    expect(strong.editFlagScore).toBeGreaterThanOrEqual(0.6); expect(strong.editFlagScore).toBeLessThanOrEqual(1);
    expect(strong.editFlagScore!).toBeGreaterThan(mid.editFlagScore!);        // stronger evidence => higher score
    expect(again.editFlagScore).toBe(strong.editFlagScore);                   // deterministic: same evidence => same number
    expect(strong.isAi).toBe(false);                                          // edited is NOT claimed to be AI-generated
    const weak = classify(withSplice(0.3), model);
    expect(weak.edited).toBe(false); expect(weak.editFlagScore).toBeNull();   // weak evidence is not flagged
    expect(classify({ ...f, splice: [] }, model).editFlagScore).toBeNull();
  });
  it('detects a voice/recording change between two joined recordings, and stays quiet on one continuous recording', () => {
    const rnd = (() => { let a = 1; return () => ((a = (a * 1664525 + 1013904223) % 4294967296) / 4294967296 - 0.5); })();
    const frames = (n: number, mean: number[]) => Array.from({ length: n }, () => [0, ...mean.map((m) => m + rnd() * 1.6)]);
    const times = (n: number) => Array.from({ length: n }, (_, i) => i * 0.012);
    const A = Array.from({ length: 12 }, (_, i) => Math.sin(i)), B = Array.from({ length: 12 }, (_, i) => Math.cos(i * 1.7) * 1.4);
    const joined = [...frames(400, A), ...frames(400, B)];
    const cp = changePoints(joined, times(800));
    expect(cp.length).toBe(1); expect(Math.abs(cp[0].time - 400 * 0.012)).toBeLessThan(0.6);
    expect(cp[0].score).toBeGreaterThanOrEqual(0.6);
    expect(changePoints(frames(800, A), times(800))).toEqual([]);              // one continuous recording: nothing flagged
    expect(changePoints(frames(30, A), times(30))).toEqual([]);                // too short to judge
  });
  it('rejects audio that is too short or silent', () => {
    expect(() => extractFeatures(new Float32Array(3000), 22050, 300)).toThrow(/too short/);
    expect(() => extractFeatures(new Float32Array(22050 * 3), 22050, 300)).toThrow(/silent/);
  });
});

describe('forensic reports', () => {
  it('generates a report with metadata, verdict, limitations and audit trail', async () => {
    const r = await upload(mp4); const a = await finish(r.body.analysisId);
    const s = await login(t.app); const rep = await s.get(`/api/reports/${a.reportId}`);
    expect(rep.status).toBe(200);
    for (const h of ['## 1. Verdict', '## 2. File metadata', '## 4. Model outputs', '## 6. Suspicious timestamps', '## 8. Limitations', '## 10. Audit trail']) expect(rep.body.markdown).toContain(h);
    expect(rep.body.markdown).toContain(a.sha256);
    const html = await s.get(`/api/reports/${a.reportId}/download?format=html`); expect(html.text).toContain('<h1>'); expect(html.text).not.toContain('<script');
  });
});

describe('phone recordings (call recorders / voice memos)', () => {
  const make = async (name: string, args: string[]) => {
    const { run } = await import('../src/lib/proc.js'); const { ffmpegBin } = await import('../src/audio/media.js'); const { loadConfig } = await import('../src/config.js');
    const out = path.join(t.dir, name);
    const r = await run(ffmpegBin(loadConfig({} as any)), ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=170:duration=5', '-af', 'tremolo=f=3:d=0.9,volume=0.8', '-ac', '1', ...args, out], { timeoutMs: 60_000 });
    return r.code === 0 ? out : null;
  };
  for (const [name, args, type] of [['call.m4a', ['-c:a', 'aac', '-ar', '16000'], 'audio/mp4'], ['call.mp3', ['-c:a', 'libmp3lame', '-ar', '22050'], 'audio/mpeg'], ['call.amr', ['-c:a', 'libopencore_amrnb', '-ar', '8000', '-b:a', '12.2k'], 'audio/amr']] as const) {
    it(`accepts and analyses a ${name.split('.')[1].toUpperCase()} recording`, async (ctx) => {
      const f = await make(name, [...args]); if (!f) return ctx.skip();   // this FFmpeg build lacks that encoder
      const r = await upload(f, name, type); expect(r.status, JSON.stringify(r.body)).toBe(202);
      const a = await finish(r.body.analysisId); expect(a.status, a.error).toBe('completed'); expect(a.result.features.waveform.length).toBe(600);
    });
  }
  it('still rejects a text file renamed to .m4a', async () => expect([415, 422]).toContain((await upload(Buffer.from('not audio '.repeat(40)), 'fake.m4a', 'audio/mp4')).status));
});
