export const ago = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z'); const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`; return `${Math.floor(s / 86400)}d ago`;
};
export const dt = (iso?: string | null) => (iso ? new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString() : '—');
export const bytes = (n: number) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e3).toFixed(0) + ' KB');
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const VERDICT: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'violet' | 'slate' }> = {
  likely_authentic: { label: 'Likely human', tone: 'green' }, potential_ai_generated: { label: 'AI-generated', tone: 'red' },
  potential_voice_cloning: { label: 'Potential voice cloning', tone: 'violet' }, manipulation_suspected: { label: 'Edited audio suspected', tone: 'amber' }, inconclusive: { label: 'Inconclusive', tone: 'slate' },
};
export const SEV_TONE: Record<string, 'red' | 'amber' | 'blue' | 'slate' | 'violet'> = { critical: 'red', high: 'red', medium: 'amber', low: 'blue', informational: 'slate' };
export const SEV_COLOR: Record<string, string> = { critical: '#ff5d73', high: '#ff8a5d', medium: '#f5b84a', low: '#4f8cff', informational: '#64748b' };

/** The yes/no answer shown in lists: AI / Not AI / Can't tell (plus whether the audio looks edited). */
export const answerOf = (isAi: boolean | null | undefined) => (isAi === true ? { label: 'AI', tone: 'red' as const } : isAi === false ? { label: 'Not AI', tone: 'green' as const } : { label: "Can't tell", tone: 'slate' as const });
