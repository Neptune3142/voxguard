import dns from 'node:dns';
import net from 'node:net';
import { HttpError } from '../lib/errors.js';

export class ScopeError extends HttpError { constructor(m: string) { super(403, m, 'out_of_scope'); } }

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32]] as const) blocked.addSubnet(a, p, 'ipv6');

/** True for loopback, private, link-local, metadata, multicast and reserved ranges (SSRF protection). */
export function isBlockedIp(ip: string): boolean {
  const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (m) ip = m[1];
  const fam = net.isIPv6(ip) ? 'ipv6' : net.isIPv4(ip) ? 'ipv4' : null;
  return fam === null ? true : blocked.check(ip, fam);
}

const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export interface ParsedTarget { host: string; kind: 'domain' | 'ip'; port: number | null; scheme: 'http' | 'https'; url: string }

export function parseTarget(input: string): ParsedTarget {
  if (typeof input !== 'string' || input.length > 300 || /[\s\u0000-\u001f]/.test(input)) throw new HttpError(400, 'Invalid target', 'invalid_target');
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`); } catch { throw new HttpError(400, 'Invalid target', 'invalid_target'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, 'Only http(s) targets are supported', 'invalid_target');
  if (u.username || u.password) throw new HttpError(400, 'Credentials in target URL are not allowed', 'invalid_target');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const kind = net.isIP(host) ? 'ip' : 'domain';
  if (kind === 'domain' && !HOST.test(host)) throw new HttpError(400, 'Invalid hostname', 'invalid_target');
  return { host, kind, port: u.port ? Number(u.port) : null, scheme: u.protocol === 'http:' ? 'http' : 'https', url: `${u.protocol}//${u.host}/` };
}

/** Scope entry grammar: `example.com` (exact), `*.example.com` (subdomains only), `203.0.113.7`, `203.0.113.0/28`. */
export function parseScopeEntry(raw: string): string {
  const v = raw.trim().toLowerCase();
  if (/^\*\.[a-z0-9.-]+$/.test(v) && HOST.test(v.slice(2))) return v;
  if (HOST.test(v) || net.isIP(v)) return v;
  const m = v.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d{1,2})$/);
  if (m && net.isIPv4(m[1]) && +m[2] >= 24 && +m[2] <= 32) return v; // refuse huge ranges
  throw new HttpError(400, `Invalid scope entry: ${raw.slice(0, 60)}`, 'invalid_scope');
}

function entryMatches(entry: string, host: string): boolean {
  if (entry.startsWith('*.')) return host.endsWith(entry.slice(1)) && host !== entry.slice(2);
  const cidr = entry.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/);
  if (cidr) { if (!net.isIPv4(host)) return false; const bl = new net.BlockList(); bl.addSubnet(cidr[1], +cidr[2], 'ipv4'); return bl.check(host, 'ipv4'); }
  return entry === host;
}

/** Every network operation must pass through this guard. Exclusions always win. Nothing expands scope implicitly. */
export class ScopeGuard {
  constructor(public includes: string[], public excludes: string[], public allowPrivate: boolean) {}
  inScope(host: string) { host = host.toLowerCase(); return !this.excludes.some((e) => entryMatches(e, host)) && this.includes.some((i) => entryMatches(i, host)); }
  assert(host: string) {
    host = host.toLowerCase();
    if (this.excludes.some((e) => entryMatches(e, host))) throw new ScopeError(`${host} is explicitly excluded from scope`);
    if (!this.includes.some((i) => entryMatches(i, host))) throw new ScopeError(`${host} is not within the approved scope`);
  }
  /** Resolve and validate every address (SSRF/DNS-rebinding defence). Returns usable IPs. */
  async resolve(host: string): Promise<string[]> {
    this.assert(host);
    const addrs = net.isIP(host) ? [host] : (await dns.promises.lookup(host, { all: true })).map((a) => a.address);
    if (!addrs.length) throw new HttpError(422, `${host} did not resolve`, 'unresolvable');
    if (!this.allowPrivate) for (const a of addrs) if (isBlockedIp(a)) throw new ScopeError(`${host} resolves to a non-public address (${a}); blocked to prevent SSRF`);
    return addrs;
  }
  /** Node `lookup` hook that re-validates at connect time so DNS cannot change between check and use. */
  lookupFn(): net.LookupFunction {
    return ((host: string, _o: any, cb: any) => {
      this.resolve(host).then((a) => cb(null, [{ address: a[0], family: net.isIPv6(a[0]) ? 6 : 4 }]), cb);
    }) as any;
  }
}
