import type { FeatureResult } from './features.js';
import type { ModelPrediction, ModelStatus } from './models.js';
import { clamp01 } from './dsp.js';

export type Verdict = 'likely_authentic' | 'potential_ai_generated' | 'potential_voice_cloning' | 'manipulation_suspected' | 'inconclusive';
export const VERDICT_LABEL: Record<Verdict, string> = {
  likely_authentic: 'Likely human (not proven)',
  potential_ai_generated: 'AI-generated',
  potential_voice_cloning: 'Potential voice cloning',
  manipulation_suspected: 'Edited audio suspected',
  inconclusive: 'Inconclusive',
};

export interface ModelOutcome { status: ModelStatus; prediction?: ModelPrediction; error?: string }
export interface Evidence { type: 'model' | 'feature' | 'splice' | 'system'; level: 'info' | 'low' | 'medium' | 'high'; title: string; detail: string }
export interface SuspiciousSegment { start: number; end: number; kind: 'model' | 'splice'; score: number; note: string }
export interface Thresholds { aiThreshold: number; humanThreshold: number }
export const DEFAULT_THRESHOLDS: Thresholds = { aiThreshold: 0.6, humanThreshold: 0.25 };

export interface Classification {
  /** The yes/no answer: true = AI-generated, false = not AI, null = cannot tell (no model and no decisive signals). */
  isAi: boolean | null;
  /** True when the score is within 10 points of the AI threshold, i.e. the yes/no is a close call. */
  borderline: boolean;
  /** Cut/splice discontinuities strong enough to flag (manipulation score >= 0.5). Independent of isAi: edited audio need not be AI-generated. */
  edited: boolean;
  /** 0.60-1.00, computed deterministically from splice strength (0.5 -> 60%, 1.0 -> 100%); null when not edited. Same file => same number. */
  editFlagScore: number | null;
  aiThreshold: number; humanThreshold: number;
  aiScore: number | null;                 // the score the verdict compared with the threshold (calibrated probability if active, else raw model score)
  verdict: Verdict; verdictLabel: string;
  riskScore: number;                      // 0-100 fraud-risk INDICATOR (not a probability)
  aiProbability: number | null;           // only when the model is calibrated
  modelScore: number | null;              // raw model output, uncalibrated
  modelReliability: { level: 'low' | 'moderate' | 'high'; score: number; factors: string[] };
  heuristicScore: number; manipulationScore: number;
  evidence: Evidence[]; suspiciousSegments: SuspiciousSegment[]; limitations: string[]; recommendations: string[];
  summary: string;
}

/**
 * Multi-signal aggregation. Principles:
 *  - A low model score never proves authenticity; the best outcome is "likely authentic (not proven)".
 *  - Model/heuristic disagreement downgrades to "inconclusive" rather than picking a side.
 *  - Uncalibrated model output is never presented as a probability.
 *  - Voice *cloning* cannot be distinguished from other synthesis without a reference voice, so
 *    `potential_voice_cloning` is reserved for future reference-sample comparison and is not emitted.
 */
