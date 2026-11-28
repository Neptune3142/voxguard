// Dependency-free DSP primitives used by the forensic feature stage.
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

export interface Frame { mag: Float64Array; rms: number; start: number }

export function hann(size: number) {
  const w = new Float64Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  return w;
}

export function stft(x: Float32Array, size = 1024, hop = 512): Frame[] {
  const win = hann(size);
  const frames: Frame[] = [];
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let s = 0; s + size <= x.length; s += hop) {
    let e = 0;
    for (let i = 0; i < size; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; e += x[s + i] * x[s + i]; }
    fft(re, im);
    const mag = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    frames.push({ mag, rms: Math.sqrt(e / size), start: s });
  }
  return frames;
}

const hz2mel = (f: number) => 2595 * Math.log10(1 + f / 700);
const mel2hz = (m: number) => 700 * (10 ** (m / 2595) - 1);

export function melFilterbank(nMels: number, nFft: number, sr: number): Float64Array[] {
  const bins = nFft / 2, pts: number[] = [];
  const lo = hz2mel(0), hi = hz2mel(sr / 2);
  for (let i = 0; i < nMels + 2; i++) pts.push(Math.floor(((nFft + 1) * mel2hz(lo + ((hi - lo) * i) / (nMels + 1))) / sr));
  return Array.from({ length: nMels }, (_, m) => {
    const f = new Float64Array(bins);
    for (let k = pts[m]; k < pts[m + 1]; k++) f[k] = (k - pts[m]) / Math.max(1, pts[m + 1] - pts[m]);
    for (let k = pts[m + 1]; k < pts[m + 2]; k++) f[k] = (pts[m + 2] - k) / Math.max(1, pts[m + 2] - pts[m + 1]);
    return f;
  });
}

export function mfcc(frame: Float64Array, bank: Float64Array[], nCoef = 13): Float64Array {
  const nMels = bank.length, logMel = new Float64Array(nMels);
  for (let m = 0; m < nMels; m++) {
    let s = 0; const f = bank[m];
    for (let k = 0; k < f.length; k++) s += f[k] * frame[k] * frame[k];
    logMel[m] = Math.log(s + 1e-10);
  }
  const out = new Float64Array(nCoef);
  for (let c = 0; c < nCoef; c++) {
    let s = 0;
    for (let m = 0; m < nMels; m++) s += logMel[m] * Math.cos((Math.PI * c * (m + 0.5)) / nMels);
    out[c] = s;
  }
  return out;
}

/** Autocorrelation f0 in 70-400 Hz; 0 when unvoiced. */
export function pitch(x: Float32Array, start: number, sr: number, size = 1024): number {
  const minLag = Math.floor(sr / 400), maxLag = Math.floor(sr / 70);
  let r0 = 0;
  for (let i = 0; i < size; i++) r0 += x[start + i] ** 2;
  if (r0 < 1e-6) return 0;
  let best = 0, bestLag = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let r = 0;
    for (let i = 0; i + lag < size; i++) r += x[start + i] * x[start + i + lag];
    if (r > best) { best = r; bestLag = lag; }
  }
  return best / r0 > 0.4 ? sr / bestLag : 0;
}

export const mean = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / (a.length || 1); };
export const std = (a: ArrayLike<number>) => { const m = mean(a); let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2; return Math.sqrt(s / (a.length || 1)); };
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const percentile = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0; };
export function cosineDistance(a: ArrayLike<number>, b: ArrayLike<number>) {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return 1 - d / (Math.sqrt(na * nb) || 1);
}
