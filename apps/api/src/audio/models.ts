import fs from 'node:fs';
import type { Config } from '../config.js';

export interface CalibrationInfo { method: string; created?: string; validated: boolean; applied: boolean; reasons?: string[]; n_calib?: number; n_test?: number; test_auc?: number | null; test_ece?: number | null; problem?: string; conditions?: string[] }
export interface ModelStatus { id: string; name: string; version: string; available: boolean; calibrated: boolean; calibration?: CalibrationInfo | null; error: string | null; notes: string }
export interface ModelSegment { start: number; end: number; p_ai: number; p_human: number }
export interface ModelPrediction { windows: number; pAiMeanCalibrated?: number | null; pAiMean: number; pAiMax: number; pAiMedian: number; segments: ModelSegment[]; inferenceMs: number }

/** Extension point: implement this to plug another pretrained authenticity model into the pipeline. */
export interface ModelAdapter {
  id: string;
  status(): Promise<ModelStatus>;
  predict(wavPath: string, signal?: AbortSignal): Promise<ModelPrediction>;
  /** Ask the model service to re-read its calibration file (after `calibrate`). */
  reload?(): Promise<void>;
  /** Ask the model service to hot-swap to the currently active model (models/active.json). */
  reloadModel?(): Promise<boolean>;
}

export class InferenceServiceAdapter implements ModelAdapter {
  constructor(public id: string, private url: string, private token: string) {}
  private headers() { return this.token ? { 'x-ion-token': this.token } : undefined; }

  async status(): Promise<ModelStatus> {
    const base = { id: this.id, name: this.id, version: 'unknown', calibrated: false, notes: '' };
    try {
      const r = await fetch(`${this.url}/health`, { signal: AbortSignal.timeout(3000) });
      const d: any = await r.json();
      const a = (d.adapters ?? []).find((x: any) => x.id === this.id);
      if (!a) return { ...base, available: false, error: `Adapter "${this.id}" not registered in inference service` };
      return { id: a.id, name: a.name, version: a.version, available: !!a.available, calibrated: !!a.calibrated, calibration: a.calibration ?? null, error: a.error ?? null, notes: a.notes ?? '' };
    } catch (e: any) {
      return { ...base, available: false, error: `Inference service unreachable at ${this.url} (${e?.cause?.code ?? e.message})` };
    }
  }

  async reload(): Promise<void> {
    await fetch(`${this.url}/v1/reload-calibration`, { method: 'POST', headers: this.headers(), signal: AbortSignal.timeout(15_000) }).catch(() => {});
  }

  async reloadModel(): Promise<boolean> {
    try { const r = await fetch(`${this.url}/v1/reload-model`, { method: 'POST', headers: this.headers(), signal: AbortSignal.timeout(60_000) }); return r.ok; } catch { return false; }
  }

  async predict(wavPath: string, signal?: AbortSignal): Promise<ModelPrediction> {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(wavPath)], { type: 'audio/wav' }), 'audio.wav');
    const r = await fetch(`${this.url}/v1/predict?model=${encodeURIComponent(this.id)}`, { method: 'POST', body: form, headers: this.headers(), signal: signal ?? AbortSignal.timeout(300_000) });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.detail ?? `Inference service returned ${r.status}`);
    return { windows: d.windows, pAiMeanCalibrated: d.p_ai_mean_calibrated ?? null, pAiMean: d.p_ai_mean, pAiMax: d.p_ai_max, pAiMedian: d.p_ai_median, segments: d.segments, inferenceMs: d.inference_ms };
  }
}

export class ModelRegistry {
  constructor(public adapters: ModelAdapter[]) {}
  static fromConfig(c: Config) { return new ModelRegistry([new InferenceServiceAdapter('keras-mel-cnn', c.INFERENCE_URL, c.INFERENCE_TOKEN)]); }
  statuses() { return Promise.all(this.adapters.map((a) => a.status())); }
}
