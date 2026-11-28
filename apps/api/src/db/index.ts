import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { migrations } from './migrations.js';

export type DB = Database.Database;

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

export function migrate(db: DB): string[] {
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
  const done = new Set(db.prepare('SELECT id FROM _migrations').all().map((r: any) => r.id));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.id)) continue;
    db.transaction(() => { db.exec(m.sql); db.prepare('INSERT INTO _migrations (id) VALUES (?)').run(m.id); })();
    applied.push(m.id);
  }
  return applied;
}

export const uid = () => crypto.randomUUID();
export const j = (v: unknown) => JSON.stringify(v ?? null);
export const parse = <T = any>(s: string | null | undefined, fallback: T = null as T): T => {
  if (s == null) return fallback;
  try { return JSON.parse(s) as T; } catch { return fallback; }
};

export function getConfigValue(db: DB, key: string, fallback = ''): string {
  const r = db.prepare('SELECT value FROM system_config WHERE key=?').get(key) as { value: string } | undefined;
  return r?.value ?? fallback;
}
export function setConfigValue(db: DB, key: string, value: string) {
  db.prepare("INSERT INTO system_config (key,value,updated_at) VALUES (?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')").run(key, value);
}
