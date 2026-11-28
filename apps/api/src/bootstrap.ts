import fs from 'node:fs';
import type { Config } from './config.js';
import { openDb, type DB } from './db/index.js';
import { JobRunner } from './cyber/runner.js';
import { ModelRegistry } from './audio/models.js';
import type { AppContext } from './context.js';

export function createContext(config: Config, db?: DB, models?: ModelRegistry): AppContext {
  for (const d of [config.DATA_DIR, config.uploadDir, config.audioDir]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const runner = new JobRunner();
  const ctx: AppContext = { db: db ?? openDb(config.dbFile), config, runner, models: models ?? ModelRegistry.fromConfig(config) };
  runner.bind(ctx);
  // Any assessment/analysis left "running" by a crashed process can never complete: mark honestly.
  ctx.db.prepare("UPDATE cyber_assessments SET status='failed', finished_at=datetime('now') WHERE status IN ('running','queued')").run();
  ctx.db.prepare("UPDATE audio_analyses SET status='failed', error='Interrupted by server restart', finished_at=datetime('now') WHERE status IN ('running','queued')").run();
  return ctx;
}
