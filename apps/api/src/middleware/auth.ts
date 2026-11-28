import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppContext, AuthUser } from '../context.js';
import { HttpError, forbidden } from '../lib/errors.js';

export const COOKIE = 'ion_sid';
export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

/**
 * Local mode (AUTH_REQUIRED=false): requests act as the local admin. The API is still protected against
 * hostile web pages: Host-header allowlist (DNS rebinding), no CORS headers (pages can't read responses),
 * and a per-process CSRF token that only same-origin scripts can read.
 */
export function localModeGuard(ctx: AppContext) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (ctx.config.AUTH_REQUIRED) return next();
    if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(req.hostname)) return next(new HttpError(403, 'Local mode only accepts requests addressed to localhost', 'bad_host'));
    next();
  };
}

export function sessionLoader(ctx: AppContext) {
  const localCsrf = crypto.randomBytes(24).toString('hex');
  let local: AuthUser | null = null;
  const localUser = (): AuthUser | null => {
    if (local) return local;
    const u = ctx.db.prepare("SELECT id,email,name,role,organisation_id FROM users WHERE role='admin' AND disabled=0 ORDER BY created_at LIMIT 1").get() as any;
    if (u) local = { id: u.id, email: u.email, name: u.name, role: 'admin', organisationId: u.organisation_id };
    return local;
  };
  const q = ctx.db.prepare(`SELECT s.csrf_token, s.expires_at, u.id, u.email, u.name, u.role, u.organisation_id, u.disabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`);
  return (req: Request, _res: Response, next: NextFunction) => {
    const tok = req.cookies?.[COOKIE];
    if (tok && typeof tok === 'string') {
      const r = q.get(hashToken(tok)) as any;
      if (r && !r.disabled && new Date(r.expires_at + 'Z') > new Date()) {
        req.user = { id: r.id, email: r.email, name: r.name, role: r.role, organisationId: r.organisation_id } satisfies AuthUser;
        req.csrf = r.csrf_token;
      }
    }
    if (!req.user && !ctx.config.AUTH_REQUIRED) { const u = localUser(); if (u) { req.user = u; req.csrf = localCsrf; } }
    next();
  };
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Authentication required', 'unauthenticated'));
  next();
}

// Mutations need the CSRF header (value delivered via /auth/me) on top of SameSite=Lax cookies.
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.user) return next();
  const given = req.get('x-csrf-token') ?? '';
  const a = Buffer.from(given), b = Buffer.from(req.csrf ?? '');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return next(new HttpError(403, 'Invalid CSRF token', 'csrf'));
  next();
}

export const requireRole = (...roles: AuthUser['role'][]) => (req: Request, _res: Response, next: NextFunction) =>
  req.user && roles.includes(req.user.role) ? next() : next(forbidden('Insufficient role'));
export const canWrite = requireRole('admin', 'analyst');
export const adminOnly = requireRole('admin');
