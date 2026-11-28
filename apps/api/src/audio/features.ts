import { stft, mfcc, melFilterbank, pitch, mean, std, clamp01, percentile, cosineDistance } from './dsp.js';

export interface Signal {
  key: string; label: string; value: number | boolean | null; unit?: string;
  suspicion: number;          // 0..1 how far from typical natural speech
  weight: number; description: string;
}
export interface SpeechSegment { start: number; end: number }
export interface SpliceEvent { time: number; score: number; reason: string }
export interface FeatureResult {
  durationSec: number; analysedSec: number; sampleRate: number;
  waveform: number[];                       // peak envelope 0..1 (600 bins)
  spectrogram: { rows: number; cols: number; data: number[]; maxHz: number }; // 0..255 quantised dB
  mfccMean: number[];
  speech: SpeechSegment[]; speechSec: number;
  splice: SpliceEvent[];
  signals: Signal[];
  heuristicScore: number;                   // 0..1 weighted suspicion
  noiseFloorDb: number | null;
}

const ramp = (v: number, ok: number, bad: number) => clamp01((v - ok) / (bad - ok));
const SIZE = 1024, HOP = 512;

/**
 * Forensic feature extraction. Heuristic thresholds are screening aids, not validated detectors;
 * `suspicion` expresses distance from typical natural-speech ranges only.
 */
