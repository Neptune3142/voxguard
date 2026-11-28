import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { COOKIE, hashToken, requireAuth, csrfGuard } from '../middleware/auth.js';
import { wrap } from '../lib/async.js';
import { parseWith } from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10); // equalise timing for unknown users

export function authRouter(ctx: AppContext) {
  const r = Router();
  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: ctx.config.NODE_ENV === 'test' ? 1000 : 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many login attempts' } });

  r.post('/login', limiter, wrap((req, res) => {
    const { email, password } = parseWith(z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }), req.body);
    const u = ctx.db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email) as any;
    const ok = bcrypt.compareSync(password, u?.password_hash ?? DUMMY_HASH) && u && !u.disabled;
    if (!ok) { audit(ctx.db, req, 'auth.login_failed', 'user', undefined, { email }); throw new HttpError(401, 'Invalid credentials', 'invalid_credentials'); }
    const token = crypto.randomBytes(32).toString('hex');
    const csrf = crypto.randomBytes(24).toString('hex');
    const exp = new Date(Date.now() + ctx.config.SESSION_TTL_HOURS * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
    ctx.db.prepare('INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at) VALUES (?,?,?,?)').run(hashToken(token), u.id, csrf, exp);
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: ctx.config.COOKIE_SECURE, maxAge: ctx.config.SESSION_TTL_HOURS * 3600_000, path: '/' });
    audit(ctx.db, null, 'auth.login', 'user', u.id, undefined, { id: u.id, email: u.email, org: u.organisation_id });
    res.json({ user: { id: u.id, email: u.email, name: u.name, role: u.role }, csrfToken: csrf });
  }));

  r.get('/me', requireAuth, wrap((req, res) => {
    const org = ctx.db.prepare('SELECT name FROM organisations WHERE id=?').get(req.user!.organisationId) as any;
    res.json({ user: req.user, organisation: org?.name, csrfToken: req.csrf, authRequired: ctx.config.AUTH_REQUIRED });
  }));

  r.post('/logout', csrfGuard, wrap((req, res) => {
    const tok = req.cookies?.[COOKIE];
    if (tok) ctx.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(tok));
    if (req.user) audit(ctx.db, req, 'auth.logout', 'user', req.user.id);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  }));
  return r;
}
