import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { ScopeGuard } from './targets.js';

export interface HttpResult { status: number; headers: Record<string, string | string[] | undefined>; body: string; finalUrl: string; redirects: string[]; tlsInfo?: { protocol: string | null } }

/** Scope-guarded HTTP(S) GET. Never follows a redirect that leaves scope; max 3 hops; body capped at 200 KB. */
export async function httpGet(guard: ScopeGuard, url: string, o: { headers?: Record<string, string>; follow?: boolean; timeoutMs?: number; signal?: AbortSignal; rejectUnauthorized?: boolean } = {}): Promise<HttpResult> {
  const redirects: string[] = [];
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(cur);
    guard.assert(u.hostname.replace(/^\[|\]$/g, ''));
    const res = await new Promise<HttpResult>((resolve, reject) => {
      const mod = u.protocol === 'https:' ? https : http;
      const req = mod.request(u, {
        method: 'GET', lookup: guard.lookupFn(), timeout: o.timeoutMs ?? 10_000, signal: o.signal, rejectUnauthorized: o.rejectUnauthorized ?? false,
        headers: { 'User-Agent': 'ION-Assessment/1.0 (authorised security assessment)', Accept: '*/*', ...o.headers },
      }, (r) => {
        const chunks: Buffer[] = []; let n = 0;
        r.on('data', (d: Buffer) => { n += d.length; if (n <= 200_000) chunks.push(d); else r.destroy(); });
        const done = () => resolve({ status: r.statusCode ?? 0, headers: r.headers, body: Buffer.concat(chunks).toString('utf8'), finalUrl: cur, redirects });
        r.on('end', done); r.on('close', done);
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.end();
    });
    const loc = res.headers.location;
    if (o.follow !== false && res.status >= 300 && res.status < 400 && typeof loc === 'string') {
      const next = new URL(loc, cur).toString();
      redirects.push(next);
      cur = next; continue;
    }
    return res;
  }
  throw new Error('Too many redirects');
}

export interface CertInfo {
  subject: string; issuer: string; validFrom: Date; validTo: Date; daysRemaining: number; altNames: string[]; bits: number | null;
  sigAlg: string | null; selfSigned: boolean; protocol: string | null; cipher: string | null; hostMatches: boolean;
}

export async function tlsCert(guard: ScopeGuard, host: string, port: number, timeoutMs = 8000): Promise<CertInfo> {
  const [ip] = await guard.resolve(host);
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host: ip, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
      const c: any = s.getPeerCertificate(true);
      if (!c?.subject) { s.destroy(); return reject(new Error('No certificate presented')); }
      const to = new Date(c.valid_to), from = new Date(c.valid_from);
      const alt: string[] = (c.subjectaltname ?? '').split(',').map((x: string) => x.trim().replace(/^DNS:/, '')).filter(Boolean);
      const names = alt.length ? alt : [c.subject.CN].filter(Boolean);
      const hostMatches = names.some((n: string) => n === host || (n.startsWith('*.') && host.endsWith(n.slice(1)) && host.split('.').length === n.split('.').length));
      const sigAlg: string | null = null; // not exposed by Node's TLS API
      resolve({
        subject: c.subject.CN ?? JSON.stringify(c.subject), issuer: c.issuer?.O ?? c.issuer?.CN ?? 'unknown', validFrom: from, validTo: to,
        daysRemaining: Math.floor((to.getTime() - Date.now()) / 86_400_000), altNames: alt, bits: c.bits ?? null, sigAlg,
        selfSigned: !!c.issuerCertificate && c.issuerCertificate.fingerprint256 === c.fingerprint256, protocol: s.getProtocol(), cipher: s.getCipher()?.name ?? null, hostMatches,
      });
      s.end();
    });
    s.on('timeout', () => { s.destroy(); reject(new Error('TLS timeout')); });
    s.on('error', reject);
  });
}

/** Does the server still negotiate a legacy protocol version? (single handshake each) */
export async function supportsLegacyTls(guard: ScopeGuard, host: string, port: number, version: 'TLSv1' | 'TLSv1.1'): Promise<boolean> {
  const [ip] = await guard.resolve(host);
  return new Promise((resolve) => {
    const s = tls.connect({ host: ip, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false, minVersion: version, maxVersion: version, timeout: 5000, ciphers: 'ALL:@SECLEVEL=0' } as any, () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false)); s.on('timeout', () => { s.destroy(); resolve(false); });
  });
}

export function tcpOpen(ip: string, port: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host: ip, port, timeout: timeoutMs });
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('timeout', () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(false));
  });
}