export function extractFeatures(all: Float32Array, sr: number, maxSeconds: number): FeatureResult {
  const x = all.length > maxSeconds * sr ? all.subarray(0, maxSeconds * sr) : all;
  const frames = stft(x, SIZE, HOP);
  if (frames.length < 40) throw new Error('Audio too short for forensic analysis (need ≥ ~1 second).');
  const fs = (i: number) => (frames[i].start + SIZE / 2) / sr; // frame centre time
  const rms = frames.map((f) => f.rms);
  const peak = Math.max(...rms), floorRef = percentile(rms, 0.1);
  if (peak < 1e-4) throw new Error('Audio is silent.');

  // --- waveform envelope
  const wf: number[] = [], bins = 600, per = Math.max(1, Math.floor(x.length / bins));
  for (let b = 0; b < bins; b++) { let m = 0; for (let i = b * per; i < Math.min(x.length, (b + 1) * per); i++) m = Math.max(m, Math.abs(x[i])); wf.push(+m.toFixed(4)); }

  // --- spectrogram (log magnitude, 128 rows to 8 kHz, ≤ 500 cols)
  const maxHz = Math.min(8000, sr / 2), binHz = sr / 2 / frames[0].mag.length;
  const rows = 128, cols = Math.min(500, frames.length), kMax = Math.floor(maxHz / binHz);
  const spec = new Array<number>(rows * cols).fill(0);
  let gmax = -Infinity, gmin = Infinity; const raw = new Float64Array(rows * cols);
  for (let c = 0; c < cols; c++) {
    const f0 = Math.floor((c * frames.length) / cols), f1 = Math.max(f0 + 1, Math.floor(((c + 1) * frames.length) / cols));
    for (let r = 0; r < rows; r++) {
      const k0 = Math.floor((r * kMax) / rows), k1 = Math.max(k0 + 1, Math.floor(((r + 1) * kMax) / rows));
      let s = 0, n = 0;
      for (let f = f0; f < f1; f++) for (let k = k0; k < k1; k++) { s += frames[f].mag[k]; n++; }
      const db = 20 * Math.log10(s / n + 1e-9); raw[r * cols + c] = db; if (db > gmax) gmax = db; if (db < gmin) gmin = db;
    }
  }
  const lo = Math.max(gmin, gmax - 80);
  for (let i = 0; i < raw.length; i++) spec[i] = Math.round(255 * clamp01((raw[i] - lo) / (gmax - lo)));

  // --- speech segmentation via adaptive energy threshold + hangover
  const thr = Math.max(peak * 0.06, floorRef * 3);
  const active = rms.map((v) => v > thr);
  const speech: SpeechSegment[] = []; let st = -1, gap = 0;
  active.forEach((a, i) => {
    if (a) { if (st < 0) st = i; gap = 0; }
    else if (st >= 0 && ++gap > 12) { const end = i - gap; if (end - st >= 8) speech.push({ start: +fs(st).toFixed(2), end: +fs(end).toFixed(2) }); st = -1; gap = 0; }
  });
  if (st >= 0) speech.push({ start: +fs(st).toFixed(2), end: +fs(frames.length - 1).toFixed(2) });
  const speechSec = speech.reduce((s, g) => s + (g.end - g.start), 0);
  const voicedIdx = frames.map((_, i) => i).filter((i) => active[i]);
  if (voicedIdx.length < 20) throw new Error('Not enough speech detected to analyse.');

  // --- MFCCs on voiced frames
  const bank = melFilterbank(40, SIZE, sr);
  const mf = voicedIdx.map((i) => mfcc(frames[i].mag, bank, 13));
  const mfccMean = Array.from({ length: 13 }, (_, c) => +mean(mf.map((v) => v[c])).toFixed(3));

  // --- 1. spectral flatness variability
  const flat = voicedIdx.map((i) => {
    const m = frames[i].mag; let ls = 0, s = 0;
    for (let k = 0; k < m.length; k++) { ls += Math.log(m[k] + 1e-9); s += m[k] + 1e-9; }
    return Math.exp(ls / m.length) / (s / m.length);
  });
  const flatCv = std(flat) / (mean(flat) || 1);

  // --- 2. high-band energy ratio (8k+ vs 4-8k)
  const band = (loHz: number, hiHz: number) => mean(voicedIdx.map((i) => mean(frames[i].mag.subarray(Math.floor(loHz / binHz), Math.max(Math.floor(loHz / binHz) + 1, Math.floor(hiHz / binHz)))))) + 1e-12;
  const hasHighBand = sr / 2 > 8500;
  const hfDb = hasHighBand ? 20 * Math.log10(band(8000, sr / 2 - 100) / band(4000, 8000)) : null;

  // --- 3. spectral flux variability
  const flux: number[] = [];
  for (let n = 1; n < voicedIdx.length; n++) {
    if (voicedIdx[n] !== voicedIdx[n - 1] + 1) continue;
    const a = frames[voicedIdx[n - 1]].mag, b = frames[voicedIdx[n]].mag; let s = 0;
    for (let k = 0; k < a.length; k++) s += (b[k] - a[k]) ** 2;
    flux.push(Math.sqrt(s));
  }
  const fluxCv = std(flux) / (mean(flux) || 1);

  // --- 4. pitch contour (prosody)
  const f0: number[] = [];
  const step = Math.max(1, Math.floor(voicedIdx.length / 700));
  for (let n = 0; n < voicedIdx.length; n += step) { const p = pitch(x, frames[voicedIdx[n]].start, sr, SIZE); if (p) f0.push(p); }
  const f0Cv = f0.length > 15 ? std(f0) / mean(f0) : null;
  const jitter = f0.length > 15 ? mean(f0.slice(1).map((p, i) => Math.abs(p - f0[i]) / p)) : null;

  // --- 5. pause regularity
  const pauses = speech.slice(1).map((s, i) => s.start - speech[i].end).filter((p) => p > 0.1);
  const pauseCv = pauses.length >= 4 ? std(pauses) / mean(pauses) : null;

  // --- 6. noise floor / digital silence in non-speech frames
  const quiet = frames.filter((_, i) => !active[i]);
  const quietRms = quiet.length ? mean(quiet.map((f) => f.rms)) : null;
  const digitalSilence = quiet.length > 10 && (quietRms as number) < 1e-5;
  const noiseFloorDb = quietRms ? +(20 * Math.log10(quietRms + 1e-12)).toFixed(1) : null;

  // --- 7. voice consistency: distance between MFCC means of speech segments
  const segMfcc: Float64Array[] = [];
  for (const g of speech) {
    const idx = voicedIdx.map((fi, n) => [fi, n] as const).filter(([fi]) => fs(fi) >= g.start && fs(fi) <= g.end).map(([, n]) => n);
    if (idx.length >= 15) segMfcc.push(Float64Array.from({ length: 12 }, (_, c) => mean(idx.map((n) => mf[n][c + 1]))));
  }
  const gm = segMfcc.length ? Float64Array.from({ length: 12 }, (_, c) => mean(segMfcc.map((s) => s[c]))) : null;
  const consistency = gm && segMfcc.length >= 3 ? mean(segMfcc.map((s) => cosineDistance(s, gm))) : null;

  // --- 8. splice / edit detection: abrupt MFCC discontinuities and noise-floor steps at speech boundaries
  const splice: SpliceEvent[] = [];
  const deltas: number[] = [];
  for (let n = 1; n < mf.length; n++) if (voicedIdx[n] === voicedIdx[n - 1] + 1) { let d = 0; for (let c = 1; c < 13; c++) d += (mf[n][c] - mf[n - 1][c]) ** 2; deltas.push(Math.sqrt(d)); }
  const dMed = percentile(deltas, 0.5), dMad = percentile(deltas.map((d) => Math.abs(d - dMed)), 0.5) || 1;
  let last = -10;
  for (let n = 1, di = 0; n < mf.length; n++) {
    if (voicedIdx[n] !== voicedIdx[n - 1] + 1) continue;
    const d = deltas[di++], z = (d - dMed) / (1.4826 * dMad);
    const t = fs(voicedIdx[n]);
    if (z > 9 && t - last > 1) { splice.push({ time: +t.toFixed(2), score: +clamp01((z - 9) / 12).toFixed(2), reason: 'Abrupt spectral-envelope discontinuity inside speech' }); last = t; }
  }
  // noise floor steps across gaps between consecutive speech segments
  for (let i = 1; i < speech.length; i++) {
    const pre = frames.filter((f, k) => !active[k] && fs(k) > speech[i - 1].end && fs(k) < speech[i - 1].end + 0.4).map((f) => f.rms);
    const post = frames.filter((f, k) => !active[k] && fs(k) < speech[i].start && fs(k) > speech[i].start - 0.4).map((f) => f.rms);
    if (pre.length > 3 && post.length > 3) {
      const a = 20 * Math.log10(mean(pre) + 1e-9), b = 20 * Math.log10(mean(post) + 1e-9);
      if (Math.abs(a - b) > 12) splice.push({ time: speech[i].start, score: +clamp01((Math.abs(a - b) - 12) / 18).toFixed(2), reason: `Background noise floor changes by ${Math.abs(a - b).toFixed(0)} dB across a pause` });
    }
  }
  // speaker / recording-channel change points: long-term voice+channel statistics (mean MFCC) on 1 s windows either side of each position.
  // Cutting two different recordings together leaves a sharp, sustained shift that single continuous recordings do not have.
  for (const cp of changePoints(mf, voicedIdx.map((i) => fs(i)))) splice.push({ time: +cp.time.toFixed(2), score: cp.score, reason: `Voice/recording characteristics shift abruptly here (${cp.d.toFixed(1)}\u00d7 the usual variation) — consistent with two different recordings joined, or a different speaker starting` });
  splice.sort((a, b) => a.time - b.time);

  const signals: Signal[] = [
    { key: 'flatness_cv', label: 'Spectral flatness variability', value: +flatCv.toFixed(3), suspicion: ramp(-flatCv, -0.55, -0.2), weight: 0.16, description: 'Natural speech alternates between tonal and noisy sounds; some synthesis is unusually uniform.' },
    { key: 'hf_ratio', label: 'High-band energy (8 kHz+ vs 4–8 kHz)', value: hfDb === null ? null : +hfDb.toFixed(1), unit: 'dB', suspicion: hfDb === null ? 0 : ramp(-hfDb, 25, 50), weight: 0.16, description: 'Vocoders sometimes band-limit or smear the top of the spectrum. Unavailable for low sample-rate sources.' },
    { key: 'flux_cv', label: 'Spectral flux variability', value: +fluxCv.toFixed(3), suspicion: ramp(-fluxCv, -0.7, -0.35), weight: 0.16, description: 'Unnaturally even frame-to-frame spectral change can indicate generated audio.' },
    { key: 'pitch_jitter', label: 'Pitch jitter', value: jitter === null ? null : +jitter.toFixed(4), suspicion: jitter === null ? 0 : ramp(-jitter, -0.02, -0.006), weight: 0.16, description: 'Over-smooth fundamental-frequency contours are common in synthetic voices.' },
    { key: 'pitch_cv', label: 'Pitch range (expressiveness)', value: f0Cv === null ? null : +f0Cv.toFixed(3), suspicion: f0Cv === null ? 0 : ramp(-f0Cv, -0.12, -0.04), weight: 0.08, description: 'Very flat intonation (monotone) is atypical for natural conversational speech.' },
    { key: 'pause_cv', label: 'Pause-timing regularity', value: pauseCv === null ? null : +pauseCv.toFixed(3), suspicion: pauseCv === null ? 0 : ramp(-pauseCv, -0.5, -0.15), weight: 0.08, description: 'Metronomic pauses between phrases can reveal scripted or generated delivery.' },
    { key: 'digital_silence', label: 'Digital silence between speech', value: digitalSilence, suspicion: digitalSilence ? 1 : 0, weight: 0.12, description: 'Exact-zero gaps indicate non-acoustic generation or hard gating; real recordings carry a noise floor.' },
    { key: 'voice_consistency', label: 'Voice consistency across segments', value: consistency === null ? null : +consistency.toFixed(4), suspicion: 0, weight: 0, description: 'Cosine drift of MFCC profiles between speech segments (informational; large drift can indicate multiple speakers or edits).' },
  ];
  const wsum = signals.reduce((s, g) => s + g.weight, 0);
  const heuristicScore = signals.reduce((s, g) => s + g.suspicion * g.weight, 0) / wsum;

  return {
    durationSec: +(all.length / sr).toFixed(2), analysedSec: +(x.length / sr).toFixed(2), sampleRate: sr,
    waveform: wf, spectrogram: { rows, cols, data: spec, maxHz }, mfccMean, speech, speechSec: +speechSec.toFixed(2),
    splice, signals, heuristicScore: +heuristicScore.toFixed(3), noiseFloorDb,
  };
}


