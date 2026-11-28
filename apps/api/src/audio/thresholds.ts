import { getConfigValue, type DB } from '../db/index.js';
import { DEFAULT_THRESHOLDS, type Thresholds } from './classify.js';

const clamp = (v: number, lo: number, hi: number, d: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Detection thresholds are stored in system_config and applied when an analysis runs (each result records the values used). */
export function getThresholds(db: DB): Thresholds {
  const ai = clamp(parseFloat(getConfigValue(db, 'ai_threshold', String(DEFAULT_THRESHOLDS.aiThreshold))), 0.5, 0.95, DEFAULT_THRESHOLDS.aiThreshold);
  const human = clamp(parseFloat(getConfigValue(db, 'human_threshold', String(DEFAULT_THRESHOLDS.humanThreshold))), 0.05, 0.45, DEFAULT_THRESHOLDS.humanThreshold);
  return { aiThreshold: ai, humanThreshold: Math.min(human, ai - 0.05) };
}
