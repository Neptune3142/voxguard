import path from 'node:path';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATA_DIR: z.string().default(path.resolve(process.cwd(), '../../data')),
  DB_FILE: z.string().optional(),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  // Local single-user mode (default): no sign-in; the server only binds 127.0.0.1. Set true for multi-user deployments.
  AUTH_REQUIRED: bool.default('false'),
  COOKIE_SECURE: bool.default('false'),
  SESSION_TTL_HOURS: z.coerce.number().default(12),
  BOOTSTRAP_ADMIN_EMAIL: z.string().default('admin@ion.local'),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
  MAX_UPLOAD_MB: z.coerce.number().default(200),
  MAX_ANALYSIS_SECONDS: z.coerce.number().default(300),
  ML_DIR: z.string().default(path.resolve(process.cwd(), '../../services/inference')),
  INFERENCE_URL: z.string().default('http://127.0.0.1:8001'),
  INFERENCE_TOKEN: z.string().default(''),
  ALLOW_PRIVATE_TARGETS: bool.default('false'),
  NMAP_PATH: z.string().default('nmap'),
  MSF_PATH: z.string().default('msfconsole'),
  FFMPEG_PATH: z.string().optional(),
  FFPROBE_PATH: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
});

export type Config = z.infer<typeof schema> & { dbFile: string; uploadDir: string; audioDir: string; trainingDir: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const c = schema.parse(env);
  return {
    ...c,
    dbFile: c.DB_FILE ?? path.join(c.DATA_DIR, 'ion.db'),
    uploadDir: path.join(c.DATA_DIR, 'uploads'),
    audioDir: path.join(c.DATA_DIR, 'audio'),
    trainingDir: path.join(c.ML_DIR, 'data'),
  };
}
export const config = loadConfig();