/** minStat chosen on 59 synthetic cross-recording joins vs 79 untouched clips: catches ~64% of joins, 0/79 false alarms. Joins of the SAME recording/speaker are not detectable this way. */
export const CHANGE_POINT = { windowSec: 1.0, minStat: 4.4, minRatio: 1.0, minGapSec: 1.5 };

/** Per-position shift statistic: distance between the mean MFCCs of the 1 s windows either side, in units of the windows' own within-window spread (a multi-coefficient t-statistic). */
export function changeProfile(mf: ArrayLike<number>[], times: number[]): { time: number; s: number; n: number }[] {
  const N = mf.length; if (N < 40) return [];
  const hop = Math.max(1e-3, percentile(times.slice(1).map((t, i) => t - times[i]).filter((x) => x > 0 && x < 0.05), 0.5) || 0.012);
  const W = Math.max(20, Math.round(CHANGE_POINT.windowSec / hop)); if (N < 2 * W + 5) return [];
  const C = 12, P1: number[][] = [], P2: number[][] = [];
  for (let c = 0; c < C; c++) { const a = new Array(N + 1).fill(0), b = new Array(N + 1).fill(0); for (let n = 0; n < N; n++) { const v = mf[n][c + 1]; a[n + 1] = a[n] + v; b[n + 1] = b[n] + v * v; } P1.push(a); P2.push(b); }
  const out: { time: number; s: number; n: number }[] = [];
  for (let n = W; n <= N - W; n++) {
    if (times[n + W - 1] - times[n - W] > 4 * CHANGE_POINT.windowSec + 1) continue;   // windows must be close in time, not stitched across long silences
    let sum = 0;
    for (let c = 0; c < C; c++) {
      const ml = (P1[c][n] - P1[c][n - W]) / W, mr = (P1[c][n + W] - P1[c][n]) / W;
      const vl = (P2[c][n] - P2[c][n - W]) / W - ml * ml, vr = (P2[c][n + W] - P2[c][n]) / W - mr * mr;
      sum += (ml - mr) ** 2 / (((vl + vr) / 2) + 1e-6);
    }
    out.push({ time: times[n], s: Math.sqrt(sum), n });
  }
  return out;
}

/** Peaks of the shift statistic that are both large in absolute terms and well above the clip's own baseline. */
export function changePoints(mf: ArrayLike<number>[], times: number[]): { time: number; score: number; d: number }[] {
  const prof = changeProfile(mf, times); if (prof.length < 10) return [];
  const med = percentile(prof.map((p) => p.s), 0.5) || 1e-6; const out: { time: number; score: number; d: number }[] = [];
  const W = Math.max(20, Math.round(CHANGE_POINT.windowSec / Math.max(1e-3, percentile(times.slice(1).map((t, i) => t - times[i]).filter((x) => x > 0 && x < 0.05), 0.5) || 0.012)));
  for (const p of prof) {
    if (p.s < CHANGE_POINT.minStat || p.s / med < CHANGE_POINT.minRatio) continue;
    if (prof.some((q) => Math.abs(q.n - p.n) <= W && q.s > p.s)) continue;                                  // local maximum only
    if (out.length && p.time - out[out.length - 1].time <= CHANGE_POINT.minGapSec) continue;
    out.push({ time: p.time, d: p.s / med, score: Math.min(1, +(0.6 + (p.s - CHANGE_POINT.minStat) / 8).toFixed(2)) });
  }
  return out;
}
