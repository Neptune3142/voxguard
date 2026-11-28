export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'informational';
export interface FindingDraft {
  severity: Severity; category: string; title: string; description: string; affectedAsset: string;
  evidence: string; riskExplanation: string; businessImpact: string; remediation: string; references: string[]; source: string;
}
export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'informational'];
const WEIGHT: Record<Severity, number> = { critical: 40, high: 20, medium: 8, low: 3, informational: 0 };

export const finding = (f: FindingDraft): FindingDraft => f;
export function riskScore(fs: { severity: Severity }[]): number { return Math.min(100, fs.reduce((s, f) => s + WEIGHT[f.severity], 0)); }
export function riskBand(score: number) { return score >= 70 ? 'Critical' : score >= 40 ? 'High' : score >= 15 ? 'Moderate' : 'Low'; }
export const OWASP = (id: string, name: string) => `https://owasp.org/Top10/${id}/ (${name})`;
