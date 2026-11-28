import dns from 'node:dns';
import type { ScopeGuard, ParsedTarget } from './targets.js';
import { finding, OWASP, type FindingDraft } from './findings.js';
import { httpGet, supportsLegacyTls, tlsCert, tcpOpen } from './net.js';

export interface CheckCtx { target: ParsedTarget; guard: ScopeGuard; signal: AbortSignal; log: (m: string) => void; data: Record<string, any> }
export type CheckFn = (c: CheckCtx) => Promise<FindingDraft[]>;
const asset = (c: CheckCtx) => c.target.host;
const CIA = 'Weakens defences against data exposure, session hijacking or client-side attacks.';

/* ---------------- DNS ---------------- */
export const dnsCheck: CheckFn = async (c) => {
  const out: FindingDraft[] = [];
  if (c.target.kind !== 'domain') { c.log('Target is an IP address; DNS checks skipped'); return out; }
  const r = new dns.promises.Resolver({ timeout: 4000, tries: 1 });
  const safe = async <T>(p: Promise<T>, d: T) => { try { return await p; } catch { return d; } };
  const [a, aaaa, mx, ns, txt, caa, dmarc] = await Promise.all([
    safe(r.resolve4(c.target.host), [] as string[]), safe(r.resolve6(c.target.host), [] as string[]), safe(r.resolveMx(c.target.host), [] as dns.MxRecord[]),
    safe(r.resolveNs(c.target.host), [] as string[]), safe(r.resolveTxt(c.target.host), [] as string[][]), safe(r.resolveCaa(c.target.host), [] as any[]),
    safe(r.resolveTxt('_dmarc.' + c.target.host), [] as string[][]),
  ]);
  c.data.dns = { a, aaaa, mx: mx.map((m) => m.exchange), ns, caa: caa.length };
  c.log(`DNS: ${a.length} A, ${aaaa.length} AAAA, ${mx.length} MX, ${ns.length} NS`);
  const txts = txt.map((t) => t.join(''));
  const spf = txts.find((t) => t.startsWith('v=spf1'));
  const dm = dmarc.map((t) => t.join('')).find((t) => t.startsWith('v=DMARC1'));
  if (mx.length && !spf) out.push(finding({ severity: 'medium', category: 'Email security', title: 'No SPF record on a mail-enabled domain', description: 'The domain publishes MX records but no SPF policy.', affectedAsset: asset(c), evidence: `MX: ${mx.map((m) => m.exchange).join(', ')}; TXT records contained no "v=spf1".`, riskExplanation: 'Without SPF, receivers cannot verify which servers may send mail for the domain, making spoofing easier.', businessImpact: 'Enables convincing phishing and invoice-fraud emails using your domain.', remediation: 'Publish an SPF TXT record listing authorised senders, ending in -all (or ~all while testing).', references: ['https://datatracker.ietf.org/doc/html/rfc7208'], source: 'dns' }));
  if (spf && /\+all\b/.test(spf)) out.push(finding({ severity: 'high', category: 'Email security', title: 'SPF policy allows any sender (+all)', description: 'The SPF record ends with +all.', affectedAsset: asset(c), evidence: spf, riskExplanation: '+all authorises every server on the internet to send as this domain.', businessImpact: 'Trivial email spoofing of your domain.', remediation: 'Replace +all with -all or ~all and list legitimate senders explicitly.', references: ['https://datatracker.ietf.org/doc/html/rfc7208'], source: 'dns' }));
  if (mx.length && !dm) out.push(finding({ severity: 'medium', category: 'Email security', title: 'No DMARC policy published', description: 'No DMARC record found at _dmarc.' + c.target.host, affectedAsset: asset(c), evidence: 'TXT lookup for _dmarc returned no v=DMARC1 record.', riskExplanation: 'Without DMARC, receivers have no instruction on how to treat unauthenticated mail and you receive no abuse reports.', businessImpact: 'Higher exposure to brand impersonation and business-email-compromise attempts.', remediation: 'Publish a DMARC record, start with p=none and rua reporting, then move to quarantine/reject.', references: ['https://datatracker.ietf.org/doc/html/rfc7489'], source: 'dns' }));
  else if (dm && /p=none/.test(dm)) out.push(finding({ severity: 'low', category: 'Email security', title: 'DMARC policy is monitor-only (p=none)', description: 'DMARC does not instruct receivers to act on failures.', affectedAsset: asset(c), evidence: dm, riskExplanation: 'Spoofed messages are still delivered.', businessImpact: 'Residual spoofing risk.', remediation: 'After reviewing reports, move to p=quarantine then p=reject.', references: ['https://datatracker.ietf.org/doc/html/rfc7489'], source: 'dns' }));
  if (!caa.length && a.length) out.push(finding({ severity: 'informational', category: 'DNS', title: 'No CAA records', description: 'No Certification Authority Authorization records are published.', affectedAsset: asset(c), evidence: 'CAA lookup returned no records.', riskExplanation: 'Any CA may issue certificates for the domain.', businessImpact: 'Minor; reduces control over certificate issuance.', remediation: 'Publish CAA records restricting issuance to your CAs.', references: ['https://datatracker.ietf.org/doc/html/rfc8659'], source: 'dns' }));
  return out;
};

