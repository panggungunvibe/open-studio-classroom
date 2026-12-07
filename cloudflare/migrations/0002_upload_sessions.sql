CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  prepared TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  total_size INTEGER NOT NULL,
  part_size INTEGER NOT NULL,
  phase TEXT NOT NULL DEFAULT 'open',
  lock_until INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS upload_sessions_expiry ON upload_sessions(expires_at);
