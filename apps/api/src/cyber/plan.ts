import type { CheckFn } from './checks.js';
import { corsCheck, dnsCheck, exposureCheck, httpCheck, httpRedirectCheck, tlsCertCheck, tlsProtocolsCheck } from './checks.js';
import type { ToolStatus } from './tools.js';

export const INTENSITIES = ['passive', 'standard', 'active'] as const;
export type Intensity = (typeof INTENSITIES)[number];
export const CATEGORY_IDS = ['dns', 'tls', 'http', 'exposure', 'ports', 'metasploit'] as const;
export type Category = (typeof CATEGORY_IDS)[number];
export const ASSESSMENT_TYPES = ['external_posture', 'web_application', 'infrastructure'] as const;

export const CATEGORY_INFO: Record<Category, { label: string; description: string }> = {
  dns: { label: 'DNS & email authentication', description: 'Public DNS records, SPF, DMARC, CAA.' },
  tls: { label: 'TLS / certificates', description: 'Certificate validity, host match, key strength, legacy protocol support.' },
  http: { label: 'HTTP & web configuration', description: 'Security headers, cookies, CORS, redirects, technology identification.' },
  exposure: { label: 'Sensitive exposure checks', description: 'Single GET requests for commonly exposed files (.git, .env, security.txt).' },
  ports: { label: 'Port & service inventory', description: 'TCP connect check of well-known ports (Nmap if installed). Only explicitly in-scope IPs.' },
  metasploit: { label: 'Metasploit scanner modules', description: 'Allowlisted read-only auxiliary/scanner modules. No exploit modules.' },
};

export interface PlannedCheck { id: string; category: Category; title: string; description: string; minIntensity: Intensity; run?: CheckFn }
export const CHECKS: PlannedCheck[] = [
  { id: 'dns', category: 'dns', title: 'DNS records & email authentication', description: 'Resolve A/AAAA/MX/NS/TXT/CAA; evaluate SPF and DMARC.', minIntensity: 'passive', run: dnsCheck },
  { id: 'tls_cert', category: 'tls', title: 'TLS certificate inspection', description: 'One handshake to read the certificate chain, expiry, SAN match, key and signature.', minIntensity: 'passive', run: tlsCertCheck },
  { id: 'http', category: 'http', title: 'HTTP headers, cookies & technology', description: 'One page request; inspect security headers, cookie flags and fingerprint technologies.', minIntensity: 'passive', run: httpCheck },
  { id: 'tls_protocols', category: 'tls', title: 'Legacy TLS protocol probe', description: 'Two handshakes to test whether TLS 1.0/1.1 are still accepted.', minIntensity: 'standard', run: tlsProtocolsCheck },
  { id: 'http_redirect', category: 'http', title: 'HTTP→HTTPS redirect check', description: 'One request to port 80 without following redirects.', minIntensity: 'standard', run: httpRedirectCheck },
  { id: 'cors', category: 'http', title: 'CORS policy probe', description: 'One request with a synthetic Origin header.', minIntensity: 'standard', run: corsCheck },
  { id: 'exposure', category: 'exposure', title: 'Exposed sensitive files', description: 'GET /.git/HEAD, /.env, /.well-known/security.txt (content is pattern-checked, never stored).', minIntensity: 'standard', run: exposureCheck },
  { id: 'ports', category: 'ports', title: 'Port & service inventory', description: 'Nmap service detection (top 100) or built-in TCP connect on ~24 well-known ports; only explicitly in-scope IPs.', minIntensity: 'active' },
  { id: 'metasploit', category: 'metasploit', title: 'Metasploit read-only scanner modules', description: 'Runs allowlisted auxiliary/scanner modules against in-scope IPs. No exploits, brute force or payloads.', minIntensity: 'active' },
];
const rank = (i: Intensity) => INTENSITIES.indexOf(i);

export interface PlanItem { id: string; category: Category; title: string; description: string; minIntensity: Intensity; willRun: boolean; reason?: string }

export function buildPlan(categories: Category[], intensity: Intensity, tools: { nmap: ToolStatus; msf: ToolStatus }, ownershipVerified: boolean): PlanItem[] {
  return CHECKS.map(({ run: _r, ...c }) => {
    let reason: string | undefined;
    if (!categories.includes(c.category)) reason = 'Category not permitted for this assessment';
    else if (rank(c.minIntensity) > rank(intensity)) reason = `Requires "${c.minIntensity}" intensity`;
    else if (c.minIntensity === 'active' && !ownershipVerified) reason = 'Requires verified ownership (DNS TXT or well-known file)';
    else if (c.id === 'metasploit' && !tools.msf.installed) reason = 'Metasploit is not installed on this host (will be skipped, not simulated)';
    return { ...c, willRun: !reason, reason };
  });
}
