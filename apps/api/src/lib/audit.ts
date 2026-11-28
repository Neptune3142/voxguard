import type { Request } from 'express';
import type { DB } from '../db/index.js';
import { j } from '../db/index.js';

export function audit(db: DB, req: Request | null, action: string, entity?: string, entityId?: string, detail?: unknown, actor?: { id?: string; email?: string; org?: string }) {
  const u = req?.user;
  db.prepare('INSERT INTO audit_events (organisation_id, actor_id, actor_email, action, entity, entity_id, detail, ip) VALUES (?,?,?,?,?,?,?,?)')
    .run(u?.organisationId ?? actor?.org ?? null, u?.id ?? actor?.id ?? null, u?.email ?? actor?.email ?? null, action, entity ?? null, entityId ?? null, detail === undefined ? null : j(detail), req?.ip ?? null);
}

export function notify(db: DB, org: string, level: 'info' | 'warning' | 'critical', title: string, body = '', link?: string) {
  db.prepare('INSERT INTO notifications (id, organisation_id, level, title, body, link) VALUES (?,?,?,?,?,?)')
    .run(crypto.randomUUID(), org, level, title, body, link ?? null);
}
