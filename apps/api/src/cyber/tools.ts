import net from 'node:net';
import type { Config } from '../config.js';
import { run } from '../lib/proc.js';
import { finding, type FindingDraft } from './findings.js';
import { portFindings } from './checks.js';

export interface ToolStatus { name: string; installed: boolean; version: string | null; path: string; note?: string }

/* ------------------------------ Nmap ------------------------------ */
export async function nmapStatus(cfg: Config): Promise<ToolStatus> {
  try {
    const r = await run(cfg.NMAP_PATH, ['--version'], { timeoutMs: 10_000 });
    return { name: 'Nmap', installed: r.code === 0, version: r.stdout.match(/version ([\d.]+)/)?.[1] ?? null, path: cfg.NMAP_PATH };
  } catch { return { name: 'Nmap', installed: false, version: null, path: cfg.NMAP_PATH, note: 'Not installed; ION falls back to its built-in TCP connect check.' }; }
}

export function parseNmapXml(xml: string, ip: string) {
  const open: { ip: string; port: number; service: string; detail?: string }[] = [];
  for (const m of xml.matchAll(/<port protocol="tcp" portid="(\d+)">([\s\S]*?)<\/port>/g)) {
    if (!/<state state="open"/.test(m[2])) continue;
    const a = (k: string) => (m[2].match(new RegExp(`<service[^>]*\\b${k}="([^"]*)"`)) || [])[1] ?? '';
    const detail = [a('product'), a('version')].filter(Boolean).join(' ');
    open.push({ ip, port: +m[1], service: a('name') || 'unknown', detail: detail ? `${a('name')} ${detail}` : undefined });
  }
  return open;
}

/** Service/version detection on top-100 ports. No NSE scripts, no exploitation categories. */
export async function nmapScan(cfg: Config, ip: string, signal?: AbortSignal): Promise<{ open: ReturnType<typeof parseNmapXml>; findings: FindingDraft[] }> {
  if (!net.isIP(ip)) throw new Error('nmap target must be an IP address');
  const r = await run(cfg.NMAP_PATH, ['-Pn', '-sT', '-sV', '--version-light', '--top-ports', '100', '-T3', '--max-retries', '1', '--host-timeout', '150s', '-oX', '-', ip], { timeoutMs: 180_000, signal });
  if (r.code !== 0 && !r.aborted) throw new Error(`nmap exited ${r.code}: ${r.stderr.slice(0, 200)}`);
  const open = parseNmapXml(r.stdout, ip);
  return { open, findings: portFindings(open) };
}

/* ---------------------------- Metasploit ---------------------------- */
export interface MsfModule { path: string; title: string; category: string; description: string; risk: 'non-destructive' }
/**
 * ALLOWLIST of read-only `auxiliary/scanner` modules. Exploit, payload, post, brute-force and DoS modules
 * cannot be selected: module paths are matched against this list before any process is spawned.
 */
export const MSF_MODULES: MsfModule[] = [
  { path: 'auxiliary/scanner/http/http_version', title: 'HTTP server version', category: 'fingerprint', description: 'Reads the Server header of the web service.', risk: 'non-destructive' },
  { path: 'auxiliary/scanner/http/http_header', title: 'HTTP header inspection', category: 'fingerprint', description: 'Retrieves response headers.', risk: 'non-destructive' },
  { path: 'auxiliary/scanner/http/robots_txt', title: 'robots.txt retrieval', category: 'recon', description: 'Fetches robots.txt disallow entries.', risk: 'non-destructive' },
  { path: 'auxiliary/scanner/http/title', title: 'HTTP page title', category: 'fingerprint', description: 'Reads the HTML title.', risk: 'non-destructive' },
  { path: 'auxiliary/scanner/ssh/ssh_version', title: 'SSH banner', category: 'fingerprint', description: 'Reads the SSH identification string.', risk: 'non-destructive' },
];
const MODULE_RE = /^auxiliary\/scanner\/[a-z0-9_/]+$/;
export const isAllowedModule = (p: string) => MODULE_RE.test(p) && MSF_MODULES.some((m) => m.path === p);

let msfCache: { at: number; s: ToolStatus } | null = null;
export async function msfStatus(cfg: Config, force = false): Promise<ToolStatus> {
  if (!force && msfCache && Date.now() - msfCache.at < 60_000) return msfCache.s;
  let s: ToolStatus;
  try {
    const r = await run(cfg.MSF_PATH, ['--version'], { timeoutMs: 60_000 });
    s = { name: 'Metasploit Framework', installed: r.code === 0, version: (r.stdout.match(/Framework Version:\s*([\w.\-]+)/) ?? r.stdout.match(/(\d+\.\d+\.\d+[\w.\-]*)/))?.[1] ?? null, path: cfg.MSF_PATH };
  } catch { s = { name: 'Metasploit Framework', installed: false, version: null, path: cfg.MSF_PATH, note: 'msfconsole not found. Install Metasploit (or use the sandbox container) and set MSF_PATH.' }; }
  msfCache = { at: Date.now(), s };
  return s;
}

export function parseMsfOutput(modulePath: string, out: string, ip: string): FindingDraft[] {
  const mod = MSF_MODULES.find((m) => m.path === modulePath);
  const hits = out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('[+]')).slice(0, 15);
  if (!hits.length || !mod) return [];
  return [finding({ severity: 'informational', category: 'Metasploit validation', title: `Metasploit ${mod.title}`, description: `Read-only scanner module ${mod.path} returned results.`, affectedAsset: ip, evidence: hits.join('\n'), riskExplanation: 'Confirms externally visible service details; compare against your patch inventory.', businessImpact: 'Informational; helps validate attack-surface inventory.', remediation: 'Remove unnecessary banners and keep exposed services patched.', references: ['https://docs.metasploit.com/'], source: 'metasploit' })];
}

/** Runs ONE allowlisted module against ONE validated IP/port. Arguments are validated, never shell-interpolated. */
export async function runMsfModule(cfg: Config, modulePath: string, ip: string, port: number, ssl: boolean, signal?: AbortSignal): Promise<FindingDraft[]> {
  if (!isAllowedModule(modulePath)) throw new Error(`Module not permitted: ${modulePath}`);
  if (!net.isIP(ip) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid module target');
  const cmd = `use ${modulePath}; set RHOSTS ${ip}; set RPORT ${port}; set SSL ${ssl ? 'true' : 'false'}; set THREADS 1; run; exit -y`;
  const r = await run(cfg.MSF_PATH, ['-q', '-n', '-x', cmd], { timeoutMs: 240_000, signal });
  if (r.aborted) throw new Error('aborted');
  if (r.code !== 0 && !r.stdout) throw new Error(`msfconsole exited ${r.code}: ${r.stderr.slice(0, 200)}`);
  return parseMsfOutput(modulePath, r.stdout, `${ip}:${port}`);
}
