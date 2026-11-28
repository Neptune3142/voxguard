// Ordered, append-only migrations. Applied once each, tracked in `_migrations`.
export const migrations: { id: string; sql: string }[] = [
  {
    id: '001_init',
    sql: `
CREATE TABLE organisations (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','analyst','viewer')),
  organisation_id TEXT NOT NULL REFERENCES organisations(id), disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE TABLE assets (
  id TEXT PRIMARY KEY, organisation_id TEXT NOT NULL REFERENCES organisations(id),
  type TEXT NOT NULL CHECK (type IN ('domain','website','ip','organisation','media')),
  value TEXT NOT NULL, label TEXT, is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (organisation_id, type, value)
);
CREATE TABLE investigations (
  id TEXT PRIMARY KEY, organisation_id TEXT NOT NULL REFERENCES organisations(id),
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_review','closed')),
  created_by TEXT NOT NULL REFERENCES users(id), is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_inv_org ON investigations(organisation_id, created_at);
CREATE TABLE investigation_links (
  id TEXT PRIMARY KEY, investigation_id TEXT NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('audio_analysis','assessment','asset')), ref_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (investigation_id, kind, ref_id)
);
CREATE TABLE investigation_notes (
  id TEXT PRIMARY KEY, investigation_id TEXT NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE evidence (
  id TEXT PRIMARY KEY, investigation_id TEXT NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', source_ref TEXT,
  added_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE audio_files (
  id TEXT PRIMARY KEY, organisation_id TEXT NOT NULL REFERENCES organisations(id),
  investigation_id TEXT REFERENCES investigations(id) ON DELETE SET NULL,
  original_name TEXT NOT NULL, stored_name TEXT NOT NULL, sha256 TEXT NOT NULL, size_bytes INTEGER NOT NULL,
  declared_mime TEXT, media_info TEXT, uploaded_by TEXT NOT NULL REFERENCES users(id), is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audio_org ON audio_files(organisation_id, created_at);
CREATE TABLE audio_analyses (
  id TEXT PRIMARY KEY, audio_file_id TEXT NOT NULL REFERENCES audio_files(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued','running','completed','failed')),
  stages TEXT NOT NULL DEFAULT '[]', verdict TEXT, risk_score REAL, model_score REAL, model_reliability TEXT,
  result TEXT, error TEXT, duration_ms INTEGER, is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), finished_at TEXT
);
CREATE INDEX idx_analyses_file ON audio_analyses(audio_file_id);
CREATE TABLE audio_model_outputs (
  id TEXT PRIMARY KEY, analysis_id TEXT NOT NULL REFERENCES audio_analyses(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL, model_name TEXT NOT NULL, model_version TEXT, available INTEGER NOT NULL,
  calibrated INTEGER NOT NULL DEFAULT 0, output TEXT, error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE cyber_assessments (
  id TEXT PRIMARY KEY, organisation_id TEXT NOT NULL REFERENCES organisations(id),
  investigation_id TEXT REFERENCES investigations(id) ON DELETE SET NULL,
  name TEXT NOT NULL, target TEXT NOT NULL, asset_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planned','queued','running','completed','stopped','failed')),
  assessment_type TEXT NOT NULL, intensity TEXT NOT NULL CHECK (intensity IN ('passive','standard','active')),
  categories TEXT NOT NULL, authorization TEXT NOT NULL, time_limit_seconds INTEGER NOT NULL,
  verification_token TEXT NOT NULL, ownership_verified INTEGER NOT NULL DEFAULT 0,
  risk_score REAL, summary TEXT, plan TEXT, created_by TEXT NOT NULL REFERENCES users(id),
  is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT, finished_at TEXT
);
CREATE INDEX idx_assess_org ON cyber_assessments(organisation_id, created_at);
CREATE TABLE assessment_scope (
  id TEXT PRIMARY KEY, assessment_id TEXT NOT NULL REFERENCES cyber_assessments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('include','exclude')), value TEXT NOT NULL,
  UNIQUE (assessment_id, kind, value)
);
CREATE TABLE assessment_jobs (
  id TEXT PRIMARY KEY, assessment_id TEXT NOT NULL REFERENCES cyber_assessments(id) ON DELETE CASCADE,
  phase TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','running','completed','skipped','failed','stopped')),
  log TEXT NOT NULL DEFAULT '[]', started_at TEXT, finished_at TEXT, position INTEGER NOT NULL
);
CREATE INDEX idx_jobs_assessment ON assessment_jobs(assessment_id, position);
CREATE TABLE findings (
  id TEXT PRIMARY KEY, assessment_id TEXT NOT NULL REFERENCES cyber_assessments(id) ON DELETE CASCADE,
  severity TEXT NOT NULL CHECK (severity IN ('critical','high','medium','low','informational')),
  category TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL, affected_asset TEXT NOT NULL,
  evidence TEXT NOT NULL, risk_explanation TEXT NOT NULL, business_impact TEXT NOT NULL,
  remediation TEXT NOT NULL, refs TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_findings_assessment ON findings(assessment_id, severity);
CREATE TABLE reports (
  id TEXT PRIMARY KEY, organisation_id TEXT NOT NULL REFERENCES organisations(id),
  kind TEXT NOT NULL CHECK (kind IN ('audio_forensic','cyber_assessment','investigation')),
  source_id TEXT NOT NULL, title TEXT NOT NULL, markdown TEXT NOT NULL,
  created_by TEXT REFERENCES users(id), is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_reports_org ON reports(organisation_id, created_at);
CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL DEFAULT (datetime('now')),
  organisation_id TEXT, actor_id TEXT, actor_email TEXT, action TEXT NOT NULL,
  entity TEXT, entity_id TEXT, detail TEXT, ip TEXT
);
CREATE INDEX idx_audit_ts ON audit_events(ts);
CREATE TABLE notifications (
  id TEXT PRIMARY KEY, organisation_id TEXT NOT NULL REFERENCES organisations(id),
  level TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT,
  read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE system_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
`,
  },
];
