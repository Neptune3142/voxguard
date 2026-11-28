import type { Config } from './config.js';
import type { DB } from './db/index.js';
import type { JobRunner } from './cyber/runner.js';
import type { ModelRegistry } from './audio/models.js';

export interface AppContext { db: DB; config: Config; runner: JobRunner; models: ModelRegistry }
export interface AuthUser { id: string; email: string; name: string; role: 'admin' | 'analyst' | 'viewer'; organisationId: string }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: AuthUser; csrf?: string }
  }
}
