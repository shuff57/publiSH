-- Notes on previews (lib/preview-notes.ts): on a client site, the notes its client leaves on its preview, and the
-- nonces of the owner board's signed requests to read them or mark them done (kept an hour, which is also the
-- rate-limit window; its own table, so it never uses up the preview password's or the report's quota).
CREATE TABLE IF NOT EXISTS preview_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  anchor TEXT NOT NULL DEFAULT '',
  screen TEXT NOT NULL DEFAULT 'desktop',
  body TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_preview_notes_created ON preview_notes(created_at);
CREATE TABLE IF NOT EXISTS notes_requests (
  nonce TEXT PRIMARY KEY,
  seen_at INTEGER NOT NULL
);
