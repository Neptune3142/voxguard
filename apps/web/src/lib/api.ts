export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public details?: any) { super(message); }
}
let csrf = '';
export const setCsrf = (t: string) => { csrf = t; };

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const method = opts.method ?? (opts.body || opts.form ? 'POST' : 'GET');
  const headers: Record<string, string> = {};
  if (method !== 'GET') headers['x-csrf-token'] = csrf;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch('/api' + path, { method, headers, credentials: 'same-origin', body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => ({})) : {};
  if (!res.ok) {
    const fe = data?.details?.fieldErrors; const first = fe && Object.entries(fe).map(([k, v]) => `${k}: ${(v as string[]).join(', ')}`)[0];
    throw new ApiError(res.status, [data.error ?? res.statusText, first].filter(Boolean).join(' — '), data.code, data.details);
  }
  return data as T;
}
