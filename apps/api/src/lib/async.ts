import type { Request, Response, NextFunction, RequestHandler } from 'express';
export const wrap = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown): RequestHandler =>
  (req, res, next) => { Promise.resolve().then(() => fn(req, res, next)).catch(next); };
