CREATE TABLE news_items (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL,
  summary TEXT NOT NULL,
  url TEXT NOT NULL,
  url_key TEXT NOT NULL,
  title_key TEXT NOT NULL,
  canonical_id INTEGER,
  category TEXT NOT NULL,
  kind TEXT NOT NULL,
  quality INTEGER,
  obtain TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  first_seen_at INTEGER NOT NULL,
  expires_at INTEGER,
  has_image INTEGER NOT NULL CHECK (has_image IN (0, 1))
);
CREATE INDEX idx_news_items_published ON news_items(published_at DESC, id DESC);

CREATE TABLE news_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cursor_at INTEGER,
  last_success_at INTEGER,
  last_attempt_at INTEGER,
  last_full_sync_at INTEGER,
  last_cleanup_at INTEGER,
  last_error TEXT,
  sources TEXT NOT NULL DEFAULT '[]'
);
INSERT INTO news_sync_state (id) VALUES (1);

CREATE TABLE news_watch (
  account_key TEXT PRIMARY KEY,
  selected TEXT NOT NULL,
  custom TEXT NOT NULL
);
