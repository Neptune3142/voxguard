import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { DB } from '../db/index.js';
import { uid } from '../db/index.js';

export function createUser(db: DB, o: { email: string; name: string; password: string; role: 'admin' | 'analyst' | 'viewer'; orgId: string }) {
  const id = uid();
  db.prepare('INSERT INTO users (id,email,name,password_hash,role,organisation_id) VALUES (?,?,?,?,?,?)')
    .run(id, o.email.toLowerCase(), o.name, bcrypt.hashSync(o.password, 12), o.role, o.orgId);
  return id;
}

export function ensureOrg(db: DB, name: string): string {
  const r = db.prepare('SELECT id FROM organisations WHERE name=?').get(name) as any;
  if (r) return r.id;
  const id = uid();
  db.prepare('INSERT INTO organisations (id,name) VALUES (?,?)').run(id, name);
  return id;
}

/** First-run bootstrap: creates the admin only if no users exist. Password comes from env or is generated and printed once. */
export function bootstrapAdmin(db: DB, email: string, password?: string): { created: boolean; password?: string; generated?: boolean } {
  const n = (db.prepare('SELECT COUNT(*) c FROM users').get() as any).c;
  if (n > 0) return { created: false };
  const pw = password ?? crypto.randomBytes(12).toString('base64url');
  createUser(db, { email, name: 'ION Administrator', password: pw, role: 'admin', orgId: ensureOrg(db, 'Default Organisation') });
  return { created: true, password: pw, generated: !password };
}