export function classify(f: FeatureResult, model: ModelOutcome, th: Thresholds = DEFAULT_THRESHOLDS): Classification {
  const h = f.heuristicScore;
  const raw = model.prediction ? model.prediction.pAiMean : null;
  const pCal = model.prediction?.pAiMeanCalibrated ?? null;
  const useCal = !!model.status.calibrated && pCal !== null;
  // When a validated calibration is active the thresholds below apply to a real probability; otherwise to the raw softmax score.
  const m = useCal ? pCal : raw;
  const evidence: Evidence[] = [];
  const segs: SuspiciousSegment[] = [];

  const spliceMax = f.splice.reduce((a, s) => Math.max(a, s.score), 0);
  const manip = clamp01(spliceMax * 0.8 + Math.min(0.2, 0.05 * f.splice.length));

  for (const s of f.signals) if (s.suspicion >= 0.5 && s.weight > 0)
    evidence.push({ type: 'feature', level: s.suspicion >= 0.85 ? 'high' : 'medium', title: s.label, detail: `Measured ${String(s.value)}${s.unit ? ' ' + s.unit : ''}. ${s.description}` });
  for (const s of f.splice) {
    evidence.push({ type: 'splice', level: s.score >= 0.6 ? 'high' : 'medium', title: `Possible edit at ${s.time.toFixed(1)} s`, detail: s.reason });
    segs.push({ start: Math.max(0, s.time - 0.25), end: s.time + 0.25, kind: 'splice', score: s.score, note: s.reason });
  }
  if (model.prediction) {
    const p = model.prediction;
    evidence.push({ type: 'model', level: m !== null && m >= th.aiThreshold ? 'high' : m !== null && m >= th.humanThreshold ? 'medium' : 'info', title: `${model.status.name}: mean AI score ${(p.pAiMean * 100).toFixed(0)}% over ${p.windows} window(s)`, detail: `Peak ${(p.pAiMax * 100).toFixed(0)}%, median ${(p.pAiMedian * 100).toFixed(0)}%. ` + (useCal ? `Calibrated probability of AI speech: ${(pCal! * 100).toFixed(0)}% (valid for audio similar to the calibration data).` : 'Raw softmax output — not a calibrated probability.') });
    for (const s of p.segments) if (s.p_ai >= th.aiThreshold) segs.push({ start: s.start, end: s.end, kind: 'model', score: +s.p_ai.toFixed(2), note: `Model scored this window ${(s.p_ai * 100).toFixed(0)}% AI (threshold ${(th.aiThreshold * 100).toFixed(0)}%)` });
  } else {
    evidence.push({ type: 'system', level: 'info', title: 'Pretrained model unavailable', detail: model.error ?? model.status.error ?? 'No model output. Verdict relies on forensic heuristics only and is capped at low reliability.' });
  }

  // ---- verdict
  let verdict: Verdict; const why: string[] = [];
  const modelHigh = m !== null && m >= th.aiThreshold;
  if (manip >= 0.5) { verdict = 'manipulation_suspected'; why.push('Discontinuities consistent with cut/spliced audio were found.'); if (modelHigh) why.push('The pretrained model also scored parts of the audio as synthetic.'); }
  else if (modelHigh && h >= 0.4) { verdict = 'potential_ai_generated'; why.push(`The AI score (${(m! * 100).toFixed(0)}%) is at or above the ${(th.aiThreshold * 100).toFixed(0)}% threshold and the forensic heuristics agree.`); }
  else if (modelHigh) { verdict = 'potential_ai_generated'; why.push(`The AI score (${(m! * 100).toFixed(0)}%) is at or above the ${(th.aiThreshold * 100).toFixed(0)}% threshold, but the forensic heuristics do not corroborate it, so reliability is reduced. The model is not validated and has produced false positives on genuine speech.`); }
  else if (m !== null && m <= th.humanThreshold && h < 0.35) { verdict = 'likely_authentic'; why.push('Neither the model nor the heuristics found strong indicators of synthesis. This does not prove authenticity.'); }
  else if (m === null && h >= 0.65) { verdict = 'potential_ai_generated'; why.push('Heuristics alone suggest synthetic characteristics; no model was available to corroborate.'); }
  else if (m === null && h < 0.2 && manip < 0.3) { verdict = 'likely_authentic'; why.push('Heuristics found no strong indicators; no model was available to corroborate. This does not prove authenticity.'); }
  else { verdict = 'inconclusive'; why.push(m !== null && m > th.humanThreshold ? `The AI score (${(m * 100).toFixed(0)}%) is between the ${(th.humanThreshold * 100).toFixed(0)}% human and ${(th.aiThreshold * 100).toFixed(0)}% AI thresholds and no other signal is decisive.` : 'Signals are mixed or weak.'); }

  // ---- the yes/no answer: one cut at the AI threshold on the model score
  // Without a model score there is NO yes/no answer: the forensic heuristics alone are unvalidated and must not decide it.
  const isAi: boolean | null = m !== null ? m >= th.aiThreshold : null;
  const edited = manip >= 0.5;
  const editFlagScore = edited ? +Math.min(1, 0.6 + 0.8 * (manip - 0.5)).toFixed(2) : null;
  const borderline = m !== null && Math.abs(Math.round(m * 100) - Math.round(th.aiThreshold * 100)) < 10;   // whole percentage points, so 0.7 vs 0.6 is not a float-rounding accident

  // ---- risk indicator
  const base = m !== null ? 0.55 * m + 0.45 * h : 0.8 * h;
  const riskScore = Math.round(100 * Math.max(base, manip * 0.9));

  // ---- reliability (never 'high' while the model is uncalibrated)
  let rel = m !== null ? 0.5 : 0.28; const factors: string[] = [];
  if (m === null) factors.push('No pretrained model contributed.');
  else if (!model.status.calibrated) { rel = Math.min(rel, 0.55); factors.push('Model output is uncalibrated and validated on a narrow set of voices.'); }
  else { rel = Math.min(rel, 0.58); const c = model.status.calibration; factors.push(`Calibrated on held-out groups${c?.n_test ? ` (${c.n_test} test clips${c.test_auc != null ? `, AUC ${c.test_auc.toFixed(2)}` : ''})` : ''}; only valid for audio similar to that data.`); }
  if (f.speechSec < 10) { rel -= 0.15; factors.push(`Only ${f.speechSec.toFixed(1)} s of speech detected.`); }
  if (m !== null && Math.abs(m - h) > 0.6) { rel -= 0.2; factors.push('Model and heuristics disagree.'); }
  if (model.prediction && model.prediction.windows < 3) { rel -= 0.08; factors.push('Few model windows analysed.'); }
  if (f.analysedSec < f.durationSec) factors.push(`Only the first ${f.analysedSec.toFixed(0)} s of ${f.durationSec.toFixed(0)} s were analysed.`);
  rel = +Math.max(0.05, rel).toFixed(2);
  const level = rel < 0.35 ? 'low' : rel < 0.6 ? 'moderate' : 'high';

  const limitations = [
    'Audio deepfake detection is probabilistic. Scores are screening indicators, not forensic proof.',
    'The pretrained model was trained on a limited set of text-to-speech voices; new generators, codecs, noise and compression can break it in both directions (false positives and false negatives).',
    'Heuristic thresholds are not validated against a labelled benchmark and may misfire on heavily compressed or processed audio.',
    'Voice cloning cannot be separated from other speech synthesis without a verified reference recording of the claimed speaker.',
    'A low risk score never establishes that audio is authentic.',
  ];
  const recommendations: string[] = {
    likely_authentic: ['Treat as unverified rather than verified: for high-value decisions (payments, legal), confirm via an independent channel.'],
    potential_ai_generated: ['Do not act on instructions in this audio without out-of-band verification (call back on a known number).', 'Preserve the original file and hash; escalate to a forensic analyst for expert review.', 'Obtain a verified reference recording of the speaker for comparison.'],
    potential_voice_cloning: ['Verify the speaker through an independent channel.'],
    manipulation_suspected: ['Request the original, unedited recording from the source.', 'Review the flagged timestamps manually; compare context before and after each cut.'],
    inconclusive: ['Do not rely on this result alone. Obtain a longer or higher-quality sample, or the original recording.', 'Seek expert review if the audio supports a significant decision.'],
  }[verdict];

  const summary = `${VERDICT_LABEL[verdict]} — risk indicator ${riskScore}/100, analysis reliability ${level}. ${why.join(' ')}`;
  return {
    verdict, verdictLabel: VERDICT_LABEL[verdict], riskScore, isAi, borderline, edited, editFlagScore, aiThreshold: th.aiThreshold, humanThreshold: th.humanThreshold, aiScore: m, aiProbability: useCal ? pCal : null,
    modelScore: raw, modelReliability: { level, score: rel, factors }, heuristicScore: h, manipulationScore: +manip.toFixed(2),
    evidence, suspiciousSegments: segs.sort((a, b) => a.start - b.start), limitations, recommendations, summary,
  };
}
