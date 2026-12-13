CREATE TABLE knowledge_documents (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  name TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('pdf', 'docx', 'md', 'txt')),
  content_hash TEXT NOT NULL,
  original BLOB NOT NULL,
  source_url TEXT,
  added_at TEXT NOT NULL,
  UNIQUE (tenant_id, actor_id, content_hash),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;

CREATE TABLE knowledge_chunks (
  rowid INTEGER PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES knowledge_documents (id),
  ordinal INTEGER NOT NULL,
  locator TEXT NOT NULL,
  text TEXT NOT NULL,
  UNIQUE (document_id, ordinal)
) STRICT;

CREATE VIRTUAL TABLE knowledge_fts USING fts5(terms);