/* ---------------- TLS ---------------- */
export function tlsPort(c: CheckCtx) { return c.target.scheme === 'https' ? c.target.port ?? 443 : 443; }

export const tlsCertCheck: CheckFn = async (c) => {
  const out: FindingDraft[] = [], port = tlsPort(c);
  let cert;
  try { cert = await tlsCert(c.guard, c.target.host, port); } catch (e: any) {
    c.log(`TLS: no TLS service on ${port} (${e.message})`); c.data.tls = null;
    if (c.target.scheme === 'https') out.push(finding({ severity: 'medium', category: 'Transport security', title: `HTTPS not available on port ${port}`, description: 'A TLS handshake could not be completed.', affectedAsset: `${asset(c)}:${port}`, evidence: e.message, riskExplanation: 'Traffic to the site cannot be protected in transit.', businessImpact: 'Credentials and personal data may be exposed on the network.', remediation: 'Enable HTTPS with a valid certificate and redirect HTTP to HTTPS.', references: [OWASP('A02_2021-Cryptographic_Failures', 'A02 Cryptographic Failures')], source: 'tls' }));
    return out;
  }
  c.data.tls = { subject: cert.subject, issuer: cert.issuer, validTo: cert.validTo.toISOString(), daysRemaining: cert.daysRemaining, protocol: cert.protocol, cipher: cert.cipher, altNames: cert.altNames };
  c.log(`TLS: ${cert.protocol}, cert for ${cert.subject} issued by ${cert.issuer}, ${cert.daysRemaining} days remaining`);
  const ev = `Subject ${cert.subject}; issuer ${cert.issuer}; valid ${cert.validFrom.toISOString().slice(0, 10)} → ${cert.validTo.toISOString().slice(0, 10)}`;
  const mk = (severity: FindingDraft['severity'], title: string, description: string, risk: string, impact: string, fix: string) => out.push(finding({ severity, category: 'Transport security', title, description, affectedAsset: `${asset(c)}:${port}`, evidence: ev, riskExplanation: risk, businessImpact: impact, remediation: fix, references: [OWASP('A02_2021-Cryptographic_Failures', 'A02 Cryptographic Failures')], source: 'tls' }));
  if (cert.daysRemaining < 0) mk('high', 'TLS certificate has expired', `Expired ${-cert.daysRemaining} day(s) ago.`, 'Browsers show security warnings and clients may refuse to connect.', 'Loss of customer trust and service interruption.', 'Renew and deploy the certificate; automate renewal (e.g. ACME).');
  else if (cert.daysRemaining < 14) mk('medium', 'TLS certificate expires within 14 days', `${cert.daysRemaining} day(s) remaining.`, 'Imminent outage risk if renewal fails.', 'Service interruption and warnings for users.', 'Renew the certificate and automate renewal.');
  else if (cert.daysRemaining < 30) mk('low', 'TLS certificate expires within 30 days', `${cert.daysRemaining} day(s) remaining.`, 'Renewal process should be confirmed.', 'Potential service interruption.', 'Confirm automated renewal is working.');
  if (!cert.hostMatches) mk('high', 'Certificate does not match the hostname', `Presented names: ${cert.altNames.join(', ') || cert.subject}.`, 'Clients cannot verify they reach the intended server.', 'Browser warnings; enables impersonation.', 'Issue a certificate covering this hostname.');
  if (cert.selfSigned) mk('medium', 'Self-signed certificate', 'The certificate is not issued by a trusted CA.', 'Users cannot distinguish the server from an impostor.', 'Trust warnings; man-in-the-middle exposure.', 'Use a certificate from a trusted CA.');
  if (cert.bits && cert.bits < 2048 && cert.bits > 300) mk('high', `Weak certificate key (${cert.bits}-bit)`, 'RSA keys under 2048 bits are considered weak.', 'Feasible to factor with sufficient resources.', 'Potential decryption or impersonation.', 'Re-issue with a ≥2048-bit RSA or P-256 key.');
  return out;
};

