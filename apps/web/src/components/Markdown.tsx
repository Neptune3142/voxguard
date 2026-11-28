import { Fragment, type ReactNode } from 'react';

// Tiny safe renderer (React escapes all text): headings, lists, tables, code blocks, blockquotes, bold/italic/code.
function inline(s: string): ReactNode[] {
  const out: ReactNode[] = []; const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g; let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(s))) { if (m.index > last) out.push(s.slice(last, m.index)); const t = m[0];
    out.push(t.startsWith('`') ? <code key={k++} className="rounded bg-white/10 px-1 py-0.5 font-mono text-[12px] text-cyanx">{t.slice(1, -1)}</code> : t.startsWith('**') ? <strong key={k++} className="font-semibold text-white">{t.slice(2, -2)}</strong> : <em key={k++}>{t.slice(1, -1)}</em>); last = m.index + t.length; }
  if (last < s.length) out.push(s.slice(last)); return out;
}
export function Markdown({ source }: { source: string }) {
  const lines = source.split('\n'); const els: ReactNode[] = []; let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('```')) { const b: string[] = []; i++; while (i < lines.length && !lines[i].startsWith('```')) b.push(lines[i++]); i++; els.push(<pre key={k++} tabIndex={0} className="my-3 overflow-x-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-ink-900/70 p-3 font-mono text-xs text-slate-300">{b.join('\n')}</pre>); continue; }
    const h = l.match(/^(#{1,4})\s+(.*)/);
    if (h) { const cls = ['', 'mb-3 mt-1 border-b border-white/10 pb-2 text-2xl font-semibold text-white', 'mb-2 mt-7 text-lg font-semibold text-white', 'mb-1 mt-5 text-base font-semibold text-slate-100', 'mt-3 font-semibold text-slate-200'][h[1].length]; els.push(<div key={k++} role="heading" aria-level={h[1].length} className={cls}>{inline(h[2])}</div>); i++; continue; }
    if (l.startsWith('|') && /^\|[\s|:-]+\|$/.test(lines[i + 1] ?? '')) { const cells = (r: string) => r.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|')); const head = cells(l); i += 2; const rows: string[][] = []; while (i < lines.length && lines[i].startsWith('|')) rows.push(cells(lines[i++]));
      els.push(<div key={k++} tabIndex={0} className="my-3 overflow-x-auto rounded-xl border border-white/10"><table className="w-full text-sm"><thead className="bg-white/5"><tr>{head.map((c, j) => <th key={j} className="px-3 py-2 text-left text-xs font-semibold text-slate-300">{inline(c)}</th>)}</tr></thead><tbody>{rows.map((r, j) => <tr key={j} className="border-t border-white/5">{r.map((c, n) => <td key={n} className="px-3 py-2 align-top text-slate-300">{inline(c)}</td>)}</tr>)}</tbody></table></div>); continue; }
    if (/^\s*[-*]\s+/.test(l)) { const items: string[] = []; while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, '')); els.push(<ul key={k++} className="my-2 list-disc space-y-1 pl-5 text-sm text-slate-300">{items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>); continue; }
    if (l.startsWith('>')) { const b: string[] = []; while (i < lines.length && lines[i].startsWith('>')) b.push(lines[i++].replace(/^>\s?/, '')); els.push(<blockquote key={k++} className="my-3 rounded-r-xl border-l-4 border-amberx/60 bg-amberx/5 px-4 py-2 text-sm text-slate-300">{inline(b.join(' '))}</blockquote>); continue; }
    if (l.trim()) els.push(<p key={k++} className="my-2 text-sm leading-relaxed text-slate-300">{inline(l)}</p>);
    i++;
  }
  return <article className="max-w-none"><Fragment>{els}</Fragment></article>;
}
