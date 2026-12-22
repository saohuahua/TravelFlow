CREATE TABLE demo_session_display (
  session_id TEXT PRIMARY KEY REFERENCES demo_sessions (id) ON DELETE CASCADE,
  custom_title TEXT CHECK (custom_title IS NULL OR length(custom_title) BETWEEN 1 AND 60),
  pinned_at TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1)
) STRICT;
