CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY NOT NULL,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  cover TEXT NOT NULL DEFAULT '',
  createdAt TEXT NOT NULL,
  updatedAt TEXT,
  kind TEXT,
  filename TEXT,
  mime TEXT,
  size INTEGER,
  ownerHash TEXT
);
CREATE INDEX IF NOT EXISTS works_created ON works(createdAt DESC);
CREATE INDEX IF NOT EXISTS works_owner_created ON works(ownerHash, createdAt DESC);

CREATE TABLE IF NOT EXISTS tutorial_requests (
  teacherId TEXT PRIMARY KEY NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count BETWEEN 0 AND 9007199254740991)
);