export const tlsProtocolsCheck: CheckFn = async (c) => {
  if (!c.data.tls) return [];
  const out: FindingDraft[] = [], port = tlsPort(c);
  const legacy: string[] = [];
  for (const v of ['TLSv1', 'TLSv1.1'] as const) if (await supportsLegacyTls(c.guard, c.target.host, port, v)) legacy.push(v);
  c.log(legacy.length ? `Legacy protocols accepted: ${legacy.join(', ')}` : 'No legacy TLS protocols accepted');
  if (legacy.length) out.push(finding({ severity: 'medium', category: 'Transport security', title: 'Legacy TLS protocol versions enabled', description: `The server negotiates ${legacy.join(' and ')}, which are deprecated.`, affectedAsset: `${asset(c)}:${port}`, evidence: `Handshake succeeded with ${legacy.join(', ')}.`, riskExplanation: 'Old protocol versions have known weaknesses and fail compliance baselines (e.g. PCI DSS).', businessImpact: 'Compliance failure and exposure to downgrade attacks.', remediation: 'Disable TLS 1.0/1.1; allow TLS 1.2 and 1.3 only.', references: ['https://datatracker.ietf.org/doc/html/rfc8996'], source: 'tls' }));
  return out;
};

/* ---------------- HTTP headers, cookies, technology ---------------- */
const TECH: [RegExp, string, 'header' | 'body'][] = [
  [/wp-content|wp-includes/i, 'WordPress', 'body'], [/__NEXT_DATA__|\/_next\//, 'Next.js', 'body'], [/<meta name="generator" content="([^"]+)"/i, 'Generator meta', 'body'],
  [/data-reactroot|react\.production/i, 'React', 'body'], [/cdn\.shopify\.com/i, 'Shopify', 'body'], [/Drupal\.settings/i, 'Drupal', 'body'], [/jquery[.-]?(\d[\d.]*)?(\.min)?\.js/i, 'jQuery', 'body'],
];

export const httpCheck: CheckFn = async (c) => {
  const out: FindingDraft[] = [];
  const res = await httpGet(c.guard, c.target.url, { signal: c.signal, rejectUnauthorized: false });
  const h = res.headers; c.data.http = { status: res.status, finalUrl: res.finalUrl, redirects: res.redirects };
  c.log(`HTTP: ${res.status} ${res.finalUrl}${res.redirects.length ? ` (${res.redirects.length} redirect(s))` : ''}`);
  const isHttps = res.finalUrl.startsWith('https:');
  const A = asset(c);
  const miss = (name: string, sev: FindingDraft['severity'], title: string, why: string, impact: string, fix: string, ref: string[]) =>
    out.push(finding({ severity: sev, category: 'HTTP security headers', title, description: `Response header "${name}" is absent.`, affectedAsset: A, evidence: `GET ${res.finalUrl} → ${res.status}; no ${name} header.`, riskExplanation: why, businessImpact: impact, remediation: fix, references: ref, source: 'http' }));
  const SC = [OWASP('A05_2021-Security_Misconfiguration', 'A05 Security Misconfiguration')];
  if (isHttps && !h['strict-transport-security']) miss('Strict-Transport-Security', 'medium', 'HSTS not enabled', 'Browsers may be tricked into using HTTP, enabling downgrade and SSL-stripping attacks.', 'Session and credential exposure on hostile networks.', 'Send Strict-Transport-Security: max-age=31536000; includeSubDomains.', SC);
  const csp = String(h['content-security-policy'] ?? '');
  if (!csp) miss('Content-Security-Policy', 'medium', 'No Content-Security-Policy', 'A CSP limits the damage of injected scripts (XSS).', 'Higher impact if a cross-site-scripting flaw exists.', 'Define a CSP restricting script and frame sources; start in report-only mode.', [OWASP('A03_2021-Injection', 'A03 Injection')]);
  else if (/unsafe-inline/.test(csp) && /script-src/.test(csp)) out.push(finding({ severity: 'low', category: 'HTTP security headers', title: "CSP allows 'unsafe-inline' scripts", description: 'Inline script execution is permitted by the policy.', affectedAsset: A, evidence: csp.slice(0, 300), riskExplanation: 'Weakens the protection CSP provides against XSS.', businessImpact: CIA, remediation: 'Use nonces or hashes instead of unsafe-inline.', references: SC, source: 'http' }));
  if (!h['x-frame-options'] && !/frame-ancestors/.test(csp)) miss('X-Frame-Options / frame-ancestors', 'low', 'Clickjacking protection missing', 'The site can be embedded in a hostile page and users tricked into clicking.', 'Unintended user actions on your site.', 'Send X-Frame-Options: DENY or CSP frame-ancestors \'none\'.', SC);
  if (!h['x-content-type-options']) miss('X-Content-Type-Options', 'low', 'MIME sniffing protection missing', 'Browsers may reinterpret content types.', 'Increases XSS risk via uploaded content.', 'Send X-Content-Type-Options: nosniff.', SC);
  if (!h['referrer-policy']) miss('Referrer-Policy', 'informational', 'No Referrer-Policy', 'Full URLs may leak to third parties.', 'Minor information disclosure.', 'Send Referrer-Policy: strict-origin-when-cross-origin.', SC);
  const server = String(h['server'] ?? ''), powered = String(h['x-powered-by'] ?? '');
  if (/\d+\.\d+/.test(server) || powered) out.push(finding({ severity: 'low', category: 'Information disclosure', title: 'Server software version disclosed', description: 'Response headers reveal product and/or version information.', affectedAsset: A, evidence: [server && `Server: ${server}`, powered && `X-Powered-By: ${powered}`].filter(Boolean).join('; '), riskExplanation: 'Version banners help attackers match known vulnerabilities.', businessImpact: 'Reduces attacker effort for targeted exploitation.', remediation: 'Remove or genericise Server and X-Powered-By headers.', references: SC, source: 'http' }));
  const cookies = ([] as string[]).concat((h['set-cookie'] as any) ?? []);
  for (const ck of cookies) {
    const name = ck.split('=')[0], flags = ck.toLowerCase();
    const sess = /sess|auth|token|sid|jwt/i.test(name);
    const problems = [isHttps && !flags.includes('secure') && 'Secure', sess && !flags.includes('httponly') && 'HttpOnly', !flags.includes('samesite') && 'SameSite'].filter(Boolean);
    if (problems.length) out.push(finding({ severity: sess ? 'medium' : 'low', category: 'Session management', title: `Cookie "${name}" missing ${problems.join('/')} attribute${problems.length > 1 ? 's' : ''}`, description: 'Cookie attributes that protect against theft and CSRF are missing.', affectedAsset: A, evidence: `Set-Cookie: ${name}=…; missing ${problems.join(', ')}`, riskExplanation: 'Cookies without these flags can be read by scripts, sent over HTTP, or attached to cross-site requests.', businessImpact: 'Session hijacking or cross-site request forgery.', remediation: 'Set Secure; HttpOnly; SameSite=Lax (or Strict) on session cookies.', references: [OWASP('A07_2021-Identification_and_Authentication_Failures', 'A07 Authentication Failures')], source: 'http' }));
  }
  // technology identification (passive: headers + body of the page we already fetched)
  const tech = new Set<string>();
  if (server) tech.add(server); if (powered) tech.add(powered);
  for (const [re, name] of TECH) { const m = res.body.match(re); if (m) tech.add(name === 'Generator meta' ? m[1] : name); }
  for (const ck of cookies) { if (/^PHPSESSID/.test(ck)) tech.add('PHP'); if (/^JSESSIONID/.test(ck)) tech.add('Java servlet'); if (/laravel_session/.test(ck)) tech.add('Laravel'); }
  if (h['cf-ray']) tech.add('Cloudflare'); if (h['x-vercel-id']) tech.add('Vercel'); if (h['x-amz-cf-id']) tech.add('Amazon CloudFront');
  c.data.technologies = [...tech];
  if (tech.size) out.push(finding({ severity: 'informational', category: 'Technology', title: 'Technologies identified', description: 'Passive fingerprinting from headers and page content.', affectedAsset: A, evidence: [...tech].join(', '), riskExplanation: 'Inventory only; use it to track patch levels.', businessImpact: 'None directly.', remediation: 'Maintain an asset/technology inventory and monitor each component for advisories.', references: [OWASP('A06_2021-Vulnerable_and_Outdated_Components', 'A06 Vulnerable Components')], source: 'http' }));
  return out;
};

export const httpRedirectCheck: CheckFn = async (c) => {
  if (c.target.scheme !== 'https' || c.target.kind === 'ip') return [];
  try {
    const r = await httpGet(c.guard, `http://${c.target.host}/`, { follow: false, signal: c.signal, timeoutMs: 6000 });
    const loc = String(r.headers.location ?? '');
    const ok = r.status >= 300 && r.status < 400 && loc.startsWith('https://');
    c.log(`HTTP→HTTPS: ${r.status} ${loc || '(no redirect)'}`);
    if (!ok && r.status > 0) return [finding({ severity: 'medium', category: 'Transport security', title: 'HTTP does not redirect to HTTPS', description: 'Plain-HTTP requests are served without redirecting to HTTPS.', affectedAsset: `${c.target.host}:80`, evidence: `GET http://${c.target.host}/ → ${r.status}${loc ? ' Location: ' + loc : ''}`, riskExplanation: 'Users who type the bare domain may stay on an unencrypted connection.', businessImpact: 'Credential and session exposure on untrusted networks.', remediation: 'Redirect all HTTP traffic to HTTPS with a 301 and enable HSTS.', references: [OWASP('A02_2021-Cryptographic_Failures', 'A02 Cryptographic Failures')], source: 'http' })];
  } catch (e: any) { c.log(`HTTP port 80 not reachable (${e.message})`); }
  return [];
};

export const corsCheck: CheckFn = async (c) => {
  const evil = 'https://ion-cors-probe.invalid';
  const r = await httpGet(c.guard, c.target.url, { headers: { Origin: evil }, follow: false, signal: c.signal });
  const acao = String(r.headers['access-control-allow-origin'] ?? ''), creds = String(r.headers['access-control-allow-credentials'] ?? '');
  c.log(`CORS probe: ACAO=${acao || '(none)'} credentials=${creds || '(none)'}`);
  if (acao === evil && creds === 'true') return [finding({ severity: 'high', category: 'Access control', title: 'CORS reflects arbitrary origins with credentials', description: 'The server echoes an attacker-controlled Origin and allows credentialed requests.', affectedAsset: asset(c), evidence: `Origin: ${evil} → Access-Control-Allow-Origin: ${acao}; Access-Control-Allow-Credentials: true`, riskExplanation: 'Any website can read authenticated responses on behalf of a logged-in user.', businessImpact: 'Account data theft via malicious web pages.', remediation: 'Validate Origin against an explicit allowlist; never combine reflection with credentials.', references: [OWASP('A01_2021-Broken_Access_Control', 'A01 Broken Access Control')], source: 'http' })];
  if (acao === '*') return [finding({ severity: 'informational', category: 'Access control', title: 'CORS allows any origin (*)', description: 'Wildcard CORS policy on the landing resource.', affectedAsset: asset(c), evidence: 'Access-Control-Allow-Origin: *', riskExplanation: 'Acceptable for public content, risky if sensitive data is served.', businessImpact: 'Low unless private data is exposed.', remediation: 'Restrict to specific origins where content is not public.', references: [OWASP('A01_2021-Broken_Access_Control', 'A01 Broken Access Control')], source: 'http' })];
  return [];
};

/* ---------------- exposure (standard) ---------------- */
export const exposureCheck: CheckFn = async (c) => {
  const out: FindingDraft[] = [], base = c.target.url.replace(/\/$/, '');
  const probe = async (p: string) => { try { return await httpGet(c.guard, base + p, { follow: false, signal: c.signal, timeoutMs: 6000 }); } catch { return null; } };
  const git = await probe('/.git/HEAD');
  if (git?.status === 200 && /^ref: refs\//.test(git.body)) out.push(finding({ severity: 'high', category: 'Sensitive exposure', title: 'Git repository metadata is publicly accessible', description: '/.git/HEAD is readable from the web root.', affectedAsset: asset(c), evidence: `GET /.git/HEAD → 200: ${git.body.slice(0, 60).trim()}`, riskExplanation: 'The repository (source, history, secrets) can often be reconstructed from exposed .git files.', businessImpact: 'Source-code and credential disclosure.', remediation: 'Block access to dotfiles at the web server and remove .git from deployed artefacts.', references: [OWASP('A05_2021-Security_Misconfiguration', 'A05 Security Misconfiguration')], source: 'exposure' }));
  const env = await probe('/.env');
  if (env?.status === 200 && !/<html/i.test(env.body) && /^[A-Z][A-Z0-9_]{2,}=.+/m.test(env.body)) out.push(finding({ severity: 'critical', category: 'Sensitive exposure', title: 'Environment file (.env) is publicly accessible', description: 'A file with KEY=VALUE configuration is served from /.env.', affectedAsset: asset(c), evidence: 'GET /.env → 200 with KEY=VALUE content (values redacted by ION).', riskExplanation: '.env files commonly hold database passwords and API keys.', businessImpact: 'Likely credential compromise and data breach.', remediation: 'Remove the file from the web root immediately, rotate every secret it contained, and deny dotfile access.', references: [OWASP('A05_2021-Security_Misconfiguration', 'A05 Security Misconfiguration')], source: 'exposure' }));
  const sec = await probe('/.well-known/security.txt');
  if (!sec || sec.status !== 200 || !/contact:/i.test(sec.body)) out.push(finding({ severity: 'informational', category: 'Governance', title: 'No security.txt published', description: 'No /.well-known/security.txt with a Contact field was found.', affectedAsset: asset(c), evidence: `GET /.well-known/security.txt → ${sec?.status ?? 'no response'}`, riskExplanation: 'Researchers lack a clear channel to report vulnerabilities.', businessImpact: 'Slower disclosure handling.', remediation: 'Publish a security.txt (RFC 9116) with contact and policy.', references: ['https://www.rfc-editor.org/rfc/rfc9116'], source: 'exposure' }));
  c.log(`Exposure paths checked: /.git/HEAD ${git?.status ?? '-'}, /.env ${env?.status ?? '-'}, security.txt ${sec?.status ?? '-'}`);
  return out;
};

/* ---------------- ports (active): built-in TCP connect fallback ---------------- */
const PORTS: Record<number, [string, FindingDraft['severity'] | null]> = {
  21: ['FTP', 'medium'], 22: ['SSH', null], 23: ['Telnet', 'high'], 25: ['SMTP', null], 80: ['HTTP', null], 110: ['POP3', 'low'], 143: ['IMAP', 'low'], 443: ['HTTPS', null], 445: ['SMB', 'high'],
  465: ['SMTPS', null], 587: ['SMTP submission', null], 993: ['IMAPS', null], 995: ['POP3S', null], 1433: ['MS SQL Server', 'high'], 3306: ['MySQL', 'high'], 3389: ['RDP', 'high'], 5432: ['PostgreSQL', 'high'],
  5900: ['VNC', 'high'], 6379: ['Redis', 'high'], 8080: ['HTTP alt', null], 8443: ['HTTPS alt', null], 9200: ['Elasticsearch', 'high'], 11211: ['Memcached', 'high'], 27017: ['MongoDB', 'high'],
};
export async function builtinPortScan(c: CheckCtx, ips: string[]): Promise<{ open: { ip: string; port: number; service: string }[]; findings: FindingDraft[] }> {
  const open: { ip: string; port: number; service: string }[] = [];
  for (const ip of ips) {
    c.guard.assert(ip);
    const ports = Object.keys(PORTS).map(Number);
    for (let i = 0; i < ports.length; i += 6) {
      if (c.signal.aborted) throw new Error('aborted');
      const batch = ports.slice(i, i + 6);
      const res = await Promise.all(batch.map((p) => tcpOpen(ip, p, 2000)));
      batch.forEach((p, k) => { if (res[k]) open.push({ ip, port: p, service: PORTS[p][0] }); });
    }
  }
  return { open, findings: portFindings(open) };
}

export function portFindings(open: { ip: string; port: number; service: string; detail?: string }[]): FindingDraft[] {
  const findings: FindingDraft[] = [];
  for (const o of open) {
    const sev = PORTS[o.port]?.[1];
    if (sev) findings.push(finding({ severity: sev, category: 'Exposed services', title: `${o.service} (${o.port}/tcp) reachable from the internet`, description: `${o.service} accepted a TCP connection on ${o.ip}:${o.port}.`, affectedAsset: `${o.ip}:${o.port}`, evidence: o.detail ? `${o.ip}:${o.port} ${o.detail}` : `TCP connect to ${o.ip}:${o.port} succeeded.`, riskExplanation: `${o.service} is a high-value service that should normally not be exposed publicly; exposure invites brute-force and exploitation of unpatched versions.`, businessImpact: 'Increases likelihood of unauthorised access or data theft.', remediation: 'Restrict access with firewall rules/VPN, or bind the service to private interfaces. Require authentication and keep it patched.', references: [OWASP('A05_2021-Security_Misconfiguration', 'A05 Security Misconfiguration')], source: 'ports' }));
  }
  if (open.length) findings.push(finding({ severity: 'informational', category: 'Service inventory', title: `Open ports: ${open.map((o) => o.port).join(', ')}`, description: 'Public-facing service inventory from a TCP connect check of well-known ports.', affectedAsset: [...new Set(open.map((o) => o.ip))].join(', '), evidence: open.map((o) => `${o.ip}:${o.port} ${o.detail ?? o.service}`).join('; '), riskExplanation: 'Inventory of the externally reachable attack surface.', businessImpact: 'Informational.', remediation: 'Close or restrict services that are not required publicly.', references: [], source: 'ports' }));
  return findings;
}
