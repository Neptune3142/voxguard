import path from 'node:path';
import fs from 'node:fs';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { ZodError } from 'zod';
import type { AppContext } from './context.js';
import { csrfGuard, localModeGuard, requireAuth, sessionLoader } from './middleware/auth.js';
import { HttpError } from './lib/errors.js';
import { logger } from './lib/logger.js';
import { authRouter } from './routes/auth.js';
import { audioRouter } from './routes/audio.js';
import { assessmentsRouter } from './routes/assessments.js';
import { investigationsRouter } from './routes/investigations.js';
import { trainingRouter } from './routes/training.js';
import { activityRouter, assetsRouter, dashboardRouter, reportsRouter, settingsRouter } from './routes/misc.js';

export function createApp(ctx: AppContext) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], mediaSrc: ["'self'", 'blob:'], connectSrc: ["'self'"], fontSrc: ["'self'", 'data:'], objectSrc: ["'none'"], frameAncestors: ["'none'"] } } }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use('/api', rateLimit({ windowMs: 60_000, limit: ctx.config.NODE_ENV === 'test' ? 10_000 : 300, standardHeaders: true, legacyHeaders: false }));
  app.use('/api', localModeGuard(ctx));
  app.use('/api', sessionLoader(ctx));
  app.get('/api/health', (_q, res) => res.json({ ok: true, name: 'ION', version: '1.0.0' }));
  app.use('/api/auth', authRouter(ctx));
  app.use('/api', requireAuth, csrfGuard);
  app.use('/api/dashboard', dashboardRouter(ctx));
  app.use('/api/audio', audioRouter(ctx));
  app.use('/api/assessments', assessmentsRouter(ctx));
  app.use('/api/investigations', investigationsRouter(ctx));
  app.use('/api/reports', reportsRouter(ctx));
  app.use('/api/assets', assetsRouter(ctx));
  app.use('/api/training', trainingRouter(ctx));
  app.use('/api/settings', settingsRouter(ctx));
  app.use('/api', activityRouter(ctx));
  app.use('/api', (_q, _r, next) => next(new HttpError(404, 'Not found', 'not_found')));

  // Serve the built SPA in production
  const web = path.resolve(process.cwd(), '../web/dist');
  if (fs.existsSync(web)) { app.use(express.static(web)); app.get(/^(?!\/api).*/, (_q, res) => res.sendFile(path.join(web, 'index.html'))); }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    if (err instanceof ZodError) return res.status(400).json({ error: 'Validation failed', code: 'bad_request', details: err.flatten() });
    if (err instanceof multer.MulterError) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `File exceeds the ${ctx.config.MAX_UPLOAD_MB} MB limit` : err.message, code: 'upload_error' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON', code: 'bad_request' });
    logger.error({ err }, 'unhandled error');
    res.status(500).json({ error: 'Internal server error', code: 'internal' });
  };
  app.use(onError);
  return app;
}
